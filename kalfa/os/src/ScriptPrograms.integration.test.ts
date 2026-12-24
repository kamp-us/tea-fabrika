// Ticket 4561: people type a pack's scripts in a room of the built kalfa, over a project that is killed, updated and put back.
// Fixed: each is one path through installed commands. The drawn cases are in InstalledScripts.integration.test.ts and ProjectPrograms.test.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFile,
  cp,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterAll, beforeAll, expect, it } from "@effect/vitest";

import { installed } from "./InstalledRoom.test-support.ts";

const os = join(import.meta.dirname, "..");
const access = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "relationships = []",
  "rooms = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");

/** What a later build has otherwise. `outer` calls `relay`, and `relay` has the steps `say` and `pass`. */
const updates = [
  "a step",
  "the called script",
  "a script that no longer loads",
  "a script that cannot be read",
  "no script",
] as const;
/** Builds the command with the story pack, or with a later one, and answers its folder. */
const build = async (temp: string, update?: (typeof updates)[number]) => {
  const at = join(temp, "build " + (update ?? "one"));
  const pack = join(at, "story");
  // The programs' own imports have to resolve from here as they do in this package, and the entry supplies the service of these copies.
  await cp(join(os, "src/fixtures"), at, { recursive: true });
  await cp(join(os, "package.json"), join(at, "package.json"));
  await symlink(join(os, "node_modules"), join(at, "node_modules"));
  const entry = join(at, "entry.ts");
  for (const name of [entry, join(at, "config.ts")])
    await writeFile(
      name,
      (await readFile(name, "utf8")).replace("@kalfa/os/command", join(os, "src/command.ts")),
    );
  const relay = join(pack, "relay.fab");
  const text = await readFile(relay, "utf8");
  if (update === "a step") await appendFile(join(pack, "pass.fab.ts"), "// A later build.\n");
  if (update === "the called script") await writeFile(relay, "// A later build.\n" + text);
  if (update === "a script that no longer loads")
    await writeFile(relay, text.replace("@first: said", "@first: sayed"));
  if (update === "a script that cannot be read") await appendFile(relay, "))\n");
  if (update === "no script") await rm(relay);
  const out = join(at, "out");
  const args = ["src/build-mini.ts", out, "--entry", entry, "--pack", pack];
  const run = spawnSync(process.execPath, args, { cwd: os, encoding: "utf8" });
  expect([run.status, run.stderr]).toEqual([0, ""]);
  return out;
};

/** One build of each kind, made before any project runs. A project that is down for as long as a build loses its laptops for longer still. */
let builds: string;
const made = new Map<(typeof updates)[number] | undefined, string>();
beforeAll(async () => {
  builds = await realpath(await mkdtemp(join(tmpdir(), "builds-")));
  for (const update of [undefined, ...updates]) made.set(update, await build(builds, update));
}, 240_000);
afterAll(() => rm(builds, { recursive: true, force: true }));

