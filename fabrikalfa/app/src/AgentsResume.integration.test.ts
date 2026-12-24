// A job goes on with its agent after a restart (ticket 4422). The project and its agents process are two real processes with two files, joined
// by the installed slot. The reviewer, the fill, the rows and Git are real. The agent is a stand-in that writes down which conversation it is
// in and what its folder holds, so nothing here costs money. Each side is killed with SIGKILL and started again.
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Process } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { approve, heldIn, Order, ours, storeOf } from "./AgentsProcess.process.test-support.ts";
import { DOLLARS, type Heard, wordsOn } from "./AgentsResume.agent.test-support.ts";
import { HARNESS, Probe, type Seen, type Told } from "./AgentsResume.process.test-support.ts";
import { put } from "./CI.test-support.ts";

type Side = "agents" | "project";
const order = Schema.encodeSync(Order)({
  side: "agents",
  hold: false,
  until: null,
  gate: null,
  dies: null,
  fill: "row",
  harness: HARNESS,
  other: false,
  restarts: [],
});
const programs = {
  agents: ["AgentsProcess.process.test-support.ts", order],
  project: ["AgentsResume.process.test-support.ts"],
} as const;

/** One project with two jobs and one agent, and the processes that a law starts for it. */
const world = Effect.gen(function* () {
  const folder = yield* Effect.acquireRelease(
    Effect.sync(() => {
      const path = mkdtempSync(join(tmpdir(), "resume-"));
      chmodSync(path, 0o700);
      return path;
    }),
    (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
  );
  const at = (name: string) => join(folder, name);
  const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : "");
  const rows = <A>(name: string) =>
    text(name)
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as A);
  const boxes = () => (existsSync(at("boxes")) ? readdirSync(at("boxes")) : []);
  /** The stand-in agents and the held programs that still run here. */
  const running = () =>
    boxes()
      .flatMap((box) => [Number(text("boxes/" + box + "/pid")), ...heldIn(at("boxes/" + box))])
      .filter((pid) => ours(pid, folder));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      for (const pid of running()) process.kill(pid, "SIGKILL");
    }),
  );
  approve(folder, [HARNESS], join(import.meta.dirname, "AgentsResume.agent.test-support.ts"));

  const git = (input: string, ...args: string[]) =>
    execFileSync("git", ["-C", storeOf(folder), ...args], {
      input,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "seed",
        GIT_AUTHOR_EMAIL: "seed@local.invalid",
        GIT_AUTHOR_DATE: "1700000000 +0000",
        GIT_COMMITTER_NAME: "seed",
        GIT_COMMITTER_EMAIL: "seed@local.invalid",
        GIT_COMMITTER_DATE: "1700000000 +0000",
      },
    }).trim();
  execFileSync("git", ["init", "--quiet", "--bare", storeOf(folder)]);
  const commits: string[] = [];
  for (const words of ["the start", "one", "two", "three", "four", "five"]) {
    const blob = git(words + "\n", "hash-object", "-w", "--stdin");
    const tree = git(`100644 blob ${blob}\ta.txt\n`, "mktree");
    const parents = commits[0] ? ["-p", commits[0]] : [];
    commits.push(git(words, "commit-tree", tree, ...parents));
  }
  writeFileSync(at("commits"), commits.join("\n"));

  const reviews = (): readonly Seen[] => JSON.parse(text("reviews") || "[]");
  const heard = () => rows<Heard>("heard");
  const until = Effect.fnUntraced(function* (what: string, is: () => boolean, seconds = 40) {
    for (let left = seconds * 40; left > 0; left--) {
      if (is()) return;
      if (text("broken")) break;
      yield* Effect.sleep("25 millis");
    }
    const seen = [what + " never came", text("broken"), text("failures"), text("reviews")];
    return yield* Effect.die(new Error(seen.join("\n")));
  });
  const start = Effect.fnUntraced(function* (side: Side) {
    const [file, ...args] = programs[side];
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        spawn(process.execPath, [join(import.meta.dirname, file), folder, ...args], {
          stdio: ["ignore", "pipe", "inherit"],
        }),
      ),
      (child) => Effect.sync(() => child.kill("SIGKILL")),
    );
    const ended = once(child, "close");
    let up = false;
    child.stdout.once("data", () => (up = true));
    return {
      up: until("the " + side + " side", () => up),
      kill: Effect.promise(() => {
        child.kill("SIGKILL");
        return ended;
      }),
    };
  });
  const lives = {} as Record<Side, Effect.Success<ReturnType<typeof start>>>;
  /** Starts one side, without waiting for it. */
  const begin = Effect.fnUntraced(function* (side: Side) {
    lives[side] = yield* start(side);
  });
  const open = Effect.fnUntraced(function* (side: Side) {
    yield* begin(side);
    yield* lives[side].up;
    if (side === "project") expect(Number(text("opened"))).toBeLessThan(10_000);
  });
  const kill = (side: Side) => Effect.suspend(() => lives[side].kill);
  let probes = 0;
  /** Asks the project about a session, and does not wait for the answer. */
  const probe = (
    call: (typeof Probe.Type)["call"],
    reference: string,
    {
      command = ["true"] as const,
      ...but
    }: Partial<Pick<typeof Probe.Type, "command">> & (typeof Probe.Type)["but"] = {},
  ) => {
    const n = probes++;
    put(at("probe-" + n), Schema.encodeSync(Probe)({ call, reference, but, command }));
    return () => (text("told-" + n) ? (JSON.parse(text("told-" + n)) as Told) : undefined);
  };
  return {
    folder,
    commits,
    text,
    until,
    begin,
    open,
    up: (side: Side) => Effect.suspend(() => lives[side].up),
    kill,
    reviews,
    heard,
    running,
    /** The programs that a law still holds in a container. */
    holding: () =>
      boxes()
        .flatMap((box) => heldIn(at("boxes/" + box)))
        .filter((pid) => ours(pid, folder)),
    probe,
    /** The same, until the answer is there. */
    tell: (...given: Parameters<typeof probe>) =>
      Effect.gen(function* () {
        const told = probe(...given);
        yield* until("an answer about " + given[0], () => told() !== undefined);
        return told()!;
      }),
    /** A job asks for a review of this commit as soon as it has the answers to its earlier ones. */
    ask: (commit: number, job = 0) =>
      Effect.sync(() => appendFileSync(at("questions-" + job), commits[commit]! + "\n")),
    /** Waits for the end of so many reviews. */
    ended: (count: number) =>
      until(
        count + " ended reviews",
        () =>
          // The cost of a turn is told after its end. One that never started has none.
          reviews().filter(({ end, told }) => end === "start" || (end !== null && told.length > 1))
            .length >= count,
      ),
    prompts: () => heard().filter(({ method }) => method === "session/prompt"),
    /** The reference that a prompt was sent under, by its text: no two are alike. */
    referenceOf: ({ text }: Heard) =>
      rows<{ reference: string; hash: string }>("issued").find(({ hash }) => hash === text)
        ?.reference,
    put: (name: string) => Effect.sync(() => put(at(name), "")),
    drop: (name: string) => Effect.sync(() => rmSync(at(name), { force: true })),
    stopped: () => existsSync(at("stopped")),
    /** The place that a law holds was reached. */
    held: (name: string) => until(name, () => existsSync(at(name + ".at"))),
    watch: (reference: string) => Effect.sync(() => put(at("watch"), reference)),
    /** What whoever asks again and again was told, each once for as long as it stayed so. */
    watched: () =>
      text("watched")
        .split("\n")
        .filter((one, n, all) => one && one !== all[n - 1]),
  };
});
type World = Effect.Success<typeof world>;
/** Longer than anything that waits looks again, so whatever would come twice has come. */
const looks = Effect.sleep("6 seconds");
const sides = {
  "the agents process": ["agents"],
  "the project": ["project"],
  "both sides": ["agents", "project"],
} as const satisfies Readonly<Record<string, readonly Side[]>>;
const restart = Effect.fnUntraced(function* (w: World, killed: readonly Side[]) {
  for (const side of killed) yield* w.kill(side);
  for (const side of killed) yield* w.open(side);
});
const priced = "cost " + DOLLARS;
/**
 * One review as it has to be: its words name the very commit that it was asked about. What the first turn of a reopened session cost is not
 * known: a harness says only the total of a session, and nobody heard where that stood.
 */
