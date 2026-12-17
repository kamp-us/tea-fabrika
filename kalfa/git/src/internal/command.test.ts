// F33: how a command keeps the first bytes of a stream (ticket 2847). The fold keeps the chunks it is given, the last one as a `subarray` of
// it, and joins them once at the end, so no byte is copied on each chunk; past the cap every chunk is read and dropped.
// F36 and F37: how a command reads a list whose length the caller limits (ticket 2894). The fold keeps the chunks on the one list the read
// started with, so no list is copied on each chunk, and the read answers the list whole or the files limit at one entry over.
// F38: the lister stops reading stdout once the list is full (ticket 2913). Its stdout goes on after the list, so a read that does not stop
// pulls more, and a pull is what the law counts.
// F37 reads each cut chunk in a pull of its own, as the stand-in gives a list reply (ticket 2950), so a lister that reads only its first pull fails it.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Duration, Effect, PlatformError, Ref, Result, Schema, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { wideArb } from "../Credential.test-support.ts";
import { expectFailure, settings } from "../Repository.test-support.ts";
import * as Repository from "../Repository.ts";
import { standIn } from "../StandIn.test-support.ts";
import { joined } from "./bytes.ts";
import { firstBytes, type Firsts, full, gather, lister, type Read } from "./command.ts";

const int = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** Each chunk on a buffer of its own, as a stream gives them. */
const fresh = (drawn: ReadonlyArray<ReadonlyArray<number>>): ReadonlyArray<Uint8Array> =>
  drawn.map((bytes) => Uint8Array.from(bytes));

// Plant (F33): today's fold (`new Uint8Array(kept.length + added.length)`, then `set`), so a kept part is on a new buffer; keep the whole last chunk, so more than the cap
// is kept; stop one byte short of the cap.
it.prop(
  "F33 firstBytes keeps the chunks it is given: folded over any chunks, it keeps exactly their first min(total, cap) bytes, each kept part is the given chunk itself or a subarray of it at its start on the same buffer, in order, never a copy, and no part is kept for a chunk that comes after the cap is reached",
  {
    drawn: Arbitrary.array(Arbitrary.array(int(0, 255), { minLength: 0, maxLength: 300 }), {
      minLength: 1,
      maxLength: 40,
    }),
    pick: int(0, 1_000_000),
  },
  ({ drawn, pick }) => {
    const chunks = fresh(drawn);
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const all = joined(chunks);

    // (i) every class of cap: none, one, inside the bytes, at their end, and past it.
    const caps = [0, 1, pick % (total + 1), total, total + 1, total + 300];

    for (const cap of caps) {
      const start: Firsts = { chunks: [], size: 0 };
      const kept = chunks.reduce(firstBytes(cap), start);
      const wanted = Math.min(total, cap);

      expect(Array.from(joined(kept.chunks)), `cap ${cap}: the first bytes, exactly`).toEqual(
        Array.from(all.subarray(0, wanted)),
      );
      expect(kept.size, `cap ${cap}: the size counts the bytes kept`).toBe(wanted);

      // Each kept part is a given chunk, in order, at its start, on its buffer.
      let from = 0;

      for (const [at, part] of kept.chunks.entries()) {
        const given = chunks.slice(from).findIndex((chunk) => chunk.buffer === part.buffer);
        expect(
          given,
          `cap ${cap}, part ${at}: the part is on a given chunk's buffer`,
        ).toBeGreaterThan(-1);
        const chunk = chunks[from + given];
        expect(
          part.byteOffset,
          `cap ${cap}, part ${at}: the part starts where its chunk starts`,
        ).toBe(chunk?.byteOffset);
        expect(
          part.length <= (chunk?.length ?? 0),
          `cap ${cap}, part ${at}: the part is within its chunk`,
        ).toBe(true);
        from += given + 1;
      }

      // The chunks the cap is reached by, none for a cap of 0: a chunk after them gives no part.
      let seen = 0;
      const needed = chunks.findIndex((chunk) => {
        seen += chunk.length;

        return seen >= cap;
      });
      const reachedBy = cap === 0 ? 0 : needed === -1 ? chunks.length : needed + 1;
      expect(kept.chunks.length <= reachedBy, `cap ${cap}: no part for a chunk past the cap`).toBe(
        true,
      );
    }
  },
  { arbitrary: { runs: 200, seed: 119120 } },
);

/** How many NUL bytes the chunks hold, counted byte by byte. */
const nulsOf = (chunks: ReadonlyArray<Uint8Array>): number =>
  chunks.reduce(
    (sum, chunk) => sum + chunk.reduce((count, byte) => count + (byte === 0 ? 1 : 0), 0),
    0,
  );

