// R1 to R6 and R13 to R15: the runner's wake (ticket 2146). A runner hosts processes in a Durable Object that sleeps between wakes: each wake
// loads what is due from the journal and the inbox on the Ledger, runs it, writes what the next wake needs, sets the one alarm and ends. Every
// law runs the runner's core in Node over the world of `Runner.test-support.ts`: a memory Ledger with Program's live-name admission, a KV storage
// and an alarm per place, parked waits whose wakes a law delivers or drops, and Effect's TestClock. A reset builds the runner anew over the same
// storage and Ledger, sharing no memory. No law needs workerd: the integration laws prove the platform.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Arbitrary, Clock, DateTime, Effect, type Schema } from "effect";
import { TestClock } from "effect/testing";

import { tracing } from "../laws/support.test-support.ts";
import {
  Add,
  Arm,
  between,
  check,
  counterCall,
  keeperCall,
  nameOf,
  pick,
  runsOf,
  type World,
  world,
} from "./Runner.test-support.ts";

const PLACE = "place-a";

/** Short times, so a drawn script crosses several rechecks. */
const SETTINGS = { recheck: "2 seconds", retry: "1 second" } as const;

const RECHECK = 2_000;

const RETRY = 1_000;

/** The names of the hosted processes a script draws: a counter, a keeper with args, a second counter. */
const NAMES = ["c:0", "k:1", "c:2"] as const;

/** One move of a drawn script. */
type Move =
  | {
      readonly _tag: "append";
      readonly to: number;
      readonly message: "add" | "arm";
      readonly value: number;
      readonly quiet: boolean;
    }
  | { readonly _tag: "wake"; readonly cause: "alarm" | "stream" | "start" }
  | { readonly _tag: "advance"; readonly millis: number }
  | { readonly _tag: "reset" }
  | { readonly _tag: "cut"; readonly to: number };

const oneOf = <A>(choices: ReadonlyArray<Arbitrary.Arbitrary<A>>): Arbitrary.Arbitrary<A> =>
  Arbitrary.flatMap(pick(choices), (choice) => choice);

/** (a) scripts with (r) resets, (l) lost wakes and (t) timers: up to three processes of two programs. */
const scripts = Arbitrary.all({
  hosted: between(1, 3),
  since: between(0, 3 * RECHECK),
  moves: Arbitrary.array(
    oneOf<Move>([
      Arbitrary.map(
        Arbitrary.all({
          to: between(0, 2),
          message: pick(["add", "arm"] as const),
          value: between(0, 3 * RECHECK),
          quiet: pick([false, false, true]),
        }),
        (drawn): Move => ({ _tag: "append", ...drawn }),
      ),
      Arbitrary.map(pick(["alarm", "stream", "start"] as const), (cause): Move => ({
        _tag: "wake",
        cause,
      })),
      Arbitrary.map(between(0, 2 * RECHECK), (millis): Move => ({ _tag: "advance", millis })),
      Arbitrary.map(pick([0]), (): Move => ({ _tag: "reset" })),
      Arbitrary.map(between(0, 2), (to): Move => ({ _tag: "cut", to })),
    ]),
    { minLength: 1, maxLength: 14 },
  ),
});

type Script = typeof scripts extends Arbitrary.Arbitrary<infer A> ? A : never;

/** What a script should leave in each process: the sum of its adds, and how many timers it set, the keeper's init timer among them. */
interface Fold {
  total: number;
  fired: number;
  readonly ids: Array<string>;
}

/** Starts the script's processes at `PLACE`. */
const startAll = (w: World, script: Script) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;

    for (const name of NAMES.slice(0, script.hosted)) {
      const call = name.startsWith("k")
        ? keeperCall(name, { label: name, since: DateTime.makeUnsafe(now + script.since) })
        : counterCall(name);
      const answer = yield* w.start(PLACE, call);

      expect(answer._tag, `${name} started`).toBe("started");
    }
  });