const read = (w: World, commit: number, session: string, cost = priced) =>
  expect.objectContaining({
    commit: w.commits[commit],
    session,
    end: "This is " + w.commits[commit] + ".",
    told: ["ended", cost],
  });
/** Every prompt that was ever sent: none twice, and each with the commit of its question alone in its folder. */
const eachOnce = (w: World) => {
  const prompts = w.prompts();
  const references = prompts.map(w.referenceOf);
  expect(references).not.toContain(undefined);
  expect(new Set(references).size).toBe(references.length);
  for (const prompt of prompts) {
    const asked = w.reviews().find(({ reference }) => reference === w.referenceOf(prompt));
    expect(prompt.found!.split("\n").filter((line) => line !== "/dev/null")).toEqual([
      asked?.commit,
    ]);
  }
  return prompts;
};

for (const [who, killed] of Object.entries(sides))
  it.live(
    `J1 ${who} killed between two reviews of one job: the next commits are read in the same session and the same folder, which holds that commit alone, and each question is sent once`,
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        yield* w.put("go");
        yield* w.open("agents");
        yield* w.open("project");
        yield* w.ask(1);
        yield* w.ended(1);
        yield* restart(w, killed);
        yield* w.ask(2);
        yield* w.ask(3);
        yield* w.ended(3);
        yield* looks;
        const prompts = eachOnce(w);
        expect(prompts).toHaveLength(3);
        const [{ talk, folder }] = prompts as [Heard];
        expect(prompts).toEqual([
          expect.objectContaining({ talk, folder, before: 0 }),
          expect.objectContaining({ talk, folder, before: 1 }),
          expect.objectContaining({ talk, folder, before: 2 }),
        ]);
        expect(w.heard().filter(({ method }) => method === "session/new")).toHaveLength(1);
        const [{ session }] = w.reviews() as [Seen];
        const cost = who === "the project" ? priced : "cost";
        expect(w.reviews()).toEqual([
          read(w, 1, session),
          read(w, 2, session, cost),
          read(w, 3, session),
        ]);
      }).pipe(Effect.scoped),
    90_000,
  );