// Plant (F36): today's step (`[...so.chunks, chunk]`), so each step makes a new list; push `chunk.slice()`, so an item is a copy; count a chunk with any NUL as one;
// `full` with `>`, so it is false at exactly one entry over.
it.prop(
  "F36 gather keeps the list it started with: folded over any chunks from a fresh Read, after every step its list is the very list it started with, whose items are the given chunks themselves, in order; nuls is the NUL bytes in them; full(entries) is true exactly when nuls >= 2 * (entries + 1)",
  {
    drawn: Arbitrary.array(
      Arbitrary.array(Arbitrary.schema(Schema.Literals([0x00, 0x41, 0xff])), {
        minLength: 0,
        maxLength: 40,
      }),
      { minLength: 1, maxLength: 60 },
    ),
    pick: int(0, 100),
  },
  ({ drawn, pick }) => {
    const chunks = fresh(drawn);
    const start: Read = { chunks: [], nuls: 0 };
    const list = start.chunks;
    let so = start;

    for (const [at, chunk] of chunks.entries()) {
      so = gather(so, chunk);
      const given = chunks.slice(0, at + 1);
      const nuls = nulsOf(given);

      expect(
        so.chunks === list,
        `after chunk ${at}: the list is the one the read started with`,
      ).toBe(true);
      expect(so.nuls, `after chunk ${at}: the NULs in the chunks so far`).toBe(nuls);

      // (d) every class of cap: none, the whole entries read, one less, one more, and a drawn one.
      const whole = Math.floor(nuls / 2);

      for (const entries of [0, whole, Math.max(0, whole - 1), whole + 1, pick]) {
        expect(
          full(entries)(so),
          `after chunk ${at}, ${entries} entries: full at one entry over`,
        ).toBe(nuls >= 2 * (entries + 1));
      }
    }

    expect(so.chunks.length, "one item for each chunk").toBe(chunks.length);

    for (const [at, chunk] of chunks.entries()) {
      expect(so.chunks[at] === chunk, `item ${at}: the given chunk itself`).toBe(true);
    }
  },
  { arbitrary: { runs: 200, seed: 119120 } },
);

// What `diff-tree -r -z` prints before a path: two modes, two ids and a status.
const META = `:100644 100644 ${"1".repeat(40)} ${"2".repeat(40)} M`;

const utf8 = new TextEncoder();

/** The bytes cut at each of `places`, taken as byte places, so a chunk can end inside a character or next to a NUL; two places at one byte give an empty chunk. */
const cutAt = (bytes: Uint8Array, places: ReadonlyArray<number>): ReadonlyArray<Uint8Array> => {
  const cuts = places.map((place) => place % (bytes.length + 1)).toSorted((a, b) => a - b);

  return [...cuts, bytes.length].map((cut, at) => bytes.subarray(at === 0 ? 0 : cuts[at - 1], cut));
};