/** Plays a script's moves, and gives the plain fold of what it appended, by process. */
const play = (w: World, script: Script) =>
  Effect.gen(function* () {
    const folds = new Map<string, Fold>(
      NAMES.slice(0, script.hosted).map((name) => [
        name,
        { total: 0, fired: name.startsWith("k") ? 1 : 0, ids: [] },
      ]),
    );
    let others = 0;

    for (const [index, move] of script.moves.entries()) {
      switch (move._tag) {
        case "append": {
          const name = NAMES[move.to % script.hosted] ?? "c:0";
          const fold = folds.get(name);
          const id = `${name.replace(":", "-")}-${index}`;
          const message =
            move.message === "add" ? Add.make({ n: move.value }) : Arm.make({ after: move.value });

          yield* Effect.orDie(w.append(name, message, id));
          fold?.ids.push(id);

          if (fold !== undefined) {
            if (move.message === "add") {
              fold.total += move.value;
            } else {
              fold.fired += 1;
            }
          }

          yield* w.deliver(() => move.quiet);
          break;
        }
        case "wake":
          if (move.cause === "alarm") {
            yield* w.alarm(PLACE);
          } else if (move.cause === "stream") {
            yield* w.woken(PLACE, "inbox/nobody");
          } else {
            others += 1;
            yield* w.start(PLACE, counterCall(`other:${others}`));
          }

          yield* w.deliver();
          break;
        case "advance":
          yield* TestClock.adjust(move.millis);
          break;
        case "reset":
          yield* w.reset(PLACE);
          break;
        case "cut": {
          const name = NAMES[move.to % script.hosted] ?? "c:0";

          yield* w.cut(PLACE, name, `${name.replace(":", "-")}-hold-${index}`);
          break;
        }
      }
    }

    return folds;
  });

// R1. Plant: keep the cursor in an instance field of the runner, not the Model (a reset hands an entry in again: a body runs twice); read the
// inbox past the row's hint, not the Model's cursor (a wake cut after a record and before the row's write takes the entry again).
it.effect.prop(
  "R1 property: for any script of appends, lost wakes, wakes of every cause, clock moves and resets anywhere, after a final run of the alarm each process's states equal the plain fold of its inbox messages and its timeouts, each step body ran once per delivery id, and each journal holds the one open a single instance writes",
  { script: scripts },
  ({ script }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* startAll(w, script);

      const folds = yield* play(w, script);

      yield* TestClock.adjust(10 * RECHECK);
      yield* w.ring(PLACE, 6);

      for (const [name, fold] of folds) {
        const model = yield* w.model(PLACE, name);

        expect(model.states["total"] ?? 0, `${name}: the sum of its adds`).toBe(fold.total);
        expect(model.states["fired"] ?? 0, `${name}: one timeout per timer`).toBe(fold.fired);

        for (const id of fold.ids) {
          expect(runsOf(w.lab, id), `${name}: the body of ${id} ran once`).toBe(1);
        }
      }

      for (const id of w.lab.held) {
        expect(runsOf(w.lab, id), `the cut body of ${id} ran once more`).toBe(2);
      }

      expect(
        w.lab.runs.filter((id) => !w.lab.held.includes(id)).length,
        "no other body ran twice",
      ).toBe(new Set(w.lab.runs.filter((id) => !w.lab.held.includes(id))).size);

      for (const row of yield* w.rows(PLACE)) {
        const opens = (yield* w.entries(`journal/${row.journal}`)).filter(
          (entry) => entry.type === "opened",
        );

        expect(opens.length, `${row.process}: one open, as one instance writes`).toBe(1);
      }
    }).pipe(Effect.scoped),
  check(40),
);