/** Each place where a law stops the second review of a job, by the file that holds it there. */
const points = {
  "while the session is opened again": "hold-resume",
  "in the middle of the fill": "hold-fill",
  "after the fill and before its row": "hold-moved",
  "after the yes and before the prompt": "hold-send",
  "with the prompt handed over and not started": "hold-admit",
} as const;
for (const [when, point] of Object.entries(points))
  for (const [who, killed] of Object.entries(sides)) {
    // The prompt reaches a process that never heard of it, and whose session nobody opened again.
    const refused = point === "hold-send" && who === "the agents process";
    it.live(
      `J2 ${who} killed ${when}: ` +
        (refused
          ? "that question is refused and costs nothing, and the job's next one is answered with nobody's help"
          : "the question is answered once, in the same session, and so is the next one"),
      () =>
        Effect.gen(function* () {
          const w = yield* world;
          yield* w.put("go");
          yield* w.open("agents");
          yield* w.open("project");
          yield* w.ask(1);
          yield* w.ended(1);
          yield* w.put(point);
          // Only a closed session is opened again.
          if (point === "hold-resume") yield* restart(w, ["agents"]);
          yield* w.ask(2);
          yield* w.ask(3);
          yield* w.held(point);
          for (const side of killed) yield* w.kill(side);
          // A program that somebody asked for ends with whoever asked. The next life of the agents process ends it else.
          if (point === "hold-fill" && who === "the project")
            // Long before its own time is over.
            yield* w.until("the end of the held program", () => w.holding().length === 0, 5);
          // A container that dies takes its programs along.
          if (point === "hold-fill" && who !== "the project")
            for (const pid of w.holding()) process.kill(pid, "SIGKILL");
          // With both gone the project opens first, and finds no agents process there.
          for (const side of [...killed].reverse()) yield* w.open(side);
          yield* w.drop(point);
          yield* w.ended(3);
          yield* looks;
          const prompts = eachOnce(w);
          const reviews = w.reviews();
          const [{ session, reference }] = reviews as [Seen];
          const talks = prompts.map(({ talk, folder, before }) => [talk, folder, before]);
          const [[talk, folder] = []] = talks;
          if (refused) {
            // Its own prompt never reached the agent, and nobody told of a cost. A fresh session takes the next one.
            expect(reviews).toEqual([
              read(w, 1, session),
              expect.objectContaining({ commit: w.commits[2], session, end: "start", told: [] }),
              read(w, 3, session + "/3"),
            ]);
            expect(prompts.map(w.referenceOf)).toEqual([reference, reviews[2]?.reference]);
            expect(talks).toEqual([
              [talk, folder, 0],
              [
                expect.not.stringMatching(talk as string),
                expect.not.stringMatching(folder as string),
                0,
              ],
            ]);
            return;
          }
          const closed = point === "hold-resume" || who !== "the project";
          expect(reviews).toEqual([
            read(w, 1, session),
            read(w, 2, session, closed ? "cost" : priced),
            read(w, 3, session),
          ]);
          expect(talks).toEqual([0, 1, 2].map((before) => [talk, folder, before]));
        }).pipe(Effect.scoped),
      90_000,
    );
  }

