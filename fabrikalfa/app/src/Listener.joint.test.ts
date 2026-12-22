// JR6 and JR7: how the host answers a joint read, over a host in memory: the message with each watch's end, how large it gets and how long it
// waits. Who may be answered together is LJ15, LJ18 and LJ19, and the message on a real project host is LJ9, LJ14, LJ16 and LJ17, in
// Listener.integration.test.ts.
import { beforeAll, expect, it, vi } from "@effect/vitest";
import { Check, CodeHost, Errors } from "@kalfa/codehost";
import { Setting } from "@kalfa/config";
import * as listener from "@kalfa/fabrika/listener";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Duration, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { canonical, LARGEST, pick, REPO, SEED, sha256 } from "./Listener.test-support.ts";
import { jointBytes, jointMessage, jointRead, type Values } from "./Listener.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});

const WAIT = 5000;
const values: Pick<Values, "readTimeout" | "readWait" | "answerBytes"> = {
  readTimeout: Setting.DurationText.make("30 seconds"),
  readWait: Setting.DurationText.make("5 seconds"),
  answerBytes: LARGEST,
};
const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

type Asked = typeof listener.readAll.input.Type;
const commitOf = (n: number) => n.toString(16).padStart(40, "0");
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** An answer of one check, as codehost gives it, whose name is made of this letter, `size` bytes of JSON. */
const answerOf = (size: number, letter = "x") => {
  const of = (name: string) => ({ checks: [{ name, state: "Passed" as const }] });
  const each = bytes(letter) - 2;
  const room = Math.max(1, size - bytes(of("")));
  const letters = Math.floor(room / each);
  return of(letter.repeat(letters) + "x".repeat(room - letters * each));
};
const setOf = ({ checks }: ReturnType<typeof answerOf>) =>
  Check.CheckSet.from(
    checks.map(({ name, state }) => new Check.Check({ name: Check.CheckName.make(name), state })),
  );
const hashOf = (answer: Schema.Json) => sha256(canonical(answer));

/** A host that reads the nth commit as `read` says. */
const hostOf = (read: (n: number) => Effect.Effect<unknown, Errors.ReadError>) =>
  CodeHost.CodeHost.of({
    // The laws ask only for checks; the service's type cannot say so.
    get: (({ attributes }: { readonly attributes: Readonly<Record<string, string>> }) => {
      const commit = Object.values(attributes).find((each) => /^[0-9a-f]{40}$/.test(each))!;
      return read(Number.parseInt(commit, 16));
    }) as unknown as CodeHost.CodeHost["Service"]["get"],
    watch: () => {
      throw new Error("no law watches");
    },
  });

/** A joint read of these watches, the nth one of the nth commit, under a token of its own, with the step and the asker at their longest. */
const askedOf = (watches: ReadonlyArray<{ readonly watch: string; readonly hash?: string }>) =>
  // SAFETY: a token is its tool's name and an id, and an id is any text of the right length.
  ({
    step: "s".repeat(255),
    asker: -2_147_483_648,
    watches: watches.map(({ watch, hash }, n) => ({
      watch,
      request: { subject: { _tag: "checks", repository: REPO, commit: commitOf(n) } },
      ...(hash === undefined ? {} : { hash }),
    })),
    token: { tool: "listener.readAll", id: "00000000-0000-4000-8000-000000000000" },
  }) as unknown as Asked;

/** What the provider offers for a joint read whose watches are all of one asker, in at most `limit` bytes. */
const replying = (asked: Asked, host: CodeHost.CodeHost["Service"], limit = jointBytes) =>
  jointRead(asked.watches, values).pipe(
    Effect.map((told) => jointMessage(asked, told, limit)),
    Effect.provideService(CodeHost.CodeHost, host),
  );

