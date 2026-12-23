// Research for ticket 4527, never product code: can a stateful model catch a lost CI reply across the build host and the merge queue?
//
// The model is this file's `Model` and `expected`. It is made from the written contract alone: kalfa/ci/GLOSSARY.md, kalfa/ci/README.md (Ask
// for a build and read it; The local host) and ticket 4314. It reads the fake host's log and never calls product code that decides something.
//
// STATEFUL_MS=60000 sets the time budget of the random law, STATEFUL_SEED its seed, STATEFUL_PATH and STATEFUL_COMMANDS replay a failure.
// STATEFUL_TRACE='[...]' plays one list of steps.
import { Effect, Random, Scheduler, type Scope } from "effect";
import { TestClock } from "effect/testing";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  type Call,
  type Mode,
  type Result,
  type System,
  system,
} from "./Stateful.world.test-support.ts";

/** One step, as plain data, so a trace can be read, saved and played again. Requests are named A, B, C in the order they were asked. */
type Step =
  | {
      readonly do: "ask";
      readonly commit: number;
      readonly class?: "high" | "normal";
      /** What goes wrong with the first such call from now on. */
      readonly edge?: { readonly call: Call; readonly mode: Mode } | undefined;
    }
  | { readonly do: "ask again"; readonly name: string }
  | { readonly do: "next reply"; readonly call: Call; readonly mode: Mode }
  | { readonly do: "late reply"; readonly name: string; readonly which: "first" | "last" }
  | { readonly do: "stop project" | "start project" | "restart project" | "restart queue" }
  | { readonly do: "end"; readonly name: string; readonly result: Result }
  | { readonly do: "wait"; readonly seconds: number }
  | { readonly do: "queue change"; readonly commit: number }
  | {
      readonly do: "queue turn";
      readonly fault?:
        | { readonly lose: number }
        | { readonly kill: number; readonly when: "before" | "after" }
        | { readonly heard: number; readonly commit: number };
    };
interface Setup {
  readonly slots: number;
  /** The change of commit 0 passed once, by request Z, and waits in the queue. The queue process has not looked since. */
  readonly queued: boolean;
}

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVW";
const COMMITS = [0, 1];

/** What the contract says must be, with what the asker did. Everything else comes from the host's log. */
class Model {
  /** The commit each request names. */
  readonly commitOf = new Map<string, number>();
  readonly queued = new Set<number>();
  readonly merged: number[] = [];
  /** An ending never changes: what `ci` said once. */
  readonly saidEnding = new Map<string, string>();
  up = true;
  /** The commits whose checks all said passed after the last whole turn of the queue. */
  ready = new Set<number>();
  readonly sut: System;
  constructor(sut: System) {
    this.sut = sut;
  }
  get log() {
    return this.sut.log;
  }
  get next() {
    return LETTERS[[...this.commitOf.keys()].filter((name) => name !== "Z").length]!;
  }
  running() {
    return [...new Set(this.log.launches.map(({ name }) => name))].filter(
      (name) => !this.log.endings.has(name),
    );
  }
  /** README, The local host: the order of the first rows says which build of a commit is the newest, also of one that has not started. */
  newest(commit: number, heard: readonly string[] = this.log.heard) {
    return heard.findLast((name) => this.commitOf.get(name) === commit);
  }
  /** What the checks of a commit must say: what its newest build says. A canceled build has no verdict. */
  checks(commit: number): Record<string, string> {
    const newest = this.newest(commit);
    if (newest === undefined) return {};
    const result = this.log.endings.get(newest);
    if (result === undefined) return { lint: "Pending", tests: "Pending" };
    if (result === "is canceled") return { lint: "None", tests: "None" };
    return { lint: "Passed", tests: result === "passes" ? "Passed" : "Failed" };
  }
}

const enabled = (m: Model, step: Step): boolean => {
  switch (step.do) {
    case "ask":
      return m.up && m.commitOf.size < LETTERS.length;
    case "ask again":
      return m.up && m.commitOf.has(step.name) && m.sut.answers.get(step.name) !== "waits";
    case "late reply":
      return m.up && m.commitOf.has(step.name);
    case "stop project":
    case "restart project":
      return m.up;
    case "start project":
      return !m.up;
    case "end":
      return m.running().includes(step.name);
    case "queue change":
      return m.ready.has(step.commit) && !m.queued.has(step.commit);
    default:
      return true;
  }
};