it.live(
  "J3 two jobs of one agent, both sides killed between their reviews: each goes on in its own session and folder, and in no other",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.put("go");
      yield* w.open("agents");
      yield* w.open("project");
      yield* w.ask(1, 0);
      yield* w.ask(2, 1);
      yield* w.ended(2);
      yield* restart(w, sides["both sides"]);
      yield* w.ask(3, 0);
      yield* w.ask(4, 1);
      yield* w.ended(4);
      yield* looks;
      const prompts = eachOnce(w);
      /** Where the prompts of one job went. */
      const of = (job: number) =>
        [1 + job, 3 + job].map((commit) => {
          const { talk, folder, before } = prompts.find(({ found }) =>
            found!.startsWith(w.commits[commit]!),
          )!;
          return { talk, folder, before };
        });
      const [[one, one2], [two, two2]] = [of(0), of(1)];
      expect(one2).toEqual({ ...one, before: 1 });
      expect(two2).toEqual({ ...two, before: 1 });
      expect(two?.talk).not.toBe(one?.talk);
      expect(two?.folder).not.toBe(one?.folder);
      expect(new Set(w.reviews().map(({ session }) => session)).size).toBe(2);
      expect(
        w
          .reviews()
          .map(({ end }) => end)
          .sort(),
      ).toEqual(
        w.commits
          .slice(1, 5)
          .map((commit) => "This is " + commit + ".")
          .sort(),
      );
    }).pipe(Effect.scoped),
  90_000,
);