/** The message a joint read is answered with: the listener's own words for how each read ended. */
interface Message {
  readonly _tag: "@reads";
  readonly data: {
    readonly _tag: "tool_answer";
    readonly token: Asked["token"];
    readonly result: { readonly _tag: "success"; readonly value: listener.Ends };
  };
}
const read = (message: Schema.Json) => {
  // SAFETY: the tags are checked here, and each law holds the lists to what it asked.
  const { data, _tag } = message as unknown as Message;
  expect([_tag, data._tag, data.result._tag]).toEqual(["@reads", "tool_answer", "success"]);
  return { ends: data.result.value, token: data.token };
};
/** Every watch the message names, in whichever list. */
const namesIn = ({ same, changed, failed, rest }: listener.Ends) => [
  ...same,
  ...changed.map(({ watch }) => watch),
  ...failed.map(({ watch }) => watch),
  ...rest,
];
/** The same message with this watch's answer in it, where it said to read it alone. */
const moved = (message: Schema.Json, watch: string, answer: Schema.Json) => {
  const { data, _tag } = message as unknown as Message;
  const { changed, rest, ...ends } = data.result.value;
  const value = {
    ...ends,
    changed: [...changed, { watch, answer, hash: hashOf(answer) }],
    rest: rest.filter((each) => each !== watch),
  };
  return { _tag, data: { ...data, result: { ...data.result, value } } };
};
const byWatch = (a: { readonly watch: string }, b: { readonly watch: string }) =>
  a.watch < b.watch ? -1 : 1;

// JR6. Plants: count only the answers, or count characters, and the whole message is over its limit; or never give the short form, and a small
// limit is passed by the ids alone.
it.effect.prop(
  "JR6 property: the whole message, wrapper, ids and hashes counted, is at most the limit it is given, down to 1,000, in UTF-8 bytes of its JSON; each watch asked is in exactly one list: `same` when its answer has the hash it was asked with, `changed` with its whole answer and hash, `failed` when it is too large alone, and `rest` only when even the smallest answer there would not have fitted; and only when the message has no room for the watches' ids does it give a number for each in their place, and say that each is to be read alone",
  {
    watches: Arbitrary.array(
      Arbitrary.all({
        size: pick(["small", "part", "part", "near", "whole", "largest", "over"] as const),
        by: between(-40, 40),
        id: pick([2, 36, 255, 255]),
        same: pick([true, false, false, false]),
        letter: pick(["x", "é", "设", "\u{1F600}", '"'] as const),
      }),
      { minLength: 2, maxLength: 30 },
    ),
    share: pick([2, 5, 12, 25]),
    limit: pick([jointBytes, jointBytes, 30_000, 12_000, 8_500, 5_000, 2_000, 1_000]),
  },
  ({ watches, share, limit }) =>
    Effect.gen(function* () {
      const all = watches.map(({ size, by, id, same, letter }, n) => {
        const wanted = {
          small: 200 + by,
          part: Math.max(100, Math.floor(limit / share) + by),
          near: Math.max(100, limit - 1000 + 25 * by),
          whole: limit + by,
          largest: LARGEST,
          over: LARGEST + 1,
        }[size];
        const answer = answerOf(wanted, letter);
        return {
          watch: String(n).padStart(id, "w"),
          answer,
          hash: hashOf(answer),
          bytes: bytes(answer),
          same,
          other: n % 2 === 0,
        };
      });
      const asked = askedOf(
        all.map(({ watch, same, other, hash }) => ({
          watch,
          ...(same ? { hash } : other ? { hash: "0".repeat(64) } : {}),
        })),
      );
      const message = yield* replying(
        asked,
        hostOf((n) => Effect.sync(() => setOf(all[n]!.answer))),
        limit,
      );
      expect(bytes(message), "the whole message").toBeLessThanOrEqual(limit);
      const large = all.filter((each) => each.bytes > LARGEST);
      const unchanged = all.filter((each) => each.same && !large.includes(each));
      const failed = large.map(({ watch }) => ({ watch, reason: "tooMany" }));
      const none = {
        step: asked.step,
        same: unchanged.map(({ watch }) => watch),
        changed: [],
        failed,
        rest: all
          .filter((each) => !unchanged.includes(each) && !large.includes(each))
          .map(({ watch }) => watch),
      };
      const answerWith = (result: Schema.Json) => ({
        _tag: "@reads",
        data: { _tag: "tool_answer", token: asked.token, result },
      });
      if (bytes(answerWith({ _tag: "success", value: none })) > limit) {
        expect(message, "the short form").toEqual(
          answerWith({
            _tag: "failure",
            error: { step: asked.step, watches: all.map(({ watch }) => listener.numberOf(watch)) },
          }),
        );
        return;
      }
      const { ends, token } = read(message);
      expect(token, "under the read's own token").toEqual(asked.token);
      expect(ends.step).toBe(asked.step);
      expect(namesIn(ends).toSorted(), "each watch once").toEqual(
        all.map(({ watch }) => watch).toSorted(),
      );
      const of = (watch: string) => all.find((each) => each.watch === watch)!;
      expect(ends.failed.toSorted(byWatch)).toEqual(failed.toSorted(byWatch));
      expect(ends.same.toSorted(), "the ones whose hash is the saved one").toEqual(
        none.same.toSorted(),
      );
      for (const { watch, answer, hash } of ends.changed) {
        expect(answer, "the whole answer").toEqual(of(watch).answer);
        expect(hash).toBe(of(watch).hash);
      }
      const [smallest] = ends.rest.map(of).toSorted((a, b) => a.bytes - b.bytes);
      if (smallest !== undefined)
        expect(
          bytes(moved(message, smallest.watch, smallest.answer)),
          "the smallest answer left out would not have fitted",
        ).toBeGreaterThan(limit);
    }),
  check(40, 250),
);

