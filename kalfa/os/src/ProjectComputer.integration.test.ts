// Tickets 4204 and 4190: a built kalfa, copied away from its checkout, starts a project's programs from its start file and
// makes its rooms from its approved file. L9, L12, M1 and the installed run, over real processes and a real `git`. Each case is fixed: it is one path through one installation.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import { Effect, Option, Schema, Stream } from "effect";

import { restart } from "./ApprovalWords.ts";
import * as sinkProgram from "./fixtures/drives/sink.fab.ts";
import * as sourceProgram from "./fixtures/drives/source.fab.ts";
import { Tree } from "./index.ts";
import { disk } from "./node.test-support.ts";
import { computer, lines, usage } from "./ProjectLines.ts";

const os = resolve(import.meta.dirname, "..");
const Line = Schema.fromJsonString(
  Schema.StructWithRest(Schema.Struct({ state: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
);
const decode = Schema.decodeUnknownSync(Line);
let temp = "";
let kalfa = "";

/** Builds the small project's own command from `root`, a checkout's `kalfa/os`. */
const build = async (root: string, output: string) => {
  const child = spawn(
    process.execPath,
    [
      "src/build-mini.ts",
      output,
      "--entry",
      "src/fixtures/entry.ts",
      "--pack",
      "src/fixtures/sample",
      "--pack",
      "src/fixtures/drives",
    ],
    { cwd: root, stdio: "inherit" },
  );
  expect((await once(child, "close"))[0]).toBe(0);
};
const children = new Set<ReturnType<typeof spawn>>();
/** One command in a home folder: each line it says, and its exit. */
const run = (home: string, ...args: string[]) => runWith({}, home, ...args);
const runWith = (variables: Record<string, string>, home: string, ...args: string[]) => {
  const child = spawn(process.execPath, [join(kalfa, "kalfa"), ...args], {
    cwd: home,
    env: {
      HOME: home,
      PATH: process.env["PATH"],
      NODE_COMPILE_CACHE: join(temp, "cache"),
      ...variables,
    },
  });
  children.add(child);
  const ended = once(child, "close").then(([code, signal]) => {
    children.delete(child);
    return { code, signal };
  });
  let errors = "";
  child.stderr.on("data", (data) => {
    errors += data;
  });
  const said = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  /** Its lines up to and with the first one of this state, or all of them. */
  const upTo = async (state?: string) => {
    const seen = [];
    for (;;) {
      const next = await said.next();
      if (next.done) {
        if (state) throw new Error(`${args.join(" ")} ended with ${JSON.stringify(seen)}`);
        return seen;
      }
      const line = decode(next.value);
      seen.push(line);
      if (line.state === state) return seen;
    }
  };
  return {
    upTo,
    /** Everything it said, once it ended with this code. */
    all: async (code: number) => {
      child.stdin.end();
      const seen = await upTo();
      expect([await ended, errors], args.join(" ")).toEqual([{ code, signal: null }, ""]);
      return seen;
    },
    stop: async () => {
      child.stdin.write("stop\n");
      await upTo("stopped");
      child.stdin.end();
      expect(await ended).toEqual({ code: 0, signal: null });
    },
    kill: async () => {
      child.kill("SIGKILL");
      expect((await ended).signal).toBe("SIGKILL");
    },
  };
};
/** One command whose lines are for a person: what it printed, once it ended well. */
const printed = (home: string, ...args: string[]) => {
  const { status, stdout } = spawnSync(process.execPath, [join(kalfa, "kalfa"), ...args], {
    cwd: home,
    env: { HOME: home, PATH: process.env["PATH"] },
    encoding: "utf8",
  });
  expect(status, stdout).toBe(0);
  return stdout.split("\n");
};
const port = async () => {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  listener.close();
  await once(listener, "close");
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
};
const serve = [computer, "serve"];
const commit = "c".repeat(40);
const words = usage.split(" ").slice(1, -2);
/** What an installer types for the file in this home: the command, the commit it was read at, and its SHA-256. */
const configure = (home: string, revision = commit) => [
  ...words,
  revision,
  createHash("sha256")
    .update(readFileSync(join(home, "kalfa.toml")))
    .digest("hex"),
];
const jobs = "[ci.jobs]\nlint = { counts = true }\n";
const room = (id: string, rest: string) =>
  `[[access.rooms]]\nid = "${id}"\npath = "/public/${id}"\n${rest}\n`;
const settings = (repository: string, more = jobs, rooms = "") =>
  `[access]\nrepository = "${repository}"\nroles = []\nrelationships = []\n${rooms || "rooms = []\n"}` +
  `[access.controls]\npause = "allow"\nresume = "allow"\nstop = "allow"\nkill = "allow"\n${more}`;
const start = (name: string) => `from /packs/sample use worker\nsummon worker as ${name}\n`;
const give = async (home: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files))
    await writeFile(join(home, name), text, { mode: 0o600 });
};

/** A project computer paired with its two laptops, as the README says, and its first serve ended. */
const paired = async (label: string) => {
  const homes = ["project", "a", "b"].map((name) => join(temp, label, name));
  await Promise.all(homes.map((home) => mkdir(home, { recursive: true, mode: 0o700 })));
  const [project, a, b] = [homes[0]!, homes[1]!, homes[2]!] as const;
  const move = async (from: string, to: string, name: string) =>
    copyFile(join(from, name + ".json"), join(to, name + ".json"));
  const step = async (home: string, line: string) =>
    expect(await run(home, ...line.split(" ")).all(0)).toEqual([{ state: "saved" }]);
  await step(project, `${computer} init mini.local 127.0.0.1 ${await port()}`);
  await move(project, a, "project");
  await move(project, b, "project");
  await step(b, `${computer} candidate project.json`);
  await move(b, a, "candidate");
  await step(a, `${computer} invite project.json candidate.json`);
  await move(a, b, "invitation");
  await move(a, project, "invitation");
  await step(b, `${computer} accept invitation.json`);
  await move(b, a, "answer");
  await move(b, project, "answer");
  await step(a, `${computer} finish answer.json`);
  await move(a, project, "members");
  const first = run(project, ...serve, "invitation.json", "answer.json", "members.json");
  // With no setup, serve says what it says today.
  expect(await first.upTo("ready")).toEqual([{ state: "ready", role: computer }]);
  await first.stop();
  return project;
};
/** The names that a project's saved tree adds to one of its first rooms. */
const namesIn = (home: string, parent: string) =>
  Effect.runPromise(
    Effect.flatMap(disk(join(home, ".kalfa-mini", "history.db")), (ledger) =>
      Stream.runCollect(ledger.read(Tree.stream, Revision.make(0))),
    ).pipe(
      Effect.scoped,
      Effect.map((rows) =>
        rows.flatMap(({ body }) =>
          Option.toArray(Option.filter(added(body), (row) => row.parent === parent)),
        ),
      ),
      Effect.map((rows) => rows.map(({ entry }) => entry.name)),
    ),
  );
const added = Schema.decodeUnknownOption(
  Schema.Struct({ parent: Schema.String, entry: Schema.Struct({ name: Schema.String }) }),
);
const work = (home: string) =>
  readFile(join(home, ".kalfa-mini", "work"), "utf8").catch(() => "none");

beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "computer-")));
  await build(os, join(temp, "built"));
  kalfa = join(temp, "copied");
  await cp(join(temp, "built"), kalfa, { recursive: true });
}, 120_000);
afterAll(async () => {
  for (const child of children) child.kill("SIGKILL");
  await rm(temp, { recursive: true, force: true });
});