const yes = { is: "yes", value: true };
const nobody = Process.Id.make("00000000-0000-4000-8000-000000000099");
it.live(
  "J4 an unknown prompt, another start, another caller and another job's name are a no and start nothing, and a program that fails in a home is told once by its reason",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.put("go");
      yield* w.open("agents");
      yield* w.open("project");
      yield* w.ask(1);
      yield* w.ended(1);
      const [{ reference }] = w.reviews() as [Seen];
      // Its session is closed now, so there is something that a wrong yes would start.
      yield* restart(w, ["agents"]);
      const heard = w.heard();
      const running = w.running();
      for (const call of ["resume", "outcome", "said", "origin", "home"] as const)
        expect(yield* w.tell(call, nobody), call).toEqual({ is: "no" });
      for (const but of [{ start: nobody }, { caller: "somebody" }, { job: "another" }])
        for (const call of ["home", "read"] as const)
          expect(yield* w.tell(call, reference, but), call + JSON.stringify(but)).toEqual({
            is: "no",
          });
      // Its own origin is a yes, so each no above is about what differs there.
      const folder = (yield* w.tell("home", reference)).value;
      expect(folder).toMatch(new RegExp("/" + w.prompts()[0]!.folder + "$", "u"));
      expect(yield* w.tell("read", reference, { command: ["cat"] })).toEqual({
        is: "yes",
        value: "given",
      });
      expect(yield* w.tell("read", reference, { command: ["false"] })).toEqual({
        is: "refused",
        value: "failed",
      });
      expect(yield* w.tell("said", reference)).toEqual({
        is: "yes",
        value: { how: "ended", reason: "end_turn", text: wordsOn(w.commits[1]!), whole: true },
      });
      expect(yield* w.tell("outcome", reference)).toEqual({
        is: "yes",
        value: { how: "ended", reason: "end_turn" },
      });
      yield* looks;
      expect(w.heard()).toEqual(heard);
      expect(running).toEqual(expect.arrayContaining(w.running()));
    }).pipe(Effect.scoped),
  90_000,
);

for (const [who, killed] of Object.entries(sides))
  it.live(
    `J5 whoever asks all the time whether a session goes on, with ${who} killed twice: "ask again" until its agent is up, then yes, and never a no. A program in its home waits that long`,
    () =>
      Effect.gen(function* () {
        const w = yield* world;
        yield* w.put("go");
        yield* w.open("agents");
        yield* w.open("project");
        yield* w.ask(1);
        yield* w.ended(1);
        const [{ reference }] = w.reviews() as [Seen];
        yield* w.watch(reference);
        yield* w.until("a yes", () => w.watched().at(-1) === "true");
        for (const _ of [1, 2]) {
          for (const side of killed) yield* w.kill(side);
          const opens = who !== "the agents process";
          // The project comes first, so it asks an agents process that is not there. No agent is up before it is open.
          if (opens) {
            yield* w.put("hold-open");
            yield* w.begin("project");
            yield* w.held("hold-open");
          }
          const asked = [
            w.probe("home", reference),
            w.probe("read", reference, { command: ["cat"] }),
          ];
          if (who !== "the project") {
            yield* Effect.sleep("2 seconds");
            expect(asked.map((told) => told())).toEqual([undefined, undefined]);
            expect(w.watched().at(-1)).toBe("again");
            yield* w.open("agents");
          }
          if (opens) {
            yield* Effect.sleep("2 seconds");
            expect(w.watched().at(-1)).toBe("again");
            yield* w.drop("hold-open");
            yield* w.up("project");
            yield* w.drop("hold-open.at");
          }
          yield* w.until("both answers", () => asked.every((told) => told() !== undefined));
          expect(asked.map((told) => told())).toEqual([
            { is: "yes", value: expect.any(String) },
            { is: "yes", value: "given" },
          ]);
          yield* w.until("a yes", () => w.watched().at(-1) === "true");
        }
        yield* looks;
        expect(w.watched().at(-1)).toBe("true");
        expect(w.watched()).not.toContain("no");
        // Whoever only asks sends nothing.
        expect(eachOnce(w)).toHaveLength(1);
      }).pipe(Effect.scoped),
    90_000,
  );

it.live(
  "J5 somebody stops the agent: its sessions are a no from then on, also after both sides were killed",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.put("go");
      yield* w.open("agents");
      yield* w.open("project");
      yield* w.ask(1);
      yield* w.ended(1);
      const [{ reference }] = w.reviews() as [Seen];
      expect(yield* w.tell("resume", reference)).toEqual(yes);
      yield* w.put("stop");
      yield* w.until("the end of the agent", w.stopped);
      expect(yield* w.tell("resume", reference)).toEqual({ is: "no" });
      yield* w.until("the end of the harness", () => w.running().length === 0);
      yield* restart(w, sides["both sides"]);
      expect(yield* w.tell("resume", reference)).toEqual({ is: "no" });
      yield* looks;
      expect(w.running()).toEqual([]);
      expect(w.heard().filter(({ method }) => method === "session/resume")).toEqual([]);
    }).pipe(Effect.scoped),
  90_000,
);

