// The takeover laws every journal passes, O1 to O4 and O10, called by `suite`: a journal opened again under the same key is owned by its newest open,
// counted on the journal and never by clock, so an older copy's next save is refused, writes nothing and ends its life with the defect
// `TakenOver`; two keys never take each other over; and a timer the older copy set fires on the newer open. Each law builds the journal fresh for each drawn run, opens the same key more than once
// on that one build, and moves the test clock between the opens, forward or back, so a rule that picks the owner by time picks wrong.
import { describe, expect, it } from "@effect/vitest";
import {
  Arbitrary,
  type Cause,
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  ErrorReporter,
  Exit,
  Fiber,
  Layer,
  Queue,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { logOf } from "../internal/journal.ts";
import { Journal, type Opened } from "../Journal.ts";
import * as Program from "../Program.ts";
import * as Tool from "../Tool.ts";
import {
  after,
  before,
  between,
  Count,
  counting,
  defectOf,
  fold,
  FIRST,
  kept,
  later,
  live,
  makeWorld,
  Move,
  on,
  opening,
  pick,
  runsOf,
  SEED,
  shown,
  starting,
  subject,
  draws,
} from "./support.test-support.ts";
import {
  Act,
  DAY,
  keptOn,
  life as timerLife,
  makeLab as timerLab,
  timers,
} from "./timers.test-support.ts";

/** A kind of journal, as the takeover laws reach it: a fresh, empty journal for each run. */
interface Made<E> {
  readonly journal: () => Layer.Layer<Journal, E>;
}

// ---- reading the log under an open

/** The records of the log an open sees, as the journal keeps them: every one, opens too, in order. */
const recordsOf = (opened: Opened) =>
  Effect.promise(async () => {
    const log = logOf(opened);
    const read = await log.journal.read(JSON.stringify([log.key, "log"]), 0);

    return read._tag === "read" ? read.entries.map((entry) => entry.record) : [];
  });

const Line = Schema.fromJsonString(
  Schema.Struct({ record: Schema.Struct({ _tag: Schema.String }) }),
);

const OpenLine = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.Struct({ _tag: Schema.Literal("opened"), count: Schema.Finite }),
  }),
);

/** The counts of the opens a log holds, in order. */
const opensOf = (records: ReadonlyArray<string>): ReadonlyArray<number> =>
  records.flatMap((text) => {
    const line = Schema.decodeUnknownOption(OpenLine)(text);

    return line._tag === "Some" ? [line.value.record.count] : [];
  });

/** The records of a log that are not opens. */
const savesOf = (records: ReadonlyArray<string>): ReadonlyArray<string> =>
  records.filter((text) => {
    const line = Schema.decodeUnknownOption(Line)(text);

    return line._tag === "None" || line.value.record._tag !== "opened";
  });

// ---- how a life ended

const TakenOverShape = Schema.Struct({
  _tag: Schema.Literal("TakenOver"),
  open: Schema.Finite,
  newest: Schema.Finite,
});

/** The open and the newest open a life's `TakenOver` defect names, when it ended with one, else what it ended with. */
const takenOverOf = (exit: Exit.Exit<unknown, unknown>) => {
  const defect = defectOf(exit);

  if (Exit.isFailure(exit) && Schema.is(TakenOverShape)(defect)) {
    return { open: defect.open, newest: defect.newest };
  }

  return { defect: Exit.isSuccess(exit) ? "none: the life ended well" : String(defect) };
};

// ---- the clock between the opens

const START = 1_700_000_000_000;

/** How the clock moves between two opens: not at all, forward, or back, by a drawn amount (c). */
const clocks = Arbitrary.all({
  kind: pick(["same", "forward", "back"] as const),
  by: between(1, 1_000_000_000),
});

type ClockMove = typeof clocks extends Arbitrary.Arbitrary<infer A> ? A : never;

const moveClock = (clock: ClockMove) => {
  switch (clock.kind) {
    case "same":
      return Effect.void;
    case "forward":
      return TestClock.adjust(Duration.millis(clock.by));
    case "back":
      return Effect.flatMap(Clock.currentTimeMillis, (now) => TestClock.setTime(now - clock.by));
  }
};

