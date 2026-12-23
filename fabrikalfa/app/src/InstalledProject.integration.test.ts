// Ticket 4307, part 3: what the project of an installed kalfa opens on, what it leaves out or refuses, and who may write there. Every law types
// at a room prompt of this project's own kalfa, built and copied away. The whole way of a change to `main` is in InstalledQueue.integration.test.ts.
import { existsSync } from "node:fs";

import { expect, it } from "@effect/vitest";
import { ChangeRequest, Check, CodeHost, Write } from "@kalfa/codehost";
import * as Ref from "@kalfa/git/Ref";
import { Effect } from "effect";

import { builds, CONFIGURE, run, settings, until, without } from "./InstalledKalfa.test-support.ts";
import {
  atHost,
  changesQuery,
  clone,
  historyOf,
  hostsRun,
  mayPush,
  mayQueue,
  repository,
  team,
} from "./InstalledProject.test-support.ts";
import { noChanges } from "./LeftOut.test-support.ts";

const both = { relationships: [mayPush, mayQueue] };
const quick = { ...both, more: '[codehost.local]\npoll-interval = "50 millis"' };
const FILE = settings(quick);
const TWO = settings({ ...quick, branches: ["main", "release/1"] });
const anyone = '{ paths = ["**"], approvals = 1, from = "any", person = true }';
const fix = `Fix the file and run: ${CONFIGURE}`;
/** The file of a project from before its programs could make changes, with the one setting that is gone since. */
const BEFORE =
  without(
    FILE,
    "[ci.local]",
    "[ci.local.commands]",
    "[codehost.local]",
    "[codehost.rules",
    "[codehost.accounts]",
  ) + '[ci]\nlook-every = "300 millis"\n';
const CI = "from /packs/fabrika use ci\nsummon ci as ci\n";
const writer = "changerequest --repository sample/one --branch";
const DENIED = "failed to publish: this program may not write that branch";
const LACKS =
  'changerequest needs "codehost", and this project does not supply it. Nothing was started.';

// Plants: one general sentence; tell a person to mend the file for a process that works by an older one; skip the comparison with the hosts.
it("R2 R5 V2 installed: a project says what is wrong in its file or which process works by an older one, and opens on what both left there", async () => {
  const t = await team("opens");
  try {
    await t.configure(without(FILE, "[codehost.rules"));
    expect(await t.refuses()).toBe(
      `codehost.rules is required, and nothing sets it. Set it in kalfa.toml. ${fix}`,
    );
    await t.configure(
      settings({
        ...quick,
        jobs: "review = { counts = true }",
        commands: 'review = ["/usr/bin/true"]',
      }),
    );
    expect(await t.refuses()).toBe(
      `A job cannot be named review. That name belongs to the reviewer's verdict. Rename the job under [ci.jobs] in kalfa.toml. ${fix}`,
    );

    await t.configure(FILE);
    await hostsRun(t.mini);
    await t.configure(FILE.replace("/usr/bin/true", "/usr/bin/false"));
    expect(await t.refuses()).toBe(
      "The build host does not run the commands in the project's kalfa.toml: lint differs. Restart the build host.",
    );
    await t.configure(settings({ ...quick, needs: anyone }));
    expect(await t.refuses()).toBe(
      "The merge rule for main is not the one in .kalfa/kalfa.toml: its reviews differ. Restart the queue process.",
    );
    // Both are down, and what they left is what the file says.
    await t.configure(FILE);
    const project = await t.opens();
    expect(project.said).toEqual([]);
    await project.stop();
  } finally {
    t.close();
  }
}, 240_000);