// JR6. Plant: name the watches in the short form by their ids or their SHA-256, and it is over the limit.
it.effect(
  "JR6 vector: with 30 watches, a step and ids at their longest and each number as long as one gets, the short form is under 1,000 bytes",
  () =>
    Effect.gen(function* () {
      const long: Array<string> = [];
      for (let n = 0; long.length < 30; n += 1) {
        const watch = String(n).padStart(255, "w");
        if (String(listener.numberOf(watch)).length === 11) long.push(watch);
      }
      const asked = askedOf(long.map((watch) => ({ watch })));
      const slow = hostOf(() => Effect.succeed(setOf(answerOf(100))));
      const message = yield* replying(asked, slow, 1_000);
      expect(message).toMatchObject({
        data: { result: { error: { watches: long.map(listener.numberOf) } } },
      });
      expect(bytes(message)).toBe(802);
    }),
);

// JR6. Plant: compare with `<`, and a message of exactly the limit leaves an answer out.
it.effect(
  "JR6 vector: two changed answers that bring the message to exactly the joint limit are both in it; with one byte more the larger one is read alone",
  () =>
    Effect.gen(function* () {
      const asked = askedOf([{ watch: "a" }, { watch: "b" }]);
      const told = (size: number) =>
        replying(
          asked,
          hostOf((n) => Effect.sync(() => setOf(answerOf(n === 0 ? 1000 : size)))),
        );
      const size = 2000 + jointBytes - bytes(yield* told(2000));
      const exact = yield* told(size);
      expect(bytes(exact), "exactly the limit").toBe(jointBytes);
      expect(read(exact).ends.changed.map(({ watch }) => watch)).toEqual(["a", "b"]);
      const { ends } = read(yield* told(size + 1));
      expect([ends.changed.map(({ watch }) => watch), ends.rest]).toEqual([["a"], ["b"]]);
    }),
);

const settled = Effect.repeat(Effect.yieldNow, { times: 30 });
/** The hashes the platform is working out now, beside the test clock. */
const hashing = new Set<Promise<unknown>>();
beforeAll(() => {
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const spy = vi.spyOn(crypto.subtle, "digest").mockImplementation((...given) => {
    const hash = digest(...given);
    hashing.add(hash);
    void hash.finally(() => hashing.delete(hash));
    return hash;
  });
  return () => spy.mockRestore();
});
/** Waits for the hashes themselves, however long the platform takes, and for what each lets go on, which may be one more hash. */
const hashed = Effect.gen(function* () {
  yield* settled;
  while (hashing.size > 0) {
    yield* Effect.promise(() => Promise.allSettled(hashing));
    yield* settled;
  }
});

