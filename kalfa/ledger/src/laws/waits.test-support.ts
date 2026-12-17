// The wait laws (W1 to W5), through the RemoteLedger alone.
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Cause, Deferred, Effect, Exit, Fiber, Inspectable, Scheduler } from "effect";

import { draw } from "../Draw.test-support.ts";
import {
  BAD_AFTERS,
  countBytes,
  defectText,
  answered,
  refusedStreams,
  said,
  answerKind,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import {
  ELSEWHERE,
  ended,
  entryFor,
  historyMoves,
  inPlay,
  letOthersRun,
  NEAR,
  playMoves,
  put,
  type Remote,
  revisionsAfter,
  streamOf,
  unkept,
  UNWRITTEN,
  WAIT_LIMIT,
  waitAndRead,
  WAITED,
  waitRaw,
  waitTexture,
} from "../Wait.test-support.ts";
import {
  type RemoteSubject,
  type SuiteOptions,
  onFreshRemote,
  upTo,
} from "./common.test-support.ts";

/** One wait a law opened: what it waits for, and its fiber. */
interface Opened<A> {
  readonly id: string;
  readonly stream: string;
  readonly after: number;
  readonly fiber: Fiber.Fiber<A, unknown>;
}

/** A stream name past the types whose every look throws: a ledger that hashes it before the name check dies on it. */
const everyLookThrows: unknown = new Proxy(
  {},
  {
    get: () => {
      throw new Error("a look at the stream name");
    },
    has: () => {
      throw new Error("a look at the stream name");
    },
    ownKeys: () => {
      throw new Error("a look at the stream name");
    },
    getPrototypeOf: () => {
      throw new Error("a look at the stream name");
    },
  },
);

/** A wait as a law names it: what it waits for. */
interface Asked {
  readonly id: string;
  readonly stream: string;
  readonly after: number;
}

/** Opens each wait in its own fiber, each with its own read right after its answer. */
const openWaits = (ledger: Remote, asked: ReadonlyArray<Asked>) =>
  Effect.forEach(asked, (each) =>
    Effect.forkChild(waitAndRead(ledger, each.stream, each.after)).pipe(
      Effect.map((fiber) => ({ ...each, fiber })),
    ),
  );

/** What a wait whose answer a law checks must say: a revision past its `after` and at most its stream's head now, which its own read held. */
const answeredRight = (
  each: Asked,
  answer: { readonly revision: number; readonly read: ReadonlyArray<number> },
  head: number,
  label: string,
): void => {
  expect(
    answer.revision > each.after && answer.revision <= head,
    `${label}: ${each.id} answered ${answer.revision}, past ${each.after} and at most ${head}`,
  ).toBe(true);
  expect(
    answer.read,
    `${label}: ${each.id}: its own read right after the answer holds it`,
  ).toContain(answer.revision);
};

/** Lets the other fibers run, then holds that every wait `still` picks has not answered. */
const stillOpen = <A>(
  opened: ReadonlyArray<Opened<A>>,
  label: string,
  still: (each: Opened<A>) => boolean = () => true,
) =>
  Effect.gen(function* () {
    yield* letOthersRun;

    for (const each of opened.filter(still)) {
      expect(ended(each.fiber), `${label}: ${each.id} has not answered`).toBe("running");
    }
  });

export const waits = <E>(name: string, subject: RemoteSubject<E>, options: SuiteOptions): void => {
  const run = draw(options.runs, options.timeout);
  const fresh = onFreshRemote(subject);

  describe(`${name}: the wait laws of a Ledger`, () => {
    // Plant: skip the state now and wait only for the next change, so a wait on a stream already past never answers (a): the law's timeout fires.
    it.effect.prop(
      "W1 a wait answers at once when the stream is already past after: with no append after it, each wait answers a revision past after and at most the head, which its own read holds",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);

            for (const stream of inPlay(texture)) {
              const head = heads.of(stream);
              const afters = new Set(
                [0, Math.floor(head / 2), head - 1].filter((after) => after >= 0 && after < head),
              );

              for (const after of afters) {
                const answer = yield* waitAndRead(ledger, stream, after);

                answeredRight(
                  { id: `a wait on ${stream} after ${after}`, stream, after },
                  answer,
                  head,
                  "(a)",
                );
              }
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: answer on the first append to the stream, whatever its revision (b); wake on any append and answer the stream's head (c); match the waited
    // stream with startsWith (c); answer the head plus 1 when an append to the stream is refused (d).
    it.effect.prop(
      "W2 a wait answers once the stream grows past after: a wait at or past the head answers only after the append that takes the head past after, with a revision past after and at most the head, which its own read holds; appends to other streams, and appends to the waited stream that keep nothing, never answer it",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
            const head = heads.of(WAITED);

            const opened = yield* openWaits(ledger, [
              { id: "(b) a wait at the head", stream: WAITED, after: head },
              {
                id: `(b) a wait ${texture.beyond} past the head`,
                stream: WAITED,
                after: head + texture.beyond,
              },
              { id: "(b) a wait at 0 on an empty stream", stream: UNWRITTEN, after: 0 },
            ]);

            yield* stillOpen(opened, "opened");

            // (c) The names near the waited one, each with the id and the body the waited stream takes next.
            for (const near of NEAR) {
              yield* put(ledger, near, "g1", entryFor("g1", texture.leaf));
              heads.kept(near);
              yield* stillOpen(opened, `(c) an append to ${near}`);
            }

            // (d) Appends to the waited stream that keep nothing.
            for (const call of unkept(head, texture.leaf, said, (id, entry) =>
              countBytes(WAITED, id, entry.type, entry.body, {}),
            )) {
              expect(
                answered(yield* Effect.exit(call.send(ledger))),
                `(d) ${call.id}: its answer`,
              ).toBe(call.answer);
              yield* stillOpen(opened, `(d) ${call.id}`);
            }

            // (b) The waited stream grows one entry at a time: a wait answers only once its stream is past its after.
            for (let at = 1; heads.of(WAITED) <= head + texture.beyond; at += 1) {
              yield* put(ledger, WAITED, `g${at}`, entryFor(`g${at}`, texture.leaf));
              heads.kept(WAITED);
              yield* stillOpen(
                opened,
                `(b) the waited stream at ${heads.of(WAITED)}`,
                (each) => each.stream === WAITED && each.after >= heads.of(WAITED),
              );
            }

            yield* put(ledger, UNWRITTEN, "g-empty", entryFor("g-empty", texture.leaf));
            heads.kept(UNWRITTEN);

            for (const each of opened) {
              answeredRight(each, yield* Fiber.join(each.fiber), heads.of(each.stream), "(b)");
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: keep one waiter per stream, the last replacing the one before, so an earlier wait never answers (e): the law's timeout fires.
    it.effect.prop(
      "W3 many waits: every wait open at once, on one stream with different afters and on several streams, answers only once its own stream is past its own after, with a revision at most the head, which its own read holds, and every one answers once it is",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);

            // The first two wait on the waited stream with different afters; the rest on drawn streams.
            const asked = texture.wanted.map((drawn, at): Asked => {
              const stream = at < 2 ? WAITED : streamOf(texture, drawn);
              const room = heads.of(stream) + 4;
              const after = Arr.getUnsafe(texture.afters, at % texture.afters.length) % room;

              return {
                id: `wait ${at} on ${stream}`,
                stream,
                after: at === 1 ? (after + 1) % room : after,
              };
            });

            const opened = yield* openWaits(ledger, asked);

            /** Every wait that answered so far answered only once its stream passed its after, and right. */
            const look = (label: string) =>
              Effect.gen(function* () {
                yield* letOthersRun;

                for (const each of opened) {
                  const exit = each.fiber.pollUnsafe();

                  if (exit !== undefined) {
                    expect(
                      heads.of(each.stream) > each.after,
                      `${label}: ${each.id} after ${each.after} answered only once past`,
                    ).toBe(true);
                    expect(Exit.isSuccess(exit), `${label}: ${each.id} answered`).toBe(true);

                    if (Exit.isSuccess(exit)) {
                      answeredRight(each, exit.value, heads.of(each.stream), label);
                    }
                  }
                }
              });

            yield* look("opened");

            for (const [at, drawn] of texture.later.entries()) {
              const stream = streamOf(texture, drawn);

              yield* put(ledger, stream, `l${at}`, entryFor(`l${at}`, texture.leaf));
              heads.kept(stream);
              yield* look(`append ${at} to ${stream}`);
            }

            // Every stream grows past every after, so every wait must answer.
            for (const each of opened) {
              while (heads.of(each.stream) <= each.after) {
                const id = `f${heads.log}`;

                yield* put(ledger, each.stream, id, entryFor(id, texture.leaf));
                heads.kept(each.stream);
                yield* look(`filling ${each.stream}`);
              }
            }

            for (const each of opened) {
              answeredRight(
                each,
                yield* Fiber.join(each.fiber),
                heads.of(each.stream),
                "(e) at the end",
              );
            }
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: drop the yieldNow, so a woken wait's own code runs inside the append (f); make the append await each wait it woke, so it hangs on a wait that
    // never ends (f): the law's timeout fires.
    it.effect.prop(
      "W4 no reader's code is part of an append: with waits whose code after the answer leaves a mark and then never ends, and waits interrupted while open, every append answers before any wait it woke has left its mark, every woken wait leaves it afterwards, the log keeps counting, and a wait opened beside them still answers",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
            const head = heads.of(WAITED);
            const beside = Arr.getUnsafe(ELSEWHERE, 0);
            const marks: Array<string> = [];

            // (f) Waits woken by the first, second or third append, whose code then leaves a mark and never ends.
            const marking = yield* Effect.forEach(texture.afters, (drawn, at) =>
              Effect.gen(function* () {
                const after = head + (drawn % 3);
                const id = `wait ${at} after ${after}`;
                const marked = yield* Deferred.make<void>();

                const fiber = yield* Effect.forkChild(
                  Effect.gen(function* () {
                    yield* waitRaw(ledger, WAITED, after);
                    marks.push(id);
                    yield* Deferred.succeed(marked, undefined);

                    return yield* Effect.never;
                  }),
                );

                return { id, after, marked, fiber };
              }),
            );

            // (f) Waits interrupted while open, and a wait beside them that must still answer.
            const interrupted = yield* Effect.forEach(upTo(2), () =>
              Effect.forkChild(waitRaw(ledger, WAITED, head)),
            );
            const besideWait = yield* Effect.forkChild(waitRaw(ledger, beside, heads.of(beside)));

            yield* letOthersRun;
            yield* Effect.forEach(interrupted, (fiber) => Fiber.interrupt(fiber), {
              discard: true,
            });

            for (const step of upTo(3)) {
              const before = [...marks];

              // The append and the look at the marks in one run of this fiber, with no yield to the scheduler between them.
              const { placed, seen } = yield* Effect.gen(function* () {
                const answer = yield* put(
                  ledger,
                  WAITED,
                  `w${step}`,
                  entryFor(`w${step}`, texture.leaf),
                );

                return { placed: answer, seen: [...marks] };
              }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true));

              heads.kept(WAITED);

              expect(
                [placed.revision, placed.position],
                `append ${step}: the log keeps counting`,
              ).toEqual([heads.of(WAITED), heads.log]);
              expect(
                seen,
                `append ${step}: no wait it woke left its mark before it answered`,
              ).toEqual(before);

              const woken = marking.filter((each) => each.after === heads.of(WAITED) - 1);

              yield* Effect.forEach(woken, (each) => Deferred.await(each.marked), {
                discard: true,
              });

              expect(
                marks.toSorted(),
                `append ${step}: every woken wait left its mark afterwards`,
              ).toEqual(
                marking
                  .filter((each) => each.after < heads.of(WAITED))
                  .map((each) => each.id)
                  .toSorted(),
              );
            }

            for (const fiber of interrupted) {
              expect(
                Exit.hasInterrupts(yield* Fiber.await(fiber)),
                "(f) an interrupted wait ends interrupted",
              ).toBe(true);
            }

            yield* put(ledger, beside, "w-beside", entryFor("w-beside", texture.leaf));
            heads.kept(beside);

            expect(yield* Fiber.join(besideWait), "(f) the wait beside them answers").toBe(
              heads.of(beside),
            );

            yield* Effect.forEach(marking, (each) => Fiber.interrupt(each.fiber), {
              discard: true,
            });
          }),
          WAIT_LIMIT,
        ),
      run,
    );

    // Plant: clamp a bad after to 0 (g); throw on a stream name that holds a lone surrogate (h); hash the stream name before the name check (h).
    it.effect.prop(
      "W5 a wait's own guards: an after through a cast dies with a defect naming after, never a typed error; a wait on a stream name an append refuses gives no defect and no answer while every other stream grows, and ends when interrupted; neither changes what a later read or wait gives",
      { texture: waitTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const heads = yield* playMoves(ledger, historyMoves(texture), texture.leaf);
            const streams = [...inPlay(texture), UNWRITTEN, ...NEAR];

            /** Every stream reads as it holds, and a wait after 0 on the waited stream answers. */
            const whole = (label: string) =>
              Effect.gen(function* () {
                for (const stream of streams) {
                  expect(
                    yield* revisionsAfter(ledger, stream, 0),
                    `${label}: ${stream} reads as it holds`,
                  ).toEqual(upTo(heads.of(stream)));
                }

                const answer = yield* waitAndRead(ledger, WAITED, 0);

                answeredRight(
                  { id: "a wait after 0", stream: WAITED, after: 0 },
                  answer,
                  heads.of(WAITED),
                  label,
                );
              });

            // (g) An after that is no revision.
            for (const after of [...BAD_AFTERS, Symbol("after")]) {
              const exit = yield* Effect.exit(waitRaw(ledger, WAITED, after));
              const shown = Inspectable.toStringUnknown(after);

              expect(
                answerKind(exit),
                `(g) after ${shown}: a defect, no answer and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `(g) after ${shown}: the defect names after`).toContain(
                "after",
              );
            }

            yield* whole("(g) after the bad afters");

            // (h) A stream name no append would take, with a good after: it waits while every other stream grows.
            const refused = [
              ...refusedStreams(texture.shape),
              { id: "(e) a stream that is a symbol", value: Symbol("stream") },
              {
                id: "(e) a stream that is a Proxy whose every look throws",
                value: everyLookThrows,
              },
            ];

            const fibers = yield* Effect.forEach(refused, (each) =>
              Effect.forkChild(waitRaw(ledger, each.value, 0)).pipe(
                Effect.map((fiber) => ({ ...each, fiber })),
              ),
            );

            for (const stream of streams) {
              const id = `v${heads.log}`;

              yield* put(ledger, stream, id, entryFor(id, texture.leaf));
              heads.kept(stream);
            }

            yield* letOthersRun;

            for (const each of fibers) {
              expect(ended(each.fiber), `(h) ${each.id}: no defect and no answer`).toBe("running");

              yield* Fiber.interrupt(each.fiber);

              const exit = yield* Fiber.await(each.fiber);

              expect(
                Exit.hasInterrupts(exit) && (Exit.isSuccess(exit) || !Cause.hasDies(exit.cause)),
                `(h) ${each.id}: it ends interrupted`,
              ).toBe(true);
            }

            yield* whole("(h) after the waits on refused names");
          }),
          WAIT_LIMIT,
        ),
      run,
    );
  });
};
