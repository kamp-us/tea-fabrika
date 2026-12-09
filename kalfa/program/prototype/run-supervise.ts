// PROTOTYPE, throwaway, never merged. Do `Program.supervise` and Process timers still work on a program written in variant A's shape?
// Two small variant A programs, run on today's runtime with the memory journal and the memory Supervisor records, the way
// `Supervise.test.ts` and `Timer.test.ts` run things, but on the real clock. Run from kalfa/program: node prototype/run-supervise.ts
import { Cause, Clock, Duration, Effect, Exit, Layer, Ref, Schedule, Schema, Stream } from "effect";
import { Journal, Process, Program, State } from "../src/index.ts";
import { SupervisorMemory } from "../src/SupervisorMemory.ts";
import * as Input from "./input.ts";
import { Coder, Edited, Files, Now, Pushed, pay, RunTests, Spent, Started, Status, touch } from "./shared.ts";
import * as A from "./variant-a-program.ts";

// ── the faults: which step body dies on which of its runs ──────────────────

/** A defect with its own class, so the Supervisor's record names it. */
class Crash extends Error {
  override readonly name = "Crash";
}

/** How many times each step key's body ran, and, for a key in `faults`, how many of its first runs die. */
const runs = new Map<string, number>();
const faults = new Map<string, number>();
const log: Array<string> = [];

/** Notes one run of a step body; the caller then dies with `dieIf` when the fault plan says so. */
const ran = (key: string) => {
  const n = (runs.get(key) ?? 0) + 1;
  runs.set(key, n);
  return n;
};

/** Dies on the first `faults.get(key)` runs of the body at `key`, after the body did its work. */
const dieIf = (key: string) =>
  Effect.suspend(() => {
    const n = runs.get(key) ?? 0;
    if (n <= (faults.get(key) ?? 0)) {
      log.push(`  ${key}: run ${n} dies`);
      return Effect.die(new Crash(`${key} died on run ${n}`));
    }
    log.push(`  ${key}: run ${n} ends well`);
    return Effect.void;
  });

const reset = (plan: Record<string, number>) => {
  runs.clear();
  faults.clear();
  log.length = 0;
  for (const [key, n] of Object.entries(plan)) faults.set(key, n);
};

// ── part 1: a variant A program under Program.supervise ────────────────────

export const Ship = A.make("ship", {
  args: Schema.Struct({ ticket: Schema.Finite }),
  inputs: [Edited, Pushed],
  outputs: { status: Now, files: Files, spent: Spent },
});

export const ship = Ship.toLayer(
  Effect.gen(function* () {
    const { ticket } = yield* Ship.args;

    return Ship.of({
      edited: Effect.fn(function* ({ file, spent }) {
        const key = `edited ${file} $${spent}`;
        ran(key);
        yield* touch(file);
        yield* pay(spent);
        yield* dieIf(key);
      }),
      pushed: Effect.fn(function* ({ head, spent }) {
        const key = `pushed ${head} (ticket ${ticket})`;
        ran(key);
        yield* pay(spent);
        const { passed, failed } = yield* RunTests({ head }); // a Tool: its answer is kept on the journal
        yield* Now.set(failed === 0 ? Status.cases.pushed.make({ head }) : Status.cases.testing.make({ passed, failed }));
        yield* dieIf(key); // dies after the tool answered and after the state writes
      }),
    });
  }),
);

/** The supervised program: variant A's `toLayer` value, piped straight into the shipped combinator. */
const supervisedShip = ship.pipe(Program.supervise({ restart: Schedule.recurs(2) }));

const shipMessages = [
  Started.make({}),
  Edited.make({ file: "a.ts", spent: 0.12 }),
  Pushed.make({ head: "a1f3", spent: 0.03 }),
  Edited.make({ file: "b.ts", spent: 0.19 }),
];

const label = (m: any) =>
  m._tag === "started" ? "started" : m._tag === "edited" ? `edited ${m.file} $${m.spent}` : `pushed ${m.head} $${m.spent}`;

const status = (s: any) => (s._tag === "testing" ? `testing ${s.passed}/${s.failed}` : s._tag === "pushed" ? `pushed ${s.head}` : s._tag);

const record = (r: any) =>
  r._tag === "restart"
    ? `restart #${r.restarts} of ${r.process}, ${r.reason.class}, wait ${r.wait}ms`
    : r._tag === "stop"
      ? `stop of ${r.process} after ${r.restarts} restarts, ${r.reason.class}`
      : r._tag;