// R2. Plant: set the guard alarm after the work, not before (the cut wake set no alarm). The cut step's entry is always past the row's cursor
// hint, written only after a whole life, so the next wake finds it as new mail with no mark of its own.
it.effect.prop(
  "R2 property: a wake cut inside a step: the guard alarm was set at most `retry` ahead before the journal was opened, and the next wake of any cause, an alarm with no new entry among them, after a reset or not, runs that step's body exactly once more and no earlier body",
  {
    before: between(0, 3),
    reset: pick([false, true]),
    cause: pick(["alarm", "stream", "start"] as const),
  },
  ({ before, reset, cause }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.start(PLACE, counterCall("c:0"));

      for (let index = 0; index < before; index += 1) {
        yield* Effect.orDie(w.append("c:0", Add.make({ n: index }), `early-${index}`));
        yield* w.deliver();
      }

      const mark = w.events.length;
      const now = yield* Clock.currentTimeMillis;

      yield* w.cut(PLACE, "c:0", "held");

      const during = w.events.slice(mark);

      expect(during[0], "the guard alarm is the wake's first act").toBe(`alarm ${now + RETRY}`);
      expect(
        during.findIndex((event) => event.startsWith("append journal/")),
        "and comes before the journal is written",
      ).toBeGreaterThan(0);

      if (reset) {
        yield* w.reset(PLACE);
      }

      if (cause === "alarm") {
        yield* TestClock.adjust(RETRY);
        yield* w.alarm(PLACE);
      } else if (cause === "stream") {
        yield* w.woken(PLACE, "inbox/nobody");
      } else {
        yield* w.start(PLACE, counterCall("other:1"));
      }

      expect(runsOf(w.lab, "held"), "the cut body ran once more").toBe(2);

      for (let index = 0; index < before; index += 1) {
        expect(runsOf(w.lab, `early-${index}`), `early-${index} ran once`).toBe(1);
      }
    }).pipe(Effect.scoped),
  check(20),
);

/** The timers a script set, by process, as points, and what is left once the clock passed `now`. */
const unfired = (timers: ReadonlyArray<number>, now: number) => timers.filter((at) => at > now);

// R3. Plant: take the last served row's timer, not the minimum; leave `recheck` out of the minimum (a quiet runner sets no alarm).
it.effect.prop(
  "R3 property: after each wake the alarm is the earliest of every hosted process's earliest timer, now plus recheck, and now when a process had more entries than its batch; with no hosted process there is no alarm",
  {
    hosted: between(0, 3),
    batch: between(1, 3),
    steps: Arbitrary.array(
      Arbitrary.all({
        to: between(0, 2),
        after: between(0, 3 * RECHECK),
        backlog: between(0, 4),
        wait: between(0, RECHECK),
      }),
      { minLength: 1, maxLength: 6 },
    ),
  },
  ({ hosted, batch, steps }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: { ...SETTINGS, batch } });
      const timers = new Map<string, Array<number>>();
      const appended = new Map<string, Array<string>>();

      for (const name of ["c:0", "c:1", "c:2"].slice(0, hosted)) {
        yield* w.start(PLACE, counterCall(name));
        timers.set(name, []);
        appended.set(name, []);
      }

      if (hosted === 0) {
        yield* w.woken(PLACE, "inbox/nobody");
        expect((yield* w.at(PLACE)).alarm, "no hosted process, no alarm").toBeUndefined();

        return;
      }

      for (const [index, step] of steps.entries()) {
        const name = `c:${step.to % hosted}`;
        const now = yield* Clock.currentTimeMillis;
        const id = `arm-${index}`;

        yield* Effect.orDie(w.append(name, Arm.make({ after: step.after }), id));
        appended.get(name)?.push(id);

        for (let more = 0; more < step.backlog; more += 1) {
          const extra = `add-${index}-${more}`;

          yield* Effect.orDie(w.append(name, Add.make({ n: 1 }), extra));
          appended.get(name)?.push(extra);
        }

        // Only the first wake is handed on: the rest are the backlog's, lost, so the batch decides what is left.
        yield* w.deliver((wake) => wake > 0);

        const after = yield* Clock.currentTimeMillis;

        if (w.lab.runs.includes(id)) {
          timers.get(name)?.push(now + step.after);
        }

        const left = [...appended.values()].some((ids) =>
          ids.some((one) => !w.lab.runs.includes(one)),
        );
        const earliest = Math.min(
          ...[...timers.values()].flatMap((points) => unfired(points, after)),
        );
        const expected = left ? after : Math.min(earliest, after + RECHECK);

        expect((yield* w.at(PLACE)).alarm, `after step ${index}`).toBe(expected);

        // The rest of the backlog is taken before the next step, so each step starts with none left.
        yield* w.ring(PLACE, 3 * steps.length + 6);

        for (const [owner, ids] of appended) {
          const fired = ids.filter(
            (one) => one.startsWith("arm-") && w.lab.runs.includes(one),
          ).length;

          expect(fired, `${owner}: every arm taken`).toBe(
            ids.filter((one) => one.startsWith("arm-")).length,
          );
        }

        yield* TestClock.adjust(step.wait);
      }
    }).pipe(Effect.scoped),
  check(30),
);

