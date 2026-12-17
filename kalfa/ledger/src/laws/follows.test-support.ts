// The follow laws (U1 to U6), through the RemoteLedger alone. U7 is the type law in `Ledger.types.test.ts`.
import { describe, expect, it } from "@effect/vitest";
import { Array as Arr, Cause, Effect, Exit, Fiber, Inspectable, Stream } from "effect";

import { draw } from "../Draw.test-support.ts";
import {
  BESIDE,
  differences,
  FOLLOWED,
  followRaw,
  followTexture,
  type Following,
  gather,
  gatherUntil,
  headsAfter,
  historyMoves,
  historyOf,
  laterMoves,
  type Move,
  playAll,
  playWhileFollowing,
  type Remote,
  sentinels,
  startsWithin,
} from "../Follow.test-support.ts";
import {
  answerKind,
  BAD_AFTERS,
  defectText,
  refusedStreams,
  take,
  takeRaw,
} from "../Ledger.test-support.ts";
import { RemoteLedger } from "../Ledger.ts";
import { ended, letOthersRun, put, waitRaw } from "../Wait.test-support.ts";
import { type RemoteSubject, type SuiteOptions, onFreshRemote } from "./common.test-support.ts";

/** A stream name past the types whose every look throws: a ledger that reads it before the name check dies on it. */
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

/** Joins each follow, then holds what it gave to what a read after its `after` gives now: the same entries, field by field, in revision order. */
const gaveAsRead = (ledger: Remote, follows: ReadonlyArray<Following>, label: string) =>
  Effect.gen(function* () {
    for (const each of follows) {
      yield* Fiber.join(each.fiber);

      const read = yield* take(ledger, each.stream, each.after);
      const found = differences(each.got, read);

      expect(
        found.revisions,
        `${label}: ${each.id} gave the revisions past ${each.after}, oldest first, each once`,
      ).toEqual(read.map((entry) => entry.revision));
      expect(
        found.differing,
        `${label}: ${each.id}: each entry is the one a read gives, field by field`,
      ).toEqual([]);
    }
  });

/** Opens one follow of `stream` from `after`, joined once it gave everything up to the stream's head `last`. */
const followTo = (ledger: Remote, id: string, stream: string, after: number, last: number) =>
  gather(id, stream, after, followRaw(ledger, stream, after), Math.max(0, last - after));