it("the installed project starts its program once, and a second project runs from the same folder", async () => {
  const home = await paired("one");
  await give(home, { "start.fab": start("one"), "kalfa.toml": settings("sample/one") });
  const saved = [{ state: "saved", repository: "sample/one" }];
  expect(await run(home, ...configure(home)).all(0)).toEqual(saved);
  expect(await run(home, ...configure(home)).all(0)).toEqual(saved);
  // A bare repository that a real git reads.
  const git = spawnSync(
    "git",
    [
      "-C",
      join(home, ".kalfa-mini", ".kalfa", "repository.git"),
      "rev-parse",
      "--is-bare-repository",
    ],
    { encoding: "utf8" },
  );
  expect(git.stdout).toBe("true\n");
  const first = run(home, ...serve);
  const [report, ...rest] = await first.upTo("ready");
  expect(rest).toEqual([{ state: "ready", role: computer }]);
  expect(report).toEqual({
    state: "program",
    name: "one",
    line: "summon worker as one",
    number: 2,
    status: "started",
    program: "/packs/sample/worker",
    version: expect.stringMatching(/^[0-9a-f]{64}$/u),
    id: expect.any(String),
  });
  expect(await work(home)).toBe("began sample/one lint\n");
  await first.kill();
  const second = run(home, ...serve);
  expect(await second.upTo("ready")).toEqual([
    { ...report, status: "running" },
    { state: "ready", role: computer },
  ]);
  expect(await work(home)).toBe("began sample/one lint\n");
  // A running project keeps its history to itself.
  expect(await run(home, ...configure(home)).all(1)).toEqual([
    { state: "refused", reason: lines.noHistory },
  ]);
  await second.stop();
  // A changed start file is a new deploy, and a refused line does not stop the computer.
  await give(home, { "start.fab": start("two") + "summon absent as three\n" });
  await run(home, ...configure(home)).all(0);
  const third = run(home, ...serve);
  const reports = await third.upTo("ready");
  expect(reports.map((line) => [line.state, line["name"], line["status"]])).toEqual([
    ["program", "two", "started"],
    ["program", undefined, "refused"],
    ["program", "one", "removed"],
    ["ready", undefined, undefined],
  ]);
  await third.stop();

  const other = await paired("two");
  await give(other, { "start.fab": start("own"), "kalfa.toml": settings("sample/two") });
  await run(other, ...configure(other)).all(0);
  const own = run(other, ...serve);
  expect((await own.upTo("ready"))[0]).toMatchObject({ name: "own", status: "started" });
  expect(await work(other)).toBe("began sample/two lint\n");
  await own.stop();
}, 120_000);

