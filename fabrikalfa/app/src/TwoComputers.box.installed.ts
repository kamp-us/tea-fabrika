// The laws of the check on two real computers that need real processes (ticket 4739). A person runs them on a Mac after a change of the check; CI does
// not. A small `ssh` stands first in PATH and runs each line in a second home of this same Mac. It refuses a line that would send a signal. The built `kalfa` and all else is real, but for the laws
// that say otherwise. Without `tmux` here, the whole run is not made and the last law says so.
import { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { leftOut } from "./LeftOut.test-support.ts";
import { tickets } from "./TwoComputers.project.test-support.ts";
import { cleanUp, installedCheck } from "./TwoComputers.run.test-support.ts";
import { here, Made, plain, run, ssh, there } from "./TwoComputers.test-support.ts";

const APP = join(import.meta.dirname, "..");
const FOLDER = ".local/share/kalfa-check";
let box: string;
const at = (...path: readonly string[]) => join(box, ...path);
const program = async (path: string, text: string) => {
  await writeFile(path, text);
  await chmod(path, 0o755);
};
/** Any way to send a signal from here throws. */
const armed = `
import { ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { isMainThread } from "node:worker_threads";
const never = () => { throw new Error("a signal was sent"); };
process.kill = never;
ChildProcess.prototype.kill = never;
writeFileSync(process.env.ARMED + (isMainThread ? "main" : "worker"), "");
`;
/** A command that sends a signal, in a line for the other computer. */
const SIGNAL = String.raw`\b(?:kill|pkill|killall)\b`;
/** Whether the person who started these laws allows the one force stop, with the setting that allows it in a real run. */
const allowed = process.env["KALFA_CHECK_FORCE_STOP"] === "agents";
/** Runs a line in the other home. A line with a signal in it is told and not run, but in the one law that may. When the file \`lost\` comes, it is gone at once, as a cut line is: the far side only sees its input end. */
const line = (
  home: string,
  bin: string,
  lost: string,
  told: string,
  may: string,
) => `#!${process.execPath}
const { spawn } = require("node:child_process");
const { existsSync, writeFileSync } = require("node:fs");
const said = process.argv.at(-1);
if (new RegExp(${JSON.stringify(SIGNAL)}).test(said) && !existsSync(${JSON.stringify(may)})) {
  writeFileSync(${JSON.stringify(told)}, said);
  console.error("a signal was sent");
  process.exit(1);
}
const gone = () => existsSync(${JSON.stringify(lost)}) && (console.error("Connection closed"), process.exit(255));
gone();
const child = spawn("/bin/sh", ["-c", said], {
  cwd: ${JSON.stringify(home)}, stdio: ["pipe", "pipe", "pipe"],
  env: { HOME: ${JSON.stringify(home)}, SHELL: ${JSON.stringify(join(bin, "login"))}, PATH: ${JSON.stringify(bin)} + ":/usr/bin:/bin:/usr/sbin:/sbin" },
});
process.stdin.pipe(child.stdin); child.stdin.on("error", () => {});
child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
child.on("close", (code) => { process.exitCode = code ?? 137; process.stdin.destroy(); clearInterval(look); });
const look = setInterval(gone, 50);
`;
const before = { ...process.env };
const kills = [process.kill, ChildProcess.prototype.kill] as const;
beforeAll(async () => {
  box = await realpath(await mkdtemp(join(tmpdir(), "box-")));
  for (const folder of ["near", "far", "bin", "farbin"]) await mkdir(at(folder));
  await program(at("bin/ssh"), line(at("far"), at("farbin"), at("lost"), at("signal"), at("may")));
  // The other home is another computer, with a Node of its login shell.
  await program(at("farbin/ioreg"), `#!/bin/sh\necho '"IOPlatformUUID" = "far"'\n`);
  await program(
    at("farbin/login"),
    `#!/bin/sh\ncase "$2" in *node) echo ${process.execPath};; esac\n`,
  );
  await writeFile(at("armed.mjs"), armed);
  Object.assign(process.env, {
    HOME: at("near"),
    PATH: `${at("bin")}:${process.env["PATH"]}`,
    KALFA_CHECK_PROJECT: "far-mac",
    KALFA_CHECK_FORCE_STOP: "",
    KALFA_SOMETHING: "of this person",
  });
  const never = () => {
    throw new Error("a signal was sent");
  };
  // S1 holds for every law of this file.
  process.kill = never;
  ChildProcess.prototype.kill = never;
});
/** What a law that failed left, so the next one starts from nothing. */
beforeEach(async () => {
  await rm(at("lost"), { force: true });
  for (const home of ["near", "far"]) await rm(at(home, FOLDER), { recursive: true, force: true });
});
// S1: no law, and nothing that a law runs, asked the other computer for a signal either.
afterEach(async () => {
  const asked = await readFile(at("signal"), "utf8").catch(() => undefined);
  await rm(at("signal"), { force: true });
  expect(asked, "a signal was sent through ssh").toBeUndefined();
});
afterAll(async () => {
  Object.assign(process.env, before);
  process.kill = kills[0];
  ChildProcess.prototype.kill = kills[1];
  await rm(box, { recursive: true });
});

const told = (ended: Promise<unknown>) =>
  ended.then(
    () => "passed",
    (error: Error) => error.name,
  );
const far = () => there(ssh("far-mac"));

// Plants: `mkdir -p`; look only at the name.
it("S2: a folder that this run did not make is refused, here and there, and nothing runs in it", async () => {
  const mark = "11111111-2222";
  const made = async (home: string, run: string): Promise<Made> => {
    const real = at(home, FOLDER, run);
    await mkdir(real, { recursive: true });
    await writeFile(join(real, "mark"), mark);
    return { run, mark, real };
  };
  const ways: Record<string, (one: Made) => Promise<unknown>> = {
    "nothing is there": ({ real }) => rm(real, { recursive: true }),
    "a file": async ({ real }) => {
      await rm(real, { recursive: true });
      await writeFile(real, mark);
    },
    "a link to a folder with the right mark": async ({ real, run }) => {
      await rm(real, { recursive: true });
      await mkdir(real + "-other");
      await writeFile(join(real + "-other", "mark"), mark);
      await symlink(run + "-other", real);
    },
    "no mark": ({ real }) => rm(join(real, "mark")),
    "the mark of another run": ({ real }) => writeFile(join(real, "mark"), "another"),
  };
  for (const [n, [name, change]] of Object.entries(ways).entries())
    for (const home of ["near", "far"]) {
      const one = await made(home, `run-0000000${n}`);
      const use = async () =>
        home === "near" ? here.folder(one) : far().inside(one, "A try", "touch used");
      expect(await told(use()), name).toBe("passed");
      await change(one);
      await rm(join(one.real, "used"), { force: true }).catch(() => undefined);
      expect([await told(use()), existsSync(join(one.real, "used"))], `${name}, ${home}`).toEqual([
        "the check stopped",
        false,
      ]);
      // It is not made over what is there either.
      if (n > 0) {
        const again = home === "near" ? here.make(one.run) : far().make(one);
        expect(await told(again), `${name}, ${home}`).toBe("the check stopped");
      }
    }
  for (const home of ["near", "far"]) await rm(at(home, FOLDER), { recursive: true });
});

/** A program that answers as \`kalfa\` does and says its environment. It writes a file when its input has ended. */
const pretend = `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const say = (state, more) => console.log(JSON.stringify({ state, ...more }));
say("waiting", { say: "stopped" });
if (existsSync("first")) console.log(readFileSync("first", "utf8"));
say("ready", { env: process.env });
const lines = require("node:readline").createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (line === "sync") { say("waiting", { say: "synced" }); say("synced"); }
  if (line === "stop") { say("stopped"); lines.close(); }
});
lines.on("close", () => { writeFileSync("ended", ""); process.exit(0); });
`;
/** A run whose folders are made and whose `kalfa` is the pretended one. */
const pretended = async () => {
  const check = installedCheck({ tmux: false });
  await check.begin();
  const { here: near, there: other } = check.folders();
  for (const { real } of [near, other]) {
    await mkdir(join(real, "install"));
    await program(join(real, "install/kalfa"), pretend);
    for (const home of ["a", "b", "project"]) await mkdir(join(real, home));
  }
  return { ...check, near: near.real, other: other.real };
};
const envOf = (said: string) =>
  said
    .split("\n")
    .flatMap((text) => (text.includes('"state":"ready"') ? [JSON.parse(text).env] : []))[0];

// Plant: pass `process.env` on.
it("S5: a program gets the home of its run and nothing of this person, and stops when it is told to", async () => {
  const check = await pretended();
  const project = await check.start("project", "project serve");
  const receiver = await check.start("a", "up");
  await receiver.synced();
  for (const [one, home] of [
    [project, join(check.other, "project")],
    [receiver, join(check.near, "a")],
  ] as const) {
    const env = envOf(one.said());
    expect(env.HOME).toBe(home);
    expect(Object.keys(env).filter((name) => name.startsWith("KALFA_"))).toEqual([]);
    expect(JSON.stringify(env)).not.toContain("of this person");
    await one.stop();
    expect(one.running()).toBe(false);
  }
  // The helpers of the check get no home at all.
  const { out } = await run("/usr/bin/env", []);
  expect(plain()).not.toHaveProperty("HOME");
  expect(out.toString()).not.toMatch(/^(?:HOME|KALFA_\w+)=/mu);
  await check.clean();
});
// Plant: start the project without a look at what it left out.
it("F3: a project that leaves out a script which it should load is wrong, and the listed ones are normal", async () => {
  const check = await pretended();
  const first = join(check.other, "project/first");
  await writeFile(first, leftOut.map((one) => JSON.stringify(one)).join("\n"));
  await (await check.start("project", "project serve")).stop();
  const other = { ...leftOut[0], program: "/packs/fabrika/tickets/file_ticket" };
  await writeFile(first, JSON.stringify(other));
  await expect(check.start("project", "project serve")).rejects.toMatchObject({
    name: "the product is wrong",
    message: expect.stringContaining(other.program),
  });
  // It serves all the same, so it is asked to stop.
  await check.leave();
  await check.clean();
});
// Plant: remove by the first letters of the name.
it("S4: the clean-up removes the run's two folders and leaves a stranger's beside them; while a program of the run runs, it removes nothing", async () => {
  const check = await pretended();
  const beside = [check.near, check.other].map((path) => path + "-stranger");
  for (const path of beside) {
    await mkdir(path);
    await writeFile(join(path, "kept"), "theirs");
  }
  const project = await check.start("project", "project serve");
  expect(await told(check.clean())).toBe("the check stopped");
  expect([check.near, check.other].map((path) => existsSync(path))).toEqual([true, true]);
  await project.stop();
  await check.clean();
  for (const path of [check.near, check.other])
    expect(await readdir(dirname(path))).toEqual([
      path.slice(path.lastIndexOf("/") + 1) + "-stranger",
    ]);
  for (const path of beside) expect(await readFile(join(path, "kept"), "utf8")).toBe("theirs");
  for (const path of beside) await rm(path, { recursive: true });
});
// Plants: do not look at the name; do not look at the mark.
it("S4: the clean-up of a run that stopped early takes that run alone, by its name and its mark", async () => {
  // No prompt was opened, and then tmux has no server.
  await program(at("bin/tmux"), "#!/bin/sh\nexit 1\n");
  const check = await pretended();
  const other = await pretended();
  const [name, theirs] = [check.near, other.near].map((path) =>
    path.slice(path.lastIndexOf("/") + 1),
  );
  expect(await check.leave()).toContain(`KALFA_CHECK_CLEAN=${name} `);
  const clean = (run: string) => {
    process.env["KALFA_CHECK_CLEAN"] = run;
    return cleanUp();
  };
  for (const run of ["", "..", name + "/../" + theirs, "run-*"])
    expect(await told(clean(run)), run).toBe("the check stopped");
  await writeFile(join(other.near, "mark"), "another");
  expect(await told(clean(theirs!))).toBe("the check stopped");
  await clean(name!);
  for (const home of ["near", "far"]) expect(await readdir(at(home, FOLDER))).toEqual([theirs]);
  delete process.env["KALFA_CHECK_CLEAN"];
  await rm(at("bin/tmux"));
});
// Plants: read ssh's code as one of kalfa; keep the program's input open.
it("a lost ssh is a fault of the check, and the program there ends by itself", async () => {
  const check = await pretended();
  const project = await check.start("project", "project serve");
  await writeFile(at("lost"), "");
  await expect.poll(() => project.running()).toBe(false);
  await expect(project.stop()).rejects.toMatchObject({ name: "the check stopped" });
  await expect.poll(() => existsSync(join(check.other, "project/ended"))).toBe(true);
  await rm(at("lost"));
  await check.clean();
});
// Plant: do not ask if the person named it.
it("S3: a program that the person did not name is not stopped by force", async () => {
  const check = await pretended();
  const project = await check.start("project", "project serve");
  expect(await told(check.force("agents", project))).toBe("the check stopped");
  expect(project.running()).toBe(true);
  await project.stop();
  await check.clean();
});
// The one law with a real signal. It goes to a process of this Mac that the law itself started, so the person has to allow it.
it("S3: a force stop there ends this run's own program", async ({ skip }) => {
  if (!allowed)
    skip(
      "It sends a real signal to a process of its own. KALFA_CHECK_FORCE_STOP=agents allows it.",
    );
  await writeFile(at("may"), "");
  process.env["KALFA_CHECK_FORCE_STOP"] = "agents";
  try {
    const check = await pretended();
    const project = await check.start("project", "project serve");
    // The first line that the far shell says is the process.
    expect(project.process()).toMatch(/^\d+$/u);
    await check.force("agents", project);
    await expect.poll(() => project.running()).toBe(false);
    expect(existsSync(join(check.other, "project/ended"))).toBe(false);
    await check.clean();
  } finally {
    process.env["KALFA_CHECK_FORCE_STOP"] = "";
    await rm(at("may"));
  }
});

it("S1: the real build is set up, restarted and stopped with no signal from here, and its saved file is read from a copy", async () => {
  const check = installedCheck({ tmux: false });
  await check.begin();
  await check.install();
  await check.setUp();
  await check.again();
  await check.stopAll();
  expect(tickets(await check.saved())).toEqual([]);
  await check.clean();
  for (const home of ["near", "far"]) expect(await readdir(at(home, FOLDER))).toEqual([]);
});

/** The check itself, as a person starts it, with every way to send a signal set to throw. */
const whole = async () => {
  const { out, errors } = await run(
    process.execPath,
    [
      join(APP, "node_modules/vitest/vitest.mjs"),
      "run",
      "--config",
      "vitest.installed.config.ts",
      "src/TwoComputers.installed.ts",
    ],
    {
      cwd: APP,
      env: {
        ...plain(),
        HOME: at("near"),
        KALFA_CHECK_PROJECT: "far-mac",
        ARMED: at("armed-"),
        NODE_OPTIONS: "--import " + at("armed.mjs"),
      },
    },
  );
  const text = out.toString("utf8") + errors;
  expect(["main", "worker"].map((where) => existsSync(at("armed-" + where)))).toEqual([true, true]);
  for (const name of ["far-mac", box]) expect(text).not.toContain(name);
  return text;
};
// Plant: count only failures.
it("R2: a run that stops early shows the steps that did not run, and counts them in its last line", async () => {
  await writeFile(at("lost"), "");
  const text = await whole();
  await rm(at("lost"));
  expect(text.match(/^not run · \d /gmu)).toHaveLength(8);
  expect(text.trim().split("\n").at(-1)).toMatch(
    /^installed check · no commit · 0 passed · 0 wrong · 8 not run · the check stopped in 1$/u,
  );
});
it("S1: a whole run passes with no signal from here", async ({ skip }) => {
  const tmux = await run("tmux", ["-V"]);
  if (tmux.code !== 0) skip("tmux is not on this computer, so the whole run was not made.");
  const text = await whole();
  expect(text.trim().split("\n").at(-1), text).toMatch(
    /^installed check · [0-9a-f]{40} · 9 passed · 0 wrong · 0 not run · the check did not stop$/u,
  );
  for (const home of ["near", "far"]) expect(await readdir(at(home, FOLDER))).toEqual([]);
});
