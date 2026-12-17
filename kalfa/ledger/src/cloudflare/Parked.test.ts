// P1 to P9, the parked waits of the Ledger object (ticket 2089): `layer`'s `ParkedWaits`, its wrapped Ledger and `serve`'s wait, on the stand-in storage of
// `Storage.test-support.ts`. A wait answers at once, Ready or Parked; a parked one is one row and nothing running; a write that kept an entry past it hands
// its reader one wake, in the background, and never waits on it. They run in Node on every pull request; the real platform runs C7 and C8.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Scheduler,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { draw } from "../Draw.test-support.ts";
import { Revision } from "../Entry.ts";
import { EntryId } from "../EntryId.ts";
import {
  answerKind,
  BAD_AFTERS,
  between,
  defectText,
  ledgerAttributes,
  NAME_CHARS,
  needles,
  quoting,
  recording,
  secretTexture,
  showsAny,
  spanText,
  textBetween,
  watching,
} from "../Ledger.test-support.ts";
import type { Ledger } from "../Ledger.ts";
import { comparedAnswer } from "./Answers.test-support.ts";
import { channel } from "./Channel.test-support.ts";
import { Waited as WireWaited } from "./internal/wire.ts";
import {
  backgroundDone,
  headsIn,
  Model,
  objectOn,
  OUTSIDE,
  parkedIn,
  parksOf,
  parksTexture,
  type ParksTexture,
  playHistory,
  POOL,
  READERS,
  settled,
  sortedRows,
  write,
  WRITES,
  writesOf,
  writesTexture,
} from "./Parked.test-support.ts";
import type { ParkedWaits } from "./Parked.ts";
import { type BreakPoint, type StandIn, standInScoped } from "./Storage.test-support.ts";
import * as Waker from "./Waker.ts";

/** The runs of the drawn laws here. */
/** A Ledger object on `standIn` whose history is played and whose parks of (a) are made, beside the model of the rows they leave. */
const parkedWorld = (standIn: StandIn, texture: ParksTexture, waker?: Layer.Layer<Waker.Waker>) =>
  Effect.gen(function* () {
    const object = yield* objectOn(standIn, waker);
    const model = new Model();

    yield* playHistory(object.ledger, texture);
    yield* parkAll(object.parked, standIn, texture, model);

    return { ...object, model };
  });

/** Makes every park of (a), each `after` read against its stream's head now, and answers what each answered beside what the model says. */
const parkAll = (
  parked: ParkedWaits["Service"],
  standIn: StandIn,
  texture: ParksTexture,
  model: Model,
) =>
  Effect.forEach(parksOf(texture), (park) =>
    Effect.gen(function* () {
      const head = headsIn(standIn).get(park.stream) ?? 0;
      const after = park.after(head);
      const answer = yield* parked.wait(park.reader, park.stream, Revision.make(after));

      return {
        label: `${park.reader} on ${park.stream} after ${after} at head ${head}`,
        answer,
        model: model.park(park.reader, park.stream, after, head),
      };
    }),
  );

/** A Waker that records each wake it was handed into `into`. */
const recordingInto = (into: Array<Waker.Wake>): Layer.Layer<Waker.Waker> =>
  Layer.succeed(
    Waker.Waker,
    Waker.Waker.of({ wake: (wake) => Effect.sync(() => into.push(wake)) }),
  );

// ---- P1: ready or parked