// ---- a life a law feeds one message at a time

/** The turns `until` looks in before it waits real time between looks. */
const TURNS = 200;

/**
 * Yields until `check` holds, then goes on; never holding dies, naming `what`. A journal in memory answers within a few turns; one over a
 * network answers in real time, which turns alone never reach, so past the first turns each look waits a real moment between.
 */
const until = (check: () => boolean, what: string, limit = 5_000) =>
  Effect.gen(function* () {
    for (let tick = 0; tick < limit; tick += 1) {
      if (check()) {
        return;
      }

      yield* tick < TURNS ? Effect.yieldNow : TestClock.withLive(Effect.sleep(Duration.millis(2)));
    }

    return yield* Effect.die(new Error(`never happened: ${what}`));
  });

/** A run call of a program the takeover laws use. */
type Run = (input: Stream.Stream<Move>) => Stream.Stream<unknown, unknown, Journal>;

/**
 * One life on an open, fed from a queue the law offers to, forked in the law's scope: what it showed, and its fiber, whose exit is how the life
 * ended.
 */
const feed = (run: Run, opened: Opened) =>
  Effect.gen(function* () {
    const queue = yield* Queue.make<Move, Cause.Done>();
    const outputs: Array<unknown> = [];
    const fiber = yield* Stream.fromQueue(queue).pipe(
      run,
      Stream.runForEach((output) =>
        Effect.sync(() => {
          outputs.push(output);
        }),
      ),
      Effect.provide(on(opened).pipe(Layer.provideMerge(ErrorReporter.layer([])))),
      Effect.exit,
      Effect.forkScoped,
    );

    /** Offers each message, and waits until the life showed `shows` outputs in all. */
    const give = (messages: ReadonlyArray<Move>, shows: number) =>
      Effect.andThen(
        Queue.offerAll(queue, messages),
        until(() => outputs.length >= shows, `the life showed ${shows} outputs`),
      );

    return { queue, outputs, fiber, give };
  });

// ---- the tool a step waits inside, after its outside work ran (s3)

/** How often the tool's work ran for each message, outside every journal, and the gate it waits at on its first run. */
const makeDesk = Effect.map(
  Effect.all([Deferred.make<void>(), Deferred.make<void>()]),
  ([entered, release]) => ({
    ran: new Map<number, number>(),
    entered,
    release,
  }),
);

type Desk = typeof makeDesk extends Effect.Effect<infer A> ? A : never;

/** A program whose step, for a `hold` message, uses a tool that does its work, then on its first run waits until the law lets it go. */
const working = (desk: Desk) => {
  const work = Tool.make("work", {
    parameters: Schema.Int,
    success: Schema.Int,
    execute: (id) =>
      Effect.gen(function* () {
        const runs = (desk.ran.get(id) ?? 0) + 1;

        desk.ran.set(id, runs);

        if (runs === 1) {
          yield* Deferred.succeed(desk.entered, undefined);
          yield* Deferred.await(desk.release);
        }

        return id * 10;
      }),
  });

  return Program.make("counting").pipe(
    Program.inputs(Move, (message) =>
      Effect.gen(function* () {
        const got = message.ending === "hold" ? yield* work(message.id) : 0;

        yield* Count.update((count) => count + 1 + got);
      }),
    ),
    Program.outputs(Schema.Finite, function* () {
      return yield* Count;
    }),
  );
};

/** The count `working` keeps after its messages: one for each, and ten times the id of each `hold` one. */
const worked = (messages: ReadonlyArray<Move>): number =>
  messages.reduce(
    (count, message) => count + 1 + (message.ending === "hold" ? message.id * 10 : 0),
    0,
  );

// ---- the generators

/** Where the newer open lands, against the older copy's next save (s), and which runs first after it: the older copy, or the newer life. */
const landings = Arbitrary.all({
  where: pick(["idle", "step", "tool", "init"] as const),
  first: pick(["older", "newer"] as const),
});

