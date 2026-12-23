// A paid turn with its two sides in two real processes, over their two real sockets, each with its own file (ticket 4422). Either side
// is killed with SIGKILL and started again. The agent and its container are stand-ins, so nothing here costs money. Every count is of
// rows that a side saved, read after both processes are gone, or of prompts that the stand-in agent wrote down.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Effect, Schema } from "effect";

import { DOLLARS } from "./AgentsProcess.agent.test-support.ts";
import { Order, ours, savedOn } from "./AgentsProcess.process.test-support.ts";
import { database, put } from "./CI.test-support.ts";

type Saved = Effect.Success<ReturnType<typeof savedOn>>;
const usual = {
  hold: false,
  dies: null,
  restarts: [1000, 1000, 1000, 1000, 1000],
  patience: 1000,
  until: null,
} satisfies Omit<typeof Order.Type, "side">;

/** One project's folder, and the processes that a law starts in it. */
const world = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const path = mkdtempSync(join(tmpdir(), "agents-"));
      chmodSync(path, 0o700);
      return path;
    }),
    (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
  );
  const at = (name: string) => join(folder, name);
  const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : "");
  /** The stand-in agents that still run here. Each container keeps the id of its own. */
  const agents = () =>
    (existsSync(at("boxes")) ? readdirSync(at("boxes")) : [])
      .map((box) => Number(text("boxes/" + box + "/pid")))
      .filter((pid) => ours(pid, folder));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const pid of agents()) process.kill(pid, "SIGKILL");
    }),
  );
  const until = Effect.fnUntraced(function* (what: string, is: () => boolean) {
    for (let left = 1200; left > 0; left--) {
      if (is()) return;
      yield* Effect.sleep("25 millis");
    }
    return yield* Effect.die(new Error(what + " never came: " + text("saved") + text("failures")));
  });
  /** Starts one side, without waiting for it. */
  const start = Effect.fnUntraced(function* (
    side: (typeof Order.Type)["side"],
    own: Partial<Omit<typeof Order.Type, "side">> = {},
  ) {
    const order = Schema.encodeSync(Order)({ ...usual, ...own, side });
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        spawn(
          process.execPath,
          [join(import.meta.dirname, "AgentsProcess.process.test-support.ts"), folder, order],
          { stdio: ["ignore", "pipe", "inherit"] },
        ),
      ),
      (child) => Effect.sync(() => child.kill("SIGKILL")),
    );
    const ended = once(child, "close");
    let up = false;
    child.stdout.once("data", () => (up = true));
    return {
      up: until("the " + side + " side", () => up),
      over: Effect.promise(() => ended),
      /** It is still there and does nothing more, not even with what already reached it. */
      freeze: Effect.sync(() => child.kill("SIGSTOP")),
      kill: Effect.promise(() => {
        child.kill("SIGKILL");
        return ended;
      }),
    };
  });
  /** Starts one side, and waits until it is open. */
  const open = (...given: Parameters<typeof start>) => Effect.tap(start(...given), ({ up }) => up);
  /** How often the agent got a prompt, in all its lives. */
  const prompts = () => text("prompts").split("\n").filter(Boolean).length;
  return {
    folder,
    start,
    open,
    until,
    prompts,
    agents,
    /** The agent has a prompt and works on it. */
    prompted: until("a prompt", () => prompts() > 0),
    /** From now on the agent answers. */
    answer: Effect.sync(() => put(at("go"), "")),
    /** The agent does not say what its turn costs until `tell`, which waits until it did. */
    quiet: Effect.sync(() => put(at("quiet"), "")),
    tell: Effect.andThen(
      Effect.sync(() => put(at("tell"), "")),
      until("the agent's cost", () => text("told") !== ""),
    ),
    /** Whether the agents process saved that cost, in one of its streams or in any. */
    costSaved: (stream = "%") => {
      const db = new DatabaseSync(at("agents.db"), { readOnly: true, timeout: 5000 });
      try {
        const query = "SELECT 1 FROM ledger_entries WHERE stream LIKE ? AND body LIKE ?";
        return !!db.prepare(query).get(stream, '%"amount":' + DOLLARS + "%");
      } finally {
        db.close();
      }
    },
    /** The project was asked who may, in the middle of the agent's step. */
    handing: until("the hand-over", () => existsSync(at("held"))),
    /** From now on the project says who may. */
    free: Effect.sync(() => put(at("free"), "")),
    /** Somebody stops the agent. Gives how long that took, in milliseconds. */
    stop: Effect.andThen(
      Effect.sync(() => put(at("stop"), "")),
      until("the end of the agent", () => text("stopped") !== ""),
    ).pipe(Effect.map(() => Number(text("stopped")))),
    /** The right is gone, and the project answers who may. */
    judged: until("the answer who may", () => existsSync(at("free"))),
    /** Whoever asked asks for a second turn. */
    again: Effect.sync(() => put(at("again"), "")),
    /** Waits for something the project saved, while the project is open. */
    saves: (what: string, is: (saved: Saved) => boolean) =>
      until(what, () => {
        const now = text("saved");
        return now !== "" && is(JSON.parse(now));
      }),
    /** What is in the project's file. Nobody may have it open. */
    saved: Effect.scoped(
      Effect.gen(function* () {
        const db = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(at("project.db"))));
        return yield* savedOn(yield* Ledger.pipe(Effect.provide(db)));
      }),
    ),
    /** How long the last open took, in milliseconds. */
    took: () => Number(text("opened")),
  };
});
/** Longer than anything that waits looks again, so whatever would come twice has come. */
const looks = Effect.sleep("6 seconds");
const whole = { told: ["ended", "cost " + DOLLARS], answers: ["ended"] };
const over = ({ told, answers }: Saved) => told.length > 1 && answers.length > 0;