it("L9 a missing ci.jobs stops serve before anything starts, and every other refusal says why", async () => {
  const home = await paired("refused");
  const refused = async (args: readonly string[], reason: string) =>
    expect(await run(home, ...args).all(1)).toEqual([{ state: "refused", reason }]);
  await refused(["project", "configure"], lines.usage);
  await refused(words, lines.usage);
  await refused([...words, commit, "0a"], lines.usage);
  await refused([...words, "main", "a".repeat(64)], lines.usage);
  await refused([...words, commit, "a".repeat(64)], lines.noFile("start.fab"));
  await give(home, { "start.fab": start("one"), "kalfa.toml": settings("sample/one", "") });
  await run(home, ...configure(home)).all(0);
  const missing = lines.settings("ci.jobs is required, and nothing sets it. Set it in kalfa.toml.");
  await refused(serve, missing);
  await refused(serve, missing);
  expect(await work(home)).toBe("none");
  // The setting alone was missing: with it, the program starts for the first time.
  await give(home, { "kalfa.toml": settings("sample/other") });
  await refused(configure(home), lines.otherRepository("sample/one", "sample/other"));
  await give(home, { "kalfa.toml": settings("sample/one") });
  await run(home, ...configure(home)).all(0);
  const served = run(home, ...serve);
  expect((await served.upTo("ready"))[0]).toMatchObject({ name: "one", status: "started" });
  await served.stop();
  // A fault in the person's own file, or in a variable, is not the project's file to mend.
  const theirs = join(home, ".kalfa");
  await mkdir(theirs, { mode: 0o700 });
  await writeFile(join(theirs, "kalfa.toml"), '[ci]\nlook-every = "soon"\n', { mode: 0o600 });
  const ownFile = (await run(home, ...serve).all(1))[0]!["reason"];
  expect(ownFile).toMatch(/^~\/\.kalfa\/kalfa\.toml, line 2: ci\.look-every /u);
  expect(ownFile).toMatch(/ Fix that file and run this again\.$/u);
  await rm(theirs, { recursive: true });
  const variable = (await runWith({ KALFA_CI_LOOK_EVERY: "soon" }, home, ...serve).all(1))[0]![
    "reason"
  ];
  expect(variable).toMatch(
    /^KALFA_CI_LOOK_EVERY .* Change or unset that variable and run this again\.$/u,
  );
  // A copy that is not the one the setup saved.
  await writeFile(join(home, ".kalfa-mini", ".kalfa", "start.fab"), start("late"), { mode: 0o600 });
  await refused(serve, lines.otherCopy(commit));
  const empty = join(temp, "empty");
  await mkdir(empty, { mode: 0o700 });
  expect(await run(empty, ...words, commit, "a".repeat(64)).all(1)).toEqual([
    { state: "refused", reason: lines.noComputer },
  ]);
}, 120_000);