/** How a stale copy wakes (w): its same life gets more messages, or a new life starts on the old open. */
const wakings = Arbitrary.all({ how: pick(["same", "new"] as const), more: between(1, 3) });

/** A run of opens of one key (m): for each, how many saves it makes, and which older opens try a save after it. */
const runsOfOpens = Arbitrary.array(
  Arbitrary.all({
    saves: between(0, 2),
    tries: Arbitrary.array(between(0, 1_000), { maxLength: 2 }),
  }),
  { minLength: 2, maxLength: 5 },
);

/** Two keys of two processes of one program (n): two plain names, one a prefix of the other's parts, one part apart, one name started twice. */
const keyPairs = Arbitrary.all({
  base: pick(["tracker", "a", "ada/scout", "tracker:1"] as const),
  kind: pick(["plain", "prefix", "part", "again"] as const),
}).pipe(
  Arbitrary.map(({ base, kind }): readonly [string, string] => {
    switch (kind) {
      case "plain":
        return [base, `${base}-other`];
      case "prefix":
        return [base, `${base}/b`];
      case "part":
        return [`${base}/x`, `${base}/y`];
      case "again":
        return [`${base}#7f3a`, `${base}#91c0`];
    }
  }),
);

/**
 * The takeover laws, O1 to O4, as one Vitest `describe` block inside `suite`. Each builds the journal fresh for each drawn run and opens one key
 * on that build as many times as the law says.
 */