// P1. Plant: compare with `>=` (a wait at the head answers Ready); keep `excluded.after` in the upsert (the later after wins).
it.effect.prop(
  "P1 a wait answers Ready with the head exactly when the head is past after, and Parked otherwise; a Parked answer leaves exactly one row for its reader and stream, a Ready one leaves none, and two parks of one reader on one stream keep the lower after",
  { texture: parksTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const { parked, model } = yield* parkedWorld(standIn, { ...texture, parks: [] });
        const [reader] = READERS;
        const [stream] = POOL;
        const head = headsIn(standIn).get(stream) ?? 0;
        // Two parks of one reader on one stream, the later one lower and then higher, beside the drawn ones.
        const twice = [2, 1, 3].map((offset) => ({ reader, stream, offset }));

        for (const park of [
          ...parksOf(texture),
          ...twice.map((each) => ({ ...each, after: () => head + each.offset })),
        ]) {
          const now = headsIn(standIn).get(park.stream) ?? 0;
          const after = park.after(now);
          const answer = yield* parked.wait(park.reader, park.stream, Revision.make(after));
          const label = `${park.reader} on ${park.stream} after ${after} at head ${now}`;

          expect(answer, `${label}: the answer`).toEqual(
            model.park(park.reader, park.stream, after, now),
          );
          expect(parkedIn(standIn), `${label}: the rows`).toEqual(model.held());
        }
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- P2: the served wait returns at once

// P2. Plant: today's served wait, `ledger.wait(...)` with `Effect.timeoutOption(turn)` (the call does not end while the clock stands; running() is 1).
it.effect.prop(
  "P2 the served wait call returns at once: with the clock stopped, every served wait of (a) ends, answers what a park answers, and leaves no call running in the object",
  { texture: parksTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const { ledger, calls } = yield* objectOn(standIn);
        const wire = yield* channel(calls);
        const model = new Model();

        yield* playHistory(ledger, texture);

        for (const park of parksOf(texture)) {
          const head = headsIn(standIn).get(park.stream) ?? 0;
          const after = park.after(head);
          const label = `${park.reader} on ${park.stream} after ${after}`;
          const fiber = yield* Effect.forkChild(
            Effect.promise(() =>
              wire.namespace
                .getByName("app")
                .wait({ stream: park.stream, after, reader: park.reader }),
            ),
          );

          expect(
            yield* settled(() => fiber.pollUnsafe() !== undefined, 1_000),
            `${label}: the call ended`,
          ).toBe(true);
          expect(wire.running(), `${label}: no call is running in the object`).toBe(0);

          const sent = yield* Fiber.join(fiber).pipe(Effect.orDie);
          const answer = yield* Schema.decodeUnknownEffect(WireWaited)(sent).pipe(Effect.orDie);

          expect(answer, `${label}: the answer`).toEqual(
            Exit.succeed(model.park(park.reader, park.stream, after, head)),
          );
        }
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- P3: a parked wait outlives the object's memory

// P3. Plant: keep the parks in a Map in the layer, not in a table (after a rebuild no wake goes out).
it.effect.prop(
  "P3 a parked wait outlives the object's memory: parked, then the object's layer closed and built again on the same storage, none, once or twice, with a new Waker each time, then appended past, the last Waker gets exactly the wakes the rows call for and the others none",
  { texture: parksTexture, rebuilds: between(0, 2) },
  ({ texture, rebuilds }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const handed = Array.from({ length: rebuilds + 1 }, (): Array<Waker.Wake> => []);
        const model = new Model();
        const expected: Array<Waker.Wake> = [];

        for (const [at, into] of handed.entries()) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { ledger, parked } = yield* objectOn(standIn, recordingInto(into));

              if (at === 0) {
                yield* playHistory(ledger, texture);
                yield* parkAll(parked, standIn, texture, model);
              }

              if (at === rebuilds) {
                for (const stream of POOL) {
                  for (const n of [1, 2, 3]) {
                    yield* ledger.append(stream, EntryId.make(`past-${n}`), {
                      type: "T",
                      body: { n },
                    });
                    expected.push(...model.woken(headsIn(standIn)));
                  }
                }

                yield* backgroundDone(standIn);
              }
            }),
          );
        }

        expect(
          sortedRows(handed.at(-1) ?? []),
          "the last Waker: exactly the wakes the rows call for",
        ).toEqual(sortedRows(expected));
        expect(
          handed.slice(0, -1).map((each) => each.length),
          "the Wakers before it: none",
        ).toEqual(Array.from({ length: rebuilds }, () => 0));
        expect(parkedIn(standIn), "the rows left").toEqual(model.held());
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- P4: each parked reader gets exactly one wake

// P4. Plant: take rows out with `stream LIKE ? || '%'` (a write to a/bc wakes a/b); compare `h.revision >= p.after`; leave the row after a wake (two wakes);
// sweep before the write (an admission's charge never wakes).
it.effect.prop(
  "P4 each parked reader and stream gets exactly one wake, at the first write that kept an entry on that stream past its after, with the head after that write; a write that kept nothing, or kept entries only on other streams, wakes nobody; a second write wakes nobody until the reader parks again; an admission's own append to a parked stream wakes it, and a step's appends wake only when the transaction kept them",
  { texture: parksTexture, writes: writesTexture },
  ({ texture, writes }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const { ledger, parked, model } = yield* parkedWorld(standIn, texture);

        for (const each of writesOf(writes)) {
          const before = standIn.wakes().length;

          yield* Effect.exit(write(ledger, each));
          yield* backgroundDone(standIn);

          const label = `write ${each.n}, ${each.kind}`;

          expect(sortedRows(standIn.wakes().slice(before)), `${label}: the wakes`).toEqual(
            sortedRows(model.woken(headsIn(standIn))),
          );
          expect(parkedIn(standIn), `${label}: the rows left`).toEqual(model.held());

          // Every third write, the readers park again, so a later write wakes them once more.
          if (each.n % 3 === 2) {
            yield* parkAll(parked, standIn, texture, model);
          }
        }
      }),
    ),
  draw({ fast: 5, full: 100 }, 120_000),
);

