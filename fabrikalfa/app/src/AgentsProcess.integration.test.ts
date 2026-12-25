// A paid turn with its two sides in two real processes, over their two real sockets, each with its own file (ticket 4422). Either side
// is killed with SIGKILL and started again. The agent and its container are stand-ins, so nothing here costs money. Every count is of
// rows that a side saved, read after both processes are gone, or of prompts that the stand-in agent wrote down.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { dial } from "@kalfa/os/socket";
import { Process } from "@kalfa/program";
import { Effect, Schema } from "effect";
import { Socket } from "effect/socket";

import { sockets } from "./AgentsCalls.ts";
import { DOLLARS, SAYS } from "./AgentsProcess.agent.test-support.ts";
import {
  approve,
  fillBook,
  MENTIONS,
  Order,
  ours,
  savedOn,
  storeOf,
} from "./AgentsProcess.process.test-support.ts";
import { askAgents } from "./AgentsSocket.ts";
import { database, put } from "./CI.test-support.ts";
import { reading } from "./SavedRows.test-support.ts";

type Saved = Effect.Success<ReturnType<typeof savedOn>>;
const usual = {
  hold: false,
  gate: null,
  dies: null,
  restarts: [1000, 1000, 1000, 1000, 1000],
  until: null,
  mention: false,
  lacks: false,
  broken: false,
  fill: null,
  harness: null,
  other: false,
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
      if (text("unfit")) return yield* Effect.die(new Error(text("unfit")));
      yield* Effect.sleep("25 millis");
    }
    return yield* Effect.die(
      new Error(what + " never came: " + text("saved") + text("room") + text("failures")),
    );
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
      thaw: Effect.sync(() => child.kill("SIGCONT")),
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
  /**
   * Whether a side saved a row like this one. Its file can be open meanwhile only if it is the agents process's. The
   * side may have been killed in the middle of a write (ticket 4839).
   */
  const rows = (file: "project.db" | "agents.db", stream: string, body: string) => {
    const db = reading(at(file));
    try {
      const query = "SELECT body FROM ledger_entries WHERE stream LIKE ? AND body LIKE ?";
      return db.prepare(query).all(stream, "%" + body + "%");
    } finally {
      db.close();
    }
  };
  const on = <A, E>(file: string, use: (ledger: Ledger["Service"]) => Effect.Effect<A, E>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(at(file))));
        return yield* use(yield* Ledger.pipe(Effect.provide(db)));
      }),
    );
  return {
    folder,
    start,
    open,
    until,
    prompts,
    /** The harness that got each prompt, by the name it writes down itself. */
    harnesses: () =>
      text("prompts")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.slice(line.indexOf(" ") + 1)),
    agents,
    /** What each prompt said, and what the person who asked last saw of the agent's room. */
    texts: () => text("texts").split("\n").filter(Boolean),
    room: () => JSON.parse(text("room") || "[]"),
    /** Makes our own repository, for a law that fills homes from it. */
    store: Effect.sync(() => {
      const git = (...args: string[]) => execFileSync("git", args, { input: "", encoding: "utf8" });
      git("init", "--quiet", "--bare", storeOf(folder));
      git("-C", storeOf(folder), "hash-object", "-t", "tree", "-w", "--stdin");
    }),
    /** What our own Git says there of this name. */
    commitOf: (name: string) =>
      execFileSync("git", ["-C", storeOf(folder), "rev-parse", name], { encoding: "utf8" }).trim(),
    /** The commit of each home that was filled. A home whose folder has none is an empty text. */
    heads: () =>
      (existsSync(at("boxes")) ? readdirSync(at("boxes")) : []).flatMap((box) =>
        readdirSync(join(at("boxes"), box))
          .filter((name) => /^[0-9a-f]{64}$/u.test(name))
          .map((name) => {
            const home = join(at("boxes"), box, name);
            return existsSync(join(home, ".git", "HEAD"))
              ? execFileSync("git", ["-C", home, "rev-parse", "HEAD"], { encoding: "utf8" }).trim()
              : "";
          }),
      ),
    /** The commits that the project saved for its sessions. Nobody may have it open. */
    sessions: () =>
      rows("project.db", "session-files/%", '"_tag":"session"').map(
        ({ body }) => JSON.parse(String(body)).commit,
      ),
    /** The agent has a prompt and works on it. */
    prompted: until("a prompt", () => prompts() > 0),
    /** From now on the agent answers. */
    answer: Effect.sync(() => put(at("go"), "")),
    /** From now on it does not. */
    wait: Effect.sync(() => rmSync(at("go"))),
    /** The agent does not say what its turn costs until `tell`, which waits until it did. */
    quiet: Effect.sync(() => put(at("quiet"), "")),
    tell: Effect.andThen(
      Effect.sync(() => put(at("tell"), "")),
      until("the agent's cost", () => text("told") !== ""),
    ),
    /** Whether the agents process saved that cost, in one of its streams or in any. */
    costSaved: (stream = "%") => rows("agents.db", stream, '"amount":' + DOLLARS).length > 0,
    /** The agent's start, as the agents process knows it. */
    agent: () => {
      const [row] = rows("agents.db", "agents/queue/%", "");
      return JSON.parse(String(row?.body)).binding.start as string;
    },
    /** From now on each container takes a second to stop. */
    slow: Effect.sync(() => put(at("slow"), "")),
    stopping: until("a container that stops", () => existsSync(at("stopping"))),
    /** How many prompts the agents process has taken over, and how many turns it saved the end of. */
    admitted: () => rows("agents.db", "agents/queue/%", '"_tag":"prompt"').length,
    ended: () => rows("agents.db", "%", '"reason":"end_turn"').length,
    /** Old starts in the book of the agents process. It may not be open. */
    old: (starts: number) => on("agents.db", (ledger) => fillBook(ledger, starts)),
    /** The outcome of each answer that the agent's own steps took. Nobody may have the project open. */
    taken: () => {
      const last = /"last":\{"reference":"([^"]+)","outcome":"([a-z]+)"\}/gu;
      const all = rows("project.db", "journal/%", '"last":{').flatMap(({ body }) =>
        [...String(body).matchAll(last)].map(([, reference, outcome]) => [reference, outcome]),
      );
      return Object.values(Object.fromEntries(all)).sort();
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
    /** What the project asked each life of the agent, but for its prompts. */
    calls: () => text("calls").split("\n").filter(Boolean),
    /** The agent's owner takes back the right of whoever asked, and gives it again. */
    deny: Effect.sync(() => put(at("deny"), "")),
    allow: Effect.sync(() => put(at("allow"), "")),
    /** Whoever asked asks for a second turn. */
    again: Effect.sync(() => put(at("again"), "")),
    /** Waits for something the project saved, while the project is open. */
    saves: (what: string, is: (saved: Saved) => boolean) =>
      until(what, () => {
        const now = text("saved");
        return now !== "" && is(JSON.parse(now));
      }),
    /** What is in the project's file. Nobody may have it open. */
    saved: on("project.db", savedOn),
    /** What the agents process said of its failures, in all its lives. */
    said: () => text("said-agents"),
    /** How long the last open took, in milliseconds. */
    took: () => Number(text("opened")),
    /** How long the agents process took until its socket was open, the last time. */
    listens: () => Number(text("listens")),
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

