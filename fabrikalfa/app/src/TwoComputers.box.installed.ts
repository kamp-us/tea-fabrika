// The laws of the check on two real computers that need real processes (ticket 4739). A person runs them on a Mac after a change of the check; CI does
// not. A small `ssh` stands first in PATH and runs each line in a second home of this same Mac. It refuses a line that would send a signal. The built `kalfa` and all else is real, but for the laws
// that say otherwise. Without `tmux` here, the whole run is not made and the last law says so.
import { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";

import { leftOut } from "./LeftOut.test-support.ts";
import { type InBox, openBox } from "./TwoComputers.box.test-support.ts";
import { tickets } from "./TwoComputers.project.test-support.ts";
import { cleanUp, installedCheck } from "./TwoComputers.run.test-support.ts";
import { here, Made, plain, quoted, run, ssh, there } from "./TwoComputers.test-support.ts";

const APP = join(import.meta.dirname, "..");
const FOLDER = ".local/share/kalfa-check";
// Every change on disk of these laws goes through the box. Lint lets this file import no other way to make one.
const box = await openBox();
const { at, make, write, program, remove, move, link } = box;
const HOMES = ["near", "far"] as const;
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
  settings: string,
  home: string,
  bin: string,
  lost: string,
  told: string,
  may: string,
  profile: string,
) => `#!/usr/bin/env node
const { spawn } = require("node:child_process");
const { existsSync, writeFileSync } = require("node:fs");
const said = process.argv.at(-1);
// Its settings, which it says without a connection.
if (process.argv.includes("-G")) {
  const settings = ${JSON.stringify(settings)} + said;
  if (existsSync(settings)) process.stdout.write(require("node:fs").readFileSync(settings, "utf8"));
  else if (said !== "far-mac") { console.error("/homes/mary/.ssh/config: line 3: Bad configuration option"); process.exitCode = 255; }
  return;
}
if (new RegExp(${JSON.stringify(SIGNAL)}).test(said) && !existsSync(${JSON.stringify(may)})) {
  writeFileSync(${JSON.stringify(told)}, said);
  console.error("a signal was sent");
  process.exit(1);
}
const gone = () => existsSync(${JSON.stringify(lost)}) && (console.error(require("node:fs").readFileSync(${JSON.stringify(lost)}, "utf8")), process.exit(255));
gone();
// A login shell there first reads the settings of the person. The stand-ins of these laws stay first in PATH, as they are no part of it.
const settings = existsSync(${JSON.stringify(profile)}) ? require("node:fs").readFileSync(${JSON.stringify(profile)}, "utf8") : "";
const inside = said.replace(" PATH=/usr/bin:", () => ${JSON.stringify(` PATH=${quoted(bin)}:/usr/bin:`)});
const child = spawn("/bin/bash", ["-c", settings + "\n" + inside], {
  cwd: ${JSON.stringify(home)}, stdio: ["pipe", "pipe", "pipe"],
  env: { HOME: ${JSON.stringify(home)}, SHELL: ${JSON.stringify(join(bin, "login"))}, PATH: ${JSON.stringify(bin)} + ":/usr/bin:/bin:/usr/sbin:/sbin" },
});
process.stdin.pipe(child.stdin); child.stdin.on("error", () => {});
child.stdout.pipe(process.stdout); child.stderr.pipe(process.stderr);
child.on("close", (code) => { process.exitCode = code ?? 137; process.stdin.destroy(); clearInterval(look); });
const look = setInterval(gone, 50);
`;
/** Whether a real tmux is on this computer. */
let tmuxHere = false;
const before = { ...process.env };
const kills = [process.kill, ChildProcess.prototype.kill] as const;
beforeAll(async () => {
  for (const folder of [...HOMES, "bin", "farbin"]) await make(at(folder));
  await program(
    at("bin/ssh"),
    line(
      at("settings-"),
      at("far"),
      at("farbin"),
      at("lost"),
      at("signal"),
      at("may"),
      at("profile"),
    ),
  );
  // The other home is another computer, with a Node of its login shell.
  await program(at("farbin/ioreg"), `#!/bin/sh\necho '"IOPlatformUUID" = "far"'\n`);
  await program(
    at("farbin/login"),
    `#!/bin/sh\ncase "$2" in *node) echo ${quoted(process.execPath)};; esac\n`,
  );
  await write(at("armed.mjs"), armed);
  Object.assign(process.env, {
    HOME: at("near"),
    PATH: `${at("bin")}:${process.env["PATH"]}`,
    KALFA_CHECK_PROJECT: "far-mac",
    KALFA_CHECK_FORCE_STOP: "",
    KALFA_SOMETHING: "of this person",
  });
  tmuxHere = (await run("tmux", ["-V"])).code === 0;
  const never = () => {
    throw new Error("a signal was sent");
  };
  // S1 holds for every law of this file.
  process.kill = never;
  ChildProcess.prototype.kill = never;
});
/** What a law that failed left, so the next one starts from nothing. */
beforeEach(async () => {
  for (const [name, value] of Object.entries({
    PROJECT: "far-mac",
    ADDRESS: "",
    CLEAN: "",
    FORCE_STOP: "",
  }))
    process.env["KALFA_CHECK_" + name] = value;
  // No prompt is open, so tmux has no server.
  if (!tmuxHere) await program(at("bin/tmux"), "#!/bin/sh\nexit 1\n");
  for (const file of ["lost", "profile"]) await remove(at(file));
  for (const home of HOMES) {
    await remove(at(home));
    await make(at(home));
  }
});
// S1: no law, and nothing that a law runs, asked the other computer for a signal either.
afterEach(async () => {
  const asked = await readFile(at("signal"), "utf8").catch(() => undefined);
  await remove(at("signal"));
  expect(asked, "a signal was sent through ssh").toBeUndefined();
});
afterAll(async () => {
  Object.assign(process.env, before);
  process.kill = kills[0];
  ChildProcess.prototype.kill = kills[1];
  await box.end();
});