// ---- P5: a wake runs only after its entry is kept

/** The queries of a run that read or write the parked waits' table: the sweep's. */
const isSweep = (query: string): boolean => query.includes("ledger_parked");

/** The break points of a write itself, and of the sweep after it, from the queries and transactions of a clean run. */
const pointsOf = (queries: ReadonlyArray<string>, transactions: number, committed: boolean) => {
  const first = queries.findIndex(isSweep);
  const own = first === -1 ? queries.length : first;
  const swept = first !== -1;

  return {
    write: [
      ...Arr.range(1, own)
        .filter((n) => n <= own)
        .map((n): BreakPoint => ({ at: "exec", n })),
      { at: "begin" } as const,
      // A write that answered a refusal rolls back, so its commit is never reached.
      ...(committed ? [{ at: "commit" } as const] : []),
    ],
    sweep: swept
      ? [
          ...queries.flatMap((query, at): ReadonlyArray<BreakPoint> =>
            isSweep(query) ? [{ at: "exec", n: at + 1 }] : [],
          ),
          { at: "begin", n: transactions } as const,
          { at: "commit", n: transactions } as const,
        ]
      : [],
  };
};

/** A wake as a P5 Waker saw it: whether the stand-in held the entry it was woken for when it ran. */
interface Seen {
  readonly wake: Waker.Wake;
  readonly kept: boolean;
}

/** A Waker that looks at the stand-in's rows when it runs. */
const lookingAt = (standIn: () => StandIn, seen: Array<Seen>): Layer.Layer<Waker.Waker> =>
  Layer.succeed(
    Waker.Waker,
    Waker.Waker.of({
      wake: (wake) =>
        Effect.sync(() => {
          seen.push({
            wake,
            kept: standIn()
              .rows()
              .some(
                (row) => row["stream"] === wake.stream && Number(row["revision"]) >= wake.revision,
              ),
          });
        }),
    }),
  );

// P5. Plant: sweep inside the write's own transactionSync and hand the wakes out from inside it (a break at commit sends a wake for an entry not kept); let
// the sweep's failure reach the append (StorageFailed from a write that was kept); put the sweep's cause on its ledger.wake span (the secret shows).
it.effect.prop(
  "P5 a wake runs only after its entry is kept: each wake's Waker finds its entry in the storage; with a break armed in the write, no wake goes out and the rows are kept; with a break armed in the sweep that throws a value quoting a secret, the write answers as it would without one, no wake goes out, the rows are kept, one ledger.wake span with no reader says the sweep's failure, and no span or log line holds the secret",
  { texture: parksTexture, stream: between(0, POOL.length - 1), secret: secretTexture },
  ({ texture, stream, secret }) =>
    Effect.gen(function* () {
      const watch = yield* watching;
      const log = recording();
      const thrown = quoting(secret);

      for (const [n, kind] of WRITES.entries()) {
        const each = { kind, stream, size: 1 + (n % 3), n };

        /** A new world, played to the write: the stand-in, the ledger, what its Waker saw, and the rows before the write. */
        const world = <A>(
          body: (made: {
            readonly standIn: StandIn;
            readonly ledger: Ledger["Service"];
            readonly seen: Array<Seen>;
            readonly before: unknown;
          }) => Effect.Effect<A>,
        ) =>
          Effect.scoped(
            Effect.gen(function* () {
              const seen: Array<Seen> = [];
              const standIn = yield* standInScoped();
              const { ledger } = yield* parkedWorld(
                standIn,
                texture,
                lookingAt(() => standIn, seen),
              );

              return yield* body({ standIn, ledger, seen, before: parkedIn(standIn) });
            }),
          );

        const clean = yield* world(({ standIn, ledger, seen }) =>
          Effect.gen(function* () {
            standIn.reset();

            const exit = yield* Effect.exit(write(ledger, each));
            const queries = standIn.queries();
            const { transactions } = standIn.counted();

            yield* backgroundDone(standIn);

            expect(
              seen.filter((one) => !one.kept).map((one) => one.wake),
              `${kind}: every wake's entry was kept when it ran`,
            ).toEqual([]);

            return {
              answer: comparedAnswer(exit),
              points: pointsOf(queries, transactions, Exit.isSuccess(exit)),
            };
          }),
        );

        for (const point of clean.points.write) {
          yield* world(({ standIn, ledger, seen, before }) =>
            Effect.gen(function* () {
              const label = `${kind}, a break in the write at ${Inspectable.toStringUnknown(point)}`;

              standIn.arm(point, new Error("the storage broke"));
              yield* Effect.exit(write(ledger, each));
              yield* backgroundDone(standIn);

              expect(standIn.fired(), `${label}: it was thrown`).toBe(true);
              expect(seen, `${label}: no wake`).toEqual([]);
              expect(parkedIn(standIn), `${label}: the rows are kept`).toEqual(before);
            }),
          );
        }

        for (const point of clean.points.sweep) {
          yield* world(({ standIn, ledger, seen, before }) =>
            Effect.gen(function* () {
              const label = `${kind}, a break in the sweep at ${Inspectable.toStringUnknown(point)}`;
              const spans = watch.spans.length;

              standIn.arm(point, thrown);

              const exit = yield* Effect.exit(write(ledger, each));

              yield* backgroundDone(standIn);

              const wakeSpans = watch.spans
                .slice(spans)
                .filter((span) => span.name === "ledger.wake");

              expect(standIn.fired(), `${label}: it was thrown`).toBe(true);
              expect(comparedAnswer(exit), `${label}: the write answers as without a break`).toBe(
                clean.answer,
              );
              expect(seen, `${label}: no wake`).toEqual([]);
              expect(parkedIn(standIn), `${label}: the rows are kept`).toEqual(before);
              expect(
                wakeSpans.map((span) => [
                  span.attributes.get("error.type"),
                  span.attributes.get("kalfa.ledger.reader"),
                ]),
                `${label}: one ledger.wake span says the sweep's failure, with no reader`,
              ).toEqual([["StorageFailed", undefined]]);
            }),
          ).pipe(Effect.withTracer(watch.tracer), Effect.provide(log.layer));
        }
      }

      expect(
        showsAny([...watch.spans.map(spanText), ...log.lines], needles(secret)),
        "no span or log line holds the sweep's secret",
      ).toEqual([]);
    }),
  // 20, not 100: each run builds a world for every break point of every write class, about 80 builds a run.
  draw({ fast: 3, full: 20 }, 120_000),
);