for (const [when, known] of [
  ["after it saved the cost", true],
  ["after the agent told its cost and before anything of that is saved", false],
] as const)
  it.live(
    "T2 the agents process is killed during a turn, " +
      when +
      ": its next life stops the old agent, sends no second prompt and tells the project that the turn is stuck, and the step hears that once, also when its project opens again",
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
        // All of that is the way it goes on by itself, so its person hears of no failure.
        expect(w.said()).toBe("");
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

/** When a side is killed during a mention, and what its post says of the turn then. */
const cuts = {
  "nobody is killed": undefined,
  "the project is killed while it hands the prompt over": "handing",
  "the project is killed during the turn": "turn",
  "the project is killed right before it posts the answer": "taking",
  "the project is killed right after it posted the answer": "taken",
  "the agents process is killed before the prompt reaches it": "before",
  "the agents process is killed during the turn": "agents",
} as const;
for (const [what, cut] of Object.entries(cuts))
  it.live(
    "Q1 " +
      what +
      ": a person's post that names an agent gets " +
      (cut === "agents" ? "no answer and says so" : "one answer") +
      ", from one prompt with the words of that post, and costs once",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const dies = cut === "taking" || cut === "taken" ? cut : null;
        let agents = cut === "before" ? undefined : yield* w.open("agents");
        let project = yield* w.start("project", { mention: true, hold: cut === "handing", dies });
        if (cut === "before") {
          yield* project.up;
          yield* Effect.sleep("2 seconds");
          agents = yield* w.open("agents");
        }
        const reopen = Effect.gen(function* () {
          yield* project.kill;
          project = yield* w.open("project", { mention: true });
          expect(w.took()).toBeLessThan(6000);
        });
        if (cut === "handing") yield* Effect.andThen(w.handing, reopen);
        yield* w.prompted;
        if (cut === "turn") yield* reopen;
        if (cut === "agents") {
          yield* agents!.kill;
          agents = yield* w.open("agents");
        }
        yield* w.answer;
        if (dies) yield* Effect.andThen(project.over, reopen);
        const answered = JSON.stringify([
          ["command", MENTIONS, "answered"],
          ["agent", SAYS],
        ]);
        const lost = JSON.stringify([["command", MENTIONS, "cut"]]);
        yield* w.until("the end of the mention", () =>
          [answered, lost].includes(JSON.stringify(w.room())),
        );
        yield* looks;
        yield* project.kill;
        yield* agents!.kill;
        expect(JSON.stringify(w.room())).toBe(cut === "agents" ? lost : answered);
        expect(w.texts()).toHaveLength(1);
        expect(w.texts()[0]).toContain(MENTIONS);
        const { told } = yield* w.saved;
        expect(told.filter((one) => one.startsWith("cost"))).toHaveLength(1);
      }).pipe(Effect.scoped),
    90_000,
  );