it.live(
  "T1 a turn goes through two processes: one prompt, one answer in the step, one cost",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project");
      yield* w.prompted;
      yield* w.answer;
      yield* w.saves("the end", over);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(w.prompts()).toBe(1);
      expect(yield* w.saved).toEqual(whole);
    }).pipe(Effect.scoped),
  90_000,
);

// The step hears nothing until its project opens again: nobody tells a saved answer twice yet.
for (const [when, known] of [
  ["after it saved the cost", true],
  ["after the agent told its cost and before anything of that is saved", false],
] as const)
  it.live(
    "T2 the agents process is killed during a turn, " +
      when +
      ": its next life stops the old agent, sends no second prompt and tells the project that the turn is stuck, and the step hears that once after its project opened again",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        if (!known) yield* w.quiet;
        const first = yield* w.open("agents");
        const project = yield* w.open("project");
        yield* w.prompted;
        if (known)
          // The turn's own row. The session's history has the amount a moment before.
          yield* w.until("the saved cost", () => w.costSaved("agents/spending"));
        else {
          yield* first.freeze;
          yield* w.tell;
          expect(w.costSaved()).toBe(false);
        }
        yield* first.kill;
        // The agent does not notice. Only its container ends it.
        expect(w.agents()).toHaveLength(1);
        const agents = yield* w.open("agents");
        yield* w.saves("the end of the turn", ({ told }) => told.includes("stuck"));
        expect(w.agents()).toEqual([]);
        yield* looks;
        yield* project.kill;
        const { told } = yield* w.saved;
        // Unknown is no amount at all: never zero, and never a guess.
        expect(told).toEqual(["unknown", "stuck", known ? "cost " + DOLLARS : "cost"]);
        const again = yield* w.open("project");
        yield* w.saves("an answer", over);
        yield* looks;
        yield* again.kill;
        yield* agents.kill;
        expect(w.prompts()).toBe(1);
        expect(yield* w.saved).toEqual({ told, answers: ["stuck"] });
      }).pipe(Effect.scoped),
    90_000,
  );

it.live(
  "T3 the project is killed during a turn, and the turn ends while it is away: one prompt, one answer in the step, one cost",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project");
      yield* w.prompted;
      yield* project.kill;
      yield* w.answer;
      yield* looks;
      expect(yield* w.saved).toEqual({ told: [], answers: [] });
      const again = yield* w.open("project");
      yield* w.saves("the end", over);
      yield* looks;
      yield* again.kill;
      yield* agents.kill;
      expect(w.prompts()).toBe(1);
      expect(yield* w.saved).toEqual(whole);
    }).pipe(Effect.scoped),
  90_000,
);