// JR7. Plants: wait for every read, and one that hangs holds the others; or time the read itself and not the wait for it, and one that cannot be
// interrupted holds them.
it.effect.prop(
  "JR7 property: the reads are asked at once, and the message is there when the last of them has ended or at `listener.read-wait`, whichever is first, though a read hangs and cannot be interrupted; only the reads that have not ended by then are in `rest`, each failed or broken one is in `failed` by its own reason, and a read past the wait is interrupted if it can be",
  {
    reads: Arbitrary.array(
      Arbitrary.all({
        how: pick(["ends", "ends", "fails", "dies", "hangs", "late"] as const),
        after: between(0, WAIT - 1),
        interruptible: Arbitrary.schema(Schema.Boolean),
      }),
      { minLength: 2, maxLength: 8 },
    ),
  },
  ({ reads }) =>
    Effect.gen(function* () {
      const answer = setOf(answerOf(100));
      const interrupted = new Set<number>();
      const begun = new Set<number>();
      const host = hostOf((n) => {
        const { how, after, interruptible } = reads[n]!;
        const wait = Effect.sleep(Duration.millis(how === "late" ? WAIT + 1 + after : after));
        const ways: Readonly<Record<typeof how, Effect.Effect<unknown, Errors.ReadError>>> = {
          hangs: Effect.never,
          ends: Effect.as(wait, answer),
          late: Effect.as(wait, answer),
          fails: Effect.andThen(wait, Effect.fail(new Errors.HostUnavailable({}))),
          dies: Effect.andThen(wait, Effect.die(new Error("the host broke"))),
        };
        const noted = Effect.sync(() => void begun.add(n)).pipe(
          Effect.andThen(ways[how]),
          Effect.onInterrupt(() => Effect.sync(() => void interrupted.add(n))),
        );
        return interruptible ? noted : Effect.uninterruptible(noted);
      });
      const asked = askedOf(reads.map((_, n) => ({ watch: "w" + n })));
      const fiber = yield* Effect.forkDetach(replying(asked, host));
      yield* settled;
      expect(begun.size, "every read is asked at once").toBe(reads.length);
      const open = reads.some(({ how }) => how === "hangs" || how === "late");
      const last = open ? WAIT : Math.max(...reads.map(({ after }) => after));
      if (last > 0) {
        yield* TestClock.adjust(Duration.millis(last - 1));
        yield* hashed;
        expect(fiber.pollUnsafe(), "not before its time").toBeUndefined();
        expect([...interrupted], "nor is a read interrupted").toEqual([]);
        yield* TestClock.adjust(Duration.millis(1));
      }
      yield* hashed;
      const exit = fiber.pollUnsafe();
      expect(exit, "there at its time").toMatchObject({ _tag: "Success" });
      if (exit?._tag !== "Success") return;
      const { ends } = read(exit.value);
      const of = (...ways: ReadonlyArray<(typeof reads)[number]["how"]>) =>
        reads.flatMap(({ how }, n) => (ways.includes(how) ? ["w" + n] : []));
      expect(ends.rest.toSorted(), "only the reads that have not ended").toEqual(
        of("hangs", "late"),
      );
      expect(ends.changed.map(({ watch }) => watch).toSorted()).toEqual(of("ends"));
      expect(Object.fromEntries(ends.failed.map(({ watch, reason }) => [watch, reason]))).toEqual(
        Object.fromEntries([
          ...of("fails").map((watch) => [watch, "unavailable"]),
          ...of("dies").map((watch) => [watch, "unreadable"]),
        ]),
      );
      expect(
        [...interrupted].toSorted((a, b) => a - b),
        "what can be interrupted then is",
      ).toEqual(
        reads.flatMap(({ how, interruptible }, n) =>
          interruptible && (how === "hangs" || how === "late") ? [n] : [],
        ),
      );
    }),
  check(25, 150),
);
