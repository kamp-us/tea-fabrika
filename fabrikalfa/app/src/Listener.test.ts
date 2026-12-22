// LA1 to LA8: one read of a watch's subject, over a host in memory. The provider's laws over a real project host are in
// Listener.integration.test.ts.
import { setImmediate } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { Check, CodeHost, type Errors } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Exit, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  canonical,
  defects,
  gated,
  KINDS,
  LARGEST,
  localHost,
  pick,
  readErrors,
  refusedSubject,
  REPO,
  SEED,
  sha256,
} from "./Listener.test-support.ts";
import { answerBytes, hashOf, messageOf, reply, type Values } from "./Listener.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const LIMIT = 30_000;
const values: Pick<Values, "readTimeout" | "answerBytes"> = {
  readTimeout: Setting.DurationText.make("30 seconds"),
  answerBytes: LARGEST,
};
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const checks = { subject: { _tag: "checks", repository: REPO, commit: COMMIT } } as const;

/** What `reply` tells of an answer: the answer and its hash. */
const answered = (answer: Schema.Json) => ({
  _tag: "answer",
  answer,
  hash: sha256(canonical(answer)),
});

/** A host that gives every read what `read` does, and counts the reads. */
const hostOf = (read: Effect.Effect<unknown, Errors.ReadError>) => {
  let asked = 0;
  // The law picks an answer of the read's own type; the service's type cannot say so.
  const get = () =>
    Effect.suspend(() => {
      asked += 1;
      return read;
    });
  const service = CodeHost.CodeHost.of({
    get: get as CodeHost.CodeHost["Service"]["get"],
    watch: () => {
      throw new Error("no law watches");
    },
  });
  return { service, asked: () => asked };
};

/** What `reply` tells of a subject over a host, run in a fiber of its own so that a law ends though the host never does. */
const replying = (
  host: CodeHost.CodeHost["Service"],
  request: Parameters<typeof reply>[0],
  settings = values,
) =>
  reply(request, settings).pipe(Effect.provideService(CodeHost.CodeHost, host), Effect.forkDetach);

const settled = Effect.repeat(Effect.yieldNow, { times: 20 });

const setOf = (name: string) =>
  Check.CheckSet.from([new Check.Check({ name: Check.CheckName.make(name), state: "Passed" })]);

// LA1. Plant: tell `HostRefused` as `unavailable`.
it.effect("LA1 each read error is told by its own reason, with or without a failure under it", () =>
  Effect.gen(function* () {
    expect(new Set(readErrors.map(([error]) => error._tag)).size, "every error kind").toBe(4);
    for (const [error, reason] of readErrors) {
      const told = yield* reply(checks, values).pipe(
        Effect.provideService(CodeHost.CodeHost, hostOf(Effect.fail(error)).service),
      );
      expect(told, error._tag).toEqual({ _tag: "none", reason });
    }
  }),
);

// LA2. Plant: hand the listener's subject to the read with no decode of its own.
it.effect.prop(
  "LA2 property: a subject codehost refuses is told as `subject`, and the host is not asked",
  { subject: refusedSubject },
  ({ subject }) =>
    Effect.gen(function* () {
      const host = hostOf(Effect.succeed(setOf("lint")));
      const told = yield* reply({ subject }, values).pipe(
        Effect.provideService(CodeHost.CodeHost, host.service),
      );
      expect(told).toEqual({ _tag: "none", reason: "subject" });
      expect(host.asked(), "reads of the host").toBe(0);
    }),
  check(30, 200),
);

// LA3. Plant: catch the typed errors alone, and a defect is not told.
it.effect(
  "LA3 a read that dies is told as `unreadable`, and one that interrupts itself as `unavailable`",
  () =>
    Effect.gen(function* () {
      for (const [name, read, reason] of [
        ...Object.entries(defects).map(([name, read]) => [name, read, "unreadable"] as const),
        ["interrupted", Effect.interrupt, "unavailable"] as const,
      ]) {
        const exit = yield* Effect.exit(
          reply(checks, values).pipe(
            Effect.provideService(CodeHost.CodeHost, hostOf(read).service),
          ),
        );
        expect(exit, name).toEqual(Exit.succeed({ _tag: "none", reason }));
      }
    }),
);