const edgeWords = ({ call, mode }: { readonly call: Call; readonly mode: Mode }) =>
  `[the next ${call} ${{ never: "never arrives", lost: "loses its reply", held: "gets its reply late" }[mode]}]`;
const say = (m: Model, step: Step): string => {
  switch (step.do) {
    case "ask":
      return `ask ${m.next} (commit ${step.commit}${step.class === "high" ? ", high" : ""})${step.edge ? " " + edgeWords(step.edge) : ""}`;
    case "ask again":
      return `ask ${step.name} again`;
    case "next reply":
      return edgeWords(step);
    case "late reply":
      return `late ${step.which === "first" ? "original" : "last"} reply ${step.name}`;
    case "end": {
      const commit = m.commitOf.get(step.name)!;
      const same = m.log.heard.filter((name) => m.commitOf.get(name) === commit);
      const age = same.length < 2 ? "" : m.newest(commit) === step.name ? "newer " : "older ";
      return `${age}check ${step.result} (${step.name})`;
    }
    case "wait":
      return `wait ${step.seconds}s`;
    case "queue change":
      return `queue the change of commit ${step.commit}`;
    case "queue turn":
      return "queue turn" + (step.fault ? " " + JSON.stringify(step.fault) : "");
    default:
      return step.do;
  }
};

const all = (checks: Record<string, string>) =>
  Object.keys(checks).length > 0 && Object.values(checks).every((state) => state === "Passed");

/** A turn of the queue, and what the contract lets it merge. */
const turn = Effect.fnUntraced(function* (
  m: Model,
  {
    fault,
    fresh = false,
  }: { fault?: Extract<Step, { do: "queue turn" }>["fault"]; fresh?: boolean },
) {
  const { sut } = m;
  const context = yield* Effect.context<Scope.Scope>();
  const before = [...sut.log.heard];
  const name = m.next;
  const { how, calls } = yield* sut.turn(
    fault === undefined
      ? {}
      : "lose" in fault
        ? { lose: fault.lose }
        : "kill" in fault
          ? { kill: { at: fault.kill, when: fault.when } }
          : {
              alongside: (nth) => {
                if (nth !== fault.heard) return;
                m.commitOf.set(name, fault.commit);
                Effect.runSyncWith(context)(Effect.orDie(sut.hearNow(name, fault.commit)));
              },
            },
    fresh,
  );
  const now = yield* sut.merges;
  const mergeCalls = calls.flatMap((call, at) => (call === "merge" ? [at] : []));
  for (const [nth, commit] of now.slice(m.merged.length).entries()) {
    sut.events.push(`  main gets commit ${commit}`);
    expect(m.queued, `nobody queued commit ${commit}, and it merged`).toContain(commit);
    // The one gap the code states: a build told after the last look may be missed. Any build told before it counts.
    const look = calls.lastIndexOf("history", mergeCalls[nth]);
    const missed = fault && "heard" in fault && fault.heard >= look;
    const newest = m.newest(commit, missed ? before : sut.log.heard)!;
    expect(
      sut.log.endings.get(newest) ?? "has no ending",
      `OLD GREEN: commit ${commit} merged, and its newest check is ${newest}, which`,
    ).toBe("passes");
    m.merged.push(commit);
  }
  expect(now, "main's own merges, each once").toEqual(m.merged);
  expect(new Set(now).size, "MERGED TWICE").toBe(now.length);

  const whole =
    how === "waits" &&
    calls.at(-1) === "merge" &&
    !(fault && "lose" in fault && fault.lose < calls.length);
  m.ready = new Set();
  if (!whole || (fault && "heard" in fault)) return;
  const checks = yield* sut.checks;
  for (const commit of COMMITS) {
    expect(checks[commit], `the checks of commit ${commit}`).toEqual(m.checks(commit));
    if (all(m.checks(commit))) m.ready.add(commit);
    // A whole turn merges what is queued and green, so nothing green waits after it.
    if (m.queued.has(commit) && all(m.checks(commit)))
      expect(now, `commit ${commit} is queued and its newest check passed`).toContain(commit);
  }
});