export const follows = <E>(
  name: string,
  subject: RemoteSubject<E>,
  options: SuiteOptions,
): void => {
  const run = draw(options.runs, options.timeout);
  const fresh = onFreshRemote(subject);

  describe(`${name}: the follow laws of a Ledger`, () => {
    // Plant: followByWaiting starts past after + 1 (each follow misses its first entry and never gives its last: the law's timeout fires); each turn reads
    // from after again, not from the last revision it gave (duplicates); its first read is drained, not given (the history is missing: the timeout fires).
    // On the class, a delivery that reads one page only is S16's.
    it.effect.prop(
      "U1 follow(stream, after) gives exactly the entries past after, oldest first, each once: the history kept before it started, past a page or not, and every entry appended while it runs, among appends to streams beside it; each is the entry a read gives, field by field, for every body class",
      { texture: followTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const history = historyMoves(texture);
            const later = [...laterMoves(texture), ...sentinels()];
            const last = headsAfter([...history, ...later]);

            yield* playAll(ledger, history);

            const sizes = historyOf(texture);
            const opened = yield* Effect.forEach(FOLLOWED, (stream, at) =>
              Effect.forEach(startsWithin(sizes[at] ?? 0, texture.inside), (after) =>
                followTo(
                  ledger,
                  `a follow of ${stream} from ${after}`,
                  stream,
                  after,
                  last.get(stream) ?? 0,
                ),
              ),
            );

            yield* playWhileFollowing(ledger, later);
            yield* gaveAsRead(ledger, opened.flat(), "(a)(b)(d)(h)");
          }),
        ),
      run,
    );

    // Plant: start from 0, not from after (the follow gives the entries up to after at once).
    it.effect.prop(
      "U2 a follow from past the head gives nothing while the stream grows up to after, then exactly the entries past after, oldest first",
      { texture: followTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;

            yield* playAll(ledger, historyMoves(texture));

            const sizes = historyOf(texture);
            const opened = yield* Effect.forEach(FOLLOWED, (stream, at) => {
              const after = (sizes[at] ?? 0) + texture.beyond;

              return gather(
                `a follow of ${stream} from ${after}`,
                stream,
                after,
                followRaw(ledger, stream, after),
                2,
              );
            });

            // The followed streams grow up to each follow's after, one entry at a time, among appends beside them: nothing is given yet.
            for (const [at, stream] of FOLLOWED.entries()) {
              for (let n = 0; n < texture.beyond; n += 1) {
                yield* put(ledger, stream, `up-${at}-${n}`, { type: "T", body: { n } });
                yield* put(
                  ledger,
                  Arr.getUnsafe(BESIDE, (at + n) % BESIDE.length),
                  `b-${at}-${n}`,
                  {
                    type: "T",
                    body: { n },
                  },
                );
                yield* letOthersRun;

                for (const each of opened) {
                  expect(
                    each.got.map((entry) => entry.revision),
                    `${each.id}: nothing while the stream is at or below its after`,
                  ).toEqual([]);
                }
              }
            }

            yield* playWhileFollowing(
              ledger,
              FOLLOWED.flatMap((stream, at) => [
                { stream, id: `past-${at}-1`, body: { at } },
                { stream, id: `past-${at}-2`, body: { at } },
              ]),
            );
            yield* gaveAsRead(ledger, opened, "(b) past the head");
          }),
        ),
      run,
    );

    // Plant: die on a stream name no append would take (the empty name fails at once). On the class, a row saved for one is S23's.
    it.effect.prop(
      "U3 a follow of a stream name no append would take gives nothing and does not fail for as long as it is held, while every stream grows, and ends when interrupted; later reads and follows answer as before",
      { texture: followTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const history = historyMoves(texture);

            yield* playAll(ledger, history);

            const refused = [
              ...refusedStreams(texture.shape),
              { id: "a stream that is a symbol", value: Symbol("stream") },
              { id: "a stream that is a Proxy whose every look throws", value: everyLookThrows },
            ];
            const held = yield* Effect.forEach(refused, (each) =>
              gather(each.id, "", 0, followRaw(ledger, each.value, 0)),
            );

            yield* playAll(
              ledger,
              [...FOLLOWED, ...BESIDE].map((stream, at) => ({
                stream,
                id: `g${at}`,
                body: { at },
              })),
            );
            yield* letOthersRun;

            for (const each of held) {
              expect(ended(each.fiber), `${each.id}: no defect, no failure and no end`).toBe(
                "running",
              );
              expect(each.got.length, `${each.id}: gave nothing`).toBe(0);

              yield* Fiber.interrupt(each.fiber);

              const exit = yield* Fiber.await(each.fiber);

              expect(
                Exit.hasInterrupts(exit) && (Exit.isSuccess(exit) || !Cause.hasDies(exit.cause)),
                `${each.id}: it ends interrupted`,
              ).toBe(true);
            }

            const last = headsAfter([
              ...history,
              ...FOLLOWED.map((stream) => ({ stream, id: "", body: null })),
            ]);

            yield* gaveAsRead(
              ledger,
              [
                yield* followTo(
                  ledger,
                  "a follow after them",
                  FOLLOWED[3] ?? "",
                  0,
                  last.get(FOLLOWED[3] ?? "") ?? 0,
                ),
              ],
              "after the refused names",
            );
          }),
        ),
      run,
    );

    // Plant: no guard on after (a bad after is read as 0: the follow gives an entry); a defect with a text of its own, not the read's.
    it.effect.prop(
      "U4 a follow whose after is no revision, through a cast, dies with the defect a read with that after dies with, never a typed error and never an entry",
      { texture: followTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const stream = FOLLOWED[3] ?? "";

            yield* playAll(ledger, historyMoves(texture));

            for (const after of [...BAD_AFTERS, Symbol("after")]) {
              const shown = Inspectable.toStringUnknown(after);
              // At most one entry: a follow that took the bad after as a start gives entries, and would never end.
              const exit = yield* Effect.exit(
                Stream.runCollect(Stream.take(followRaw(ledger, stream, after), 1)),
              );
              const read = yield* Effect.exit(takeRaw(ledger, { stream, after }));

              expect(
                answerKind(exit),
                `after ${shown}: a defect, no entry and no typed error`,
              ).toBe("defect");
              expect(defectText(exit), `after ${shown}: the read's own text`).toBe(
                defectText(read),
              );
              expect(defectText(exit), `after ${shown}: the defect names after`).toContain("after");
            }
          }),
        ),
      run,
    );

    // Plant: make followByWaiting's wait uninterruptible (the interrupt of a follow waiting for its next entry never ends: the law's timeout fires). On the
    // class, a `Stop` left as nothing is S19's.
    it.effect.prop(
      "U5 interrupting a follow ends it, and so does taking only some of what it gives; later appends, reads and waits answer; and a new follow from the revision of the last entry the first one gave gives exactly the rest, the entries kept while none was held included",
      { texture: followTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const stream = FOLLOWED[3] ?? "";
            const history = historyMoves(texture);
            const size = historyOf(texture)[3] ?? 0;
            const stopAt = 1 + (texture.stop % size);

            yield* playAll(ledger, history);

            // Stopped by an interrupt once it gave `stopAt` and had its turn to go on, so the interrupt finds it waiting for the next entry; and stopped by
            // taking `stopAt`, in the middle of the history.
            const interrupted = yield* gatherUntil(followRaw(ledger, stream, 0), stopAt);

            yield* letOthersRun;
            yield* Fiber.interrupt(interrupted.fiber);

            const taken = yield* gather(
              "a follow that takes some",
              stream,
              0,
              followRaw(ledger, stream, 0),
              stopAt,
            );

            yield* Fiber.join(taken.fiber);

            const missed = Array.from({ length: texture.missed }, (_, n): Move => ({
              stream,
              id: `gone-${n}`,
              body: { n },
            }));

            yield* playAll(ledger, missed);

            const head = size + texture.missed;

            expect(
              (yield* take(ledger, stream, 0)).length,
              "a later read gives the whole stream",
            ).toBe(head);
            expect(yield* waitRaw(ledger, stream, head - 1), "a later wait answers").toBe(head);

            let now = head;

            for (const [id, got] of [
              ["after an interrupt", interrupted.got],
              ["after taking some", taken.got],
            ] as const) {
              const from = got.at(-1)?.revision ?? 0;

              expect(from >= stopAt, `${id}: it gave at least what it was stopped at`).toBe(true);

              const again = yield* followTo(ledger, `a new follow ${id}`, stream, from, now + 1);

              yield* put(ledger, stream, `new-${now}`, { type: "T", body: {} });
              now += 1;
              yield* gaveAsRead(ledger, [again], id);
            }
          }),
        ),
      run,
    );

    // Plant: one `last` shared by every follow (a follow starts past what it asked for and never gives its last: the law's timeout fires). On the class,
    // rows keyed by reader and stream are S17's.
    it.effect.prop(
      "U6 several follows of one stream held at once on one ledger, two of them from the same after, and one of another stream, each give every entry past their own after once, in order",
      { texture: followTexture },
      ({ texture }) =>
        fresh(
          Effect.gen(function* () {
            const ledger = yield* RemoteLedger;
            const history = historyMoves(texture);
            const later = [...laterMoves(texture), ...sentinels()];
            const last = headsAfter([...history, ...later]);
            const stream = FOLLOWED[3] ?? "";
            const other = FOLLOWED[2] ?? "";
            const size = historyOf(texture)[3] ?? 0;

            yield* playAll(ledger, history);

            const afters = texture.afters
              .slice(0, texture.followers)
              .map((drawn) => drawn % (size + 1));
            const opened = yield* Effect.forEach([...afters, afters[0] ?? 0], (after, at) =>
              followTo(
                ledger,
                `follow ${at} of ${stream} from ${after}`,
                stream,
                after,
                last.get(stream) ?? 0,
              ),
            );
            const beside = yield* followTo(
              ledger,
              `a follow of ${other}`,
              other,
              0,
              last.get(other) ?? 0,
            );

            yield* playWhileFollowing(ledger, later);
            yield* gaveAsRead(ledger, [...opened, beside], "(e)");
          }),
        ),
      run,
    );
  });
};