// A conversation is one session, and a new agents process knows nothing of it, so its next question goes through `resume` of the host.
// Plant: take a mention for a job there, whose session a person has to open again.
for (const [who, cut, harness] of [
  ["both processes", false, null],
  ["both processes", true, null],
  ["both processes", false, "my_own"],
  ["both processes", true, "my_own"],
  ["the agents process", false, "my_own"],
  ["the project", false, "my_own"],
] as const)
  it.live(
    `Q1 a second mention${harness ? " through the installed slot" : ""} after ${who} went away and came back` +
      (cut ? ", and after a first turn that was cut" : "") +
      ", gets one answer of its own in the same session",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        if (harness) approve(w.folder, ["claude_code", harness]);
        const first = { mention: true, harness };
        const one = cut
          ? [["command", MENTIONS, "cut"]]
          : [
              ["command", MENTIONS, "answered"],
              ["agent", SAYS],
            ];
        let agents = yield* w.open("agents", { harness });
        let project = yield* w.open("project", first);
        yield* w.prompted;
        if (cut) {
          yield* agents.kill;
          agents = yield* w.open("agents", { harness });
        }
        yield* w.answer;
        yield* w.until("the first end", () => JSON.stringify(w.room()) === JSON.stringify(one));
        yield* looks;
        if (who !== "the agents process") yield* project.kill;
        if (who !== "the project") {
          yield* agents.kill;
          agents = yield* w.open("agents", { harness });
        }
        if (who !== "the agents process") project = yield* w.open("project", first);
        yield* w.again;
        const both = JSON.stringify([...one, ["command", MENTIONS, "answered"], ["agent", SAYS]]);
        yield* w.until("the second answer", () => JSON.stringify(w.room()) === both);
        yield* looks;
        yield* project.kill;
        yield* agents.kill;
        expect(JSON.stringify(w.room())).toBe(both);
        expect(w.prompts()).toBe(2);
        if (harness) expect(w.harnesses()).toEqual([harness, harness]);
        // The second life goes on with the talk of the first.
        expect(w.calls().filter((call) => call === "session/new")).toHaveLength(1);
        const { told } = yield* w.saved;
        expect(told.filter((one) => one.startsWith("cost"))).toHaveLength(2);
        expect(told.filter((one) => one === "ended")).toHaveLength(cut ? 1 : 2);
      }).pipe(Effect.scoped),
    90_000,
  );