const apply = Effect.fnUntraced(function* (m: Model, step: Step) {
  const { sut } = m;
  sut.events.push(say(m, step));
  switch (step.do) {
    case "ask": {
      const name = m.next;
      m.commitOf.set(name, step.commit);
      if (step.edge) sut.arm(step.edge.call, step.edge.mode);
      yield* sut.ask(name, step.commit, step.class ?? "normal");
      break;
    }
    case "ask again":
      yield* sut.askAgain(step.name);
      break;
    case "next reply":
      sut.arm(step.call, step.mode);
      break;
    case "late reply":
      yield* sut.late(step.name, step.which);
      break;
    case "stop project":
    case "restart project":
      yield* sut.closeProject;
      m.up = false;
      if (step.do === "stop project") break;
    // falls through
    case "start project":
      yield* sut.openProject;
      m.up = true;
      break;
    case "end":
      yield* sut.end(step.name, step.result);
      break;
    case "wait":
      yield* sut.wait(step.seconds);
      break;
    case "queue change":
      yield* sut.enqueue(step.commit);
      m.queued.add(step.commit);
      break;
    case "queue turn":
      yield* turn(m, step);
      break;
    case "restart queue":
      yield* turn(m, { fresh: true });
      break;
  }
  yield* sut.work;
  yield* safe(m);
});

const WORD = { passes: "Passed", fails: "Failed", "is canceled": "Canceled" } as const;

/** What must hold after every step, whatever was lost. */
const safe = Effect.fnUntraced(function* (m: Model) {
  const { log, answers, commits, buildOf } = m.sut;
  for (const { name, commit, jobs } of log.launches) {
    const count = log.launches.filter((each) => each.name === name).length;
    expect(count, `SECOND START: real starts of ${name}`).toBe(1);
    expect(m.commitOf.has(name), `SECOND START: ${name} started`).toBe(true);
    expect({ commit, jobs }, `what ${name} runs`).toEqual({
      commit: commits[m.commitOf.get(name)!],
      jobs: "lint,tests",
    });
    expect(log.landed, `${name} runs, so a start of it reached the host`).toContain(name);
  }
  for (const [name, answer] of answers) {
    if (typeof answer === "object") expect(answer.build, `${name}'s build`).toBe(buildOf(name));
    if (!m.up) continue;
    const said = yield* m.sut.says(name);
    if (typeof answer === "object")
      expect(said, `${name} was accepted, so \`ci\` knows it`).not.toBe("NoSuchBuild");
    const ended = log.endings.get(name);
    if (Object.values(WORD).includes(said as never))
      expect(said, `what \`ci\` says of ${name}`).toBe(ended && WORD[ended]);
    const before = m.saidEnding.get(name);
    if (before) expect(said, `an ending never changes (${name})`).toBe(before);
    if (ended && said === WORD[ended]) m.saidEnding.set(name, said);
  }
});

/**
 * It gets there in the end. Assumes: saved files survive; no more faults; each held reply comes; the project runs; every asker asks again
 * under the same id until it is answered; the worker ends each build it took; the clock and the queue process go on.
 */
const settles = Effect.fnUntraced(function* (m: Model) {
  const { sut } = m;
  sut.events.push("-- no more faults, everybody asks again, everything ends");
  sut.disarm();
  if (!m.up) yield* apply(m, { do: "start project" });
  const done = () =>
    [...sut.answers].every(
      ([name, answer]) => typeof answer === "object" && sut.log.endings.has(name),
    );
  for (let round = 0; round < 40; round++) {
    for (const name of m.commitOf.keys()) if (sut.hasReply(name)) yield* sut.late(name, "first");
    for (const [name, answer] of sut.answers) if (answer === "failed") yield* sut.askAgain(name);
    yield* sut.wait(3);
    yield* safe(m);
    for (const name of m.running()) yield* sut.end(name, "passes");
    if (done()) break;
  }
  yield* sut.wait(35);
  yield* safe(m);
  yield* turn(m, { fresh: false });
  yield* turn(m, { fresh: true });
  for (const [name, answer] of sut.answers) {
    expect(answer, `NEVER SETTLED: the answer of ${name}`).toEqual({ build: sut.buildOf(name) });
    const starts = sut.log.launches.filter((each) => each.name === name).length;
    expect(starts, `NEVER SETTLED: real starts of ${name}`).toBe(1);
    expect(yield* sut.says(name), `NEVER SETTLED: what \`ci\` says of ${name}`).toBe(
      WORD[sut.log.endings.get(name)!],
    );
  }
});

