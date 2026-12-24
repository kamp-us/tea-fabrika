// What the laws of the installed command share: this project's own kalfa, built and copied away, one command of it in a home folder with the
// lines it says, and a project computer that was set up with it.
import { execFile, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmod, cp, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { afterAll, beforeAll, expect } from "@effect/vitest";
import { tool } from "@kalfa/container/test/image";
import { Schema } from "effect";

import manifest from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const Line = Schema.fromJsonString(
  Schema.StructWithRest(Schema.Struct({ state: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
);
const decode = Schema.decodeUnknownSync(Line);
type Said = typeof Line.Type;
export const COMMIT = "c".repeat(40);
export const CONFIGURE = "kalfa project configure start.fab kalfa.toml <commit> <sha256>";
export let temp = "";
export let kalfa = "";
export const children = new Set<ReturnType<typeof spawn>>();

// Each test file that loads this builds the command once.
beforeAll(async () => {
  // Short, since a socket's whole path has room for 103 characters on a Mac, and its folder for temporary files takes 57 of them.
  temp = await realpath(await mkdtemp(join(tmpdir(), "k-")));
  const built = join(temp, "built");
  const [, script, , ...rest] = manifest.scripts["build:command"].split(" ");
  const { status, stderr } = spawnSync(process.execPath, [script!, built, ...rest], {
    cwd: join(import.meta.dirname, ".."),
    encoding: "utf8",
  });
  expect([status, stderr]).toEqual([0, ""]);
  kalfa = join(temp, "copied");
  await cp(built, kalfa, { recursive: true });
  await rm(built, { recursive: true });
  // The same number as in Programs.integration.test.ts, which builds the same command.
}, 180_000);
afterAll(async () => {
  for (const child of children) child.kill("SIGKILL");
  await rm(temp, { recursive: true, force: true });
});

export const until = async <A>(
  what: string,
  ask: () => A | undefined | false | Promise<A | undefined | false>,
  seconds = 30,
): Promise<A> => {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const answer = await ask();
    if (answer) return answer;
    if (Date.now() > end) throw new Error("Never came: " + what);
    await setTimeout(50);
  }
};

/** One command in a home folder. Every line it says is a line for a person, so each is JSON and none is on stderr. */
export const run = (home: string, line: string, more: Record<string, string> = {}) => {
  const child = spawn(process.execPath, [join(kalfa, "kalfa"), ...line.split(" ")], {
    cwd: home,
    env: {
      HOME: home,
      PATH: process.env["PATH"],
      NODE_COMPILE_CACHE: join(temp, "cache"),
      ...more,
    },
  });
  children.add(child);
  const said: Said[] = [];
  let errors = "";
  child.stderr.on("data", (data) => {
    errors += data;
  });
  const closed = once(child, "close").then(([code, signal]) => {
    children.delete(child);
    return code ?? signal;
  });
  let odd: string | undefined;
  createInterface({ input: child.stdout }).on("line", (text) => {
    try {
      said.push(decode(text));
    } catch {
      odd ??= text;
    }
  });
  const ended = async () => {
    const code = await closed;
    expect([odd, errors], line).toEqual([undefined, ""]);
    return code;
  };
  return {
    pid: child.pid!,
    said,
    /** The first line of this state, or an error with all that was said. */
    sees: (state: string, seconds?: number) =>
      until(state, () => said.find((one) => one.state === state), seconds).catch((cause) => {
        throw new Error(JSON.stringify([line, odd, errors, said]), { cause });
      }),
    /** The one line of a command that ends by itself. */
    only: async (code: number) => {
      child.stdin.end();
      expect([await ended(), said.length], JSON.stringify([line, errors, said])).toEqual([code, 1]);
      return said[0]!;
    },
    type: (text: string) => child.stdin.write(text + "\n"),
    stop: async () => {
      child.stdin.write("stop\n");
      expect(await ended(), JSON.stringify(said)).toBe(0);
      return said.at(-1)!;
    },
    kill: async () => {
      child.kill("SIGKILL");
      expect(await closed).toBe("SIGKILL");
    },
    ended,
  };
};
export const free = async () => {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  listener.close();
  await once(listener, "close");
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
};
export const give = async (home: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    await rm(join(home, name), { force: true });
    await writeFile(join(home, name), text, { mode: 0o600 });
  }
};
/** The project's file: who may do what, the merge rule each process checks, and what the build host reads. */
export const settings = (parts: {
  readonly jobs?: string;
  readonly commands?: string;
  readonly image?: string;
  readonly more?: string;
  /** The reviewed rows of who may write and queue. */
  readonly relationships?: ReadonlyArray<Record<"subject" | "relation" | "object", string>>;
  /** The branches that have a merge rule, and what each one asks beside the checks. */
  readonly branches?: readonly string[];
  readonly needs?: string;
}) => {
  const {
    jobs = "lint = { counts = true }",
    commands = 'lint = ["/usr/bin/true"]',
    image: of = `x@sha256:${"a".repeat(64)}`,
    more = "",
    relationships = [],
    branches = ["main"],
    needs = "",
  } = parts;
  return [
    "[access]",
    'repository = "sample/one"',
    "roles = []",
    "rooms = []",
    `relationships = [${relationships
      .map(
        (row) =>
          `{ ${Object.entries(row)
            .map(([key, value]) => `${key} = "${value}"`)
            .join(", ")} }`,
      )
      .join(", ")}]`,
    "[access.controls]",
    ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
    ...(jobs && ["[ci.jobs]", jobs]),
    "[ci.local]",
    'poll-interval = "50 millis"',
    'retry-interval = "200 millis"',
    ...(of && [`image = "${of}"`]),
    more,
    ...(commands && ["[ci.local.commands]", commands]),
    ...branches.flatMap((branch) => [
      `[codehost.rules."${branch}"]`,
      "qualified = [1]",
      `needs = [${needs}]`,
    ]),
    "[codehost.accounts]",
    'project = { id = 2, name = "robot" }',
    'people = [{ id = 1, name = "ada", member = "human:a" }]',
    "",
  ].join("\n");
};
/** The file without the tables whose first line starts like this. */
export const without = (text: string, ...headers: readonly string[]) =>
  text
    .split(/^(?=\[)/mu)
    .filter((table) => !headers.some((header) => table.startsWith(header)))
    .join("");
export const configure = async (home: string, text: string, start = "# nothing yet\n") => {
  await give(home, { "start.fab": start, "kalfa.toml": text });
  const digest = createHash("sha256").update(text).digest("hex");
  const said = run(home, `project configure start.fab kalfa.toml ${COMMIT} ${digest}`);
  expect(await said.only(0)).toEqual({ state: "saved", repository: "sample/one" });
};
/** A project computer that no laptop has joined: neither the build host nor the queue process needs one. */
export const computer = async (label: string, text = settings({})) => {
  const home = join(temp, label);
  await mkdir(home, { mode: 0o700 });
  expect(await run(home, `project init mini.local 127.0.0.1 ${await free()}`).only(0)).toEqual({
    state: "saved",
  });
  await configure(home, text);
  return home;
};
export const builds = (home: string) => join(home, ".kalfa-mini", "builds.db");
export const query = (home: string, sql: string, ...values: string[]) => {
  const db = new DatabaseSync(builds(home), { timeout: 5_000 });
  try {
    return db.prepare(sql).all(...values);
  } finally {
    db.close();
  }
};
export const Evidence = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.StructWithRest(
      Schema.Struct({
        request: Schema.Struct({ build: Schema.String, commit: Schema.String }),
        state: Schema.Struct({ _tag: Schema.String }),
      }),
      [Schema.Record(Schema.String, Schema.Json)],
    ),
  ),
);
export const evidence = (home: string) =>
  query(home, "SELECT evidence FROM builds ORDER BY rowid").map((row) => Evidence(row["evidence"]));
/** Asks the build host's file for a build as the project does, with no project. */
export const ask = (home: string, build: string, commit = COMMIT) => {
  const request = { build, commit, jobs: ["lint"] };
  const state = { _tag: "HostRunning", build, at: new Date().toISOString() };
  const text = JSON.stringify({ request, outcomes: {}, state });
  query(home, "INSERT INTO changes(id,evidence) VALUES(?,?)", build, text);
  query(home, "INSERT INTO builds(id,evidence,changed) VALUES(?,?,0)", build, text);
};
/** A folder in front of the person's own `PATH`, with these programs in it. */
export const programs = async (label: string, files: Record<string, string>) => {
  const folder = join(temp, label);
  await mkdir(folder);
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(folder, name), "#!/bin/sh\n" + text + "\n");
    await chmod(join(folder, name), 0o755);
  }
  return { PATH: `${folder}:${process.env["PATH"]}` };
};
export const refusal = async (home: string, line: string, more?: Record<string, string>) => {
  const said = await run(home, line, more).only(1);
  expect(said.state).toBe("refused");
  return said["reason"];
};

export const by = (...args: string[]) => exec(tool, args).then(({ stdout }) => stdout);
const Listed = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        configuration: Schema.Struct({ labels: Schema.Record(Schema.String, Schema.String) }),
      }),
    ),
  ),
);
/** The containers that are there for the jobs of this project. */
export const containersOf = async (home: string) => {
  const mark = createHash("sha256")
    .update(JSON.stringify([builds(home)]))
    .digest("hex")
    .slice(0, 40);
  return Listed(await by("list", "--all", "--format", "json"))
    .filter(({ configuration }) => configuration.labels["kalfa.ci.builds"] === mark)
    .map(({ id }) => id);
};
/** Takes away all that these containers had, also what is gone in part. */
export const discard = async (ids: Iterable<string>) => {
  for (const id of ids)
    for (const args of [
      ["delete", "--force"],
      ["volume", "delete"],
      ["network", "delete"],
    ])
      await by(...args, id).catch(() => undefined);
};
