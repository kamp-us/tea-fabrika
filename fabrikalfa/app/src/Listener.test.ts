// LA1 to LA5: one read of a watch's subject, over a host in memory. The provider's laws over a real project host are in
// Listener.integration.test.ts.
import { expect, it } from "@effect/vitest";
import { Check, CodeHost, type Errors } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Exit, Schema } from "effect";
import { TestClock } from "effect/testing";

import {
  defects,
  gated,
  KINDS,
  localHost,
  pick,
  readErrors,
  refusedSubject,
  REPO,
  SEED,
} from "./Listener.test-support.ts";
import { reply, type Values } from "./Listener.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const LIMIT = 30_000;
const values: Pick<Values, "readTimeout" | "answerBytes"> = {
  readTimeout: Setting.DurationText.make("30 seconds"),
  answerBytes: 200_000,
};
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const checks = { subject: { _tag: "checks", repository: REPO, commit: COMMIT } } as const;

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
          ? { _tag: "answer", answer: { checks: [{ name: "lint", state: "Passed" }] } }
          : { _tag: "none", reason: "unavailable" },
      );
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
      expect(told).toEqual(
        over > 0 ? { _tag: "none", reason: "tooMany" } : { _tag: "answer", answer },
      );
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
        expect(told).toEqual({ _tag: "answer", answer: yield* local.answer(kind) });
        if (each === kind) expect(told, "a changed host, a changed answer").not.toEqual(before);
        before = told;
      }
      expect(host.reads.length, "one read each").toBe(1 + changes.length);
    }).pipe(Effect.scoped),
  check(10, 60),
);