/** A project of the built kalfa with two people, and `use` over it. */
const project = async (
  start: string,
  use: (p: Awaited<ReturnType<typeof world>>) => Promise<void>,
) => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "scripts-")));
  const p = await world(temp, start);
  try {
    await p.begin();
    await use(p);
  } finally {
    p.close();
    await rm(temp, { recursive: true, force: true });
  }
};
const world = async (temp: string, start: string) => {
  const install = join(temp, "install");
  const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
  const kit = installed({ temp, install, env: { PATH: process.env["PATH"] } });
  const settings = join(mini, ".kalfa-mini");
  /** Puts this build where the command is, as an update does. */
  const put = async (update?: (typeof updates)[number]) => {
    const from = made.get(update)!;
    const lookup = await readFile(join(install, "lookup.mjs"), "utf8").catch(() => undefined);
    await rm(install, { recursive: true, force: true });
    await cp(from, install, { recursive: true });
    if (lookup !== undefined) await writeFile(join(install, "lookup.mjs"), lookup);
  };
  /** The pack always has a program that does not load, and those come before all else. */
  const open = async (args: string) => {
    const opened = await kit.service(mini, args, "unloaded");
    for (let said = "unloaded"; said !== "ready";) {
      said = await opened.ask("");
      if (said.startsWith("exit")) throw new Error("The project ended with " + said);
    }
    return opened;
  };
  const approve = async (settings: string) => {
    const give = (name: string, text: string) => writeFile(join(mini, name), text, { mode: 0o600 });
    await give("start.fab", start);
    await give("kalfa.toml", settings);
    const digest = createHash("sha256").update(settings).digest("hex");
    await kit.step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
  };
  const begin = async () => {
    await put();
    await kit.setUp(mini, a, b);
    await approve(access);
  };
  return {
    ...kit,
    mini,
    a,
    b,
    put,
    open,
    begin,
    approve,
    held: join(settings, "held"),
    asked: async () =>
      (await readFile(join(settings, "asked"), "utf8").catch(() => "")).split("\n").filter(Boolean),
    /** Each start that the project saved of a program of this pack, in order. */
    starts: () => {
      const saved = new DatabaseSync(join(settings, "history.db"), { readOnly: true });
      const rows = saved
        .prepare(
          "SELECT json_extract(body, '$.program') program, json_extract(body, '$.id') id, json_extract(body, '$.process') process FROM ledger_entries WHERE type = 'starting' AND program GLOB '/packs/story/*' ORDER BY position",
        )
        .all()
        .map(({ program, id, process }) => ({
          program: String(program).slice("/packs/story/".length),
          id: String(id),
          process: String(process),
        }));
      saved.close();
      return rows;
    },
  };
};
const at = (name: string) => "/packs/story/" + name;

// S4. Plants: leave the tree of the installed rooms out of `install`; leave the scripts out of `prepare`.
it("S4 scenario: a script typed in a room goes on after a kill in its inner step, and the project names each program that did not load and opens without it", async () => {
  await project("from /packs/story use relay\nsummon relay --words boot as boot\n", async (p) => {
    const later = "This kalfa cannot start such a script. It needs a later kalfa.";
    const mended = (line: number) =>
      expect.stringMatching(
        new RegExp(`^Line ${line}: .+ Correct the script, then build this kalfa again\\.$`, "u"),
      );
    const unloaded = [
      { program: at("broken"), reason: mended(3) },
      {
        program: at("calls_needy"),
        reason: `It uses ${at("needy")}, which did not load. It loads once ${at("needy")} does.`,
      },
      { program: at("needy"), reason: `It names a role with "use @helper". ${later}` },
      { program: at("typo"), reason: mended(8) },
    ];
    const named = (service: Awaited<ReturnType<typeof p.open>>) =>
      service.said
        .filter(({ state }) => state === "unloaded")
        .map(({ program, reason }) => ({ program, reason }))
        .toSorted((x, y) => String(x.program).localeCompare(String(y.program)));
    let project = await p.open("project serve invitation.json answer.json members.json");
    expect(named(project)).toEqual(unloaded);
    const refusal =
      "The project does not let story/relay start its own steps. Add a row [[access.relationships]] to kalfa.toml with subject 'program:story/relay', relation 'step_runner', object 'steps:story/relay'. Then run kalfa project configure again.";
    expect(project.said.filter(({ state }) => state === "program")).toMatchObject([
      { name: "boot", status: "refused", reason: refusal },
    ]);
    for (const home of [p.a, p.b]) await p.transfer(p.mini, home, "connection");
    const left = await p.service(p.a, "up connection.json");
    const right = await p.service(p.b, "up connection.json");
    const theirs = p.prompt(p.b);

    // 1. A person who types it needs no row.
    theirs.type("from /packs/story use relay");
    theirs.type("relay --words hello as first");
    await theirs.see("passes hello-passed");

    // 2. The project dies while the inner step of the inner script waits for its answer.
    await writeFile(p.held, "");
    theirs.type("from /packs/story use outer");
    theirs.type("outer --words late as second");
    await expect.poll(p.asked, { timeout: 25_000 }).toContain("late");
    await project.kill();
    await rm(p.held);
    project = await p.open("project serve");
    expect(named(project)).toEqual(unloaded);
    for (const side of [left, right]) await side.until("sync", "synced");
    await theirs.see("passes late-passed");
    await theirs.close();

    // 3. Whoever opens the room reads all of it, once.
    for (const home of [p.a, p.b]) {
      const again = p.prompt(home);
      await again.see("passes late-passed");
      const text = await again.close();
      for (const words of ["says hello", "passes hello-passed", "says late", "passes late-passed"])
        expect(text.split(words + "\n"), words + " in " + text).toHaveLength(2);
    }
    await right.stop();
    await left.stop();
    await project.stop();

    // Each step has one start, and only the one that was cut asked again.
    const starts = p.starts();
    expect(starts.map(({ program }) => program)).toEqual([
      "relay",
      "say",
      "pass",
      "outer",
      "relay",
      "say",
      "pass",
    ]);
    const asked = ["hello", "hello-passed", "late", "late", "late-passed"];
    expect(await p.asked()).toEqual(asked);

    // 4. With the row that the refusal named, the same start line starts the script, and it runs to its end with nobody at a prompt.
    const row =
      'relationships = [{ subject = "program:story/relay", relation = "step_runner", object = "steps:story/relay" }]';
    await p.approve(access.replace("relationships = []", row));
    project = await p.open("project serve");
    expect(project.said.filter(({ state }) => state === "program")).toMatchObject([
      { name: "boot", status: "started" },
    ]);
    await expect.poll(p.asked, { timeout: 25_000 }).toEqual([...asked, "boot", "boot-passed"]);
    await project.stop();
    expect(
      p
        .starts()
        .slice(starts.length)
        .map(({ program }) => program),
    ).toEqual(["relay", "say", "pass"]);
  });
}, 240_000);