export const takeoverLaws = <E>(made: Made<E>, runs: number): void => {
  const check = { arbitrary: { runs: Math.min(runs, 50), seed: SEED } };

  /** The journal, built in the law's scope, at the law's start time. */
  const journalOf = Effect.gen(function* () {
    yield* TestClock.setTime(START);

    return Context.get(yield* Layer.build(made.journal()), Journal);
  });

  describe("takeover", () => {
    // O1. Plant: decide the owner by a time in the open, and (c) moved back is red; check ownership only at open, and it is red, the older
    // save is kept; map `TakenOver` to `ProgramUnavailable`, and it is red; let tea see `opened` records, and it is red, `invalid_ordering`.
    it.effect.prop(
      "O1 property: the newest open owns: for every place the newer open lands against the older copy's next save, idle, inside a step after its message was saved, inside a step after a tool's work ran, or inside the first init, and every clock move between the opens, the older copy's next save is refused, nothing of it is written, and its life ends with the defect TakenOver naming open 1 and newest 2; the newer open's life runs the step the older copy was on once more and its outputs and values equal a plain fold",
      { draw: draws, landing: landings, clock: clocks },
      ({ draw, landing, clock }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* journalOf;
            const older = yield* journal.open("taken");
            const world = yield* makeWorld;
            const desk = yield* makeDesk;
            const first = [...before(draw), ...later(draw, draw.before.length)];
            const k = subject(draw, first.length, "hold");
            const next = later(draw, k.id + 1);
            const init = opening(draw, "hold");
            const run: Run =
              landing.where === "tool"
                ? working(desk)()
                : landing.where === "init"
                  ? starting(world, init)()
                  : counting(world)();
            const shownFirst = landing.where === "tool" ? first.length : shown(first, FIRST).length;
            const one = yield* feed(run, older);

            if (landing.where !== "init") {
              yield* one.give(first, shownFirst);
            }

            if (landing.where === "step" || landing.where === "tool") {
              yield* Queue.offer(one.queue, k);
            }

            if (landing.where === "tool") {
              yield* Deferred.await(desk.entered);
            } else if (landing.where !== "idle") {
              yield* Deferred.await(world.entered);
            }

            yield* moveClock(clock);

            const newer = yield* journal.open("taken");
            const opened = yield* recordsOf(newer);
            // The input ends after the release, so a copy that was not refused ends well and the law sees it, never hangs.
            const letGo = Deferred.succeed(
              landing.where === "tool" ? desk.release : world.release,
              undefined,
            ).pipe(
              Effect.andThen(landing.where === "idle" ? Queue.offer(one.queue, k) : Effect.void),
              Effect.andThen(Queue.end(one.queue)),
            );

            if (landing.first === "older") {
              yield* letGo;
            }

            const ended = landing.first === "older" ? yield* Fiber.join(one.fiber) : undefined;
            const beforeNewer = yield* recordsOf(newer);
            const two = yield* live(run, newer, next);
            const afterNewer = yield* recordsOf(newer);

            if (landing.first === "newer") {
              yield* letGo;
            }

            const exit = ended ?? (yield* Fiber.join(one.fiber));

            expect(
              takenOverOf(exit),
              "the older copy's life ends with TakenOver, open 1, newest 2",
            ).toEqual({
              open: 1,
              newest: 2,
            });
            expect(
              landing.first === "older" ? beforeNewer : yield* recordsOf(newer),
              "nothing of the refused save is written",
            ).toEqual(landing.first === "older" ? opened : afterNewer);
            expect(Exit.isSuccess(two.exit), "the newer open's life ends well").toBe(true);

            switch (landing.where) {
              case "idle":
                expect(runsOf(world, "counting", k.id), "the refused message never ran").toBe(0);
                expect(two.outputs, "the newer life shows what a plain fold gives").toEqual(
                  shown(next, after(first)),
                );
                expect(yield* kept(newer), "and keeps it").toEqual(after([...first, ...next]));
                break;
              case "step": {
                const recovered = fold(after(first), k, 2).after;

                expect(
                  runsOf(world, "counting", k.id),
                  "the step the older copy was on ran once more",
                ).toBe(2);
                expect(two.outputs, "the newer life shows it first, then each new step").toEqual([
                  recovered,
                  ...shown(next, recovered),
                ]);
                expect(yield* kept(newer), "and keeps it").toEqual(after(next, recovered));
                break;
              }
              case "tool":
                expect(
                  desk.ran.get(k.id),
                  "the step's tool, whose answer was never kept, ran once more",
                ).toBe(2);
                expect(
                  two.outputs.at(-1),
                  "the newer life keeps the count a plain fold gives",
                ).toEqual(worked([...first, k, ...next]));
                break;
              case "init": {
                const started = fold(FIRST, init, 2).after;

                expect(runsOf(world, "counting", init.id), "the init ran once more").toBe(2);
                expect(
                  two.outputs,
                  "the newer life shows each step from the init's values",
                ).toEqual(shown(next, started));
                expect(yield* kept(newer), "and keeps them").toEqual(after(next, started));
                break;
              }
            }

            expect(opensOf(yield* recordsOf(newer)), "two opens, counted 1 and 2").toEqual([1, 2]);
          }),
        ),
      check,
    );

    // O2. Plant: count a new open at each new life of an old open, and it is red; refuse only after a conflict, never on a read that shows a
    // newer open, and the new-life case is red.
    it.effect.prop(
      "O2 property: a stale copy waking cannot take it back: after a newer open saved, the older open's same life given more messages, or a new life started on the older open, is refused at its first save with TakenOver naming open 1 and newest 2 and runs no body; the newer owner's values are unchanged; and an open made after it owns again",
      { draw: draws, waking: wakings, clock: clocks, later: clocks },
      ({ draw, waking, clock, later: second }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* journalOf;
            const world = yield* makeWorld;
            const program = counting(world)();
            const older = yield* journal.open("taken");
            const first = [...before(draw), ...later(draw, draw.before.length)];
            const theirs = later(draw, first.length + 10);
            const stale = Array.from({ length: waking.more }, (_, index) =>
              subject(draw, first.length + 100 + index, "ok"),
            );
            const fresh = later(draw, first.length + 200);
            const one = yield* feed(program, older);

            yield* one.give(first, shown(first, FIRST).length);

            if (waking.how === "new") {
              yield* Queue.end(one.queue);
              yield* Fiber.join(one.fiber);
            }

            yield* moveClock(clock);

            const newer = yield* journal.open("taken");
            const two = yield* live(program, newer, theirs);
            const owned = yield* kept(newer);
            const records = yield* recordsOf(newer);

            yield* moveClock(second);

            const exit =
              waking.how === "same"
                ? yield* Queue.offerAll(one.queue, stale).pipe(
                    Effect.andThen(Queue.end(one.queue)),
                    Effect.andThen(Fiber.join(one.fiber)),
                  )
                : (yield* live(program, older, stale)).exit;

            expect(Exit.isSuccess(two.exit), "the newer open's life ends well").toBe(true);
            expect(takenOverOf(exit), "the stale copy is refused at its first save").toEqual({
              open: 1,
              newest: 2,
            });
            expect(
              stale.map((message) => runsOf(world, "counting", message.id)),
              "and runs no body",
            ).toEqual(stale.map(() => 0));
            expect(yield* recordsOf(newer), "nothing of it is written").toEqual(records);
            expect(yield* kept(newer), "the newer owner's values are unchanged").toEqual(owned);

            const third = yield* journal.open("taken");
            const three = yield* live(program, third, fresh);

            expect(Exit.isSuccess(three.exit), "an open made after it owns again").toBe(true);
            expect(yield* kept(third), "and keeps what a plain fold gives").toEqual(
              after([...first, ...theirs, ...fresh]),
            );
          }),
        ),
      check,
    );

    // O3. Plant: keep the count in the layer, not on the log, and it is red on the ledger's rebuilt layer (L11); let an open reuse the newest
    // count, and it is red.
    it.effect.prop(
      "O3 property: opens are counted on the journal: for every run of 2 to 5 opens of one key, each followed by its saves and by saves tried by older opens, every tried save is refused with TakenOver naming its own open and the newest, runs no body and writes nothing; the opens' counts on the log run 1 to n; and the values kept are what a plain fold of the owners' saves gives",
      { draw: draws, drawn: runsOfOpens, clock: clocks },
      ({ draw, drawn, clock }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* journalOf;
            const world = yield* makeWorld;
            const program = counting(world)();
            const opens: Array<Opened> = [];
            const owned: Array<Move> = [];
            let id = 0;

            for (const [index, step] of drawn.entries()) {
              yield* moveClock(clock);

              const opened = yield* journal.open("taken");

              opens.push(opened);

              const saves = later(draw, id).slice(0, step.saves);

              id += 10;

              const life = yield* live(program, opened, saves);

              expect(Exit.isSuccess(life.exit), `open ${index + 1} owns: its saves are kept`).toBe(
                true,
              );
              owned.push(...saves);

              for (const tried of index === 0 ? [] : step.tries) {
                const older = tried % index;
                const records = yield* recordsOf(opened);
                const message = subject(draw, 1_000 + id, "ok");

                id += 1;

                const refused = yield* live(program, opens[older] ?? opened, [message]);

                expect(takenOverOf(refused.exit), `open ${older + 1}'s save is refused`).toEqual({
                  open: older + 1,
                  newest: index + 1,
                });
                expect(runsOf(world, "counting", message.id), "and runs no body").toBe(0);
                expect(yield* recordsOf(opened), "and writes nothing").toEqual(records);
              }
            }

            const last = opens.at(-1);
            const records = last === undefined ? [] : yield* recordsOf(last);

            expect(opensOf(records), "the opens are counted 1 to n").toEqual(
              drawn.map((_, index) => index + 1),
            );
            expect(
              last === undefined ? FIRST : yield* kept(last),
              "the values a plain fold of the owners' saves gives",
            ).toEqual(after(owned));
            expect(
              savesOf(records).length > 0 || owned.length === 0,
              "the saves are on the log",
            ).toBe(true);
          }),
        ),
      check,
    );

    // O4. Plant: key the memory journal's log by the key's first part, and the prefix and part pairs are red.
    it.effect.prop(
      "O4 property: two processes never take each other over: for every pair of keys of one program, plain, one a prefix of the other's parts, one part apart, or one name started twice, both lives run their messages side by side to the end, each shows and keeps what a plain fold of its own messages gives, and neither ends with TakenOver",
      { draw: draws, other: draws, keys: keyPairs },
      ({ draw, other, keys }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* journalOf;
            const mineWorld = yield* makeWorld;
            const theirWorld = yield* makeWorld;
            const mine = yield* journal.open(keys[0]);
            const theirs = yield* journal.open(keys[1]);
            const myMessages = [...before(draw), ...later(draw, draw.before.length)];
            const theirMessages = [
              ...before(other, 100),
              ...later(other, 100 + other.before.length),
            ];
            const one = yield* feed(counting(mineWorld)(), mine);
            const two = yield* feed(counting(theirWorld)(), theirs);
            const half = Math.ceil(myMessages.length / 2);

            yield* one.give(
              myMessages.slice(0, half),
              shown(myMessages.slice(0, half), FIRST).length,
            );
            yield* two.give(theirMessages, shown(theirMessages, FIRST).length);
            yield* one.give(myMessages.slice(half), shown(myMessages, FIRST).length);
            yield* Queue.end(one.queue);
            yield* Queue.end(two.queue);

            const ends = [yield* Fiber.join(one.fiber), yield* Fiber.join(two.fiber)];

            expect(
              ends.map((exit) => Exit.isSuccess(exit) || takenOverOf(exit)),
              "both lives end well, neither taken over",
            ).toEqual([true, true]);
            expect(one.outputs, "the first shows its own fold").toEqual(shown(myMessages, FIRST));
            expect(two.outputs, "the second shows its own").toEqual(shown(theirMessages, FIRST));
            expect(yield* kept(mine), "the first keeps its own").toEqual(after(myMessages));
            expect(yield* kept(theirs), "the second keeps its own").toEqual(after(theirMessages));
          }),
        ),
      check,
    );
    // O10. Plant: drop the Model's timers at a new open, and it is red: no timeout comes.
    it.effect.prop(
      "O10 property: a timer moves with the journal: for every timer length, lateness past it and clock move between the opens, a timer the older copy set fires once, on the newer open's life, with the point it was set for and its timer's delivery id, never on the older copy, whose life ends with TakenOver naming open 1 and newest 2, and the place keeps no timer after",
      { length: between(1, DAY), late: between(0, DAY), clock: clocks },
      ({ length, late, clock }) =>
        Effect.scoped(
          Effect.gen(function* () {
            const journal = yield* journalOf;
            const lab = yield* timerLab;
            const older = yield* journal.open("timed");
            const zero = yield* Clock.currentTimeMillis;
            // Longer than any clock move, so the older copy, still the owner, never sees its timer fall due before the newer open.
            const wait = 1_000_000_000 + length;
            const one = yield* timerLife(timers(lab)(), older);

            yield* one.send(
              Act.make({
                id: 0,
                calls: [{ _tag: "start", label: 0, when: { _tag: "millis", n: wait } }],
                end: "ok",
              }),
            );
            yield* one.probe(1);
            yield* moveClock(clock);

            const newer = yield* journal.open("timed");
            const two = yield* timerLife(timers(lab)(), newer);

            yield* two.probe(2);
            yield* TestClock.adjust(
              Math.max(0, zero + wait - (yield* Clock.currentTimeMillis)) + late,
            );
            yield* two.probe(3);

            const ref = lab.refs.get(0);

            expect(
              lab.fired.map((fired) => [fired.ref, fired.at, fired.delivery]),
              "one timeout, its point the one it was set for, under its timer's delivery id",
            ).toEqual([[ref, zero + wait, `timer:${ref}`]]);
            expect(
              lab.log.slice(lab.log.indexOf("probe-2") + 1),
              "the newer open's life runs it, between its own messages",
            ).toEqual([`timeout-${ref}`, "probe-3"]);
            expect(
              takenOverOf(yield* Fiber.await(one.fiber)),
              "the older copy's life ends taken over",
            ).toEqual({
              open: 1,
              newest: 2,
            });
            expect((yield* keptOn(newer)).timers, "the place keeps no timer").toEqual([]);
          }),
        ),
      { arbitrary: { runs: Math.min(runs, 30), seed: SEED } },
    );
  });
};