it.live(
  "Q1 a mention whose agent fails to start says that it could not start, with no prompt and no cost",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents", { broken: true });
      const project = yield* w.open("project", { mention: true });
      const line = JSON.stringify([["command", MENTIONS, "unstarted"]]);
      yield* w.until("the line of the mention", () => JSON.stringify(w.room()) === line);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(JSON.stringify(w.room())).toBe(line);
      expect(w.prompts()).toBe(0);
      expect((yield* w.saved).told).toEqual(["refused"]);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "Q1 a person who loses the use of somebody's agent while it answers reads that the answer is not shown, and gets it once when that right is back",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project", { mention: true, until: 2 });
      const line = (turn: string) => {
        const [[, , entry] = []] = w.room();
        return entry === turn || Object(entry).turn === turn;
      };
      yield* w.prompted;
      yield* w.until("the line of a turn that runs", () => line("working"));
      yield* w.deny;
      yield* w.until("the line of an answer kept back", () => line("withheld"));
      yield* w.answer;
      yield* looks;
      expect(line("withheld")).toBe(true);
      expect(w.room()).toHaveLength(1);
      yield* w.allow;
      yield* w.until("the answer", () => w.room().length > 1);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(line("answered")).toBe(true);
      expect(w.room().slice(1)).toEqual([["agent", SAYS]]);
      expect(w.prompts()).toBe(1);
      expect(yield* w.saved).toEqual(whole);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "Q1 a mention whose agent this computer cannot run says that it could not start, with no prompt and no cost",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents", { lacks: true });
      const project = yield* w.open("project", { mention: true });
      const line = JSON.stringify([["command", MENTIONS, "unstarted"]]);
      yield* w.until("the line of the mention", () => JSON.stringify(w.room()) === line);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(JSON.stringify(w.room())).toBe(line);
      expect(w.prompts()).toBe(0);
      expect((yield* w.saved).told).toEqual(["refused"]);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "Q1 a person whom an agent's owner let in mentions it in a shared room, and gets its one answer there",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project", { mention: true, until: 2 });
      yield* w.prompted;
      yield* w.answer;
      const said = () => w.room().filter(([author]: string[]) => author === "agent");
      yield* w.until("the answer in the room", () => said().length > 0);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(said()).toEqual([["agent", SAYS]]);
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
        const again = yield* w.open("project");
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
        const again = yield* w.open("project");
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
      // Fixed: a step that gave up after a second would have used all its restarts by now, twice.
      yield* Effect.sleep(6400);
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
      yield* Effect.sleep(2000);
      // A step that goes on for another reason has five seconds before it is cut.
      expect(yield* w.stop).toBeLessThan(2000);
      yield* project.kill;
      expect(w.prompts()).toBe(0);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "T9 with no agents process there, a project with a cut hand-over opens in under ten seconds",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      // The default of `project.restart-after`.
      const product = { restarts: [1000, 10_000, 60_000] };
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

/** Where one of the two sides, or both, can be killed around one turn. The project is asked at two of them, and gives no answer. */
const moments = {
  "before the project says yes": "admit",
  "while the agent works": null,
  "after the turn ended and before the project knows": null,
  "before the project takes the answer": "send",
} as const;
type Moment = keyof typeof moments;
/** T3 and T5 hold the two that are not here. */
const kills: Record<"the project" | "the agents process" | "both sides", readonly Moment[]> = {
  "the project": ["before the project says yes", "before the project takes the answer"],
  "the agents process": Object.keys(moments) as Moment[],
  "both sides": Object.keys(moments) as Moment[],
};
for (const [who, when] of Object.entries(kills))
  for (const moment of when)
    it.live(
      "T10 " +
        who +
        " killed " +
        moment +
        " and started again: one prompt, one answer that its step takes, one cost, and nobody opens the project once more",
      () =>
        Effect.gen(function* () {
          const w = yield* world;
          const gate = moments[moment];
          const working = moment === "while the agent works";
          let agents = yield* w.open("agents");
          let project = yield* w.open("project", { gate });
          if (gate === "admit") yield* w.handing;
          else yield* w.prompted;
          if (gate === "send") yield* Effect.andThen(w.answer, w.handing);
          else if (working) yield* w.until("the saved cost", () => w.costSaved("agents/spending"));
          else if (!gate) {
            yield* project.freeze;
            yield* w.answer;
            yield* w.until("the saved end", () => w.ended() > 0);
          }
          if (who !== "the project") yield* agents.kill;
          if (who !== "the agents process") yield* project.kill;
          yield* w.answer;
          // A project that lives on answers now, and nobody hears that.
          yield* project.thaw;
          yield* w.free;
          if (who !== "the project") agents = yield* w.open("agents");
          if (who !== "the agents process") project = yield* w.open("project");
          yield* w.saves("the end", over);
          yield* looks;
          yield* project.kill;
          yield* agents.kill;
          expect(w.prompts()).toBe(1);
          const outcome = working && who !== "the project" ? "stuck" : "ended";
          const { told, answers } = yield* w.saved;
          expect(answers).toEqual([outcome]);
          expect(told.filter((one) => one !== "unknown").sort()).toEqual([
            "cost " + DOLLARS,
            outcome,
          ]);
          expect(w.taken()).toEqual([outcome]);
        }).pipe(Effect.scoped),
      90_000,
    );

for (const dies of ["taking", "taken"] as const)
  it.live(
    "T11 the project is killed while the agent's step takes its answer, " +
      (dies === "taking" ? "before the agents process is asked" : "after it said yes") +
      ": the step runs again before its agent is up, and takes it",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const agents = yield* w.open("agents");
        const project = yield* w.start("project", { dies });
        yield* w.prompted;
        yield* w.answer;
        yield* project.over;
        expect(w.taken()).toEqual([]);
        const again = yield* w.open("project");
        yield* looks;
        yield* again.kill;
        yield* agents.kill;
        expect(w.taken()).toEqual(["ended"]);
        expect(w.prompts()).toBe(1);
        expect(yield* w.saved).toEqual(whole);
      }).pipe(Effect.scoped),
    90_000,
  );