const shipScenario = (title: string, plan: Record<string, number>) =>
  Effect.gen(function* () {
    reset(plan);
    const testRuns = yield* Ref.make<ReadonlyArray<string>>([]);
    const coder = Coder.of({
      briefs: yield* Ref.make<ReadonlyArray<string>>([]),
      test: (head: string) => Ref.update(testRuns, (r) => [...r, head]).pipe(Effect.as({ passed: 12, failed: 1 })),
    });

    console.log(`\n== ${title}`);
    console.log(`   faults: ${JSON.stringify(plan)}`);
    const outputs: Array<string> = [];
    const exit = yield* Stream.fromIterable(shipMessages).pipe(
      supervisedShip({ ticket: 7 }),
      Stream.runForEach((out) =>
        Effect.sync(() => {
          outputs.push(`${status(out.status).padEnd(13)} ${out.files.join(",").padEnd(8)} ${out.spent.toFixed(2)}`);
        }),
      ),
      Effect.provideService(Coder, coder),
      Effect.exit,
    );
    const records = yield* Effect.flatMap(SupervisorMemory, (m) => m.records);

    console.log("   step runs, in order:");
    for (const line of log) console.log(`   ${line}`);
    console.log("   outputs (status, files, spent), one per message:");
    outputs.forEach((o, i) => console.log(`     ${label(shipMessages[i]).padEnd(18)} | ${o}`));
    console.log("   supervisor records:");
    for (const r of records) console.log(`     ${record(r)}`);
    console.log("   test runs:", yield* Ref.get(testRuns));
    console.log(
      "   stream ended:",
      Exit.isSuccess(exit) ? "well" : `failed: ${Cause.pretty(exit.cause).split("\n")[0]}`,
    );
  }).pipe(Effect.provide(Layer.mergeAll(Journal.layerMemory, SupervisorMemory.layer)));

// ── part 2: a variant A program that sets, reads and cancels timers ────────

const Wait = Input.make("wait", { label: Schema.String, ms: Schema.Finite });
const Forget = Input.make("forget", { label: Schema.String });

/** The timers still pending, by label: the timeout message carries only a ref, so the program keeps the label itself. */
const Waiting = State.make("waiting", {
  schema: Schema.Record(Schema.String, Process.Ref),
  defaultValue: (): Readonly<Record<string, typeof Process.Ref.Type>> => ({}),
});
const Fired = State.make("fired", { schema: Schema.Array(Schema.String), defaultValue: (): ReadonlyArray<string> => [] });

const without = (w: Readonly<Record<string, typeof Process.Ref.Type>>, label: string) =>
  Object.fromEntries(Object.entries(w).filter(([k]) => k !== label));

const t0 = { at: 0 };
const ms = () => `${String(Date.now() - t0.at).padStart(4)}ms`;
const short = (ref: string) => ref.slice(0, 8);

export const Nudge = A.make("nudge", {
  args: Schema.Struct({ owner: Schema.String }),
  inputs: [Wait, Forget, Process.Timeout], // the timer's message must be listed, or toLayer gives the NotListed error type
  outputs: { waiting: Waiting, fired: Fired },
});

export const nudge = Nudge.toLayer(
  Effect.gen(function* () {
    const { owner } = yield* Nudge.args;

    return Nudge.of({
      // `started` is a step, so the timer here is a tool use: kept on the journal, the same ref if the step runs again.
      started: Effect.fn(function* () {
        const ref = yield* Process.startTimer(Duration.millis(60));
        yield* Waiting.update((w) => ({ ...w, [`hello ${owner}`]: ref }));
        log.push(`${ms()} started: timer "hello ${owner}" ref ${short(ref)}`);
      }),
      wait: Effect.fn(function* ({ label, ms: after }) {
        const key = `wait ${label}`;
        const n = ran(key);
        const ref = yield* Process.startTimer(Duration.millis(after));
        log.push(`${ms()} wait ${label} run ${n}: ref ${short(ref)}`);
        yield* Waiting.update((w) => ({ ...w, [label]: ref }));
        yield* dieIf(key);
      }),
      forget: Effect.fn(function* ({ label }) {
        const ref = (yield* Waiting)[label];
        log.push(`${ms()} forget ${label}: ${ref === undefined ? "no such timer, nothing to cancel" : `cancel ref ${short(ref)}`}`);
        if (ref !== undefined) yield* Process.cancelTimer(ref);
        yield* Waiting.update((w) => without(w, label));
      }),
      timeout: Effect.fn(function* ({ ref, at }) {
        const waiting = yield* Waiting;
        const label = Object.entries(waiting).find(([, r]) => r === ref)?.[0] ?? `unknown ${short(ref)}`;
        log.push(`${ms()} timeout ${label}: ref ${short(ref)}, set for +${at.epochMilliseconds - t0.at}ms`);
        yield* Fired.update((f) => [...f, label]);
        yield* Waiting.update((w) => without(w, label));
      }),
    });
  }),
);