const begin = Effect.fnUntraced(function* ({ slots, queued }: Setup) {
  const m = new Model(yield* system(slots));
  if (!queued) return m;
  m.commitOf.set("Z", 0);
  yield* m.sut.ask("Z", 0, "normal");
  yield* m.sut.work;
  yield* m.sut.end("Z", "passes");
  yield* turn(m, {});
  yield* m.sut.wait(1);
  yield* apply(m, { do: "queue change", commit: 0 });
  m.sut.events.splice(0, Infinity, "-- commit 0 passed once (Z) and its change waits in the queue");
  return m;
});

/** Runs one case with its own clock and its own fixed chance, on microtasks. A failure says every event, in order. */
const inWorld = <A>(setup: Setup, body: (m: Model) => Effect.Effect<A, unknown, Scope.Scope>) =>
  Effect.gen(function* () {
    const random = yield* Random.Random;
    const go = Effect.gen(function* () {
      const m = yield* begin(setup);
      return yield* body(m).pipe(
        Effect.catchCause((cause) => {
          const error = cause.reasons.map((r) =>
            "defect" in r ? r.defect : "error" in r ? r.error : r,
          )[0];
          return Effect.die(
            new Error(
              `${error instanceof Error ? error.message : JSON.stringify(error)}\n\nEvents (slots ${setup.slots}):\n${m.sut.events.join("\n")}\n`,
            ),
          );
        }),
      );
    });
    return yield* Effect.provideService(go, Random.Random, random);
  }).pipe(
    Random.withSeed(1),
    Effect.scoped,
    Effect.provide(TestClock.layer()),
    Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
    Effect.runPromise,
  );

/** Plays a list of steps. A step that cannot happen now is left out, as fast-check's commands do. */
const play = (setup: Setup, steps: readonly Step[], settle = true) =>
  inWorld(setup, (m) =>
    Effect.gen(function* () {
      for (const step of steps) if (enabled(m, step)) yield* apply(m, step);
      if (settle) yield* settles(m);
      return { events: m.sut.events, log: m.sut.log, merged: m.merged };
    }),
  );

// ---- the common trace of tickets 4526 and 4527

const lostReply = (mode: Mode, last: readonly Step[]): readonly Step[] => [
  { do: "ask", commit: 0, edge: { call: "start", mode } },
  { do: "restart project" },
  { do: "ask again", name: "A" },
  { do: "late reply", name: "A", which: "first" },
  ...last,
  { do: "wait", seconds: 2 },
  { do: "queue turn" },
];
const newerFails: Step = { do: "end", name: "B", result: "fails" };
const olderPasses: Step = { do: "end", name: "A", result: "passes" };
const look: Step = { do: "queue turn" };

describe("the common trace", () => {
  for (const [history, mode] of [
    ["host accepts A, reply A lost", "lost"],
    ["A never reaches the host", "never"],
  ] as const)
    for (const [order, ends] of [
      ["newer check fails, then older check passes", [newerFails, look, olderPasses]],
      ["older check passes, then newer check fails", [olderPasses, look, newerFails]],
    ] as const)
      it(`${history}; ${order}`, async () => {
        const { events, log, merged } = await play(
          { slots: 2, queued: true },
          lostReply(mode, [{ do: "ask", commit: 0 }, ...ends]),
        );
        if (process.env["STATEFUL_SHOW"]) console.log(events.join("\n"));
        const ofA = (names: readonly string[]) => names.filter((name) => name === "A").length;
        expect(ofA(log.launches.map(({ name }) => name)), "real starts of A").toBe(1);
        expect(ofA(log.attempts), "attempts of A").toBeGreaterThanOrEqual(mode === "never" ? 2 : 1);
        expect(merged).toEqual([]);
      });
});

// ---- the random law, on fast-check's own model commands

type Kind = Step["do"];
/** A step whose name is picked from the requests there are when it runs. */
type Draw = { readonly step: Step; readonly pick: number };
class Command implements fc.AsyncCommand<Model, (step: Step) => Promise<void>> {
  readonly drawn: Draw;
  constructor(drawn: Draw) {
    this.drawn = drawn;
  }
  private step(m: Model): Step {
    const { step, pick } = this.drawn;
    if (!("name" in step)) return step;
    const names = step.do === "end" ? m.running() : [...m.commitOf.keys()];
    return { ...step, name: names[pick % names.length] ?? "" };
  }
  check(m: Model) {
    return enabled(m, this.step(m));
  }
  run(m: Model, run: (step: Step) => Promise<void>) {
    return run(this.step(m));
  }
  toString() {
    return JSON.stringify(this.drawn);
  }
}
const of = <K extends Kind>(
  does: K,
  rest: { [P in Exclude<keyof Extract<Step, { do: K }>, "do" | "name">]-?: fc.Arbitrary<unknown> },
  weight = 1,
) =>
  Array.from({ length: weight }, () =>
    fc.record({ step: fc.record({ do: fc.constant(does), ...rest }), pick: fc.nat(7) }).map(
      ({ step, pick }) =>
        new Command({
          pick,
          step: { ...step, ...(NAMED.has(does) ? { name: "" } : {}) } as unknown as Step,
        }),
    ),
  );