// S4. Plant: save a job with no list of what it uses.
it("S4 scenario: a script job held after an update goes on by itself to its end when its build is back, for each kind of change", async () => {
  await project("from /packs/sample use worker\n", async (p) => {
    let project = await p.open("project serve invitation.json answer.json members.json");
    await p.transfer(p.mini, p.b, "connection");
    const right = await p.service(p.b, "up connection.json");
    for (const [n, update] of updates.entries()) {
      const words = "w" + n;
      const theirs = p.prompt(p.b);
      await writeFile(p.held, "");
      theirs.type("from /packs/story use outer");
      theirs.type(`outer --words ${words} as job${n}`);
      await expect.poll(p.asked, { timeout: 25_000 }).toContain(words);
      await theirs.close();
      // The project is down only for a copy.
      await project.kill();
      await rm(p.held);
      const before = (await p.asked()).length;
      await p.put(update);
      project = await p.open("project serve");
      await right.until("sync", "synced");
      // A job that is not held asks again as the project opens. A job typed after that gets its answer, and still the first one has not asked.
      const later = p.prompt(p.b);
      later.type("from /packs/story use say");
      later.type(`say --words after${n} as after${n}`);
      await later.see("says after" + n);
      await later.close();
      expect((await p.asked()).slice(before), update).toEqual(["after" + n]);
      await project.kill();

      await p.put();
      // From here on nobody types or sends anything.
      project = await p.open("project serve");
      await right.until("sync", "synced");
      const again = p.prompt(p.b);
      await again.see(`passes ${words}-passed`);
      const text = await again.close();
      for (const said of [`says ${words}\n`, `passes ${words}-passed\n`])
        expect(text.split(said), update + " " + said + " in " + text).toHaveLength(2);
      expect((await p.asked()).slice(before), update).toEqual([
        "after" + n,
        words,
        words + "-passed",
      ]);
    }
    await right.stop();
    await project.stop();
    expect(p.starts().map(({ program }) => program)).toEqual(
      updates.flatMap(() => ["outer", "relay", "say", "pass", "say"]),
    );
  });
}, 240_000);