// The four sets of rows that a file can have. No container runs: the check is written by hand, since the rights alone are what this law is about.
// Plant: write the rights in Programs.ts.
it("W4 installed: only the approved rows let `changerequest` write a branch and `deliver` queue a change", async () => {
  const t = await team("rights");
  try {
    await t.configure(FILE);
    await hostsRun(t.mini);
    const { commit, push } = await clone(t.mini, "rights");
    const queue = () => changesQuery(t.mini, "SELECT * FROM queue_entries").length;
    const sets = [[], [mayPush], [mayQueue], [mayPush, mayQueue]];
    for (const [n, relationships] of sets.entries()) {
      await t.configure(settings({ ...quick, relationships }));
      const [mine, theirs] = [await commit("mine-" + n), await commit("theirs-" + n)];
      push(mine, "fabrikalfa/mine-" + n);
      push(theirs, "theirs-" + n);
      await atHost(
        t.mini,
        Effect.gen(function* () {
          yield* (yield* CodeHost.OpenWriter).write(
            Write.Write.open(
              repository,
              new ChangeRequest.OpenAsk({
                source: { repository, name: Ref.BranchName.make("theirs-" + n) },
                target: Ref.BranchName.make("main"),
                title: "theirs",
                description: "",
                draft: false,
              }),
            ),
          );
          yield* (yield* CodeHost.PostCheckWriter).write(
            Write.Write.postCheck(repository, theirs, {
              name: Check.CheckName.make("lint"),
              state: "Passed",
            }),
          );
        }),
      );
      const before = queue();
      const project = await t.opens();
      const tab = t.prompt();
      tab.type("from /packs/fabrika use changerequest, deliver");
      await tab.starts(`${writer} fabrikalfa/mine-${n}`, `change${n}`);
      tab.type(`@change${n} propose --job hand --turn 1 --base ${mine} --title "Mine"`);
      await tab.starts("deliver", `merger${n}`);
      tab.type(`@merger${n} ready --commit ${theirs}`);
      const [pushes, queues] = [mayPush, mayQueue].map((row) => relationships.includes(row));
      await tab.see(pushes ? "pushed " + mine.slice(0, 7) : DENIED, pushes ? 1 : n / 2 + 1);
      if (queues) await until("the queue", () => queue() === before + 1);
      else
        await until("the missing right", async () =>
          (await historyOf(t.mini)).some(
            ({ body }) => body.includes(theirs) && body.includes('{"_tag":"permission"}'),
          ),
        );
      expect(queue()).toBe(before + (queues ? 1 : 0));
      expect(
        changesQuery(t.mini, "SELECT 1 FROM changes WHERE row LIKE ?", `%fabrikalfa/mine-${n}%`)
          .length > 0,
        "a change of the program's own",
      ).toBe(pushes);
      await tab.close();
      await project.stop();
    }
  } finally {
    t.close();
  }
}, 240_000);

const twoRules = {
  state: "unloaded",
  program: "/packs/fabrika/changerequest",
  reason:
    "This project has merge rules for main and release/1, and takes changes to one branch for now. To use changerequest, keep one [codehost.rules.<branch>] table in kalfa.toml.",
};
// Plants: refuse to open; always leave the services of `changerequest` out; never leave them out.
it("B1 with two merge rules the project opens without `changerequest` and says so, an old writer still answers, and one rule brings it back", async () => {
  const t = await team("rules");
  try {
    await t.configure(TWO);
    await hostsRun(t.mini);
    const { commit, push } = await clone(t.mini, "rules");
    push(await commit("release"), "release/1");
    let project = await t.opens();
    expect(project.said).toEqual([twoRules]);
    let tab = t.prompt();
    tab.type("from /packs/fabrika use changerequest, deliver");
    tab.type(`${writer} fabrikalfa/early as early`);
    await tab.see(LACKS);
    await tab.starts("deliver", "merger");
    await tab.close();
    await project.stop();

    await t.configure(FILE);
    await hostsRun(t.mini);
    project = await t.opens();
    expect(project.said).toEqual([]);
    const one = await commit("one");
    push(one, "fabrikalfa/first");
    tab = t.prompt();
    tab.type("from /packs/fabrika use changerequest");
    await tab.starts(`${writer} fabrikalfa/first`, `change`);
    tab.type(`@change propose --job hand --turn 1 --base ${one} --title "First"`);
    await tab.see("patch set 1 of change 1");
    await tab.close();
    await project.stop();

    await t.configure(TWO);
    await hostsRun(t.mini);
    project = await t.opens();
    expect(project.said).toEqual([twoRules]);
    const two = await commit("two");
    push(two, "fabrikalfa/first");
    tab = t.prompt();
    tab.type(`@change propose --job hand --turn 2 --base ${two} --title "First"`);
    await tab.see("patch set 2 of change 1");
    await tab.close();
    await project.stop();

    await t.configure(FILE);
    await hostsRun(t.mini);
    project = await t.opens();
    expect(project.said).toEqual([]);
    tab = t.prompt();
    tab.type("from /packs/fabrika use changerequest");
    await tab.starts(`${writer} fabrikalfa/late`, `late`);
    await tab.close();
    await project.stop();
  } finally {
    t.close();
  }
}, 240_000);