const NAMED = new Set<Kind>(["ask again", "late reply", "end"]);
const commit = fc.constantFrom(0, 0, 0, 1);
const turnFault = fc.oneof(
  { withCrossShrink: true },
  { weight: 4, arbitrary: fc.constant(undefined) },
  { weight: 1, arbitrary: fc.record({ lose: fc.nat(8) }) },
  {
    weight: 1,
    arbitrary: fc.record({ kill: fc.nat(8), when: fc.constantFrom("before", "after") }),
  },
  { weight: 1, arbitrary: fc.record({ heard: fc.nat(8), commit }) },
);
const mode = fc.constantFrom<Mode>("lost", "never", "held");
const edge = fc.option(
  fc.record({
    call: fc.constantFrom<Call>("start", "start", "tell", "record", "seat", "lookup"),
    mode,
  }),
  { nil: undefined, freq: 2 },
);
const kinds = [
  ...of("ask", { commit, class: fc.constantFrom("normal", "normal", "high"), edge }, 4),
  ...of("ask again", {}, 2),
  ...of("next reply", { call: fc.constantFrom("start", "seat", "lookup", "ending"), mode }),
  ...of("late reply", { which: fc.constantFrom("first", "last") }),
  ...of("restart project", {}),
  ...of("stop project", {}),
  ...of("start project", {}, 2),
  ...of("end", { result: fc.constantFrom("passes", "passes", "fails", "is canceled") }, 5),
  ...of("wait", { seconds: fc.constantFrom(1, 2, 5) }, 2),
  ...of("queue change", { commit: fc.constantFrom(0, 1) }, 2),
  ...of("queue turn", { fault: turnFault }, 3),
  ...of("restart queue", {}),
];
const env = process.env;
const budget = Number(env["STATEFUL_MS"] ?? 20_000);
const seed = Number(env["STATEFUL_SEED"] ?? 4527);

it(
  "random histories: at most one real start, no old green, no merge twice, and each request settles",
  async () => {
    let cases = 0;
    let steps = 0;
    const did = new Map<string, number>();
    const saw = {
      merges: 0,
      "starts tried twice": 0,
      "replies lost, held or never sent": 0,
      "main untouched, change queued": 0,
    };
    const from = performance.now();
    let first: number | undefined;
    const details = await fc.check(
      fc.asyncProperty(
        fc.record({ slots: fc.constantFrom(1, 2), queued: fc.boolean() }),
        fc.commands(kinds, {
          maxCommands: 20,
          size: "max",
          ...(env["STATEFUL_COMMANDS"] ? { replayPath: env["STATEFUL_COMMANDS"] } : {}),
        }),
        async (setup, commands) => {
          cases++;
          try {
            await inWorld(setup, (m) =>
              Effect.gen(function* () {
                const context = yield* Effect.context<Scope.Scope>();
                const run = (step: Step) => {
                  steps++;
                  did.set(step.do, (did.get(step.do) ?? 0) + 1);
                  return Effect.runPromiseWith(context)(Effect.orDie(apply(m, step)));
                };
                yield* Effect.tryPromise({
                  try: () => fc.asyncModelRun(() => ({ model: m, real: run }), commands),
                  catch: (error) => error,
                });
                yield* settles(m);
                const { attempts, landed } = m.sut.log;
                saw.merges += m.merged.length;
                if (attempts.length > new Set(attempts).size) saw["starts tried twice"]++;
                if (
                  landed.length < attempts.length ||
                  m.sut.events.some((each) => each.startsWith("  reply"))
                )
                  saw["replies lost, held or never sent"]++;
                if ([...m.queued].some((commit) => !m.merged.includes(commit)))
                  saw["main untouched, change queued"]++;
              }),
            );
          } catch (error) {
            first ??= performance.now() - from;
            throw error;
          }
        },
      ),
      {
        seed,
        numRuns: 1_000_000,
        interruptAfterTimeLimit: budget,
        markInterruptAsFailure: false,
        ...(env["STATEFUL_PATH"] ? { path: env["STATEFUL_PATH"], endOnFailure: true } : {}),
      },
    );
    const spent = Math.round(performance.now() - from);
    console.log(
      `random: ${cases} cases, ${steps} steps, ${spent} ms, seed ${seed}, first failure ${first === undefined ? "none" : Math.round(first) + " ms"}, runs ${details.numRuns}, shrinks ${details.numShrinks}\n${JSON.stringify(Object.fromEntries(did))}\n${JSON.stringify(saw)}`,
    );
    if (details.failed) {
      const { message } = details.errorInstance as Error;
      throw new Error(`${message}\n${await fc.asyncDefaultReportMessage(details)}`);
    }
  },
  budget * 4 + 60_000,
);