// LA3. Plant: put `Effect.timeout` around the read itself, and a read that cannot be interrupted is never told; or never interrupt the
// read, and a hung one stays open.
it.effect.prop(
  "LA3 property: a read is told as `unavailable` at the limit and not before, whether or not it can be interrupted; one that ends before the limit is answered, and one that ends after it changes nothing. A read past the limit is interrupted if it can be, and then only",
  {
    ends: pick(["never", "before", "after"] as const),
    interruptible: Arbitrary.schema(Schema.Boolean),
    gap: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: LIMIT - 1 }))),
  },
  ({ ends, interruptible, gap }) =>
    Effect.gen(function* () {
      const answer = setOf("lint");
      const at = ends === "before" ? LIMIT - gap : LIMIT + gap;
      const wait =
        ends === "never" ? Effect.never : Effect.as(Effect.sleep(Duration.millis(at)), answer);
      let interrupted = false;
      const noted = Effect.onInterrupt(wait, () => Effect.sync(() => void (interrupted = true)));
      const fiber = yield* replying(
        hostOf(interruptible ? noted : Effect.uninterruptible(noted)).service,
        checks,
      );
      const now = Effect.map(settled, () => fiber.pollUnsafe());
      yield* settled;
      const last = Math.min(at, LIMIT) - 1;
      yield* TestClock.adjust(Duration.millis(last));
      expect(yield* now, "nothing is told before its time").toBeUndefined();
      expect(interrupted, "nor is the read interrupted").toBe(false);
      yield* TestClock.adjust(Duration.millis(1));
      const told = Exit.succeed(
        ends === "before"
          ? answered({ checks: [{ name: "lint", state: "Passed" }] })
          : { _tag: "none", reason: "unavailable" },
      );
      // (the platform hashes an answer outside the test clock, which stands still here, so only turns of the event loop pass)
      for (let turns = 0; turns < 200 && (yield* now) === undefined; turns += 1)
        yield* Effect.promise(() => setImmediate());
      expect(yield* now, "told at its time").toEqual(told);
      const stopped = interruptible && ends !== "before";
      expect(interrupted, "a read past the limit is interrupted if it can be").toBe(stopped);
      yield* TestClock.adjust(Duration.millis(2 * LIMIT));
      expect(yield* now, "a late end changes nothing").toEqual(told);
    }),
  check(20, 100),
);

// LA4. Plant: compare the JSON's `length`, and text of many bytes a character passes over the limit.
it.effect.prop(
  "LA4 property: an answer of at most the limit, in UTF-8 bytes of its JSON, is told whole; one byte more is told as `tooMany`",
  {
    letter: pick(["a", "é", "设", "\u{1F600}"]),
    count: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 400 }))),
    over: pick([-1, 0, 1] as const),
  },
  ({ letter, count, over }) =>
    Effect.gen(function* () {
      const name = letter.repeat(count);
      const answer = { checks: [{ name, state: "Passed" }] };
      const size = Buffer.byteLength(JSON.stringify(answer));
      const told = yield* reply(checks, { ...values, answerBytes: size - over }).pipe(
        Effect.provideService(CodeHost.CodeHost, hostOf(Effect.succeed(setOf(name))).service),
      );
      expect(told).toEqual(over > 0 ? { _tag: "none", reason: "tooMany" } : answered(answer));
    }),
  check(30, 200),
);

// LA5. Plant: tell the answer inside `{ value }`.
it.effect.prop(
  "LA5 property: over the local host, a subject is told as the JSON codehost reads for it, before and after the host changes, with one read each",
  { kind: pick(KINDS), changes: Arbitrary.array(pick(KINDS), { minLength: 0, maxLength: 3 }) },
  ({ kind, changes }) =>
    Effect.gen(function* () {
      const local = yield* localHost;
      const host = gated(local.host);
      let before: unknown;
      for (const each of [undefined, ...changes]) {
        if (each !== undefined) yield* local.change(each);
        const told = yield* reply({ subject: local.subjects[kind] }, values).pipe(
          Effect.provideService(CodeHost.CodeHost, host.service),
        );
        expect(told).toEqual(answered(yield* local.answer(kind)));
        if (each === kind) expect(told, "a changed host, a changed answer").not.toEqual(before);
        before = told;
      }
      expect(host.reads.length, "one read each").toBe(1 + changes.length);
    }).pipe(Effect.scoped),
  check(10, 60),
);