const file =
  'file_ticket --title "Help link" --body "Link to support" --criteria "[\\"Keyboard access\\"]" as filing';
// The history here is made by this kalfa and not by the one of before, whose code is not here: a `ci` that its start file started, and a
// ticket. The same way was gone once by hand from a project that the kalfa of c7d270740 made, as the commit that made this law pass says.
// Plant: read the commands, the rules and the accounts of every project first.
it("O1 a project whose file has the jobs alone opens as it did before: the same `ci`, its tickets, and one line for each program that it has no rows for", async () => {
  const t = await team("before");
  try {
    await t.configure(BEFORE, CI);
    let project = await t.opens();
    expect(project.said.slice(0, -1)).toEqual(noChanges);
    const started = project.said.at(-1)!;
    expect(started).toEqual({
      state: "program",
      status: "started",
      name: "ci",
      program: "/packs/fabrika/ci",
      id: expect.any(String),
    });
    // No build host ever ran here.
    expect(existsSync(builds(t.mini))).toBe(true);
    let tab = t.prompt();
    tab.type("from /packs/fabrika/tickets use file_ticket");
    tab.type(file);
    await tab.see("filed ticket 1");
    await tab.close();
    await project.kill();

    project = await t.opens();
    expect(project.said).toEqual([...noChanges, { ...started, status: "running" }]);
    tab = t.prompt();
    tab.type("from /packs/fabrika/tickets use read_ticket");
    tab.type("read_ticket --ticket 1");
    await tab.see("found ticket 1");
    // A check is taken and waits, since no build host can start on this file.
    tab.type("from /packs/fabrika use ci, changerequest");
    await tab.starts("ci", "mine");
    tab.type("@mine check --commit " + "d".repeat(40));
    await until(
      "the build",
      () => existsSync(builds(t.mini)) && project.text().includes("CI answer waits"),
    );
    await tab.starts(`${writer} fabrikalfa/first`, `change`);
    await tab.close();
    await project.stop();
  } finally {
    t.close();
  }
}, 240_000);

// Each program alone, in one project: the one before it was ended by hand.
// Plants: leave the services out without a look at the saved jobs; look at the first of the three programs alone.
it("O2 a project with a saved job of a program that its file has no rows for says which rows it needs, until that job is ended", async () => {
  const t = await team("saved");
  const bare = without(FILE, "[ci.local.commands]", "[codehost.rules", "[codehost.accounts]");
  try {
    await t.configure(FILE);
    await hostsRun(t.mini);
    const jobs = [
      ["/packs/fabrika", "changerequest", `${writer} fabrikalfa/first`],
      ["/packs/fabrika", "deliver", "deliver"],
      ["/packs/fabrika/work", "read_change_request", "read_change_request"],
    ] as const;
    for (const [folder, name, line] of jobs) {
      let project = await t.opens();
      let tab = t.prompt();
      tab.type(`from ${folder} use ${name}`);
      await tab.starts(line, `kept_${name}`);
      await tab.close();
      await project.stop();

      await t.configure(bare);
      const before = await historyOf(t.mini);
      expect(await t.refuses()).toBe(
        `There is a saved job of ${name}, and the project's file sets none of ci.local.commands, codehost.rules and codehost.accounts. Set all three in kalfa.toml. ${fix}`,
      );
      // A refusal takes nothing away. What is there after it is what the job is ended from below.
      expect((await historyOf(t.mini)).slice(0, before.length)).toEqual(before);

      await t.configure(FILE);
      project = await t.opens();
      tab = t.prompt();
      tab.type(`kill @kept_${name} --yes`);
      await tab.see("killed");
      await tab.close();
      await project.stop();
    }
    await t.configure(bare);
    const project = await t.opens();
    expect(project.said).toEqual(noChanges);
    await project.stop();
  } finally {
    t.close();
  }
}, 240_000);