if (env["STATEFUL_TRACE"])
  it.only("one trace from STATEFUL_TRACE", async () => {
    const { setup, steps } = JSON.parse(env["STATEFUL_TRACE"]!) as {
      setup: Setup;
      steps: Step[];
    };
    const { events } = await play(setup, steps);
    console.log(events.join("\n"));
  });

// ---- every order of the common trace's events, inside small limits

/**
 * One commit, whose change waits in the queue on an old pass. A is asked with one fault, or none. Then these six events come in every order, and
 * the queue looks after each. An event that cannot happen yet is left out, so shorter histories are in here too.
 */
const LATER: readonly Step[] = [
  { do: "restart project" },
  { do: "ask again", name: "A" },
  { do: "late reply", name: "A", which: "first" },
  { do: "ask", commit: 0 },
  { do: "end", name: "A", result: "passes" },
  { do: "end", name: "B", result: "fails" },
];
const orders = (steps: readonly Step[]): Step[][] =>
  steps.length === 0
    ? [[]]
    : steps.flatMap((step, at) => orders(steps.toSpliced(at, 1)).map((rest) => [step, ...rest]));
/** B cannot end before it is asked, so an order that says so is the same order without it, and is played once. */
const ORDERS = [
  ...new Map(
    orders(LATER).map((order) => {
      const kept =
        order.indexOf(LATER[5]!) < order.indexOf(LATER[3]!)
          ? order.toSpliced(order.indexOf(LATER[5]!), 1)
          : order;
      return [JSON.stringify(kept), kept] as const;
    }),
  ).values(),
];
const EDGES = [
  undefined,
  ...(["tell", "record", "seat", "start", "lookup"] as const).flatMap((call) =>
    (["never", "lost", "held"] as const).map((mode) => ({ call, mode })),
  ),
];

// STATEFUL_ALL=1/4 to 4/4 runs one quarter, so four processes can share it.
it.skipIf(!env["STATEFUL_ALL"])(
  "every order of six events after A was asked",
  { timeout: 1_800_000 },
  async () => {
    const part = env["STATEFUL_ALL"]!;
    const mine = Number(part[0]) - 1;
    const from = performance.now();
    const seen = new Set<string>();
    const failures: string[] = [];
    let world = 0;
    let merges = 0;
    let played = 0;
    for (const slots of [1, 2])
      for (const edge of EDGES) {
        if (world++ % 4 !== mine) continue;
        for (const order of ORDERS) {
          const did: Step[] = [];
          played++;
          try {
            await inWorld({ slots, queued: true }, (m) =>
              Effect.gen(function* () {
                yield* apply(m, { do: "ask", commit: 0, edge });
                yield* turn(m, {});
                for (const step of order) {
                  if (!enabled(m, step)) continue;
                  did.push(step);
                  yield* apply(m, step);
                  yield* turn(m, {});
                }
                yield* settles(m);
                merges += m.merged.length;
              }),
            );
          } catch (error) {
            failures.push(String(error));
          }
          seen.add(JSON.stringify([slots, edge, did]));
        }
      }
    console.log(
      `every order ${part}: ${played} played, ${seen.size} different histories, ${merges} merges, ${failures.length} failures, ${Math.round(performance.now() - from)} ms`,
    );
    expect(failures.toSorted((a, b) => a.length - b.length)[0]).toBeUndefined();
  },
);
