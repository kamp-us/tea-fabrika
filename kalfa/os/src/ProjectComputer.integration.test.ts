// Ticket 4204: a built kalfa, copied away from its checkout, starts a project's programs from its start file. L9, L12 and
// the installed run, over real processes and a real `git`. Each case is fixed: it is one path through one installation.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import { computer, lines, unreadable, usage } from "./ProjectLines.ts";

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
const configure = usage.split(" ").slice(1);
const settings = (repository: string, more = "[ci.jobs]\nlint = { counts = true }\n") =>
  `[access]\nrepository = "${repository}"\n${more}`;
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
  expect(await run(home, ...configure).all(0)).toEqual(saved);
  expect(await run(home, ...configure).all(0)).toEqual(saved);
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
  expect(await run(home, ...configure).all(1)).toEqual([
    { state: "refused", reason: lines.noHistory },
  ]);
  await second.stop();
  // A changed start file is a new deploy, and a refused line does not stop the computer.
  await give(home, { "start.fab": start("two") + "summon absent as three\n" });
  await run(home, ...configure).all(0);
  const third = run(home, ...serve);
  const reports = await third.upTo("ready");
  expect(reports.map((line) => [line.state, line["name"], line["status"]])).toEqual([
    ["program", "two", "started"],
    ["program", undefined, "refused"],
    ["program", "one", "removed"],
    ["ready", undefined, undefined],
  ]);
  await third.stop();
  // A job outside the start file whose record does not read. Such a one is told before `ready`, and everything else runs.
  const history = new DatabaseSync(join(home, ".kalfa-mini", "history.db"));
  const two = String(reports[0]!["id"]);
  const loose = randomUUID();
  history.function("renamed", (text) =>
    String(text)
      .replaceAll(two, loose)
      .replaceAll("processes/two", "processes/loose")
      .replaceAll("journal/two", "journal/loose")
      .replaceAll('"two', '"loose')
      .replaceAll('\\"two', '\\"loose'),
  );
  history.exec(`INSERT INTO ledger_entries
    SELECT position + (SELECT max(position) FROM ledger_entries), renamed(stream), revision, renamed(id), arrived_at, type,
      CASE type WHEN 'starting' THEN json_set(renamed(body), '$.args', 1) ELSE renamed(body) END, metadata
    FROM ledger_entries WHERE stream = 'processes/two' OR stream LIKE 'journal/two#%'`);
  history.close();
  const fourth = run(home, ...serve);
  const held = await fourth.upTo("ready");
  expect(held.map((line) => [line.state, line["name"], line["status"]])).toEqual([
    ["program", "two", "running"],
    ["program", undefined, "refused"],
    ["program", "one", "removed"],
    ["program", "loose", "waiting"],
    ["ready", undefined, undefined],
  ]);
  expect(held[3]).toMatchObject({ id: loose, reason: unreadable });
  await fourth.stop();

  const other = await paired("two");
  await give(other, { "start.fab": start("own"), "kalfa.toml": settings("sample/two") });
  await run(other, ...configure).all(0);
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
  await refused([...configure, "sample/one"], lines.usage);
  await refused(configure, lines.noFile("start.fab"));
  await give(home, { "start.fab": start("one"), "kalfa.toml": settings("sample/one", "") });
  await run(home, ...configure).all(0);
  const missing = lines.settings("ci.jobs is required, and nothing sets it. Set it in kalfa.toml.");
  await refused(serve, missing);
  await refused(serve, missing);
  expect(await work(home)).toBe("none");
  // The setting alone was missing: with it, the program starts for the first time.
  await give(home, { "kalfa.toml": settings("sample/other") });
  await refused(configure, lines.otherRepository("sample/one", "sample/other"));
  await give(home, { "kalfa.toml": settings("sample/one") });
  await run(home, ...configure).all(0);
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
  await refused(serve, lines.unfinished);
  const empty = join(temp, "empty");
  await mkdir(empty, { mode: 0o700 });
  expect(await run(empty, ...configure).all(1)).toEqual([
    { state: "refused", reason: lines.noComputer },
  ]);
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
  expect(plain(...configure)).toEqual([0, said({ state: "saved", repository: "sample/one" })]);
  expect(plain(...serve)).toEqual([1, said({ state: "refused", reason: lines.noPrograms })]);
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