// R4. Plant: fire the timers due within a slack of now (the early wake fires one); fire with the clock read once before boot (a timer due at the
// wake's time is missed). The `at` a timeout carries is the point it was set for, not the time it fired.
it.effect.prop(
  "R4 property: a timer that fell due while the object slept is handled once, late, its timeout carrying the time it was set for; a wake before that time fires nothing and leaves the alarm at it",
  {
    since: between(1, 3 * RECHECK),
    after: between(1, 3 * RECHECK),
    early: between(0, 99),
    late: between(0, 3 * RECHECK),
    reset: pick([false, true]),
  },
  ({ since, after, early, late, reset }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const start = yield* Clock.currentTimeMillis;

      yield* w.start(
        PLACE,
        keeperCall("k:0", { label: "k", since: DateTime.makeUnsafe(start + since) }),
      );
      yield* w.start(PLACE, counterCall("c:1"));
      yield* Effect.orDie(w.append("c:1", Arm.make({ after }), "arm"));
      yield* w.deliver();

      const points = [start + since, start + after];
      const first = Math.min(...points);

      // A wake before the first timer: a fraction of the way there.
      yield* TestClock.adjust(Math.floor(((first - start) * early) / 100));

      if ((yield* Clock.currentTimeMillis) < first) {
        yield* w.woken(PLACE, "inbox/nobody");
        expect(w.lab.timeouts, "a wake before the timer fires nothing").toEqual([]);
        expect((yield* w.at(PLACE)).alarm, "and leaves the alarm at it").toBe(
          Math.min(first, (yield* Clock.currentTimeMillis) + RECHECK),
        );
      }

      if (reset) {
        yield* w.reset(PLACE);
      }

      yield* TestClock.setTime(Math.max(...points) + late);
      yield* w.woken(PLACE, "inbox/nobody");
      yield* w.ring(PLACE, 2);

      expect(
        w.lab.timeouts.map((one) => one.at).toSorted((a, b) => a - b),
        "each timer once, carrying the point it was set for",
      ).toEqual(points.toSorted((a, b) => a - b));
    }).pipe(Effect.scoped),
  check(30),
);

// R5. Plant: drive the wake with `runLife`'s in-memory sleeper (a wake that leaves a timer starts a sleep).
it.effect.prop(
  "R5 property: no sleep and no fiber outlive a wake: under a counting Clock, wakes that leave timers start no sleep, and once they ended, moving the clock far on runs no body and writes nothing",
  { after: Arbitrary.array(between(1, 3 * RECHECK), { minLength: 1, maxLength: 4 }) },
  ({ after }) =>
    Effect.gen(function* () {
      const base = yield* Clock.Clock;
      let sleeps = 0;
      const counting: Clock.Clock = {
        currentTimeMillisUnsafe: () => base.currentTimeMillisUnsafe(),
        currentTimeMillis: base.currentTimeMillis,
        currentTimeNanosUnsafe: () => base.currentTimeNanosUnsafe(),
        currentTimeNanos: base.currentTimeNanos,
        monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: base.monotonicTimeNanos,
        sleep: (duration) => {
          sleeps += 1;

          return base.sleep(duration);
        },
      };
      const w = yield* world({ settings: SETTINGS });

      yield* Effect.gen(function* () {
        yield* w.start(PLACE, counterCall("c:0"));

        for (const [index, millis] of after.entries()) {
          yield* Effect.orDie(w.append("c:0", Arm.make({ after: millis }), `arm-${index}`));
          yield* w.deliver();
        }
      }).pipe(Effect.provideService(Clock.Clock, counting));

      expect(sleeps, "no wake started a sleep").toBe(0);

      const runs = w.lab.runs.length;
      const events = w.events.length;

      yield* TestClock.adjust(100 * RECHECK);

      expect(w.lab.runs.length, "no body ran once the wakes ended").toBe(runs);
      expect(w.events.length, "and nothing was written").toBe(events);
    }).pipe(Effect.scoped),
  check(20),
);