/** Any JSON, or an object whose keys an engine could order or treat in a way of its own. */
const KEYS = [
  "b",
  "a",
  "10",
  "9",
  "__proto__",
  "\u00e9",
  "e\u0301",
  "\ud800",
  "constructor",
  "",
] as const;
const json: Arbitrary.Arbitrary<Schema.Json> = Arbitrary.all({
  any: Arbitrary.schema(Schema.Json),
  keys: Arbitrary.array(pick(KEYS), { maxLength: 5 }),
  leaves: Arbitrary.array(
    pick([0, -0, 1, 1e21, "", "\u00e9", "e\u0301", "\ud800", null, true, [], {}] as const),
    { minLength: 5, maxLength: 5 },
  ),
  deep: Arbitrary.schema(Schema.Boolean),
}).pipe(
  Arbitrary.map(({ any, keys, leaves, deep }): Schema.Json => {
    const object = Object.fromEntries(keys.map((key, n) => [key, leaves[n]!]));
    return deep ? [any, { object, list: [object, any] }] : { ...object, any };
  }),
);

/** The same value with every object's keys the other way round. */
const turned = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) return value.map(turned);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .toReversed()
      .map(([key, one]) => [key, turned(one)]),
  );
};

/** The value with one small change at a place `path` leads to: a leaf changed, a key dropped, two items swapped, or a leaf put in. */
const changed = (value: Schema.Json, [n = 0, ...path]: ReadonlyArray<number>): Schema.Json => {
  if (Array.isArray(value)) {
    if (value.length === 0) return [null];
    if (n % 5 === 0) return value.toReversed();
    const at = n % value.length;
    return value.map((one, k) => (k === at ? changed(one, path) : one));
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) return { a: null };
    const at = n % entries.length;
    return Object.fromEntries(
      n % 5 === 0
        ? entries.toSpliced(at, 1)
        : entries.map(([key, one], k) => [key, k === at ? changed(one, path) : one]),
    );
  }
  if (typeof value === "number") return value === 0 ? -0 : value + 1;
  return typeof value === "string" ? value.normalize("NFD") + "x".repeat(n % 2) : value === null;
};

const same = Schema.toEquivalence(Schema.Json);

// LA6. Plant: hash the plain `JSON.stringify`, and the same answer with its keys in another order has another hash.
it.effect.prop(
  "LA6 property: two JSON values have the same hash exactly when Effect's own equivalence calls them the same: one value and the same with its keys in another order, and one value and the same with one small change",
  {
    value: json,
    path: Arbitrary.array(
      Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
      { minLength: 1, maxLength: 5 },
    ),
  },
  ({ value, path }) =>
    Effect.gen(function* () {
      const hash = yield* hashOf(value);
      expect(hash, "sixty-four hex letters").toMatch(/^[0-9a-f]{64}$/);
      expect(same(value, turned(value)), "keys in another order").toBe(true);
      expect(yield* hashOf(turned(value)), "keys in another order").toBe(hash);
      const other = changed(value, path);
      expect((yield* hashOf(other)) === hash, JSON.stringify([value, other])).toBe(
        same(value, other),
      );
    }),
  check(60, 500),
);

// LA7. Plant: leave the upper bound out.
it("LA7 type: `listener.answer-bytes` takes 198,000, its default, and any smaller size down to 1, and refuses 198,001, 0 and a part of a byte", () => {
  const takes = Schema.is(answerBytes.schema);
  expect([1, 1000, 198_000].map(takes)).toEqual([true, true, true]);
  expect([198_001, 0, 1.5].map(takes)).toEqual([false, false, false]);
});

// LA8. Plant: let `listener.answer-bytes` go up to 200,000 again.
it.prop(
  "LA8 property: the largest answer a setting allows fits in a message of a project's default size, 200,000 bytes, with the longest ids around it, whatever characters it holds",
  { text: pick(["x", "\u011f", "\u540d", "\u0001", '"']) },
  ({ text }) => {
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
    const most = [200_000, 199_000, 198_000].find(Schema.is(answerBytes.schema))!;
    const answer = text.repeat(Math.floor((most - 2) / (bytes(text) - 2)));
    const filled = answer + "x".repeat(most - bytes(answer));
    expect(bytes(filled)).toBe(most);
    const id = "i".repeat(255);
    const asked = Schema.decodeUnknownSync(listener.read.input)({
      request: checks,
      read: { step: id, watch: id },
      token: { tool: "listener.read", id: crypto.randomUUID() },
    });
    const message = messageOf(asked, {
      _tag: "answer",
      answer: filled,
      hash: sha256(canonical(filled)),
    });
    expect(bytes(message)).toBeGreaterThan(most);
    expect(bytes(message)).toBeLessThanOrEqual(200_000);
  },
  check(5, 20),
);