const supervisedNudge = nudge.pipe(Program.supervise({ restart: Schedule.recurs(2) }));

/** Each message after a pause from the one before it, then the input stays open `tail` ms, then ends. */
const timed = (script: ReadonlyArray<readonly [number, any]>, tail: number) =>
  Stream.fromIterable(script).pipe(
    Stream.mapEffect(([pause, message]) => Effect.as(Effect.sleep(Duration.millis(pause)), message)),
    Stream.concat(Stream.fromEffect(Effect.sleep(Duration.millis(tail))).pipe(Stream.drain)),
  );

const nudgeScript = [
  [0, Started.make({})], // sets "hello ada", 60 ms
  [0, Wait.make({ label: "a", ms: 100 })],
  [0, Wait.make({ label: "b", ms: 150 })],
  [10, Wait.make({ label: "d", ms: 120 })], // in run 3 this step dies once, after its timer started
  [10, Forget.make({ label: "b" })], // cancels b before it fires
  [10, Forget.make({ label: "zzz" })], // a label that never had a timer
  [10, Wait.make({ label: "late", ms: 2000 })], // still pending when the input ends
] as const;

const nudgeScenario = (title: string, plan: Record<string, number>, supervised: boolean) =>
  Effect.gen(function* () {
    reset(plan);
    console.log(`\n== ${title}`);
    console.log(`   faults: ${JSON.stringify(plan)}`);
    const outputs: Array<string> = [];
    t0.at = yield* Clock.currentTimeMillis;
    const input = timed(nudgeScript, 300);
    const run = supervised ? input.pipe(supervisedNudge({ owner: "ada" })) : input.pipe(nudge({ owner: "ada" }));
    const exit = yield* run.pipe(
      Stream.runForEach((out) =>
        Effect.sync(() => {
          outputs.push(`${ms()} out: waiting [${Object.keys(out.waiting).join(",")}] fired [${out.fired.join(",")}]`);
        }),
      ),
      Effect.exit,
    );
    const ended = ms();
    const records = yield* Effect.flatMap(SupervisorMemory, (m) => m.records);

    console.log("   what the handlers did, by time:");
    for (const line of log) console.log(`     ${line}`);
    console.log("   outputs:");
    for (const line of outputs) console.log(`     ${line}`);
    console.log("   supervisor records:", records.length === 0 ? "none" : "");
    for (const r of records) console.log(`     ${record(r)}`);
    console.log(
      `   stream ended at ${ended}:`,
      Exit.isSuccess(exit) ? "well" : `failed: ${Cause.pretty(exit.cause).split("\n")[0]}`,
    );
  }).pipe(Effect.provide(Layer.mergeAll(Journal.layerMemory, SupervisorMemory.layer)));

// ── the runs ───────────────────────────────────────────────────────────────

const all = Effect.gen(function* () {
  console.log("PART 1: variant A's `ship`, piped through Program.supervise({ restart: Schedule.recurs(2) })");
  yield* shipScenario("1a. pushed a1f3 dies once, after RunTests answered and after its state writes", {
    "pushed a1f3 (ticket 7)": 1,
  });
  yield* shipScenario("1b. three defects, each on a different step, once each", {
    "edited a.ts $0.12": 1,
    "pushed a1f3 (ticket 7)": 1,
    "edited b.ts $0.19": 1,
  });
  yield* shipScenario("1c. pushed a1f3 dies three times in a row: the Schedule runs out", {
    "pushed a1f3 (ticket 7)": 3,
  });

  console.log("\nPART 2: variant A's `nudge`, which lists Process.Timeout among its inputs");
  yield* nudgeScenario("2a. plain run: start, fire, cancel", {}, false);
  yield* nudgeScenario("2b. supervised, and `wait d` dies once after its timer started", { "wait d": 1 }, true);
});

Effect.runPromise(all as Effect.Effect<void>).catch((e) => {
  console.error(e);
  process.exit(1);
});
