// Ticket 4207: the build host as an installed person runs it. Every law here starts this project's own kalfa, built and copied away, and reads
// the lines it says. Where jobs run, they run in real containers: without `KALFA_CONTAINER_TOOL` through a stand-in over Docker, so a pass says
// nothing about Apple's command.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { afterAll, beforeAll, expect, it } from "@effect/vitest";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";
import { Effect, Schema } from "effect";

import manifest from "../package.json" with { type: "json" };

const exec = promisify(execFile);
const Line = Schema.fromJsonString(
  Schema.StructWithRest(Schema.Struct({ state: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
);
const decode = Schema.decodeUnknownSync(Line);
type Said = typeof Line.Type;
const image = await imageOf("kalfa-app-4207-installed-test:1");
const COMMIT = "c".repeat(40);
const CONFIGURE = "kalfa project configure start.fab kalfa.toml <commit> <sha256>";
const SERVE = "kalfa project serve builds";
const ANOTHER = "Another build host runs for this project. Stop it before you start this one.";

let temp = "";
let kalfa = "";
const children = new Set<ReturnType<typeof spawn>>();

beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "builds-")));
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

const until = async <A>(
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
const run = (home: string, line: string, more: Record<string, string> = {}) => {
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
type Running = ReturnType<typeof run>;

const free = async () => {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  listener.close();
  await once(listener, "close");
  if (!address || typeof address === "string") throw new Error("Missing port");
  return address.port;
};
const give = async (home: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    await rm(join(home, name), { force: true });
    await writeFile(join(home, name), text, { mode: 0o600 });
  }
};
/** The project's file: who may do what, the merge rule each process checks, and what the build host reads. */
const settings = (parts: {
  readonly jobs?: string;
  readonly commands?: string;
  readonly image?: string;
  readonly more?: string;
}) => {
  const {
    jobs = "lint = { counts = true }",
    commands = 'lint = ["/usr/bin/true"]',
    image: of = `x@sha256:${"a".repeat(64)}`,
    more = "",
  } = parts;
  return [
    "[access]",
    'repository = "sample/one"',
    "roles = []",
    "rooms = []",
    "relationships = []",
    "[access.controls]",
    ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
    ...(jobs && ["[ci.jobs]", jobs]),
    "[ci.local]",
    'poll-interval = "50 millis"',
    'retry-interval = "200 millis"',
    ...(of && [`image = "${of}"`]),
    more,
    ...(commands && ["[ci.local.commands]", commands]),
    "[codehost.rules.main]",
    "qualified = [1]",
    "needs = []",
    "[codehost.accounts]",
    'project = { id = 2, name = "robot" }',
    'people = [{ id = 1, name = "ada", member = "human:a" }]',
    "",
  ].join("\n");
};
const configure = async (home: string, text: string, start = "# nothing yet\n") => {
  await give(home, { "start.fab": start, "kalfa.toml": text });
  const digest = createHash("sha256").update(text).digest("hex");
  const said = run(home, `project configure start.fab kalfa.toml ${COMMIT} ${digest}`);
  expect(await said.only(0)).toEqual({ state: "saved", repository: "sample/one" });
};
/** A project computer that no laptop has joined: a build host needs none. */
const computer = async (label: string, text = settings({})) => {
  const home = join(temp, label);
  await mkdir(home, { mode: 0o700 });
  expect(await run(home, `project init mini.local 127.0.0.1 ${await free()}`).only(0)).toEqual({
    state: "saved",
  });
  await configure(home, text);
  return home;
};
const builds = (home: string) => join(home, ".kalfa-mini", "builds.db");
const query = (home: string, sql: string, ...values: string[]) => {
  const db = new DatabaseSync(builds(home), { timeout: 5_000 });
  try {
    return db.prepare(sql).all(...values);
  } finally {
    db.close();
  }
};
const Evidence = Schema.decodeUnknownSync(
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
const evidence = (home: string) =>
  query(home, "SELECT evidence FROM builds ORDER BY rowid").map((row) => Evidence(row["evidence"]));
const stateOf = (home: string, build: string) =>
  evidence(home).find(({ request }) => request.build === build)?.state._tag;
/** Every row of the file, to see that a refusal wrote none. */
const rows = (home: string) =>
  ["builds", "changes", "launches", "host"].map((table) => query(home, `SELECT * FROM ${table}`));
/** Asks the build host's file for a build as the project does, with no project. */
const ask = (home: string, build: string, commit = COMMIT) => {
  const request = { build, commit, jobs: ["lint"] };
  const state = { _tag: "HostRunning", build, at: new Date().toISOString() };
  const text = JSON.stringify({ request, outcomes: {}, state });
  query(home, "INSERT INTO changes(id,evidence) VALUES(?,?)", build, text);
  query(home, "INSERT INTO builds(id,evidence,changed) VALUES(?,?,0)", build, text);
};
/** A folder in front of the person's own `PATH`, with these programs in it. */
const programs = async (label: string, files: Record<string, string>) => {
  const folder = join(temp, label);
  await mkdir(folder);
  for (const [name, text] of Object.entries(files)) {
    await writeFile(join(folder, name), "#!/bin/sh\n" + text + "\n");
    await chmod(join(folder, name), 0o755);
  }
  return { PATH: `${folder}:${process.env["PATH"]}` };
};
const refusal = async (home: string, line: string, more?: Record<string, string>) => {
  const said = await run(home, line, more).only(1);
  expect(said.state).toBe("refused");
  return said["reason"];
};

// Plants: one general refusal; start and let each build find out; leave out the words that say what to do.
it("C6 a build host whose file lacks a job, a command or an image says which, and makes nothing", async () => {
  const lacks = (what: string) =>
    `${what} is required, and nothing sets it. Set it in kalfa.toml. Fix the file and run: ${CONFIGURE}`;
  const home = await computer("lacks", settings({ jobs: "" }));
  const cases: ReadonlyArray<readonly [Parameters<typeof settings>[0], string]> = [
    [{ jobs: "" }, lacks("ci.jobs")],
    [{ commands: "" }, lacks("ci.local.commands")],
    [{ image: "" }, lacks("ci.local.image")],
    [
      { jobs: "lint = { counts = true }\ntests = { counts = true }" },
      `These jobs have no command: tests. Add one for each under [ci.local.commands] in kalfa.toml. Fix the file and run: ${CONFIGURE}`,
    ],
    [
      { more: 'tmp = "2G"\nmemory = "1G"' },
      "ci.local.tmp is 2G, and it has to be below ci.local.memory, which is 1G. Change one of them and run this again.",
    ],
  ];
  for (const [parts, reason] of cases) {
    await configure(home, settings(parts));
    expect(await refusal(home, "project serve builds")).toBe(reason);
    expect(existsSync(builds(home)), "no file yet").toBe(false);
  }
}, 120_000);

// Plants: take the version of the person's own `PATH`; look at no Git; say one line for both faults.
it("a build host checks the Git that packs the commits, says which it found and which it needs, and takes no other", async () => {
  const home = await computer("git");
  const git = join(home, ".kalfa-mini", ".kalfa", "repository.git");
  // The folders are fixed, so only the check itself can be shown another Git.
  const { gitOf } = await import("./BuildCommand.ts");
  const reason = (path: string) =>
    Effect.runPromise(
      gitOf({ git }, path).pipe(
        Effect.flip,
        Effect.map((error) => error.reason),
        Effect.provide(NodeServices.layer),
      ),
    );
  const old = await programs("old-git", { git: "echo git version 2.30.1" });
  expect(await reason(old.PATH)).toBe(
    "The build host needs Git 2.39 or newer, and found Git 2.30.1. It looks for Git in these folders, in this order: /opt/homebrew/bin, /usr/local/bin, /usr/bin, /bin. Install a newer Git there and run this again.",
  );
  const none =
    "The project's Git folder could not be read. Check that Git 2.39 or newer is in one of these folders and run this again: /opt/homebrew/bin, /usr/local/bin, /usr/bin, /bin.";
  expect(await reason(join(temp, "copied"))).toBe(none);

  // An old Git that comes first in the person's own folders packs no commit, so it stops nothing.
  const host = run(home, "project serve builds", old);
  await host.sees("ready");
  await host.stop();
  // The installed host does look: here at a folder that Git cannot open.
  await rm(join(git, "HEAD"));
  expect(await refusal(home, "project serve builds")).toBe(none);
}, 120_000);

// Plants: open the file before the lock; take the path as it was typed; leave the lock out.
it("C7 a second build host refuses, also by another path to the folder, and has not taken the file: the next one starts once the first is killed", async () => {
  const home = await computer("two");
  const other = join(temp, "two-by-a-link");
  await symlink(home, other);
  const taken = () => query(home, "PRAGMA user_version")[0]?.["user_version"];
  const first = run(home, "project serve builds");
  expect(await first.sees("ready")).toEqual({ state: "ready", role: "build host" });
  const before = taken();
  for (const from of [home, other]) {
    expect(await refusal(from, "project serve builds")).toBe(ANOTHER);
    expect(taken(), "times a host took the file").toBe(before);
  }
  first.type("anything");
  expect(await first.sees("refused")).toEqual({ state: "refused" });
  await first.kill();
  const third = run(other, "project serve builds");
  await third.sees("ready");
  expect(await refusal(home, "project serve builds")).toBe(ANOTHER);
  expect(await third.stop()).toEqual({ state: "stopped" });
}, 120_000);

// Plants: read the setting and leave it out of what the containers get.
// Not on a Mac: the host asks `/bin/ps` too, and that shows the real service of the person's computer, which runs.
it.skipIf(process.platform === "darwin")(
  "the installed build host starts a down container service over the folder in the person's own file, and says so",
  async () => {
    const home = await computer("data-folder");
    const folder = join(home, "one disk");
    await mkdir(folder);
    await mkdir(join(home, ".kalfa"), { mode: 0o700 });
    await writeFile(join(home, ".kalfa", "kalfa.toml"), `[containers]\ndata = "${folder}"\n`, {
      mode: 0o600,
    });
    const asked = join(home, "asked");
    const down = await programs("down-service", {
      container: `case "$1 $2" in
  "system status") echo '{"status":"unregistered"}'; exit 1 ;;
  "system start") printf '%s\\n' "$@" >> "${asked}"; exit 0 ;;
esac
[ -f "${asked}" ] || { echo "Connection invalid" >&2; exit 1; }
echo "[]"`,
    });
    // Apple's own command is in neither of the other folders.
    const PATH = `${down.PATH.split(":")[0]}:/usr/bin:/bin`;
    const host = run(home, "project serve builds", { PATH });
    await host.sees("ready");
    expect((await host.sees("waiting"))["say"]).toBe(
      "The container service did not run, so it was started.",
    );
    await host.stop();
    expect(readFileSync(asked, "utf8").trimEnd().split("\n")).toEqual([
      "system",
      "start",
      "--disable-kernel-install",
      "--app-root",
      folder,
    ]);
  },
  120_000,
);

const MISSING =
  "lint has not started. The container tool did not start. Check that it is installed. It is tried again by itself.";
// Plants: leave out a table of the README's step 2.
it("the README's own rows for the builds make a build host ready", async () => {
  const readme = readFileSync(join(import.meta.dirname, "../../../kalfa/os/README.md"), "utf8");
  const rows = (after: string) =>
    readme.split(after)[1]!.split("```toml\n")[1]!.split("```")[0]!.replaceAll(/^ {3}/gmu, "");
  const text = [rows("For the pack's `ci`:"), rows("## Run the builds")]
    .join("\n")
    .replace("OWNER/NAME", "sample/one")
    .replace("DIGEST", "a".repeat(64));
  const home = join(temp, "readme");
  await mkdir(home, { mode: 0o700 });
  await run(home, `project init mini.local 127.0.0.1 ${await free()}`).only(0);
  await give(home, { "start.fab": "# nothing yet\n", "kalfa.toml": text });
  // The rows name a room, and `configure` says each room in plain words before its one line.
  const digest = createHash("sha256").update(text).digest("hex");
  const words = ["project", "configure", "start.fab", "kalfa.toml", COMMIT, digest];
  const { stdout } = await exec(process.execPath, [join(kalfa, "kalfa"), ...words], {
    cwd: home,
    env: { HOME: home, PATH: process.env["PATH"] },
  });
  expect(stdout).toContain('"state":"saved"');
  const host = run(home, "project serve builds");
  await host.sees("ready");
  expect(await host.stop()).toEqual({ state: "stopped" });
}, 120_000);

/** A build host with one build to run, and a `container` command that each law writes. Apple's own is in neither of the other folders. */
const withTool = async (label: string) => {
  const home = await computer(label);
  const own = join(temp, label + "-tool");
  await mkdir(own);
  const host = run(home, "project serve builds", { PATH: `${own}:/usr/bin:/bin` });
  await host.sees("ready");
  const git = join(home, ".kalfa-mini", ".kalfa", "repository.git");
  const commit = execFileSync(
    "git",
    ["-C", git, "commit-tree", "4b825dc642cb6eb9a060e54bf8d69288fbee4904", "-m", "empty"],
    {
      encoding: "utf8",
      input: "",
      env: {
        PATH: process.env["PATH"],
        ...Object.fromEntries(
          ["AUTHOR", "COMMITTER"].flatMap((who) => [
            [`GIT_${who}_NAME`, "t"],
            [`GIT_${who}_EMAIL`, "t@t.invalid"],
          ]),
        ),
      },
    },
  ).trim();
  execFileSync("git", ["-C", git, "update-ref", "refs/heads/main", commit]);
  ask(home, "build:none", commit);
  const waiting = (say: string) => ({ state: "waiting", build: "build:none", say });
  const says = (what: string, words: string) =>
    until(what, () => host.said.some(({ say }) => say === words));
  await says("the first reason", MISSING);
  return {
    host,
    waiting,
    says,
    /** What the command does from now on. */
    tool: (text: string) =>
      writeFile(join(own, "container"), "#!/bin/sh\n" + text + "\n", { mode: 0o755 }),
    about: () => host.said.filter(({ state }) => state === "waiting"),
  };
};

// Plants: say it at each try; say it once for good; let the tool's words, a path or a stack trace through.
it("a build host with no container tool starts, says why a job waits when that changes, and stops as it was asked", async () => {
  const { host, waiting, says, tool, about } = await withTool("no-tool");
  await setTimeout(1_500);
  await tool("echo a secret of the tool >&2\nexit 9");
  const failed =
    "lint has not started. The container tool failed or took too long, or its answer was not understood. It is tried again by itself.";
  await says("the next reason", failed);
  await setTimeout(1_000);
  expect(about()).toEqual([waiting(MISSING), waiting(failed)]);
  // No job of it runs, so nothing goes on.
  expect(await host.stop()).toEqual({ state: "stopped" });
  expect(JSON.stringify(host.said)).not.toMatch(/secret|\.ts:|Error|"at /u);
}, 120_000);

// Plants: say the build's line alone; leave out the command to type.
// Not on a Mac: the host asks `/bin/ps` too, and that shows the real service of the person's computer, which runs.
it.skipIf(process.platform === "darwin")(
  "a build host whose container service is down says so once, after what a person can type",
  async () => {
    const { host, waiting, says, tool, about } = await withTool("no-service");
    await tool(`case "$1" in
  list) echo "Connection invalid" >&2; exit 1 ;;
  system) [ "$2" = status ] && echo '{"status":"unregistered"}'; exit 1 ;;
esac
exit 9`);
    const down =
      "lint has not started. The container service on this computer is not running. Kalfa keeps trying to start it.";
    await says("the service", down);
    await setTimeout(1_000);
    const advice = "The container service does not run";
    expect(about().map((line) => (String(line["say"]).startsWith(advice) ? advice : line))).toEqual(
      [waiting(MISSING), advice, waiting(down)],
    );
    const told = about()
      .map(({ say }) => String(say))
      .find((say) => say.startsWith(advice));
    expect(told, "a command for a person").toMatch(/ run: container system start/u);
    expect(await host.stop()).toEqual({ state: "stopped" });
    expect(JSON.stringify(host.said)).not.toMatch(/\.ts:|Error|"at /u);
  },
  120_000,
);

// Plants: call it a clean stop; show the error; go on without the file.
it("a build host whose file another one took, or that is no such file, ends with a reason and not as a stop", async () => {
  const home = await computer("taken");
  const taken =
    "The build host stopped: another one took its place. Stop every other one, then run: " + SERVE;
  const lost =
    "The build host stopped: its file builds.db cannot be used. To try again, run: " + SERVE;
  const host = run(home, "project serve builds");
  await host.sees("ready");
  const db = new DatabaseSync(builds(home), { timeout: 5_000 });
  db.exec("BEGIN EXCLUSIVE");
  // Held by somebody for a moment: it waits, and says so in a line like the others.
  expect((await host.sees("waiting"))["say"]).toMatch(
    /^The build host waits: another process holds its file /u,
  );
  db.exec("PRAGMA user_version=99");
  db.exec("COMMIT");
  db.close();
  expect(await host.sees("refused")).toEqual({ state: "refused", reason: taken });
  expect(await host.ended()).toBe(1);
  expect(host.said.map(({ state }) => state)).toEqual(["ready", "waiting", "refused"]);

  await rm(builds(home));
  await writeFile(builds(home), "no database".repeat(100));
  expect(await refusal(home, "project serve builds")).toBe(lost);
  await rm(builds(home));
  await mkdir(builds(home));
  expect(await refusal(home, "project serve builds")).toBe(lost);
}, 120_000);

// Plants: write for any id; say `canceled` of one that a host still has; ask nobody and say it is done; make the file for an ask.
it("C8 a person cancels a build with the host up or down, and an id that is unknown or over is refused and writes nothing", async () => {
  const home = await computer("cancel");
  const cancel = (id: string) => run(home, "project cancel build " + id);
  const unknown = (id: string) =>
    `The build host has no build ${id}. Nothing was changed. Copy the whole id from its line.`;
  const refused = async (id: string, reason: string) => {
    const before = existsSync(builds(home)) && rows(home);
    expect(await cancel(id).only(1)).toEqual({ state: "refused", reason });
    expect(existsSync(builds(home)) && rows(home), "what is saved").toEqual(before);
  };
  await refused("build:one", unknown("build:one"));
  expect(await refusal(home, "project serve builds twice")).toBe(
    "Use: kalfa project serve builds, kalfa project serve agents, or kalfa project cancel build BUILD",
  );

  // Without a container tool a build stays open.
  const none = { PATH: `${join(temp, "nothing")}:${process.env["PATH"]}` };
  const first = run(home, "project serve builds", none);
  await first.sees("ready");
  await first.stop();
  for (const id of ["one", "two", "three"]) ask(home, "build:" + id);
  // Nobody took it, so it is over at once.
  expect(await cancel("build:one").only(0)).toEqual({
    state: "canceled",
    build: "build:one",
    say: "build:one is canceled. None of it had run.",
  });
  expect(stateOf(home, "build:one")).toBe("HostCanceled");
  await refused("build:one", "build:one is already canceled. Nothing was changed.");
  await refused("two", unknown("two"));
  await refused("build:tw", unknown("build:tw"));

  const second = run(home, "project serve builds", none);
  await until("both builds", () => second.said.filter((one) => one["build"]).length === 2);
  expect(await cancel("build:two").only(0)).toEqual({
    state: "canceling",
    build: "build:two",
    say: "The build host is ending build:two.",
  });
  await until("the end", () => stateOf(home, "build:two") === "HostCanceled");
  await second.kill();

  const [later] = [await cancel("build:three").only(0)];
  expect(later).toEqual({
    state: "canceling",
    build: "build:three",
    say: `build:three ends once the build host runs. Start it with: ${SERVE}`,
  });
  expect(stateOf(home, "build:three")).toBe("HostRunning");
  await refused(
    "build:three",
    `build:three was asked to end before. Nothing was changed. It ends once the build host runs. Start it with: ${SERVE}`,
  );
  const third = run(home, String(later["say"]).split("Start it with: kalfa ")[1]!, none);
  await until("the end", () => stateOf(home, "build:three") === "HostCanceled");
  await refused("build:three", "build:three is already canceled. Nothing was changed.");
  await third.stop();
}, 120_000);

const by = (...args: string[]) => exec(tool, args).then(({ stdout }) => stdout);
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

// Plants: start the host in the project; start each unfinished job again; take the folder's path as it was
// typed; open another file in the project; count no job at a stop.
it.runIf(able)(
  "C1 C2 C3 C5 the installed project and its build host outlive each other's kills, and a check typed in a room runs once in a container and shows one result there",
  async () => {
    // The project computer with its two laptops, as the README says.
    const [home, a, b] = ["project", "a", "b"].map((name) => join(temp, "whole", name)) as [
      string,
      string,
      string,
    ];
    for (const folder of [home, a, b]) await mkdir(folder, { recursive: true, mode: 0o700 });
    const move = (from: string, to: string, name: string) =>
      copyFile(join(from, name + ".json"), join(to, name + ".json"));
    const step = async (at: string, line: string) =>
      expect(await run(at, line).only(0), line).toEqual({ state: "saved" });
    await step(home, `project init mini.local 127.0.0.1 ${await free()}`);
    await move(home, a, "project");
    await move(home, b, "project");
    await step(b, "project candidate project.json");
    await move(b, a, "candidate");
    await step(a, "project invite project.json candidate.json");
    await move(a, b, "invitation");
    await move(a, home, "invitation");
    await step(b, "project accept invitation.json");
    await move(b, a, "answer");
    await move(b, home, "answer");
    await step(a, "project finish answer.json");
    await move(a, home, "members");
    // The job counts its own runs in its container, goes on until this law lets it end, and says how many programs it may have.
    const script =
      "cd ..; echo ran >> runs; : > began; while [ ! -e go ]; do sleep 0.1; done; cat runs; ulimit -u; cat work/file";
    await configure(
      home,
      settings({
        image,
        commands: `lint = ["/usr/bin/bash", "-c", "${script}"]`,
        more: "processes = 300",
      }),
      "from /packs/fabrika use ci\nsummon ci as ci\n",
    );
    const store = join(home, ".kalfa-mini", ".kalfa", "repository.git");
    const work = join(temp, "whole", "clone");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", work, ...args], { encoding: "utf8" }).trim();
    execFileSync("git", ["init", "--quiet", "-b", "main", work]);
    const commit = async (text: string) => {
      await writeFile(join(work, "file"), text + "\n");
      git("add", ".");
      git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", text);
      return git("rev-parse", "HEAD");
    };
    const [one, two] = [await commit("first"), await commit("second")];
    git("push", "--quiet", "--no-verify", store, "main");

    // Every call of the container tool goes through here, so the law counts the containers that were made.
    const calls = join(temp, "whole", "calls");
    const path = await programs("container-tool", {
      container: `printf '%s\\n' "$*" >> ${calls}\nexec ${tool} "$@"`,
    });
    const made = () =>
      existsSync(calls)
        ? readFileSync(calls, "utf8")
            .split("\n")
            .filter((line) => line.startsWith("create ")).length
        : 0;
    const mark = createHash("sha256")
      .update(JSON.stringify([builds(home)]))
      .digest("hex")
      .slice(0, 40);
    const names = new Set<string>();
    const containers = async () => {
      const found = Listed(await by("list", "--all", "--format", "json")).filter(
        ({ configuration }) => configuration.labels["kalfa.ci.builds"] === mark,
      );
      for (const { id } of found) names.add(id);
      return found.map(({ id }) => id);
    };
    const hosts = new Set<Running>();
    const serve = async (from = home) => {
      const host = run(from, "project serve builds", path);
      hosts.add(host);
      await host.sees("ready");
      return host;
    };
    const lives = (host: Running) => process.kill(host.pid, 0);
    // The project says more than lines of JSON: what its programs log is in between.
    const project = async (line: string) => {
      const child = spawn(process.execPath, [join(kalfa, "kalfa"), ...line.split(" ")], {
        cwd: home,
        env: { HOME: home, PATH: process.env["PATH"], NODE_COMPILE_CACHE: join(temp, "cache") },
        stdio: ["pipe", "pipe", "inherit"],
      });
      children.add(child);
      let text = "";
      child.stdout.on("data", (data) => {
        text += data;
      });
      await until("the project", () => text.includes('"state":"ready"'));
      return {
        pid: child.pid!,
        text: () => text,
        kill: async () => {
          child.kill("SIGKILL");
          await once(child, "close");
          children.delete(child);
        },
      };
    };
    try {
      let serving = await project("project serve invitation.json answer.json members.json");
      await move(home, b, "connection");
      // The project computer's name is this machine. The installed command has no such control.
      const lookup = join(temp, "whole", "lookup.mjs");
      await writeFile(
        lookup,
        'import dns from "node:dns"; const real = dns.lookup; dns.lookup = (_, ...rest) => real("127.0.0.1", ...rest);',
      );
      const laptop = run(b, "up connection.json", { NODE_OPTIONS: "--import " + lookup });
      await laptop.sees("ready");
      /** A prompt of the other member in the shared room. It types each step once the one before it is `there`, and answers with all it showed. */
      const prompt = async (
        ...steps: readonly {
          readonly types: readonly string[];
          readonly there: (text: string) => boolean;
        }[]
      ) => {
        const child = spawn(
          process.execPath,
          [join(kalfa, "kalfa"), "program", "fabsh", "--room", "/public"],
          { cwd: b, env: { HOME: b, NODE_COMPILE_CACHE: join(temp, "cache") } },
        );
        children.add(child);
        const closed = once(child, "close");
        let text = "";
        for (const stream of [child.stdout, child.stderr])
          stream.on("data", (data) => {
            text += data;
          });
        for (const { types, there } of steps) {
          for (const line of types) child.stdin.write(line + "\n");
          await until("what was typed", () => there(text)).catch((cause) => {
            throw new Error(JSON.stringify([types, text, serving.text()]), { cause });
          });
        }
        child.stdin.end();
        await closed;
        children.delete(child);
        return text;
      };
      /** Waits until a prompt that is opened now shows this, and answers with the whole room. */
      const shows = async (part: string) => {
        let text = "";
        await until(part, async () => (text = await prompt()).includes(part)).catch((cause) => {
          throw new Error(JSON.stringify([text, serving.text()]), { cause });
        });
        return text;
      };
      const check = async (commit: string, ...before: string[]) => {
        const known = evidence(home).map(({ request }) => request.build);
        const next = () => evidence(home).find(({ request }) => !known.includes(request.build));
        // A prompt sends its next line once the one before it was taken, and shows a line that was refused. A binding that took shows
        // nothing. The start after it shows that it was answered, so then both are there.
        await prompt(
          {
            types: before,
            there: (text) => before.length === 0 || text.includes(" was answered."),
          },
          { types: ["@mine check --commit " + commit], there: () => !!next() },
        );
        expect(next()!.request.commit).toBe(commit);
        return next()!.request.build;
      };
      // C5: the installed project has opened the file already, so it is there.
      expect(existsSync(builds(home))).toBe(true);
      // C3: no host runs. The check is asked for and waits.
      const build = await check(one, "from /packs/fabrika use ci", "ci as mine");
      await setTimeout(1_000);
      expect([evidence(home).length, stateOf(home, build), made()]).toEqual([1, "HostRunning", 0]);

      const first = await serve();
      const [container] = await until("the job", async () => {
        const all = await containers();
        const began = await Promise.all(
          all.map((id) =>
            by("exec", "--user", "1000", id, "/usr/bin/test", "-e", "/session/began").then(
              () => true,
              () => false,
            ),
          ),
        );
        return began.includes(true) && all;
      });
      // C2 and C1: the project dies in the middle of the job, and the host does not notice.
      await serving.kill();
      expect(lives(first)).toBe(true);
      // A clean stop leaves the job, and says so.
      expect(await first.stop()).toEqual({
        state: "stopped",
        say: "1 job goes on in its container. The next start reads its result.",
      });
      serving = await project("project serve");
      // C1 the other way round.
      const second = await serve();
      await second.kill();
      expect(process.kill(serving.pid, 0)).toBe(true);
      // The next host is started by another path to the same folder, and still finds the container of the one before it.
      const link = join(temp, "whole", "by-a-link");
      await symlink(home, link);
      const third = await serve(link);
      expect(await containers()).toEqual([container]);
      await by("exec", "--user", "1000", container!, "/usr/bin/touch", "/session/go");
      const passed = "passed " + one.slice(0, 7);
      await shows(passed);
      const [done, ...more] = evidence(home);
      expect(more).toEqual([]);
      expect(done).toMatchObject({
        request: { build, commit: one },
        actual: one,
        outcomes: { lint: { _tag: "Exited", code: 0 } },
        logs: { lint: "ran\n300\nfirst\n" },
        state: { _tag: "HostEnded" },
      });
      expect(made(), "containers").toBe(1);
      const ends = query(home, "SELECT evidence FROM changes")
        .map((row) => Evidence(row["evidence"]).state._tag)
        .filter((state) => state !== "HostWaiting");
      expect(ends).toEqual(["HostRunning", "HostEnded"]);
      expect(await run(home, "project cancel build " + build).only(1)).toEqual({
        state: "refused",
        reason: `${build} has already ended. Nothing was changed.`,
      });

      // A result that nobody can read: both processes say so, and a person closes the check.
      const lost = await check(two);
      const gone = await until("the next container", async () =>
        (await containers()).find((id) => id !== container),
      );
      await until("the next job", () =>
        by("exec", "--user", "1000", gone, "/usr/bin/test", "-e", "/session/began").then(
          () => true,
          () => false,
        ),
      );
      await by("delete", "--force", gone);
      const words = `The result of lint is lost: its container stopped before the result was read. It is not run again. To get a result, close this check and ask for it again. To close it, run: kalfa project cancel build ${lost}`;
      expect(await third.sees("unknown")).toEqual({ state: "unknown", build: lost, say: words });
      await until("the project's own line", () => serving.text().includes(words));
      const command = words.split("run: kalfa ")[1]!;
      expect((await run(home, command).only(0)).state).toBe("canceling");
      const all = await shows("canceled. The code host does not say who did it.");
      expect(stateOf(home, lost)).toBe("HostCanceled");
      expect(all.split(passed).length - 1, "results of the first check in the room").toBe(1);
      // What the line promises: the same check asked for again is a new build, and it gets a result.
      const again = await check(two);
      expect(again).not.toBe(lost);
      const last = await until("the container of the new build", async () =>
        (await containers()).find((id) => id !== container && id !== gone),
      );
      await until("its folder", () =>
        by("exec", "--user", "1000", last, "/usr/bin/touch", "/session/go").then(
          () => true,
          () => false,
        ),
      );
      const both = await shows("passed " + two.slice(0, 7));
      expect(both.split("canceled. The code host").length - 1, "the first answer stays").toBe(1);
      expect(stateOf(home, lost)).toBe("HostCanceled");
      expect(stateOf(home, again)).toBe("HostEnded");
      expect(made(), "containers of the three builds").toBe(3);
      await until("the last container to go", async () => (await containers()).length === 0);
      expect(await third.stop()).toEqual({ state: "stopped" });
      await serving.kill();
    } finally {
      await containers().catch(() => undefined);
      for (const id of names)
        for (const args of [
          ["delete", "--force"],
          ["volume", "delete"],
          ["network", "delete"],
        ])
          await by(...args, id).catch(() => undefined);
    }
  },
  180_000,
);