// ---- P6: a failed wake is dropped

/** A reader's own failure, as an app's Waker may fail with it. */
class ReaderGone extends Schema.TaggedError<ReaderGone, { readonly brand: unique symbol }>()(
  "ReaderGone",
  {},
) {}

/** The Waker textures of (c) a stand-in can make, and the error.type each leaves on its wake's span. */
const TEXTURES = [
  { id: "answers at once", errorType: undefined },
  { id: "fails", errorType: "ReaderGone" },
  { id: "dies", errorType: "_OTHER" },
  { id: "throws before it gives an Effect", errorType: "_OTHER" },
  { id: "never answers", errorType: "TimeoutError" },
  { id: "answers after the timeout", errorType: "TimeoutError" },
] as const;

/** The timeout the P6 Wakers are told. */
const TIMEOUT = 10_000;

/** The app's `send` of one texture; each call leaves a mark first. */
const sendOf =
  (texture: (typeof TEXTURES)[number]["id"], marks: Array<string>) =>
  (reader: string): Effect.Effect<unknown, unknown> => {
    marks.push(reader);

    switch (texture) {
      case "answers at once":
        return Effect.void;
      case "fails":
        return Effect.fail(new ReaderGone());
      case "dies":
        return Effect.die(new Error("the reader died"));
      case "throws before it gives an Effect":
        throw new Error("the reader threw");
      case "never answers":
        return Effect.never;
      case "answers after the timeout":
        return Effect.sleep(`${TIMEOUT + 1_000} millis`);
    }
  };

/** Every stream a P6 run writes to, and a read of each as plain revisions. */
const everyStream = [...POOL, OUTSIDE, "c/x", "r/x"];

const revisionsOf = (ledger: Ledger["Service"]) =>
  Effect.forEach(everyStream, (stream) =>
    Effect.map(Stream.runCollect(ledger.read(stream, Revision.make(0))), (entries) =>
      Arr.fromIterable(entries).map((entry) => entry.revision),
    ),
  );