// R6. Plant: serve only the process whose stream the wake named (an entry whose wake was lost waits for its own next wake).
it.effect.prop(
  "R6 property: an entry whose wake was lost is handled at the next wake of any cause: an alarm, a start of another name, or a wake for another stream",
  { lost: between(1, 3), cause: pick(["alarm", "start", "stream"] as const) },
  ({ lost, cause }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });

      yield* w.start(PLACE, counterCall("c:0"));
      yield* w.start(PLACE, counterCall("c:1"));

      for (let index = 0; index < lost; index += 1) {
        yield* Effect.orDie(w.append("c:0", Add.make({ n: 1 }), `lost-${index}`));
      }

      yield* w.deliver(() => true);
      expect(w.lab.runs, "nothing handled while the wakes are lost").toEqual([]);

      if (cause === "alarm") {
        yield* TestClock.adjust(RECHECK);
        yield* w.alarm(PLACE);
      } else if (cause === "start") {
        yield* w.start(PLACE, counterCall("c:2"));
      } else {
        yield* Effect.orDie(w.append("c:1", Add.make({ n: 1 }), "other"));
        yield* w.deliver();
      }

      for (let index = 0; index < lost; index += 1) {
        expect(runsOf(w.lab, `lost-${index}`), `lost-${index} handled`).toBe(1);
      }
    }).pipe(Effect.scoped),
  check(20),
);

// R13. Plant: leave the alarm at the recheck when the batch ran out (the rest waits a whole recheck).
it.effect.prop(
  "R13 property: a backlog past the batch: one wake takes `batch` entries per process, in order, and sets the alarm to now; every entry is taken, in order, after ceil(n / batch) wakes",
  { batch: between(1, 4), times: between(0, 3), extra: between(0, 3) },
  ({ batch, times, extra }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: { ...SETTINGS, batch } });
      const n = times * batch + extra;
      const ids = Array.from({ length: n }, (_, index) => `b-${index}`);

      yield* w.start(PLACE, counterCall("c:0"));

      for (const id of ids) {
        yield* Effect.orDie(w.append("c:0", Add.make({ n: 1 }), id));
      }

      yield* w.deliver(() => true);

      const wakes = Math.ceil(n / batch);

      for (let wake = 1; wake <= wakes; wake += 1) {
        yield* w.woken(PLACE, "inbox/nobody");
        expect(w.lab.runs, `after wake ${wake}, the first ${wake * batch} in order`).toEqual(
          ids.slice(0, wake * batch),
        );

        if (wake * batch < n) {
          expect((yield* w.at(PLACE)).alarm, "the batch ran out: the alarm is now").toBe(
            yield* Clock.currentTimeMillis,
          );
        }
      }

      expect(w.lab.runs, "every entry, in order").toEqual(ids);
    }).pipe(Effect.scoped),
  check(30),
);

