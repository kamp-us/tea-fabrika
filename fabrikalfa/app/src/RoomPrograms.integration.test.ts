// Ticket 4280: a member files a ticket from a laptop's room prompt, with the project's own built kalfa. The project is killed under a job.
// Fixed: it is one path through one installation. The drawn cases are in kalfa/os.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";

import { installed } from "../../../kalfa/os/src/InstalledRoom.test-support.ts";
import manifest from "../package.json" with { type: "json" };
import { changesLeftOut, leftOut, noChanges, serve } from "./LeftOut.test-support.ts";

const access = [
  "[access]",
  'repository = "sample/one"',
  "roles = []",
  "rooms = []",
  "relationships = []",
  "[access.controls]",
  ...["pause", "resume", "stop", "kill"].map((control) => control + ' = "allow"'),
  "[ci.jobs]",
  "lint = { counts = true }",
  "",
].join("\n");
const use = "from /packs/fabrika/tickets use file_ticket";
const file = (title: string, alias: string) =>
  `file_ticket --title "${title}" --body "Link to support" --criteria "[\\"Keyboard access\\"]" as ${alias}`;

const about = "--ticket 1 --criterion 1 --opening 1";
/** One line for each other ticket program, all started by hand, with the path it is installed under. */
const others = [
  ["tickets", "assign_ticket", "assign_ticket as given"],
  ["tickets", "verify_landing", `verify_landing ${about} as v1`],
  ["tickets", "record_evidence", `record_evidence ${about} as proof`],
  ["work", "reserve", "reserve --work land as held"],
  ["work", "check_plan", "check_plan as planned"],
] as const;
/** The pack's scripts that this kalfa loads and has no host for: a line for each, and what it lacks. `@ci` is a name that is there. */
const lacking = [
  ["/packs/fabrika", "plan --ticket 1 --by @ci as p1", 'plan needs "plan"'],
  ["/packs/fabrika/work", "plan --ticket 1 --by @ci as p2", 'plan needs "plan"'],
  [
    "/packs/fabrika/work",
    "prepare_change --ticket 1 --by @ci as p3",
    'prepare_change needs "work"',
  ],
  [
    "/packs/fabrika/work",
    "finish_change --by @ci --reviewMaxAge 5min as p4",
    'finish_change needs "work"',
  ],
  [
    "/packs/fabrika/work",
    "build_change --ticket 1 --by @ci --reviewMaxAge 5min as p5",
    'build_change needs "work"',
  ],
] as const;