// P6. Plant: `yield*` each wake inside the wrapper, before the answer (the hang holds the append; the failing ones fail it); drop the yieldNow (a send runs
// before the write answered).
it.effect.prop(
  "P6 a failed wake is dropped: for every Waker texture of (c), each write's Exit equals the same write's on a Ledger object with no parked wait, it ends within 1 second of live time, no send runs before it answered, later reads and waits answer the same, and the failure shows only on its ledger.wake span (error.type the error's tag, _OTHER for a defect or a throw, TimeoutError for a timeout)",
  { texture: parksTexture, writes: writesTexture },
  ({ texture, writes }) =>
    Effect.gen(function* () {
      for (const waker of TEXTURES) {
        const watch = yield* watching;
        // Made before the world's tracer is: a tracer made under it would hand it each span too.
        const twinWatch = yield* watching;
        const marks: Array<string> = [];

        yield* Effect.scoped(
          Effect.gen(function* () {
            const standIn = yield* standInScoped();
            const twinStandIn = yield* standInScoped();
            const { ledger, parked, model } = yield* parkedWorld(
              standIn,
              texture,
              Waker.layer(sendOf(waker.id, marks), { timeout: `${TIMEOUT} millis` }),
            );
            let woken = 0;
            // One park at the head beside the drawn ones, so every run has a wake.
            const head = headsIn(standIn).get("a/bc") ?? 0;

            model.park("runner-3", "a/bc", head, head);
            yield* parked.wait("runner-3", "a/bc", Revision.make(head));
            const twin = yield* objectOn(twinStandIn);
            /** One call of the twin, seen by its own tracer. */
            const onTwin = <A, E>(effect: Effect.Effect<A, E>) =>
              effect.pipe(Effect.withTracer(twinWatch.tracer));

            yield* onTwin(playHistory(twin.ledger, texture));

            // The drawn writes, then every class, then appends that take every pool stream past every park.
            const fill = POOL.flatMap((_, at) =>
              [1, 2, 3].map(() => ({ kind: "a plain append" as const, stream: at, size: 1 })),
            );
            const all = [
              ...writesOf(writes),
              ...fill.map((each, at) => ({ ...each, n: 1_000 + at })),
            ];

            for (const each of all) {
              const label = `${waker.id}, write ${each.n}, ${each.kind}`;
              const before = marks.length;
              const fiber = yield* Effect.forkChild(
                Effect.gen(function* () {
                  const exit = yield* Effect.exit(write(ledger, each));

                  return { exit, marked: marks.length };
                }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true)),
              );

              expect(
                yield* settled(() => fiber.pollUnsafe() !== undefined, 1_000),
                `${label}: it ended within 1 s`,
              ).toBe(true);

              const { exit, marked } = yield* Fiber.join(fiber);

              expect(marked, `${label}: no send ran before it answered`).toBe(before);

              // Each wake this write made sends once, after it answered.
              woken += model.woken(headsIn(standIn)).length;
              expect(
                yield* settled(() => marks.length === woken),
                `${label}: its wakes were sent`,
              ).toBe(true);
              expect(comparedAnswer(exit), `${label}: as with no parked wait`).toBe(
                comparedAnswer(yield* onTwin(Effect.exit(write(twin.ledger, each)))),
              );
            }

            expect(yield* revisionsOf(ledger), `${waker.id}: later reads`).toEqual(
              yield* onTwin(revisionsOf(twin.ledger)),
            );

            for (const stream of POOL) {
              const head = Revision.make(headsIn(standIn).get(stream) ?? 0);

              expect(
                yield* parked.wait("later", stream, Revision.make(Math.max(0, head - 1))),
                `${waker.id}: a later wait on ${stream}`,
              ).toEqual(
                yield* onTwin(
                  twin.parked.wait("later", stream, Revision.make(Math.max(0, head - 1))),
                ),
              );
            }

            yield* TestClock.adjust(`${TIMEOUT + 1_000} millis`);
            yield* backgroundDone(standIn);

            const wakes = watch.spans.filter((span) => span.name === "ledger.wake");

            expect(marks.length, `${waker.id}: every park was woken`).toBeGreaterThan(0);
            expect(wakes.length, `${waker.id}: one span per wake`).toBe(marks.length);
            expect(
              Arr.dedupe(
                wakes.map(
                  (span) => `${span.status._tag} ${String(span.attributes.get("error.type"))}`,
                ),
              ),
              `${waker.id}: each wake's span ended, with its error.type`,
            ).toEqual([`Ended ${String(waker.errorType)}`]);

            /** The error.type of every append, transaction and read span, in order: what the calls themselves said. */
            const said = (spans: ReadonlyArray<(typeof watch.spans)[number]>) =>
              spans
                .filter((span) =>
                  ["ledger.append", "ledger.transaction", "ledger.read"].includes(span.name),
                )
                .map((span) => `${span.name} ${String(span.attributes.get("error.type"))}`);

            expect(said(watch.spans), `${waker.id}: the failure shows on no other span`).toEqual(
              said(twinWatch.spans),
            );
          }),
        ).pipe(Effect.withTracer(watch.tracer));
      }
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- P7: the Waker's timeout is read

// P7. Plant: ignore `options.timeout` and use the default.
it.effect.prop(
  "P7 the Waker's timeout is read: with a drawn timeout of 1 to 60 seconds and a send that never answers, the wake's span ends with error.type TimeoutError at exactly that time on the clock, and not before",
  { seconds: between(1, 60) },
  ({ seconds }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const standIn = yield* standInScoped();
          const { ledger, parked } = yield* objectOn(
            standIn,
            Waker.layer(() => Effect.never, { timeout: `${seconds} seconds` }),
          );
          const wakeSpan = () => watch.spans.find((span) => span.name === "ledger.wake");

          yield* parked.wait("program-1", "a/b", Revision.make(0));
          yield* ledger.append("a/b", EntryId.make("x"), { type: "T", body: {} });

          expect(yield* settled(() => wakeSpan() !== undefined), "the wake started").toBe(true);
          yield* TestClock.adjust(`${seconds * 1_000 - 1} millis`);
          yield* settled(() => false, 20);
          expect(wakeSpan()?.status._tag, "1 ms before the timeout: still running").toBe("Started");
          yield* TestClock.adjust("1 millis");
          expect(
            yield* settled(() => wakeSpan()?.status._tag === "Ended"),
            "at the timeout: ended",
          ).toBe(true);
          expect(wakeSpan()?.attributes.get("error.type"), "its error.type").toBe("TimeoutError");
        }),
      ).pipe(Effect.withTracer(watch.tracer));
    }),
  draw({ fast: 3, full: 30 }, 120_000),
);