it("M1 the installed kalfa applies the approved file before it starts anything, once, and stops at any other", async () => {
  const home = await paired("rooms");
  const refused = async (args: readonly string[], reason: RegExp | string) => {
    const [said] = await run(home, ...args).all(1);
    expect(said).toEqual({
      state: "refused",
      reason: typeof reason === "string" ? reason : expect.stringMatching(reason),
    });
  };
  const hall = room("hall", "follows = true");
  const desk = room("desk", 'read = ["human:b", "human:c"]\nwrite = []\nuse = ["human:b"]');
  const file = settings("sample/one", jobs, hall + desk);
  await give(home, { "start.fab": start("one"), "kalfa.toml": file });
  const approved = configure(home);
  // Another version than the one that was approved, before and after the bytes changed hands.
  await give(home, { "kalfa.toml": file + "#" });
  await refused(approved, /^kalfa\.toml is not the approved file: its SHA-256 is [0-9a-f]{64}\. /u);
  const bad = settings("sample/one", jobs, hall + desk + room("desk", "follows = true"));
  await give(home, { "kalfa.toml": bad });
  const row = bad.split("\n").lastIndexOf('id = "desk"') + 1;
  await refused(
    configure(home),
    new RegExp(`^kalfa\\.toml, line ${row}: .*Two rooms share this id`, "u"),
  );
  expect(existsSync(join(home, ".kalfa-mini", ".kalfa"))).toBe(false);
  await give(home, { "kalfa.toml": file });
  // The person who approves reads each room in plain words, before it is saved.
  expect(printed(home, ...approved)).toEqual([
    "/public/hall · open to every member",
    "/public/desk · read: human:b, human:c · write: only the project's own person · use: human:b",
    JSON.stringify({ state: "saved", repository: "sample/one" }),
    "",
  ]);
  const everyone = { read: "everyone", write: "everyone", use: "everyone" };
  const rooms = [
    { state: "room", path: "/public/hall", ...everyone },
    {
      state: "room",
      path: "/public/desk",
      read: ["human:a", "human:b", "human:c"],
      write: ["human:a"],
      use: ["human:a", "human:b"],
    },
  ];
  const waiting = { state: "waiting", people: ["human:c"] };
  const first = run(home, ...serve);
  const opened = await first.upTo("ready");
  expect(opened.slice(0, 3)).toEqual([...rooms, waiting]);
  expect(opened.slice(3).map(({ state, status }) => [state, status])).toEqual([
    ["program", "started"],
    ["ready", undefined],
  ]);
  await first.kill();
  // The same file again changes no room and starts nothing twice.
  const second = run(home, ...serve);
  const again = await second.upTo("ready");
  expect(again[0]).toEqual(waiting);
  expect(again.slice(1).map(({ state, status }) => [state, status])).toEqual([
    ["program", "running"],
    ["ready", undefined],
  ]);
  await second.stop();
  // The project lists `help` and `deps`, and the second serve did not add them again.
  expect((await namesIn(home, "bin")).toSorted()).toEqual(["deps", "help"]);
  // A copy that somebody swapped by hand.
  const copy = join(home, ".kalfa-mini", ".kalfa", "kalfa.toml");
  await writeFile(copy, file + "#", { mode: 0o600 });
  await refused(serve, lines.otherCopy(commit));
  // A row that only the saved project can judge stops the open, and the last good file still opens it.
  await give(home, { "start.fab": start("two"), "kalfa.toml": settings("sample/one", jobs, hall) });
  printed(home, ...configure(home, "d".repeat(40)));
  await refused(serve, lines.leftOut("/public/desk"));
  expect(await work(home)).toBe("began sample/one lint\n");
  // A misspelled table is another package's to the reader. Its room is missing from what is told and from what is saved.
  const lost = room("lost", "follows = true").replace("[[access.rooms]]", "[[acces.rooms]]");
  await give(home, { "kalfa.toml": settings("sample/one", jobs + lost, hall + desk) });
  printed(home, ...configure(home, "e".repeat(40)));
  const third = run(home, ...serve);
  const last = await third.upTo("ready");
  expect(last.filter(({ state }) => state === "room")).toEqual([]);
  expect(last.map(({ name, status }) => [name, status])).toContainEqual(["two", "started"]);
  await third.stop();
}, 120_000);