// Plant (F37): stop at `2 * entries` NULs, so a list of exactly the cap answers TooMany; keep only the last chunk, so stdout is short; check TooMany with a rule of its own,
// `nuls > 2 * entries + 2`, so a list one entry over answers a list; read only the first pull (`Stream.chunks`, `Stream.runHead`, fold `gather` over it).
// Today's lister answers this law too: only its copying is wrong, which F36 holds.
it.effect.prop(
  "F37 lister on the stand-in, with stdout as byte chunks cut anywhere, each chunk in its own read: for n entries and a cap c it answers TooMany { limit: files, most: c } when n > c, and otherwise the exit code, stderr, and stdout equal to all the bytes, joined",
  {
    paths: Arbitrary.array(wideArb, { minLength: 0, maxLength: 40 }),
    places: Arbitrary.array(int(0, 1_000_000), { minLength: 1, maxLength: 63 }),
    pick: int(0, 50),
    code: int(0, 255),
  },
  ({ paths, places, pick, code }) =>
    Effect.gen(function* () {
      const bytes = utf8.encode(paths.map((path) => `${META}\0${path}\0`).join(""));
      const chunks = cutAt(bytes, places);
      const n = paths.length;
      const stand = yield* standIn(() => ({
        code,
        stdout: chunks,
        stderr: ["warning: ", "a note"],
      }));

      // (d) every class of cap: none, the entries there are, one less, one more, and a drawn one.
      for (const cap of [0, n, Math.max(0, n - 1), n + 1, pick]) {
        const answer = yield* Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

          return yield* Effect.result(
            lister(
              spawner,
              "/repo",
              {},
              settings(),
              Duration.seconds(5),
            )(["diff-tree", "-r", "-z"], cap),
          );
        }).pipe(Effect.provide(stand.layer));

        if (n > cap) {
          expect(Result.isFailure(answer), `${n} entries, cap ${cap}: the files limit`).toBe(true);

          if (Result.isFailure(answer)) {
            expectFailure(
              answer.failure,
              Repository.TooMany,
              { limit: "files", most: cap },
              `${n} entries, cap ${cap}: TooMany at the cap`,
            );
          }
        } else {
          expect(Result.isSuccess(answer), `${n} entries, cap ${cap}: the list`).toBe(true);

          if (Result.isSuccess(answer)) {
            expect(answer.success.code, `${n} entries, cap ${cap}: the exit code`).toBe(code);
            expect(answer.success.stderr, `${n} entries, cap ${cap}: stderr`).toBe(
              "warning: a note",
            );
            expect(
              Array.from(answer.success.stdout),
              `${n} entries, cap ${cap}: every byte, joined`,
            ).toEqual(Array.from(bytes));
          }
        }
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// One more whole entry, as each pull past the list gives it.
const MORE = utf8.encode(`${META}\0more\0`);

// How many pulls past the list the stdout gives before it fails: far more than any cap here needs (a cap is at most 51).
const TAIL = 100;

/** A stdout that does not end of its own: pull i gives list[i], each pull past the list gives MORE, and pull list.length + TAIL fails. Every pull is counted. */
const endless = (
  list: ReadonlyArray<Uint8Array>,
  pulls: Ref.Ref<number>,
): Stream.Stream<Uint8Array, PlatformError.PlatformError> =>
  Stream.fromEffectRepeat(
    Effect.flatMap(
      Ref.getAndUpdate(pulls, (n) => n + 1),
      (at) =>
        at < list.length + TAIL
          ? Effect.succeed(list[at] ?? MORE)
          : Effect.fail(
              PlatformError.badArgument({
                module: "ChildProcess",
                method: "stdout",
                description: "read past the stop",
              }),
            ),
    ),
  );

/** How many pulls it takes to hold cap + 1 entries: the least k whose first k chunks hold 2 * (cap + 1) NULs. */
const stopAt = (list: ReadonlyArray<Uint8Array>, cap: number): number => {
  const wanted = 2 * (cap + 1);
  let nuls = 0;

  for (const [at, chunk] of list.entries()) {
    nuls += nulsOf([chunk]);

    if (nuls >= wanted) {
      return at + 1;
    }
  }

  // Each pull past the list adds two NULs.
  return list.length + Math.ceil((wanted - nuls) / 2);
};

/** The given spawner, with each child's stdout swapped for `endless` and its exit code noted when asked. */
const endlessSpawner = (
  inner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  list: ReadonlyArray<Uint8Array>,
  pulls: Ref.Ref<number>,
  asked: Ref.Ref<boolean>,
): ChildProcessSpawner.ChildProcessSpawner["Service"] =>
  ChildProcessSpawner.make((command) =>
    Effect.map(inner.spawn(command), (handle) =>
      ChildProcessSpawner.makeHandle({
        ...handle,
        stdout: endless(list, pulls),
        exitCode: Effect.andThen(Ref.set(asked, true), handle.exitCode),
        exitStatus: Effect.andThen(Ref.set(asked, true), handle.exitStatus),
      }),
    ),
  );

// Plant (F38): `firstEntries`'s rule `() => true`, so the read goes on to the tail's failure; the rule `!full(entries + 1)`, so it stops one entry late;
// `Sink.reduce` with no stop; ask `handle.exitCode` before the `full` check.
it.effect.prop(
  "F38 lister stops reading once the list is full: given a stdout that goes on after the list (one more entry each pull, then a failure), for any cap c it answers TooMany { limit: files, most: c } after exactly the pulls that hold c + 1 entries, pulls no more, and never asks the exit code",
  {
    paths: Arbitrary.array(wideArb, { minLength: 0, maxLength: 40 }),
    places: Arbitrary.array(int(0, 1_000_000), { minLength: 1, maxLength: 63 }),
    pick: int(0, 50),
  },
  ({ paths, places, pick }) =>
    Effect.gen(function* () {
      const list = cutAt(utf8.encode(paths.map((path) => `${META}\0${path}\0`).join("")), places);
      const n = paths.length;
      const stand = yield* standIn(() => ({ code: 0, stderr: ["warning: ", "a note"] }));

      // (d) every class of cap: none, one less than the list, the list, one more, and a drawn one.
      for (const cap of [0, Math.max(0, n - 1), n, n + 1, pick]) {
        const pulls = yield* Ref.make(0);
        const asked = yield* Ref.make(false);

        const answer = yield* Effect.gen(function* () {
          const spawner = endlessSpawner(
            yield* ChildProcessSpawner.ChildProcessSpawner,
            list,
            pulls,
            asked,
          );

          return yield* Effect.result(
            lister(
              spawner,
              "/repo",
              {},
              settings(),
              Duration.seconds(5),
            )(["diff-tree", "-r", "-z"], cap),
          );
        }).pipe(Effect.provide(stand.layer));

        expect(Result.isFailure(answer), `${n} entries, cap ${cap}: the files limit`).toBe(true);

        if (Result.isFailure(answer)) {
          expectFailure(
            answer.failure,
            Repository.TooMany,
            { limit: "files", most: cap },
            `${n} entries, cap ${cap}: TooMany at the cap`,
          );
        }

        expect(yield* Ref.get(pulls), `${n} entries, cap ${cap}: pulls exactly to the stop`).toBe(
          stopAt(list, cap),
        );
        expect(yield* Ref.get(asked), `${n} entries, cap ${cap}: no exit code asked`).toBe(false);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