// ---- P8: spans

/** What P8 draws: a word the entries are made of, so a span that holds a type, a body or a slot shows it. */
const spanTexture = { texture: parksTexture, word: textBetween(NAME_CHARS, 10, 16) };

// P8. Plant: one span for all of a write's wakes; put the entry's type on the wake span; start the wake under a new root (a trace of its own).
it.effect.prop(
  "P8 spans: a served wait makes one ledger.wait span with the system, the operation wait, after, the stream, the reader, the answer and the revision when ready; each wake makes one ledger.wake span with the system, the operation wake, the reader, the stream and the revision, in the trace of the call that wrote; no span holds a body, metadata, an entry type or a slot; with the tracer off a park, a write and its wakes make no span",
  spanTexture,
  ({ texture, word }) =>
    Effect.gen(function* () {
      const watch = yield* watching;
      const entry = {
        type: `${word}Type`,
        body: { note: `${word}-body` },
        metadata: { slot: `${word}-slot` },
      };

      yield* Effect.scoped(
        Effect.gen(function* () {
          const standIn = yield* standInScoped();
          const { ledger, parked } = yield* objectOn(standIn);
          const model = new Model();

          yield* playHistory(ledger, texture);

          for (const park of parksOf(texture)) {
            const head = headsIn(standIn).get(park.stream) ?? 0;
            const after = park.after(head);
            const answer = yield* parked.wait(park.reader, park.stream, Revision.make(after));
            const span = watch.spans.filter((each) => each.name === "ledger.wait").at(-1);

            model.park(park.reader, park.stream, after, head);
            expect(
              span === undefined ? {} : ledgerAttributes(span),
              `${park.reader} on ${park.stream} after ${after}`,
            ).toEqual({
              "messaging.system.name": "kalfa.ledger",
              "messaging.operation.name": "wait",
              "kalfa.ledger.after": after,
              "messaging.destination.name": park.stream,
              "kalfa.ledger.reader": park.reader,
              "kalfa.ledger.answer": answer._tag === "Ready" ? "ready" : "parked",
              ...(answer._tag === "Ready" ? { "kalfa.ledger.revision": answer.revision } : {}),
            });
          }

          for (const [at, stream] of POOL.entries()) {
            for (const n of [1, 2, 3]) {
              const spans = watch.spans.length;

              yield* ledger
                .append(stream, EntryId.make(`${word}-${at}-${n}`), entry)
                .pipe(Effect.withSpan("writer"));
              yield* backgroundDone(standIn);

              const writer = watch.spans.slice(spans).find((span) => span.name === "writer");
              const wakes = watch.spans.slice(spans).filter((span) => span.name === "ledger.wake");
              const expected = model.woken(headsIn(standIn));

              expect(
                sortedRows(
                  wakes.map((span) => ({
                    reader: span.attributes.get("kalfa.ledger.reader"),
                    stream: span.attributes.get("messaging.destination.name"),
                    attributes: ledgerAttributes(span),
                  })),
                ).map((each) => each.attributes),
                `${stream} write ${n}: one span per wake`,
              ).toEqual(
                sortedRows(expected).map((wake) => ({
                  "messaging.system.name": "kalfa.ledger",
                  "messaging.operation.name": "wake",
                  "kalfa.ledger.reader": wake.reader,
                  "messaging.destination.name": wake.stream,
                  "kalfa.ledger.revision": wake.revision,
                })),
              );
              expect(
                Arr.dedupe(wakes.map((span) => span.traceId)),
                `${stream} write ${n}: in the writer's trace`,
              ).toEqual(wakes.length === 0 ? [] : [writer?.traceId]);
            }
          }
        }),
      ).pipe(Effect.withTracer(watch.tracer));

      expect(
        watch.spans
          .filter((span) => span.name === "ledger.wake" || span.name === "ledger.wait")
          .map(spanText)
          .filter((text) => text.includes(word)),
        "no wait or wake span holds a body, metadata, an entry type or a slot",
      ).toEqual([]);

      const off = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const standIn = yield* standInScoped();
          const { ledger, parked } = yield* objectOn(standIn);

          yield* parked.wait("program-1", "a/b", Revision.make(0));
          yield* ledger.append("a/b", EntryId.make("x"), entry);
          yield* backgroundDone(standIn);
          expect(standIn.wakes().length, "the tracer off: the wake still went").toBe(1);
        }),
      ).pipe(Effect.withTracerEnabled(false), Effect.withTracer(off.tracer));

      expect(
        off.spans.map((span) => span.name),
        "the tracer off: no span",
      ).toEqual([]);
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- P9: guards