/** The rows of a stopped project's own history whose stream has this start, in the order of the writes. */
const historyIn = (home: string, start: string) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const ledger = yield* disk(join(home, ".kalfa-mini", "history.db"));
      const streams = yield* Stream.runCollect(ledger.streams(start));
      const rows = yield* Effect.forEach(streams, (stream) =>
        Stream.runCollect(ledger.read(stream, Revision.make(0))),
      );
      return rows.flat().toSorted((a, b) => a.position - b.position);
    }).pipe(Effect.scoped),
  );
const quoted = (value: unknown) => JSON.stringify(value);

it("I1 the installed kalfa refuses a script's line without its row, and with the row the script begins its steps once, over a kill", async () => {
  const home = await paired("drives");
  const lines = [
    "from /packs/drives use drive, sink",
    "summon drive as job",
    "summon sink as plain",
  ];
  const row =
    'relationships = [{ subject = "program:drives/drive", relation = "driver", object = "steps:drives/drive" }]';
  await give(home, {
    "start.fab": lines.join("\n") + "\n",
    "kalfa.toml": settings("sample/drives"),
  });
  await run(home, ...configure(home)).all(0);
  const without = run(home, ...serve);
  const reports = await without.upTo("ready");
  await without.stop();
  expect(reports.map((line) => [line["name"], line["status"], line["reason"]])).toEqual([
    [
      "job",
      "refused",
      "The project does not let drives/drive start its own steps. Add a row [[access.relationships]] to kalfa.toml with subject 'program:drives/drive', relation 'driver', object 'steps:drives/drive'. Then run kalfa project configure again.",
    ],
    ["plain", "started", undefined],
    [undefined, undefined, undefined],
  ]);
  expect(await historyIn(home, "processes/job")).toEqual([]);

  await give(home, { "kalfa.toml": settings("sample/drives").replace("relationships = []", row) });
  await run(home, ...configure(home)).all(0);
  const first = run(home, ...serve);
  const [job] = await first.upTo("ready");
  expect(job).toMatchObject({ name: "job", status: "started" });
  // The kill can come before, in or after the script's first turn.
  await first.kill();
  const second = run(home, ...serve);
  expect((await second.upTo("ready"))[0]).toMatchObject({ status: "running", id: job!["id"] });
  // Nothing tells a person that a step ran, so give the script a while and read the history of the stopped project.
  await new Promise((done) => setTimeout(done, 3000));
  await second.stop();
  const starts = (await historyIn(home, "processes/flow/")).filter(
    (row) => row.type === "starting",
  );
  expect(starts.map((row) => row.stream)).toEqual(
    [0, 1].map((slot) => `processes/flow/${job!["id"]}/${slot}`),
  );
  expect(starts.map(({ body }) => body)).toMatchObject(
    [sourceProgram, sinkProgram].map(({ declaration }) => ({
      program: "/packs/drives/" + declaration.name,
    })),
  );
  const sink = `flow/${job!["id"]}/1`;
  const mail = await historyIn(home, "inbox/" + sink);
  expect(mail.map(({ body }) => body)).toMatchObject([
    {
      senders: [{ _tag: "program", id: "drives/drive" }],
      message: { _tag: "take", data: { n: 1 } },
    },
  ]);
  const takes = await historyIn(home, "os/takes");
  expect(takes.filter(({ body }) => quoted(body).includes(quoted(sink)))).toHaveLength(1);
}, 120_000);