it.live(
  "T12 both sides are killed while one prompt runs and another of the same job waits, and the project asks before the new agents process is there: the waiting prompt runs once",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project");
      yield* w.prompted;
      yield* w.again;
      yield* w.until("the second prompt", () => w.admitted() === 2);
      yield* agents.kill;
      yield* project.kill;
      // It takes a while to read, so a socket that is open too early is asked meanwhile.
      yield* w.old(3000);
      yield* w.answer;
      const after = yield* w.open("project");
      const next = yield* w.open("agents");
      yield* w.saves("both answers", ({ answers }) => answers.length > 1);
      yield* looks;
      yield* after.kill;
      yield* next.kill;
      expect([...(yield* w.saved).answers].sort()).toEqual(["ended", "stuck"]);
      expect(w.taken()).toEqual(["ended", "stuck"]);
      expect(w.prompts()).toBe(2);
    }).pipe(Effect.scoped),
  90_000,
);

for (const busy of [false, true])
  it.live(
    "T13 somebody stops an agent and the project dies before the agents process hears of it: its harness ends once the project is back, " +
      (busy ? "in the middle of a turn" : "after a turn"),
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        const agents = yield* w.open("agents");
        const project = yield* w.open("project");
        yield* w.prompted;
        if (!busy) {
          yield* w.answer;
          yield* w.saves("the end", over);
        }
        // The agents process stands still from before the stop until the project is gone, so it cannot hear of the stop in between. Only its
        // own question could tell it: in this project the call that says so never leaves, since its `retire` does nothing.
        yield* agents.freeze;
        yield* Effect.andThen(w.stop, project.kill).pipe(Effect.ensuring(agents.thaw));
        yield* Effect.sleep("3 seconds");
        // Nobody can say yet that the agent is gone for good.
        expect(w.agents()).toHaveLength(1);
        const again = yield* w.open("project");
        yield* w.until("the end of the harness", () => w.agents().length === 0);
        yield* again.kill;
        yield* agents.kill;
        expect(w.prompts()).toBe(1);
      }).pipe(Effect.scoped),
    90_000,
  );

it.live(
  "T14 with an old and big book, a turn that was cut and no project there, the agents process takes calls within five seconds",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const first = yield* w.open("agents");
      const project = yield* w.open("project");
      yield* w.prompted;
      yield* first.kill;
      yield* project.kill;
      yield* w.old(3000);
      const agents = yield* w.open("agents");
      expect(w.listens()).toBeLessThan(5000);
      yield* agents.kill;
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "T15 whoever kills an agent goes away while its first container stops: its other harness, in the middle of a paid turn, ends too",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const agents = yield* w.open("agents");
      const project = yield* w.open("project", { other: true });
      yield* w.answer;
      yield* w.saves("the first turn", over);
      yield* w.wait;
      yield* w.again;
      yield* w.until("the second prompt", () => w.prompts() === 2);
      expect(w.agents()).toHaveLength(2);
      yield* w.slow;
      const start = Process.Id.make(w.agent());
      // This caller has a connection of its own, which it drops.
      yield* Effect.gen(function* () {
        const ask = yield* askAgents(Effect.void).pipe(
          Effect.provideServiceEffect(Socket.Socket, dial(w.folder, sockets.agents)),
        );
        yield* Effect.forkScoped(ask.retire({ start, how: "kill" }));
        yield* w.stopping;
      }).pipe(Effect.scoped);
      expect(w.agents().length).toBeGreaterThan(0);
      yield* w.until("the end of both", () => w.agents().length === 0);
      yield* project.kill;
      yield* agents.kill;
      expect(w.prompts()).toBe(2);
    }).pipe(Effect.scoped),
  90_000,
);