// R14. Plant: a floor of 0 (the new start takes the old start's mail).
it.effect.prop(
  "R14 property: mail placed on the inbox before this start's `started` fact, by an earlier start of the name that ended, is never handed to it; mail after it is",
  { old: between(1, 4), fresh: between(0, 3) },
  ({ old, fresh }) =>
    Effect.gen(function* () {
      const w = yield* world({ settings: SETTINGS });
      const name = nameOf("c:0");
      const facts = `processes/${name}`;
      const write = (id: string, type: string, body: Schema.Json) =>
        Effect.orDie(w.raw.append(facts, EntryId.make(id), { type, body }));

      yield* write("started:old", "started", {
        _tag: "started",
        pid: "old",
        process: name,
        program: "counter",
        place: "elsewhere",
        journal: "c:0#old",
      });

      for (let index = 0; index < old; index += 1) {
        yield* Effect.orDie(w.append("c:0", Add.make({ n: 100 }), `old-${index}`));
      }

      yield* write("exited:old", "exited", {
        _tag: "exited",
        pid: "old",
        reason: { _tag: "normal" },
      });
      w.pending.length = 0;

      expect((yield* w.start(PLACE, counterCall("c:0")))._tag, "the name starts again").toBe(
        "started",
      );

      for (let index = 0; index < fresh; index += 1) {
        yield* Effect.orDie(w.append("c:0", Add.make({ n: 1 }), `new-${index}`));
        yield* w.deliver();
      }

      yield* w.ring(PLACE, 2);

      expect(w.lab.runs, "only this start's mail").toEqual(
        Array.from({ length: fresh }, (_, index) => `new-${index}`),
      );
    }).pipe(Effect.scoped),
  check(20),
);

// R15. Plant: fork the serve loop out of the wake's span (a step's span is no child of it); drop the cause attribute; count rows served, not
// rows read (a quiet wake says 0 hosted).
it.effect.prop(
  "R15 property: each wake is one program.cloudflare.wake span with its cause, its place, the rows it read and the inbox entries it handled; every program.step of the wake is under it; a wake with nothing to do is one span too",
  { script: scripts },
  ({ script: drawn }) =>
    Effect.gen(function* () {
      // A cut wake ends its span with no counts: this law counts whole wakes, and R1 and R2 cut them.
      const script = { ...drawn, moves: drawn.moves.filter((move) => move._tag !== "cut") };
      const traced = tracing();
      const w = yield* world({ settings: SETTINGS });

      yield* Effect.gen(function* () {
        yield* w.woken(PLACE, "inbox/nobody");
        yield* startAll(w, script);
        yield* play(w, script);
        yield* w.ring(PLACE, 2);
      }).pipe(Effect.withTracer(traced.tracer));

      const spans = traced.spans();
      const wakes = spans.filter((span) => span.name === "program.cloudflare.wake");
      const byId = new Map(spans.map((span) => [span.spanId, span]));
      const wakeOf = (spanId: string | undefined): string | undefined => {
        let current = spanId === undefined ? undefined : byId.get(spanId);

        while (current !== undefined) {
          if (current.name === "program.cloudflare.wake") {
            return current.spanId;
          }

          current = current.parent === undefined ? undefined : byId.get(current.parent);
        }

        return undefined;
      };

      expect(wakes.length, "one span per wake").toBe(w.doors.count);
      expect(
        wakes[0]?.attributes.get("kalfa.program.cloudflare.hosted"),
        "the first wake, with nothing to do",
      ).toBe(0);

      for (const wake of wakes) {
        expect(["start", "ledger", "alarm"], "its cause").toContain(
          wake.attributes.get("kalfa.program.cloudflare.cause"),
        );
        expect(wake.attributes.get("kalfa.program.place"), "its place").toBe(PLACE);
      }

      for (const step of spans.filter((span) => span.name === "program.step")) {
        expect(wakeOf(step.spanId), "a step is under a wake").toBeDefined();
      }

      const taken = wakes.reduce(
        (sum, wake) => sum + Number(wake.attributes.get("kalfa.program.cloudflare.taken")),
        0,
      );
      const inbox = w.lab.runs.filter((id) => !id.startsWith("timer:")).length;

      expect(taken, "the entries handled, counted once").toBe(inbox);

      const alarms = wakes.filter(
        (wake) => wake.attributes.get("kalfa.program.cloudflare.cause") === "alarm",
      );

      for (const wake of alarms) {
        expect(
          wake.attributes.get("kalfa.program.cloudflare.hosted"),
          "an alarm wake read every row",
        ).toBe((yield* w.rows(PLACE)).length);
      }
    }).pipe(Effect.scoped),
  check(20),
);