it("the kalfa of a checkout sets a project up, and says that it holds no programs", async () => {
  const home = await paired("plain");
  await give(home, { "start.fab": start("one"), "kalfa.toml": settings("sample/one") });
  const plain = (...args: string[]) => {
    const { status, stdout } = spawnSync(process.execPath, [join(os, "src/bin.ts"), ...args], {
      cwd: home,
      env: { HOME: home, PATH: process.env["PATH"] },
      encoding: "utf8",
      input: "",
    });
    return [status, stdout];
  };
  const said = (line: object) => JSON.stringify(line) + "\n";
  expect(plain(...configure(home))).toEqual([
    0,
    said({ state: "saved", repository: "sample/one" }),
  ]);
  expect(plain(...serve)).toEqual([1, said({ state: "refused", reason: lines.noPrograms })]);
  // Plant: leave the restart line to the plain `kalfa`.
  expect(plain("program", "restart", "@tracker")).toEqual([
    1,
    restart.notHere + "\n" + said({ state: "refused" }),
  ]);
}, 120_000);

// Plant: let the death in the `init` fail the open. Each serve then says `refused` and ends, and no other program ever runs.
it("L30 a start file's program whose init throws is refused by name, and the project and its other programs run, now and at the next serve", async () => {
  const home = await paired("broken");
  const file =
    "from /packs/sample use broken, worker\nsummon broken as bad\nsummon worker as one\n";
  await give(home, { "start.fab": file, "kalfa.toml": settings("sample/one") });
  await run(home, ...configure(home)).all(0);
  // One quick restart, so the law does not sit through the usual 71 seconds of them.
  const user = join(temp, "broken", "user");
  await mkdir(user, { mode: 0o700 });
  await give(user, { "kalfa.toml": '[project]\nrestart-after = ["10 millis"]\n' });
  for (const status of ["started", "running"]) {
    const serving = runWith({ KALFA_HOME: user }, home, ...serve);
    expect(await serving.upTo("ready")).toEqual([
      expect.objectContaining({
        name: "bad",
        status: "refused",
        reason: "Initialization failed.",
      }),
      expect.objectContaining({ name: "one", status }),
      { state: "ready", role: computer },
    ]);
    await serving.stop();
  }
  expect(await work(home)).toBe("began sample/one lint\n");
}, 120_000);

// Fixed: one line, whose own words show which command took it.
it("a project's own command opens a room prompt too", async () => {
  const home = join(temp, "room");
  await mkdir(home, { mode: 0o700 });
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(kalfa, "kalfa"), "program", "fabsh", "--room", "/public"],
    { cwd: home, env: { HOME: home, PATH: process.env["PATH"] }, encoding: "utf8" },
  );
  expect([status, stdout]).toEqual([1, ""]);
  expect(stderr).toContain("[os.stopped]");
});

it("L12 two checkouts at two paths build the same bytes, which name neither path", async () => {
  // A second checkout: this one's files at another path, with its installed packages.
  const root = resolve(os, "../..");
  const copy = join(temp, "elsewhere", "checkout");
  const listed = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const files = listed.stdout.split("\0").filter((file) => file && existsSync(join(root, file)));
  for (const file of files)
    await cp(join(root, file), join(copy, file), { recursive: true, verbatimSymlinks: true });
  // Its own packages too, since a link back would name the first checkout. Copies, never hard links: a link changes the
  // time that the other laws' installed code is checked by.
  for (const file of files.filter((name) => basename(name) === "package.json")) {
    const [from, to] = [root, copy].map((base) => join(base, dirname(file), "node_modules"));
    if (existsSync(from!)) expect(spawnSync("cp", ["-a", from!, to!]).status).toBe(0);
  }
  const output = join(temp, "again");
  await build(join(copy, "kalfa/os"), output);
  const [here, there] = await Promise.all(
    [join(temp, "built"), output].map((folder) => readFile(join(folder, "kalfa"))),
  );
  expect(there!.equals(here!)).toBe(true);
  for (const path of [root, copy]) expect(here!.includes(path)).toBe(false);
}, 180_000);