/**
 * One agent with two jobs whose sessions are closed, of which the first has a prompt that runs until the law puts `go` there. Whatever else
 * comes for the agent at that moment can be added here.
 */
const busy = Effect.gen(function* () {
  const w = yield* world;
  yield* w.put("go");
  yield* w.open("agents");
  yield* w.open("project");
  yield* w.ask(1, 0);
  yield* w.ended(1);
  yield* w.ask(2, 1);
  yield* w.ended(2);
  const [first, second] = w.reviews() as [Seen, Seen];
  yield* restart(w, ["agents"]);
  yield* w.drop("go");
  yield* w.ask(3, 0);
  yield* w.until("the prompt that runs", () => w.prompts().length === 3);
  /** How often a session was opened again. */
  const resumes = (job: Seen) => {
    const talk = w.prompts().find((one) => w.referenceOf(one) === job.reference)!.talk;
    return w.heard().filter((one) => one.method === "session/resume" && one.talk === talk).length;
  };
  return { ...w, first, second, resumes };
});
it.live(
  "J6 a session is asked for twice while another job's turn of the same agent runs: both wait for the end of that turn, hear the same, and it is opened once",
  () =>
    Effect.gen(function* () {
      const w = yield* busy;
      const asked = [w.probe("resume", w.second.reference), w.probe("resume", w.second.reference)];
      yield* looks;
      expect(asked.map((told) => told())).toEqual([undefined, undefined]);
      expect(w.resumes(w.second)).toBe(0);
      yield* w.put("go");
      yield* w.until("both answers", () => asked.every((told) => told() !== undefined));
      expect(asked.map((told) => told())).toEqual([yes, yes]);
      yield* w.ended(3);
      yield* w.ask(4, 1);
      yield* w.ended(4);
      yield* looks;
      expect(eachOnce(w)).toHaveLength(4);
      expect([w.resumes(w.first), w.resumes(w.second)]).toEqual([1, 1]);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "J6 the project opens again while another job's turn runs, and is asked for a session before it is open: it opens, and the answer comes once that turn is over",
  () =>
    Effect.gen(function* () {
      const w = yield* busy;
      yield* w.kill("project");
      yield* w.watch(w.second.reference);
      const early = w.probe("resume", w.second.reference);
      yield* w.open("project");
      yield* looks;
      // Nobody can say yet. Neither of them hears a no, or a yes for a session that is still closed.
      expect(w.watched().filter((one) => one !== "again")).toEqual([]);
      expect(early()).toBeUndefined();
      yield* w.put("go");
      yield* w.until("a yes", () => w.watched().at(-1) === "true");
      yield* w.until("the early answer", () => early() !== undefined);
      expect(early()).toEqual(yes);
      yield* w.ended(3);
      yield* w.ask(4, 1);
      yield* w.ended(4);
      expect(w.watched()).not.toContain("no");
      expect(eachOnce(w)).toHaveLength(4);
    }).pipe(Effect.scoped),
  90_000,
);

it.live(
  "J6 a session is asked for twice while it is opened again: both hear a yes, and it is opened once",
  () =>
    Effect.gen(function* () {
      const w = yield* world;
      yield* w.put("go");
      yield* w.open("agents");
      yield* w.open("project");
      yield* w.ask(1);
      yield* w.ended(1);
      yield* restart(w, ["agents"]);
      yield* w.put("hold-resume");
      const [{ reference }] = w.reviews() as [Seen];
      const one = w.probe("resume", reference);
      yield* w.held("hold-resume");
      const two = w.probe("resume", reference);
      yield* Effect.sleep("1 second");
      yield* w.drop("hold-resume");
      yield* w.until("both answers", () => one() !== undefined && two() !== undefined);
      expect([one(), two()]).toEqual([yes, yes]);
      expect(w.heard().filter(({ method }) => method === "session/resume")).toHaveLength(1);
    }).pipe(Effect.scoped),
  90_000,
);