// Only the first asks the project. The other two answers are made in the agents process, as `fill` in the test support says.
// Plants: with no row, take the branch's newest commit; take what nobody could read for no row.
for (const [fill, what, prompts, answers] of [
  [
    "row",
    "starts on the commit its own session was asked for with, wherever the branch is",
    1,
    ["ended"],
  ],
  [
    "none",
    "does not start on an answer that its session has no row, and its step hears a no",
    0,
    ["refused"],
  ],
  [
    "fault",
    "does not start on an answer that nobody could read that row, and its prompt waits",
    0,
    [],
  ],
] as const)
  it.live(
    "C2 an agent " + what,
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        yield* w.store;
        const agents = yield* w.open("agents", { fill });
        const project = yield* w.open("project", { fill });
        if (fill === "row") {
          yield* w.prompted;
          yield* w.answer;
          yield* w.saves("the end", over);
        } else {
          yield* w.until("the home", () => w.heads().length > 0);
          if (fill === "none") yield* w.saves("the refusal", (saved) => saved.answers.length > 0);
          yield* looks;
        }
        yield* project.kill;
        yield* agents.kill;
        const [commit, ...more] = w.sessions();
        expect(more).toEqual([]);
        expect(commit).not.toBe(w.commitOf("main"));
        expect({ prompts: w.prompts(), heads: w.heads() }).toEqual({
          prompts,
          heads: [fill === "row" ? commit : ""],
        });
        expect((yield* w.saved).answers).toEqual(answers);
      }).pipe(Effect.scoped),
    90_000,
  );

// The project installs its agents as the installed one does, and both sides read the harnesses from the one file of the project.
// Plants: the slot gives the host that says no; the project names another harness than the summon did; the slot answers a step of another
// version of the agent program.
for (const [who, moment, other = "claude_code", harness = "my_own"] of [
  ["nobody", ""],
  ["nobody", "", "my_own", "claude_code"],
  ["the agents process", "in the hand-over"],
  ["the project", "in the hand-over"],
  ["both sides", "in the hand-over"],
  ["the project", "before its agent takes the answer"],
  ["both sides", "before the agent takes the answer"],
] as const)
  it.live(
    `T17 through the installed slot, with ${other} and ${harness} approved and ${who} killed ${moment}`.trimEnd() +
      ": the question reaches the harness its agent was summoned with, once, and its one answer is what the project's rows keep",
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        approve(w.folder, [other, harness]);
        const early = moment === "in the hand-over";
        let agents = yield* w.open("agents", { harness });
        const gate = moment === "" ? null : early ? "admit" : "send";
        let project = yield* w.open("project", { harness, gate });
        if (!early) yield* w.prompted;
        yield* w.answer;
        if (gate) yield* w.handing;
        if (who === "the agents process" || who === "both sides") yield* agents.kill;
        if (who === "the project" || who === "both sides") yield* project.kill;
        yield* w.free;
        if (who === "the agents process" || who === "both sides")
          agents = yield* w.open("agents", { harness });
        if (who === "the project" || who === "both sides")
          project = yield* w.open("project", { harness });
        yield* w.saves("the end", over);
        yield* looks;
        yield* project.kill;
        yield* agents.kill;
        expect(w.harnesses()).toEqual([harness]);
        expect(yield* w.saved).toEqual(whole);
        expect(w.taken()).toEqual(["ended"]);
      }).pipe(Effect.scoped),
    90_000,
  );

// The second question is a job's own first one. A later one of the same job waits for `resume` (step 5 of the ticket): without it the
// agents process refuses it after a restart.
it.live(
  "T17 through the installed slot, with the agents process killed between two questions of two jobs: each reaches the same harness once, and both answers stay",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      const harness = "my_own";
      approve(w.folder, ["claude_code", harness]);
      const first = yield* w.open("agents", { harness });
      const project = yield* w.open("project", { harness, other: true });
      yield* w.answer;
      yield* w.saves("the first answer", over);
      yield* first.kill;
      yield* w.again;
      const agents = yield* w.open("agents", { harness });
      yield* w.saves("the second answer", ({ answers }) => answers.length > 1);
      yield* looks;
      yield* project.kill;
      yield* agents.kill;
      expect(w.harnesses()).toEqual([harness, harness]);
      expect(yield* w.saved).toEqual({
        told: [...whole.told, ...whole.told],
        answers: ["ended", "ended"],
      });
      expect(w.taken()).toEqual(["ended", "ended"]);
    }).pipe(Effect.scoped),
  90_000,
);