/** How the agents process is while a project opens that was killed in the middle of a hand-over. */
const states = {
  "it is there": undefined,
  "it is gone": "gone",
  "it takes the call and never answers": "silent",
} as const;
for (const [what, state] of Object.entries(states))
  it.live(
    "T4 the project is killed while it hands a prompt over, and opens again: the agents process, " +
      what +
      ", and the prompt runs once",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const first = yield* w.open("agents");
        const project = yield* w.start("project", { hold: true });
        yield* w.handing;
        yield* project.kill;
        if (state) yield* first.kill;
        const silent = state === "silent" ? yield* w.open("agents", { hold: true }) : undefined;
        // An agents process that is there gets its answers at once, so the step never waits until its time is up.
        const patience = state ? usual.patience : 15_000;
        const again = yield* w.open("project", { patience });
        if (state) expect(w.took()).toBeGreaterThan(patience);
        expect(w.took()).toBeLessThan(6000);
        if (silent) yield* silent.kill;
        const agents = state ? yield* w.open("agents") : first;
        yield* w.prompted;
        yield* w.answer;
        yield* w.saves("the end", over);
        yield* looks;
        yield* again.kill;
        yield* agents.kill;
        expect(w.prompts()).toBe(1);
        expect(yield* w.saved).toEqual(whole);
      }).pipe(Effect.scoped),
    90_000,
  );

for (const dies of ["taking", 0, 10, 100] as const)
  it.live(
    "T5 the project is killed " +
      (dies === "taking"
        ? "inside the step that takes the answer"
        : dies + " ms after it saved the answer") +
      ", and opens again without waiting for itself: one prompt, one answer, one cost",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const agents = yield* w.open("agents");
        const project = yield* w.start("project", { dies });
        yield* w.prompted;
        yield* w.answer;
        yield* project.over;
        expect((yield* w.saved).answers).toEqual(["ended"]);
        const again = yield* w.open("project", { patience: 15_000 });
        expect(w.took()).toBeLessThan(6000);
        yield* w.saves("the end", over);
        yield* looks;
        yield* again.kill;
        yield* agents.kill;
        expect(w.prompts()).toBe(1);
        expect(yield* w.saved).toEqual(whole);
      }).pipe(Effect.scoped),
    90_000,
  );

it.live(
  "T6 the agents process goes away during a hand-over and stays away longer than all restarts of the agent's step: once it is back the prompt runs, and nobody opened the project again",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const first = yield* w.open("agents");
      const restarts = [100, 100];
      const project = yield* w.open("project", { hold: true, restarts });
      yield* w.handing;
      yield* first.kill;
      yield* w.free;
      // Each life of the step tries for the whole patience, so all of them would be over by now, twice.
      const all = (restarts.length + 1) * usual.patience + restarts.reduce((sum, ms) => sum + ms);
      yield* Effect.sleep(2 * all);
      const agents = yield* w.open("agents");
      yield* w.prompted;
      yield* w.answer;
      yield* w.saves("the end", over);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(w.prompts()).toBe(1);
      expect(yield* w.saved).toEqual(whole);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "T8 an agent whose step waits for an agents process that is away stops at once",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project", { hold: true });
      yield* w.handing;
      yield* agents.kill;
      yield* Effect.sleep(2 * usual.patience);
      // A step that goes on for another reason has five seconds before it is cut.
      expect(yield* w.stop).toBeLessThan(2000);
      yield* project.kill;
      expect(w.prompts()).toBe(0);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "T9 with no agents process there, a project with a cut hand-over opens in under ten seconds, on the product's own times",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      // The default of `project.restart-after`.
      const product = { restarts: [1000, 10_000, 60_000], patience: null };
      const project = yield* w.start("project", { ...product, hold: true });
      yield* w.handing;
      yield* project.kill;
      yield* agents.kill;
      for (const _ of [1, 2]) {
        const again = yield* w.open("project", product);
        expect(w.took()).toBeLessThan(10_000);
        yield* again.kill;
      }
      expect(w.prompts()).toBe(0);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "T7 somebody whom an agent's owner let in gets a turn of it in a job of their own, and once that right is taken away the next turn gives no prompt and costs nothing",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.answer;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project", { until: 2 });
      yield* w.saves("the first turn", over);
      expect(w.prompts()).toBe(1);
      yield* w.again;
      yield* w.judged;
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(w.prompts()).toBe(1);
      const { told, answers } = yield* w.saved;
      expect(told.filter((one) => one.startsWith("cost"))).toEqual(["cost " + DOLLARS]);
      expect(answers).toEqual(["ended"]);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "T7 somebody who may not use an agent when its turn starts gets no prompt, and it costs nothing",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.answer;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project", { until: 1 });
      yield* w.judged;
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(w.prompts()).toBe(0);
      expect(yield* w.saved).toEqual({ told: [], answers: [] });
    }).pipe(Effect.scoped),
  90_000,
);