/** Readers that are no name, as a call past the types sends them. */
const BAD_READERS: ReadonlyArray<{ readonly id: string; readonly call: Record<string, unknown> }> =
  [
    { id: "an empty reader", call: { reader: "" } },
    { id: "a lone surrogate", call: { reader: "\uD800" } },
    { id: "a number", call: { reader: 7 } },
    { id: "no reader", call: {} },
  ];

// P9. Plant: take Schema.String for the reader with no name check (a row with reader "" is kept); drop the object's own reader guard in `wait` (the
// object's own ParkedWaits keeps a row with reader "").
it.effect.prop(
  "P9 guards: a served wait whose reader is no name, or whose call is not the wire's shape, dies naming the call; the object's own ParkedWaits.wait with a reader that is no name dies naming reader; an after that is no revision dies naming after; a stream no append would take answers Parked and keeps no row; none of them changes what a later read or wait answers, and the next write still wakes a good reader",
  { texture: parksTexture },
  ({ texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const standIn = yield* standInScoped();
        const { ledger, parked, calls } = yield* parkedWorld(standIn, texture);
        const before = { rows: parkedIn(standIn), read: yield* revisionsOf(ledger) };

        for (const bad of [
          ...BAD_READERS.map((each) => ({
            id: each.id,
            call: { stream: "a/b", after: 0, ...each.call },
          })),
          { id: "no stream", call: { after: 0, reader: "program-1" } },
          { id: "an after that is text", call: { stream: "a/b", after: "0", reader: "program-1" } },
          { id: "null", call: null },
        ]) {
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a call sent past the wire's types, as another object can send one
          const exit = yield* Effect.exit(Effect.promise(() => calls.wait(bad.call as never)));

          expect(answerKind(exit), `${bad.id}: dies`).toBe("defect");
          expect(defectText(exit), `${bad.id}: the defect names the call`).toContain("wait");
        }

        for (const bad of BAD_READERS) {
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: a reader sent past its type, as a caller from JavaScript may
          const exit = yield* Effect.exit(
            parked.wait(bad.call["reader"] as string, "a/b", Revision.make(0)),
          );

          expect(answerKind(exit), `${bad.id} through the object's own wait: dies`).toBe("defect");
          expect(
            defectText(exit),
            `${bad.id} through the object's own wait: the defect names reader`,
          ).toContain("reader");
        }

        for (const after of BAD_AFTERS) {
          // oxlint-disable-next-line fabrika/no-type-assertions -- edge: an after sent past its type, as a caller from JavaScript may
          const exit = yield* Effect.exit(parked.wait("program-1", "a/b", after as Revision));

          expect(
            defectText(exit),
            `after ${Inspectable.toStringUnknown(after)}: the defect names after`,
          ).toContain("after");
        }

        // An after of -1 is a whole number, so the wire takes it, and the parked wait's own guard names it.
        const served = yield* Effect.exit(
          Effect.flatten(
            Effect.flatMap(
              Effect.promise(() => calls.wait({ stream: "a/b", after: -1, reader: "program-1" })),
              Schema.decodeUnknownEffect(WireWaited),
            ),
          ),
        );

        expect(defectText(served), "a served after of -1: the defect names after").toContain(
          "after",
        );

        for (const stream of ["", "\uD800"]) {
          const served = yield* Effect.promise(() =>
            calls.wait({ stream, after: 0, reader: "program-1" }),
          );

          expect(
            yield* Schema.decodeUnknownEffect(WireWaited)(served).pipe(Effect.orDie),
            `${JSON.stringify(stream)}: Parked`,
          ).toEqual(Exit.succeed({ _tag: "Parked" }));
        }

        expect(parkedIn(standIn), "no row was kept or changed").toEqual(before.rows);
        expect(yield* revisionsOf(ledger), "a later read answers the same").toEqual(before.read);
        expect(
          yield* parked.wait("program-1", "a/b", Revision.make(0)),
          "a later wait answers as the stream holds",
        ).toEqual(
          (headsIn(standIn).get("a/b") ?? 0) > 0
            ? { _tag: "Ready", revision: headsIn(standIn).get("a/b") }
            : { _tag: "Parked" },
        );

        const woken = standIn.wakes().length;
        const head = headsIn(standIn).get(OUTSIDE) ?? 0;

        expect(
          yield* parked.wait("runner-9", OUTSIDE, Revision.make(head)),
          "a good reader parks",
        ).toEqual({
          _tag: "Parked",
        });
        yield* ledger.append(OUTSIDE, EntryId.make("after-the-guards"), { type: "T", body: {} });
        yield* backgroundDone(standIn);
        expect(standIn.wakes().slice(woken), "the next write wakes the good reader").toEqual([
          { reader: "runner-9", stream: OUTSIDE, revision: head + 1 },
        ]);
      }),
    ),
  draw({ fast: 3, full: 50 }, 120_000),
);