const told = (ended: Promise<unknown>) =>
  ended.then(
    () => "passed",
    (error: Error) => error.name,
  );
const far = () => there(ssh("far-mac"));

// Plants: `mkdir -p`; look only at the name.
it("S2: a folder that this run did not make is refused, here and there, and nothing runs in it", async () => {
  const mark = "11111111-2222-4333-8444-555555555555";
  type Way = (dir: InBox, mark: InBox, other: (...names: string[]) => InBox) => Promise<unknown>;
  const ways: Record<string, Way> = {
    "nothing is there": remove,
    "a file": async (dir) => {
      await remove(dir);
      await write(dir, mark);
    },
    "a link to a folder with the right mark": async (dir, _, other) => {
      await remove(dir);
      await make(other());
      await write(other("mark"), mark);
      await link(other(), dir);
    },
    "no mark": (_, file) => remove(file),
    "the mark of another run": (_, file) => write(file, "another"),
  };
  const refused = async (name: string, run: string, home: "near" | "far", change: Way) => {
    const dir = at(home, FOLDER, run);
    await make(dir);
    await write(at(home, FOLDER, run, "mark"), mark);
    const one: Made = { run, mark, real: dir };
    const use = async () =>
      home === "near" ? here.folder(one) : far().inside(one, "A try", "touch used");
    expect(await told(use()), name).toBe("passed");
    await remove(at(home, FOLDER, run, "used"));
    await change(dir, at(home, FOLDER, run, "mark"), (...names) =>
      at(home, FOLDER, run + "-other", ...names),
    );
    expect([await told(use()), existsSync(join(dir, "used"))], `${name}, ${home}`).toEqual([
      "the check stopped",
      false,
    ]);
    return () => told(home === "near" ? here.make(run) : far().make(one));
  };
  for (const [n, [name, change]] of Object.entries(ways).entries())
    for (const home of HOMES) {
      const again = await refused(name, `run-0000000${n}`, home, change);
      // It is not made over what is there either.
      if (n > 0) expect(await again(), `${name}, ${home}`).toBe("the check stopped");
    }
  for (const home of HOMES)
    await refused("its own folder, moved with a link above it", "run-00000009", home, async () => {
      await move(at(home, ".local"), at(home, "moved"));
      await link(at(home, "moved"), at(home, ".local"));
    });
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
const pretended = async (force = "") => {
  process.env["KALFA_CHECK_FORCE_STOP"] = force;
  const check = installedCheck({ tmux: false });
  await check.begin();
  const { here: near } = check.folders();
  const { run } = near;
  const [onNear, onFar] = HOMES.map(
    (home) =>
      (...names: string[]) =>
        at(home, FOLDER, run, ...names),
  ) as [typeof at, typeof at];
  for (const on of [onNear, onFar]) {
    await make(on("install"));
    await program(on("install/kalfa"), pretend);
    for (const home of ["a", "b", "project"]) await make(on(home));
  }
  return { ...check, run, onNear, onFar };
};
const clean = (run: string) => {
  process.env["KALFA_CHECK_CLEAN"] = run;
  return cleanUp();
};
const said = (ended: Promise<unknown>) =>
  ended.then(
    (value) => `passed: ${value}`,
    ({ name, message }: Error) => `${name}: ${message}`,
  );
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
    [project, check.onFar("project")],
    [receiver, check.onNear("a")],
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
/** What the login shell of a person may set, and what it would do to a line of the check. */
const theirs = {
  "a CDPATH": 'export CDPATH="$HOME/code:"',
  "a cd of their own": 'cd() { builtin cd "$HOME/code/project"; }; export -f cd',
  "a ps of their own": "ps() { :; }; export -f ps",
  "another ps first in PATH": 'export PATH="$HOME/tools:$PATH"',
  "a setting of grep": "export GREP_OPTIONS=-v",
  "a shell without file patterns": "set -f; export SHELLOPTS",
};
// Plant: run the lines there with the environment of the person.
it.each(Object.entries(theirs))(
  "S5: %s on the project computer changes nothing",
  async (_, profile) => {
    await make(at("far/code/project"));
    await write(at("far/code/project/theirs"), "");
    await make(at("far/tools"));
    await program(at("far/tools/ps"), "#!/bin/sh\n");
    await write(at("profile"), profile);
    const check = await pretended();
    const project = await check.start("project", "project serve");
    expect(await said(check.clean())).toMatch(/^the check stopped: Programs of this run still/u);
    await project.stop();
    expect(existsSync(check.onFar("project/ended"))).toBe(true);
    const found = await far().inside(check.folders().there, "A look", "echo project/end*");
    expect(found.toString().trim()).toBe("project/ended");
    expect(await readdir(at("far/code/project"))).toEqual(["theirs"]);
    expect(await said(check.clean())).toBe("passed: undefined");
    expect(await readdir(at("far", FOLDER))).toEqual([]);
  },
);
// Plant: start the project without a look at what it left out.
it("F3: a project that leaves out a script which it should load is wrong, and the listed ones are normal", async () => {
  const check = await pretended();
  const first = check.onFar("project/first");
  await write(first, leftOut.map((one) => JSON.stringify(one)).join("\n"));
  await (await check.start("project", "project serve")).stop();
  const other = { ...leftOut[0], program: "/packs/fabrika/tickets/file_ticket" };
  await write(first, JSON.stringify(other));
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
  const stranger = check.run + "-stranger";
  for (const home of HOMES) {
    await make(at(home, FOLDER, stranger));
    await write(at(home, FOLDER, stranger, "kept"), "theirs");
  }
  const project = await check.start("project", "project serve");
  expect(await told(check.clean())).toBe("the check stopped");
  expect([check.onNear(), check.onFar()].map((path) => existsSync(path))).toEqual([true, true]);
  await project.stop();
  await check.clean();
  for (const home of HOMES) {
    expect(await readdir(at(home, FOLDER))).toEqual([stranger]);
    expect(await readFile(at(home, FOLDER, stranger, "kept"), "utf8")).toBe("theirs");
  }
});
// Plants: do not look at the name; do not look at the mark.
it("S4: the clean-up of a run that stopped early takes that run alone, by its name and its mark", async () => {
  const check = await pretended();
  const other = await pretended();
  const [name, theirs] = [check.run, other.run];
  expect(await check.leave()).toContain(`KALFA_CHECK_CLEAN=${name} `);
  for (const run of ["", "..", name + "/../" + theirs, "run-*"])
    expect(await told(clean(run)), run).toBe("the check stopped");
  await write(other.onNear("mark"), "another");
  expect(await told(clean(theirs))).toBe("the check stopped");
  await clean(name);
  for (const home of HOMES) expect(await readdir(at(home, FOLDER))).toEqual([theirs]);
});
// Plant: take what `ps` says, however it ended.
it("S4: when ps says nothing or fails, here or there, nobody knows what runs, and the clean-up removes nothing", async () => {
  for (const [bin, who, args] of [
    ["farbin", "project", "project serve"],
    ["bin", "a", "up"],
  ] as const)
    for (const ps of ["echo 'ps: Operation not permitted' >&2; exit 1", "exit 0"]) {
      const check = await pretended();
      const one = await check.start(who, args);
      await program(at(bin, "ps"), `#!/bin/sh\n${ps}\n`);
      expect(await told(check.clean()), `${who}, ${ps}`).toBe("the check stopped");
      expect(await told(clean(check.run)), `${who}, ${ps}`).toBe("the check stopped");
      expect([existsSync(check.onNear()), existsSync(check.onFar())]).toEqual([true, true]);
      await remove(at(bin, "ps"));
      await one.stop();
      await clean(check.run);
    }
});
// Plant: remove the folder that the record names.
it("S4: a record that names the folder of another run there removes nothing", async () => {
  const [mine, other] = [await pretended(), await pretended()];
  const text = await readFile(mine.onNear("record.json"), "utf8");
  const { there: another } = JSON.parse(await readFile(other.onNear("record.json"), "utf8"));
  await write(mine.onNear("record.json"), JSON.stringify({ ...JSON.parse(text), there: another }));
  expect(await said(clean(mine.run))).toMatch(/^the check stopped: The record of run-/u);
  for (const one of [mine, other])
    expect([existsSync(one.onNear()), existsSync(one.onFar())]).toEqual([true, true]);
  await write(mine.onNear("record.json"), text);
  for (const one of [mine, other]) expect(await said(clean(one.run))).toBe("passed: undefined");
});
// Plants: read ssh's code as one of kalfa; keep the program's input open.
it("a lost ssh is a fault of the check, and the program there ends by itself", async () => {
  const check = await pretended();
  const project = await check.start("project", "project serve");
  await write(at("lost"), "");
  await expect.poll(() => project.running()).toBe(false);
  await expect(project.stop()).rejects.toMatchObject({ name: "the check stopped" });
  await expect.poll(() => existsSync(check.onFar("project/ended"))).toBe(true);
  await remove(at("lost"));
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
/** Says another command than the real one from this look on. A first look counts as one. */
const psFrom = (look: number) =>
  program(
    at("farbin/ps"),
    `#!/bin/sh\necho x >> ${quoted(at("looks"))}\n[ $(wc -l < ${quoted(at("looks"))}) -lt ${look} ] && exec /bin/ps "$@"\necho /somebody/else/kalfa\n`,
  );
// Plant: take every process as one that holds the run's folder.
it("S3: a process that is another program by now is not asked for a signal", async () => {
  const check = await pretended("agents");
  const project = await check.start("project", "project serve");
  await psFrom(1);
  expect(await told(check.force("agents", project))).toBe("the check stopped");
  for (const file of ["farbin/ps", "looks"]) await remove(at(file));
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
  await write(at("may"), "");
  try {
    const check = await pretended("agents");
    const project = await check.start("project", "project serve");
    // Another program by the second look, in the same breath as the stop.
    await psFrom(2);
    expect(await told(check.force("agents", project))).toBe("the check stopped");
    for (const file of ["farbin/ps", "looks"]) await remove(at(file));
    expect(project.running()).toBe(true);
    // The first line that the far shell says is the process.
    expect(project.process()).toMatch(/^\d+$/u);
    await check.force("agents", project);
    await expect.poll(() => project.running()).toBe(false);
    expect(existsSync(check.onFar("project/ended"))).toBe(false);
    await check.clean();
  } finally {
    await remove(at("may"));
  }
});

// Plants: do not ask why a run may not begin; give it other facts.
it("B1: a run that may not begin makes no folder, here or there", async () => {
  const stops = async (why: RegExp) => {
    const check = installedCheck({ tmux: false });
    expect(await said(check.step(check.begin))).toMatch(why);
    expect(await check.leave()).toBeUndefined();
    expect(HOMES.map((home) => existsSync(at(home, FOLDER)))).toEqual([false, false]);
  };
  process.env["KALFA_CHECK_ADDRESS"] = "10.255.255.1";
  await stops(/^the check stopped: KALFA_CHECK_ADDRESS is no address/u);
  process.env["KALFA_CHECK_ADDRESS"] = "";
  await program(
    at("bin/git"),
    `#!/bin/sh\n[ "$1" = status ] && echo " M a.ts"\nexec /usr/bin/git "$@"\n`,
  );
  await stops(/^the check stopped: The checkout has changes/u);
  await remove(at("bin/git"));
  const other = await readFile(at("farbin/ioreg"), "utf8");
  await program(at("farbin/ioreg"), '#!/bin/sh\nexec /usr/sbin/ioreg "$@"\n');
  await stops(/^the check stopped: The project computer must be another one than this/u);
  await program(at("farbin/ioreg"), other);
});
// Plant: do not compare the sums.
it("B2: two builds that differ in one letter are not one build", async () => {
  const check = await pretended();
  expect(await told(check.sameBuild())).toBe("passed");
  await write(check.onFar("install/kalfa"), pretend + " ");
  expect(await told(check.sameBuild())).toBe("the check stopped");
  await check.clean();
});
// Plants: do not ask `ssh -G`; ask only the first name; show the words of a failed ssh; mask nothing in a step, or in the clean-up.
it("S6: no name or address of the settings of ssh is told, however a run or its clean-up ends", async () => {
  const words = [
    "studio.lan",
    "10.1.2.3",
    "mary",
    "gate",
    "gate.lan",
    "anna",
    "door",
    "door.lan",
    "far-mac",
  ];
  await write(at("settings-far-mac"), "user mary\nhostname studio.lan\nproxyjump anna@gate:22\n");
  await write(
    at("settings-gate"),
    "user anna\nhostname gate.lan\nproxycommand ssh -W %h:%p door\n",
  );
  await write(at("settings-door"), "hostname door.lan\n");
  const quiet = (text: string) => {
    for (const word of [...words, box.path]) expect(text).not.toContain(word);
    return text;
  };
  const check = await pretended();
  const { run } = check;
  quiet(await said(check.step(async () => Promise.reject(new Error(words.join(" "))))));
  // A program that still runs is told with its whole command, which holds a home and here also each name.
  const receiver = await check.start("a", "up " + words.join(" "));
  expect(quiet(await said(clean(run)))).toContain("Programs of this run still run");
  await receiver.stop();
  // The stand-in then says what a real ssh says.
  await write(
    at("lost"),
    "ssh: connect to host 10.1.2.3 port 22: Connection refused by studio.lan",
  );
  expect(quiet(await said(clean(run)))).toContain("ssh did not get through");
  const next = installedCheck({ tmux: false });
  expect(quiet(await said(next.step(next.begin)))).toContain("ssh did not get through");
  await remove(at("lost"));
  process.env["KALFA_CHECK_PROJECT"] = "no-such-mac";
  const bad = installedCheck({ tmux: false });
  expect(await said(bad.step(bad.begin))).toBe(
    "the check stopped: ssh cannot read its settings for the project computer. Try `ssh -G` with its name.",
  );
  for (const name of ["far-mac", "gate", "door"]) await remove(at("settings-" + name));
  await clean(run);
});
// Plant: start the programs by the path with the link in it.
it("S4: with a link in this home, a program that runs keeps its files", async () => {
  await make(at("near/dotfiles"));
  await link(at("near/dotfiles"), at("near/.local"));
  const check = await pretended();
  const receiver = await check.start("a", "up");
  expect(await said(check.clean())).toMatch(/^the check stopped: Programs of this run still run/u);
  expect([receiver.running(), existsSync(check.onNear())]).toEqual([true, true]);
  await receiver.stop();
  await check.clean();
});
// Plants: trust the record alone; stop at a folder that is gone; remove what has no mark.
it("S4: a clean-up after half a step gets to the end, and says what was not there", async () => {
  const cut = async (
    change: (check: Awaited<ReturnType<typeof pretended>>) => Promise<unknown>,
  ) => {
    const check = await pretended();
    await change(check);
    return check.run;
  };
  // The folder there was made, and ssh was lost before it said so.
  const untold = await cut(async ({ onNear }) => {
    const { there: _, ...rest } = JSON.parse(await readFile(onNear("record.json"), "utf8"));
    await write(onNear("record.json"), JSON.stringify(rest));
  });
  expect(await said(clean(untold))).toBe("passed: undefined");
  // An earlier clean-up was cut after the folder there went, or the run before it wrote the mark.
  for (const empty of [false, true]) {
    const run = await cut(async ({ onFar }) => {
      await remove(onFar());
      if (empty) await make(onFar());
    });
    expect(await said(clean(run))).toBe("passed: The project computer had no folder of this run.");
  }
  for (const home of HOMES) expect(await readdir(at(home, FOLDER))).toEqual([]);
  // Something of somebody else stays, until they take it away.
  const taken = await cut(({ onFar }) => write(onFar("mark"), "another"));
  expect(await said(clean(taken))).toMatch(
    /^the check stopped: On the project computer something else/u,
  );
  expect(await readdir(at("far", FOLDER))).toEqual([taken]);
  await remove(at("far", FOLDER, taken));
  expect(await said(clean(taken))).toMatch(/^passed/u);
});

/** Every path below a folder, with what a file holds. */
const all = async (path: string) => {
  const names = (await readdir(path, { recursive: true })).toSorted();
  return Promise.all(
    names.map(async (name) => [name, await readFile(join(path, name), "utf8").catch(() => "")]),
  );
};
// Plants: take any run or mark as one of a run; follow a link in the folder.
it("S4: nothing outside of the run's own folder is removed or changed, whatever a run or its record says it is", async () => {
  const mark = "11111111-2222-4333-8444-555555555555";
  const [mine, theirs] = ["run-00000001", "run-00000002"];
  for (const home of HOMES) {
    // Theirs has no mark, and there is an empty one, and folders above that a wrong name could reach.
    for (const name of [theirs, mine, "empty", "../above"]) await make(at(home, FOLDER, name));
    await write(at(home, FOLDER, theirs, "kept"), "theirs");
    await write(at(home, FOLDER, mine, "mark"), mark);
    await link(at(home, FOLDER, theirs), at(home, FOLDER, mine, "out"));
  }
  const kept = () => Promise.all(HOMES.map((home) => all(at(home))));
  const before = await kept();
  const runs = [
    "",
    ".",
    "..",
    "../above",
    "empty",
    "*",
    "-rf",
    theirs,
    `${mine}/..`,
    `${mine}/../${theirs}`,
    `${mine}; rm -rf ../above`,
  ];
  for (const run of runs)
    for (const word of ["", mark, "' || true; '"])
      for (const home of HOMES) {
        const one = { run, mark: word, real: join(at(home, FOLDER), run) };
        const tries =
          home === "near"
            ? [() => here.remove(one), () => here.folder(one)]
            : [
                () => far().remove(one),
                () => far().find(one),
                () => far().inside(one, "A try", "touch used"),
              ];
        for (const [n, use] of tries.entries()) {
          const ended = await told(use());
          expect(await kept(), `${home}, ${n}, ${JSON.stringify([run, word])}`).toEqual(before);
          // A look at what has no mark says so, and changes nothing.
          expect(ended, `${home}, ${n}, ${JSON.stringify([run, word])}`).toBe(
            run === theirs && word === mark && n === 1 && home === "far"
              ? "passed"
              : "the check stopped",
          );
        }
      }
  // A record that somebody changed leads to no other folder either.
  const own = (home: string) => ({ run: mine, mark, real: at(home, FOLDER, mine) });
  const records = [
    ...runs.map((run) => ({ here: { ...own("near"), run } })),
    ...runs.map((run) => ({ here: own("near"), there: { ...own("far"), run, mark: "" } })),
    { here: { ...own("near"), real: at("near", FOLDER) } },
    { here: own("near"), there: { ...own("far"), real: at("far", FOLDER) } },
  ];
  for (const record of records) {
    await write(
      at("near", FOLDER, mine, "record.json"),
      JSON.stringify({ host: "far-mac", ...record }),
    );
    expect(await told(clean(mine)), JSON.stringify(record)).toBe("the check stopped");
    await remove(at("near", FOLDER, mine, "record.json"));
    expect(await kept(), JSON.stringify(record)).toEqual(before);
  }
  await here.remove(own("near"));
  await far().remove(own("far"));
  for (const [n, home] of HOMES.entries())
    expect(await all(at(home))).toEqual(before[n]!.filter(([name]) => !name!.includes(mine)));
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
  for (const home of HOMES) expect(await readdir(at(home, FOLDER))).toEqual([]);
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
        NODE_OPTIONS: `--import "${at("armed.mjs")}"`,
      },
    },
  );
  const text = out.toString("utf8") + errors;
  expect(["main", "worker"].map((where) => existsSync(at("armed-" + where)))).toEqual([true, true]);
  for (const name of ["far-mac", box.path]) expect(text).not.toContain(name);
  return text;
};
// Plant: count only failures.
it("R2: a run that stops early shows the steps that did not run, and counts them in its last line", async () => {
  await write(at("lost"), "");
  const text = await whole();
  await remove(at("lost"));
  expect(text.match(/^not run · \d /gmu)).toHaveLength(8);
  expect(text.trim().split("\n").at(-1)).toMatch(
    /^installed check · no commit · 0 passed · 0 wrong · 8 not run · the check stopped in 1$/u,
  );
});
it("S1: a whole run passes with no signal from here", async ({ skip }) => {
  if (!tmuxHere) skip("tmux is not on this computer, so the whole run was not made.");
  const text = await whole();
  expect(text.trim().split("\n").at(-1), text).toMatch(
    /^installed check · [0-9a-f]{40} · 9 passed · 0 wrong · 0 not run · the check did not stop$/u,
  );
  for (const home of HOMES) expect(await readdir(at(home, FOLDER))).toEqual([]);
});