// Plants: leave the packs out of `shell` in kalfa/os; leave the ticket host out of Programs.ts. S5 (ticket 4561): leave the scripts out of
// `prepare` in kalfa/os.
it("N8 S5 scenario: a member files tickets from the installed room prompt, reads them again after a close and a kill, and hears what this kalfa lacks, with every script of the pack loaded or named", async () => {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "tickets-")));
  const install = join(temp, "install");
  const [mini, a, b] = [join(temp, "mini"), join(temp, "a"), join(temp, "b")];
  const kalfa = installed({
    temp,
    install,
    env: { PATH: process.env["PATH"] },
  });
  const { service, step, prompt, transfer, setUp, close } = kalfa;
  try {
    const [node, script, output, ...rest] = manifest.scripts["build:command"].split(" ");
    expect([node, output]).toEqual(["node", "dist/kalfa"]);
    const build = spawnSync(process.execPath, [script!, install, ...rest], {
      cwd: join(import.meta.dirname, ".."),
      encoding: "utf8",
    });
    expect([build.status, build.stderr]).toEqual([0, ""]);
    await setUp(mini, a, b);
    const give = (name: string, text: string) => writeFile(join(mini, name), text, { mode: 0o600 });
    const starts = [
      "from /packs/fabrika use ci",
      "from /packs/fabrika/work use settle",
      "summon ci as ci",
      "summon settle --ticket 1 --criterion 1 --opening 1 as settling",
    ];
    const approve = async (settings: string) => {
      await give("start.fab", starts.join("\n") + "\n");
      await give("kalfa.toml", settings);
      const digest = createHash("sha256").update(settings).digest("hex");
      await step(mini, `project configure start.fab kalfa.toml ${"c".repeat(40)} ${digest}`);
    };
    await approve(access);
    // The scripts that name a role come first. Every other program of the pack loads, and the file has no rows for three
    // of them. The next words are about the start file.
    const open = async (args: string, settling: object) => {
      const project = await serve(kalfa, mini, args);
      await changesLeftOut(project);
      const next = [await project.ask(""), await project.ask(""), await project.ask("")];
      expect(next).toEqual(["program", "program", "ready"]);
      expect(project.said[leftOut.length + noChanges.length + 1]).toMatchObject({
        name: "settling",
        ...settling,
      });
      return project;
    };
    let project = await open("project serve invitation.json answer.json members.json", {
      status: "refused",
      reason:
        "The project does not let fabrika/work/settle start its own steps. Add a row [[access.relationships]] to kalfa.toml with subject 'program:fabrika/work/settle', relation 'step_runner', object 'steps:fabrika/work/settle'. Then run kalfa project configure again.",
    });
    for (const home of [a, b]) await transfer(mini, home, "connection");
    const left = await service(a, "up connection.json");
    const right = await service(b, "up connection.json");

    // 1. B is not the project's first person. B files a ticket, closes the prompt, opens it again and reads the result.
    const first = prompt(b);
    first.type(use);
    first.type(file("Help link", "filing"));
    await first.see("filed ticket 1");
    await first.close();
    const mine = prompt(b);
    await mine.see("filed ticket 1");

    // 2. The project dies under a job and opens again: the same job, and one ticket.
    mine.type(use);
    mine.type(file("Second link", "second"));
    await mine.see("second   ·  running");
    await project.kill();
    // The approved file gets the row that the refusal named, and the same line starts.
    await approve(
      access.replace(
        "relationships = []",
        'relationships = [{ subject = "program:fabrika/work/settle", relation = "step_runner", object = "steps:fabrika/work/settle" }]',
      ),
    );
    project = await open("project serve", { status: "started" });
    for (const side of [left, right]) await side.until("sync", "synced");
    const reader = prompt(a);
    await reader.see("filed ticket 2");

    // 3. A name that is not there, a program this kalfa has no host for, and the next line.
    mine.type("from /packs/fabrika/tickets use nobody");
    await mine.see("The project could not accept this line.");
    mine.type("from /packs/fabrika use deliver");
    mine.type("deliver as landing");
    await mine.see(
      'deliver needs "codehost", and this project does not supply it. Nothing was started.',
    );
    mine.type(file("Third link", "third"));
    await mine.see("filed ticket 3");

    // 4. E8 of ticket 4320: every other ticket program starts, and a commit nobody merged is no evidence. Plant: leave one of their hosts out.
    for (const [folder, name, line] of others) {
      mine.type(`from /packs/fabrika/${folder} use ${name}`);
      mine.type(line);
    }
    mine.type("@v1 verify --commit " + "d".repeat(40));
    await mine.see("failed to accept the merge as evidence: this commit is not a verified merge");
    // Only `deliver` of step 3 was told so.
    expect(new Set((await mine.close()).match(/\w+ needs "\w+"/gu))).toEqual(
      new Set(['deliver needs "codehost"']),
    );

    // 5. The pack's scripts. Two run to their end with no agent. Meanwhile each other one says what it lacks.
    const scripts = prompt(b);
    scripts.type("from /packs/fabrika/work use pickup, settle");
    scripts.type("pickup --ticket 1 as picked");
    scripts.type("settle --ticket 1 --criterion 1 --opening 1 as settled");
    scripts.type("@settled landed --commit " + "d".repeat(40));
    for (const [folder, line, lacks] of lacking) {
      const one = prompt(b);
      one.type(`from ${folder} use ${line.split(" ")[0]}`);
      one.type(line);
      await one.see(lacks + ", and this project does not supply it. Nothing was started.");
      await one.close();
    }
    await scripts.see("slot: reserved the work on ticket 1");
    await scripts.see("picked   ·  held");
    await scripts.see("settled  ·  rejected");
    await scripts.close();
    await reader.close();
    const all = await prompt(b).close();
    for (const n of [1, 2, 3]) expect(all.split("filed ticket " + n), all).toHaveLength(2);
    await right.stop();
    await left.stop();
    await project.stop();

    const saved = new DatabaseSync(join(mini, ".kalfa-mini", "history.db"), { readOnly: true });
    const count = (glob: string, type: string) =>
      saved
        .prepare("SELECT count(*) AS n FROM ledger_entries WHERE stream GLOB ? AND type GLOB ?")
        .get(glob, type)!["n"];
    // One start for each job, also the one that was cut, and one ticket from each.
    const started = saved
      .prepare(
        "SELECT body ->> 'program' AS program FROM ledger_entries WHERE stream GLOB 'processes/steps/*' AND type = 'starting' ORDER BY position",
      )
      .all();
    expect(started.map(({ program }) => program)).toEqual([
      ...Array.from({ length: 3 }, () => "/packs/fabrika/tickets/file_ticket"),
      ...others.map(([folder, name]) => `/packs/fabrika/${folder}/${name}`),
      "/packs/fabrika/work/pickup",
      "/packs/fabrika/work/settle",
    ]);
    expect(count("tracker/*", "*")).toBe(3);
    saved.close();
  } finally {
    close();
    await rm(temp, { recursive: true, force: true });
  }
}, 240_000);