// ---- P10: a row that does not read back

/**
 * What P10 draws: rows whose reader is no name, each on a stream of the pool at or past its head by an offset, planted past the platform. A row is due only
 * after a write that kept an entry past it, as a parked row is: a write that kept nothing sweeps nothing.
 */
const badRowsTexture = Arbitrary.array(
  Arbitrary.all({ stream: between(0, POOL.length - 1), offset: between(0, 3) }),
  {
    minLength: 1,
    maxLength: 3,
  },
);

// P10. Plant: decode every due row inside the sweep's transaction and let one that does not decode fail it (the whole sweep rolls back and no good reader is
// woken again); keep a row that did not decode (it is due again at every write).
it.effect.prop(
  "P10 a row that does not read back never stops a wake: with rows whose reader is no name planted in the table beside the parks of (a), every write of (b) wakes exactly the good rows it passes, takes out each bad row it passes, and leaves for each one ledger.wake span with error.type BadRow and no reader",
  { texture: parksTexture, writes: writesTexture, bad: badRowsTexture },
  ({ texture, writes, bad }) =>
    Effect.gen(function* () {
      const watch = yield* watching;

      yield* Effect.scoped(
        Effect.gen(function* () {
          const standIn = yield* standInScoped();
          const { ledger, parked, model } = yield* parkedWorld(standIn, texture);
          const badRows = new Map<string, number>();

          for (const each of bad) {
            const stream = Arr.getUnsafe(POOL, each.stream);
            const after = (headsIn(standIn).get(stream) ?? 0) + each.offset;

            standIn.plant({ reader: "", stream, after });
            badRows.set(stream, Math.min(badRows.get(stream) ?? after, after));
          }

          for (const each of writesOf(writes)) {
            const before = standIn.wakes().length;
            const spans = watch.spans.length;

            yield* Effect.exit(write(ledger, each));
            yield* backgroundDone(standIn);

            const label = `write ${each.n}, ${each.kind}`;
            const heads = headsIn(standIn);
            const due = [...badRows].filter(([stream, after]) => (heads.get(stream) ?? 0) > after);

            for (const [stream] of due) {
              badRows.delete(stream);
            }

            const badSpans = watch.spans
              .slice(spans)
              .filter(
                (span) =>
                  span.name === "ledger.wake" && span.attributes.get("error.type") === "BadRow",
              );

            expect(
              sortedRows(standIn.wakes().slice(before)),
              `${label}: the good rows' wakes`,
            ).toEqual(sortedRows(model.woken(heads)));
            expect(badSpans.length, `${label}: one BadRow span per bad row it passed`).toBe(
              due.length,
            );
            expect(
              badSpans.map((span) => span.attributes.get("kalfa.ledger.reader")),
              `${label}: no reader on a BadRow span`,
            ).toEqual(due.map(() => undefined));
            expect(parkedIn(standIn), `${label}: the rows left`).toEqual(
              sortedRows([
                ...model.held(),
                ...[...badRows].map(([stream, after]) => ({ reader: "", stream, after })),
              ]),
            );

            if (each.n % 3 === 2) {
              yield* parkAll(parked, standIn, texture, model);
            }
          }
        }),
      ).pipe(Effect.withTracer(watch.tracer));
    }),
  draw({ fast: 3, full: 50 }, 120_000),
);
