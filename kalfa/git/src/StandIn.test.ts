// F39: the stand-in gives a list reply one chunk per read (ticket 2950). A real pipe hands its reader each write in a read of its own, so a
// law that cuts stdout into chunks (F37) must see the reader take them one pull at a time, not the whole list in one pull. F39 draws
// `readTogether` too (ticket 2992), so the branch that makes each stream wait for the other keeps the same one-per-pull read. F40 pins
// that wait itself (ticket 3008): a together stream read alone gives nothing until the other is read.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Fiber, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { wideArb } from "./Credential.test-support.ts";
import { settle } from "./Settle.test-support.ts";
import { standIn } from "./StandIn.test-support.ts";

const utf8 = new TextEncoder();

/** A chunk of 0 to 16 bytes or of text with one- to four-byte characters, so both kinds and an empty one of each are drawn. */
const chunkArb: Arbitrary.Arbitrary<string | Uint8Array> = Arbitrary.all({
  bytes: Arbitrary.array(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
    {
      minLength: 0,
      maxLength: 16,
    },
  ),
  text: wideArb,
  isText: Arbitrary.schema(Schema.Boolean),
}).pipe(Arbitrary.map(({ bytes, text, isText }) => (isText ? text : Uint8Array.from(bytes))));

const listArb = Arbitrary.array(chunkArb, { minLength: 1, maxLength: 64 });

/** Each pull holds one chunk: a byte chunk is the very buffer given, a text chunk is its UTF-8; in order, none dropped. */
const expectOnePerPull = (
  pulls: ReadonlyArray<ReadonlyArray<Uint8Array>>,
  given: ReadonlyArray<string | Uint8Array>,
  which: string,
) => {
  expect(
    pulls.map((pull) => pull.length),
    `${which}: one chunk per pull`,
  ).toEqual(given.map(() => 1));

  for (const [at, chunk] of given.entries()) {
    const got = pulls[at]?.[0];

    if (chunk instanceof Uint8Array) {
      expect(got, `${which}, chunk ${at}: the buffer given`).toBe(chunk);
    } else {
      expect(Array.from(got ?? []), `${which}, chunk ${at}: the text's UTF-8`).toEqual(
        Array.from(utf8.encode(chunk)),
      );
    }
  }
};

// Plant (F39): today's `Stream.fromIterable(list)` with no `chunkSize`, so the whole list is one pull; `chunkSize: 2`, so chunks come in
// pairs; `Stream.filter` dropping empty chunks, so an empty chunk is lost; `Stream.rechunk(stream, 4096)` inside `withOther`, so a
// together reply comes in one pull.
it.effect.prop(
  "F39 the stand-in gives a list reply's stdout and stderr one chunk per read, with readTogether and without, read side by side: for any list of byte and text chunks, empty ones too, each pull holds one chunk, the given bytes themselves or the text's UTF-8, in order",
  { out: listArb, err: listArb, together: Arbitrary.schema(Schema.Boolean) },
  ({ out, err, together }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const stand = yield* standIn(() => ({
          code: 0,
          stdout: out,
          stderr: err,
          ...(together ? { readTogether: true } : {}),
        }));

        const handle = yield* Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
          spawner.spawn(ChildProcess.make("git", ["status"])),
        ).pipe(Effect.provide(stand.layer));

        // A together reply read one stream after the other never ends, so both are read side by side, in both cases.
        const [outPulls, errPulls] = yield* Effect.all(
          [
            Stream.runCollect(Stream.chunks(handle.stdout)),
            Stream.runCollect(Stream.chunks(handle.stderr)),
          ],
          { concurrency: 2 },
        );

        expectOnePerPull(outPulls, out, "stdout");
        expectOnePerPull(errPulls, err, "stderr");
      }),
    ),
  { arbitrary: { runs: 100, seed: 119120 } },
);

// Plant (F40): `withOther` gives its stream without `Deferred.await(other)`; one side waits and the other does not
// (`withOther(errOpened, errOpened, ...)` for stderr); `const together = false;`; `withOther` never completes `mine`;
// `withOther` gives `Stream.empty` after its wait.
it.effect.prop(
  "F40 a readTogether reply gives nothing on one stream until the other is being read: read alone, stdout or stderr does not end, and once the other is read too, both end, each with the chunks it was given, one per pull",
  { out: listArb, err: listArb },
  ({ out, err }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];

      for (const side of ["stdout", "stderr"] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const stand = yield* standIn(() => ({
              code: 0,
              stdout: out,
              stderr: err,
              readTogether: true,
            }));

            const handle = yield* Effect.flatMap(
              ChildProcessSpawner.ChildProcessSpawner,
              (spawner) => spawner.spawn(ChildProcess.make("git", ["status"])),
            ).pipe(Effect.provide(stand.layer));

            const [first, other] =
              side === "stdout" ? [handle.stdout, handle.stderr] : [handle.stderr, handle.stdout];

            const firstRead = yield* Effect.forkChild(Stream.runCollect(Stream.chunks(first)));
            yield* settle;
            expect(
              firstRead.pollUnsafe(),
              `${side} read alone: it waits for the other`,
            ).toBeUndefined();

            const otherRead = yield* Effect.forkChild(Stream.runCollect(Stream.chunks(other)));
            yield* settle;
            const ended =
              firstRead.pollUnsafe() !== undefined && otherRead.pollUnsafe() !== undefined;

            if (!ended) {
              yield* Fiber.interrupt(firstRead);
              yield* Fiber.interrupt(otherRead);
            }

            expect(ended, `${side} first: once the other is read, both end`).toBe(true);
            const firstPulls = yield* Fiber.join(firstRead);
            const otherPulls = yield* Fiber.join(otherRead);
            const [outPulls, errPulls] =
              side === "stdout" ? [firstPulls, otherPulls] : [otherPulls, firstPulls];
            expectOnePerPull(outPulls, out, `${side} first, stdout`);
            expectOnePerPull(errPulls, err, `${side} first, stderr`);
            reached.push(side);
          }),
        );
      }

      expect(reached, "both sides").toEqual(["stdout", "stderr"]);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);
