// Tickets 4204 and 4190: a built kalfa, copied away from its checkout, starts a project's programs from its start file and
// makes its rooms from its approved file. L9, L12, M1 and the installed run, over real processes and a real `git`. Each case is fixed: it is one path through one installation.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);

import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { Revision } from "@kalfa/ledger";
import { Effect, Option, Schema, Stream } from "effect";

import { Tree } from "./index.ts";
import { disk } from "./node.test-support.ts";
import { computer, lines, usage } from "./ProjectLines.ts";

const note = (...a: unknown[]) => appendFileSync(join(tmpdir(), "trial-serve.txt"), a.join(" ") + "\n");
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
      "src/fixtures/spike-entry.ts",
      "--pack",
      "src/fixtures/spike","--config","../../.kalfa/etc/config.fab.ts",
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
    errors += data; note("ERR", String(data).slice(0, 1500));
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


it("SPIKE", async () => {
  const home = await paired("one");
  const head = "from . use config\nfrom /packs/spike use land, role\n";
  const del = (n: string) => jobs + `[delivery]\nreview-max-age = "${n}"\n`;
  const dump = () => { const { DatabaseSync } = require("node:sqlite"); const db = new DatabaseSync(join(home, ".kalfa-mini/history.db"), { readOnly: true });
    const t = db.prepare("select name from sqlite_master where type='table'").all().map((r: any) => r.name); 
    for (const n of t) { const rows = db.prepare(`select * from "${n}"`).all(); for (const r of rows) { const x = JSON.stringify(r); if (/os\/defaults|BindingRefused|DefaultRefused|crash|"down"|gone/.test(x)) note(n, x.slice(0, 700)); } } db.close(); };
  const go = async (start: string, setting: string, wait = 2500) => {
    await give(home, { "start.fab": start, "kalfa.toml": settings("sample/one", setting) });
    await run(home, ...configure(home)).all(0);
    const s = run(home, ...serve); note(JSON.stringify(await s.upTo("ready").catch(String), null, 1));
    await new Promise((d) => setTimeout(d, wait)); note("WORK", await work(home)); await s.stop().catch(console.log); dump(); };
  await go(head + "summon config as config\nsummon land as l1\nsummon land --reviewMaxAge 7sec as l2\n", del("30 seconds"));
  await go(head + "summon config as config\nsummon land as l1\nsummon land as l3\nsummon role --age 1sec as r\nsummon worker as x\n", del("40 seconds"));
  await go(head + "summon config as config\nsummon land as l4\n", del("soon"));
}, 180_000);
