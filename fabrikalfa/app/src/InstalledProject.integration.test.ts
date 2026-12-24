// Ticket 4307, part 3: what the project of an installed kalfa opens on, what it leaves out or refuses, and who may write there. Every law types
// at a room prompt of this project's own kalfa, built and copied away. The whole way of a change to `main` is in InstalledQueue.integration.test.ts.
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { expect, it } from "@effect/vitest";
import { ChangeRequest, Check, CodeHost, Write } from "@kalfa/codehost";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";
import * as Ref from "@kalfa/git/Ref";
import { Effect } from "effect";

import {
  builds,
  CONFIGURE,
  containersOf,
  discard,
  evidence,
  programs,
  run,
  settings,
  until,
  without,
} from "./InstalledKalfa.test-support.ts";
import {
  atHost,
  changesQuery,
  clone,
  cutAfter,
  historyOf,
  hostsRun,
  mayPush,
  mayQueue,
  repository,
  team,
} from "./InstalledProject.test-support.ts";
import { noChanges, without as leftOutFor } from "./LeftOut.test-support.ts";

// A name of its own: whoever builds a name again takes the image away from a file that still runs on it.
const image = await imageOf("kalfa-app-4307-project-test:1");
const both = { relationships: [mayPush, mayQueue] };
const quick = { ...both, more: '[codehost.local]\npoll-interval = "50 millis"' };
const FILE = settings(quick);
const TWO = settings({ ...quick, branches: ["main", "release/1"] });
const anyone = '{ paths = ["**"], approvals = 1, from = "any", person = true }';
const fix = `Fix the file and run: ${CONFIGURE}`;
/** The file of a project from before its programs could make changes, with the one setting that is gone since. */
const JOBS =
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

// Plants: leave out how a new file is approved; skip the comparison with the hosts.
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
// Plant: give both rights whatever the file says.
it("W4 installed: only the approved rows let `changerequest` write a branch and `deliver` queue a change", async () => {
  const t = await team("rights");
  try {
    await t.configure(FILE);
    await hostsRun(t.mini);
    const { commit, push } = await clone(t.mini, "rights");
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
      // A job from a round before may be queued now too, since its project has the right by now.
      const isQueued = () =>
        changesQuery(t.mini, "SELECT 1 FROM queue_entries WHERE row LIKE ?", `%${theirs}%`).length >
        0;
      const project = await t.opens();
      const tab = t.prompt();
      tab.type("from /packs/fabrika use changerequest, deliver");
      await tab.starts(`${writer} fabrikalfa/mine-${n}`, `change${n}`);
      tab.type(`@change${n} propose --job hand --turn 1 --base ${mine} --title "Mine"`);
      await tab.starts("deliver", `merger${n}`);
      tab.type(`@merger${n} ready --commit ${theirs}`);
      const [pushes, queues] = [mayPush, mayQueue].map((row) => relationships.includes(row));
      await tab.see(pushes ? "pushed " + mine.slice(0, 7) : DENIED, pushes ? 1 : n / 2 + 1);
      if (queues) await until("the queue", isQueued);
      else
        await until("the missing right", async () =>
          (await historyOf(t.mini)).some(
            ({ body }) => body.includes(theirs) && body.includes('{"_tag":"permission"}'),
          ),
        );
      expect(isQueued()).toBe(queues);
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
it("B1 with two merge rules the project opens without `changerequest` and says so, old writers still answer, and one rule brings it back", async () => {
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
    tab = t.prompt();
    tab.type("from /packs/fabrika use changerequest");
    await tab.starts(`${writer} fabrikalfa/first`, `change`);
    await tab.starts(`${writer} fabrikalfa/second --target main`, "named");
    await tab.close();
    await project.stop();

    await t.configure(TWO);
    await hostsRun(t.mini);
    project = await t.opens();
    expect(project.said).toEqual([twoRules]);
    const mine = await commit("mine");
    push(mine, "fabrikalfa/first");
    push(mine, "fabrikalfa/second");
    tab = t.prompt();
    tab.type(`@named propose --job hand --turn 1 --base ${mine} --title "Second"`);
    await tab.see("patch set 1 of change 1");
    // This one was never told where its changes go, and the project cannot say it any more.
    tab.type(`@change propose --job hand --turn 1 --base ${mine} --title "First"`);
    await tab.see("failed to publish: the code host refused it");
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

const filing =
  'file_ticket --title "Help link" --body "Link to support" --criteria "[\\"Keyboard access\\"]" as filing';
const NO_COMMANDS = without(FILE, "[ci.local.commands]");
const noCommands = leftOutFor("The project's file lacks ci.local.commands", "add it to kalfa.toml");
// The history here is made by this kalfa and not by the one of before, whose code is not here: a `ci` that its start file started, and a
// ticket. The same was done once by hand with projects that the kalfa of c7d270740 made, as the commit that made this law pass says.
// Plant: read the rules and the accounts of every project first.
it.each([
  { file: "the jobs alone", text: JOBS, left: noChanges },
  { file: "a rule and accounts and no commands", text: NO_COMMANDS, left: noCommands },
])(
  "O1 a project whose file has $file opens as it did before: the same `ci`, its tickets, and one line for each program that it has no rows for",
  async ({ file, text, left }) => {
    const name = "before-" + file.split(" ")[1];
    const t = await team(name);
    try {
      await t.configure(text, CI);
      let project = await t.opens();
      expect(project.said.slice(0, -1)).toEqual(left);
      const started = project.said.at(-1)!;
      expect(started).toMatchObject({
        state: "program",
        status: "started",
        name: "ci",
        program: "/packs/fabrika/ci",
      });
      // No build host ever ran here.
      expect(existsSync(builds(t.mini))).toBe(true);
      let tab = t.prompt();
      tab.type("from /packs/fabrika/tickets use file_ticket");
      tab.type(filing);
      await tab.see("filed ticket 1");
      await tab.close();
      await project.kill();
      const before = await historyOf(t.mini);

      project = await t.opens();
      expect(project.said).toEqual([...left, { ...started, status: "running" }]);
      expect((await historyOf(t.mini)).slice(0, before.length)).toEqual(before);
      tab = t.prompt();
      tab.type("from /packs/fabrika/tickets use read_ticket");
      tab.type("read_ticket --ticket 1");
      await tab.see("found ticket 1");
      // A check is taken and waits, since no build host can start on this file.
      tab.type("from /packs/fabrika use ci, changerequest");
      await tab.starts("ci", "mine");
      tab.type("@mine check --commit " + (await clone(t.mini, name)).base);
      await until("the build", () => evidence(t.mini)[0]?.state._tag === "HostRunning");
      tab.type(`${writer} fabrikalfa/first as change`);
      await tab.see(LACKS);
      await tab.close();
      await project.stop();
    } finally {
      t.close();
    }
  },
  240_000,
);

/** Every setting that a program for changes, the queue process or the build host uses and `ci` does not, wrong, in each place it can stand. */
const UNUSED = {
  file: `[delivery]
ci = "scripts/**"
[ci.local]
poll-interval = "soon"
log-bytes = 0
log-wait = "soon"
retry-interval = "soon"
[codehost.local]
poll-interval = "soon"
[codehost.list]
most = 0
`,
  own: `[delivery]
ci = ["scripts/**"]
[ci.local]
poll-interval = "soon"
log-bytes = 0
log-wait = "soon"
retry-interval = "soon"
[codehost.local]
poll-interval = "soon"
`,
  env: {
    KALFA_DELIVERY_CI: "x",
    KALFA_CI_LOCAL_POLL_INTERVAL: "x",
    KALFA_CI_LOCAL_LOG_BYTES: "x",
    KALFA_CI_LOCAL_LOG_WAIT: "x",
    KALFA_CI_LOCAL_RETRY_INTERVAL: "x",
    KALFA_CODEHOST_LOCAL_POLL_INTERVAL: "x",
  },
};
const PLAIN = without(FILE, "[ci.local]", "[codehost.local]");
/** The three lines of a project where such a setting is wrong. Each gives the setting's own message as its reason. */
const wrongly = (name: string) =>
  ["changerequest", "deliver", "work/read_change_request"].map((path) => ({
    state: "unloaded",
    program: "/packs/fabrika/" + path,
    reason: expect.stringContaining(name),
  }));
const SOON = 'poll-interval = "soon"\n';
// Amendments 10 and 11 of ticket 4307. Plants: read the settings of all programs for `ci` alone; read the build host's for it; let a wrong
// setting of the code host refuse; refuse on a `changes.db` that cannot be used.
it.each([
  { which: "has the jobs alone", text: JOBS, ran: false },
  { which: "is whole and whose queue process never ran", text: PLAIN, ran: false },
  { which: "is whole and whose queue process ran", text: PLAIN, ran: true },
])(
  "O1 a wrong setting that `ci` does not use closes no project whose file $which, wherever it stands",
  async ({ text, ran }) => {
    const t = await team(`unused-${text.length}-${ran}`);
    const own = async (body: string) => {
      await mkdir(join(t.mini, ".kalfa"), { recursive: true });
      await writeFile(join(t.mini, ".kalfa", "kalfa.toml"), body);
    };
    /** Opens the project, which starts `ci` and leaves the other three out because of this setting. */
    const opensWithCI = async (name: string) => {
      const project = await t.opens();
      expect(project.said.slice(0, -1), name).toEqual(text === JOBS ? noChanges : wrongly(name));
      expect(project.said.at(-1), name).toMatchObject({ state: "program", name: "ci" });
      await project.stop();
    };
    const withEnv = async (env: Record<string, string>, body: () => Promise<void>) => {
      Object.assign(t.env, env);
      await body();
      for (const name of Object.keys(env)) delete t.env[name];
    };
    try {
      if (ran) {
        await t.configure(FILE, CI);
        await hostsRun(t.mini);
      }
      await t.configure(text + UNUSED.file, CI);
      await opensWithCI("delivery.ci");
      await t.configure(text, CI);
      await own(UNUSED.own);
      await opensWithCI("delivery.ci");
      await own("");
      await withEnv(UNUSED.env, () => opensWithCI("KALFA_DELIVERY_CI"));
      // What `ci` does use refuses, as it did before, also beside a wrong one that it does not use.
      await own("[codehost.local]\n" + SOON);
      await withEnv({ KALFA_CI_CONFLICTS: "x" }, async () =>
        expect(await t.refuses()).toContain("KALFA_CI_CONFLICTS"),
      );
      await own("");
      if (!ran) return;

      // Each setting of a host alone.
      await own("[codehost.local]\n" + SOON);
      await opensWithCI("~/.kalfa/kalfa.toml, line 2: codehost.local.poll-interval");
      await own("[ci.local]\n" + SOON);
      await opensWithCI("~/.kalfa/kalfa.toml, line 2: ci.local.poll-interval");
      await own("");
      await withEnv({ KALFA_CODEHOST_LOCAL_POLL_INTERVAL: "x" }, () =>
        opensWithCI("KALFA_CODEHOST_LOCAL_POLL_INTERVAL"),
      );
      await t.configure(text + "[codehost.list]\nmost = 0\n", CI);
      await opensWithCI("codehost.list.most");
      await t.configure(text, CI);
      const changes = join(t.mini, ".kalfa-mini", "changes.db");
      const kept = await readFile(changes);
      await writeFile(changes, "This is no database.".repeat(100));
      await opensWithCI(`This file of the project cannot be used: ${changes}. To use `);
      await writeFile(changes, kept);
      // No program uses this one. The build host says it itself.
      await own("[ci.local]\nlog-bytes = 0\n");
      const project = await t.opens();
      expect(project.said).toMatchObject([{ state: "program", name: "ci" }]);
      await project.stop();
    } finally {
      t.close();
    }
  },
  240_000,
);

// Nothing of this app runs before the project has a file. Plant, in Mini.ts of kalfa/os: refuse a project that has none.
it("O1 a project that was never configured opens and says nothing but `ready`, with its room and the lines in it", async () => {
  const t = await team("bare");
  try {
    let project = await t.opens();
    expect(project.said).toEqual([]);
    let tab = t.prompt();
    tab.type("#Is anyone here?");
    await tab.see("Is anyone here?");
    await tab.close();
    await project.kill();
    const before = await historyOf(t.mini);
    project = await t.opens();
    expect(project.said).toEqual([]);
    expect((await historyOf(t.mini)).slice(0, before.length)).toEqual(before);
    tab = t.prompt();
    await tab.see("Is anyone here?");
    await tab.close();
    await project.stop();
  } finally {
    t.close();
  }
}, 120_000);

const RULES = "No queue process has put the merge rules of the project's file in place yet";
const START = "start the queue process, or restart it if it runs, then start the project again";
// Plants: refuse to open; give `ci` another file of builds.
it.runIf(able)(
  "B a project whose queue process never ran opens with `ci` alone and says which processes to start, a check finishes, and once the queue process ran the rest loads",
  async () => {
    const t = await team("queueless");
    try {
      await t.configure(
        settings({ ...quick, image, commands: 'lint = ["/usr/bin/test", "-e", "one"]' }),
      );
      let project = await t.opens();
      expect(project.said).toEqual(leftOutFor(RULES, "start the build host, then " + START));
      await project.stop();
      const path = await programs("project-container", { container: `exec ${tool} "$@"` });
      const host = run(t.mini, "project serve builds", path);
      await host.sees("ready");
      project = await t.opens();
      expect(project.said).toEqual(leftOutFor(RULES, START));
      const { commit, push } = await clone(t.mini, "queueless");
      const one = await commit("one");
      push(one, "main");
      let tab = t.prompt();
      tab.type("from /packs/fabrika use ci, changerequest");
      await tab.starts("ci", "mine");
      tab.type("@mine check --commit " + one);
      await until("the build", () => evidence(t.mini)[0]?.state._tag === "HostEnded", 90);
      await tab.see("passed " + one.slice(0, 7));
      tab.type(`${writer} fabrikalfa/first as early`);
      await tab.see(LACKS);
      await tab.close();
      await project.stop();

      const queue = run(t.mini, "project serve queue");
      await queue.sees("ready");
      project = await t.opens();
      expect(project.said).toEqual([]);
      tab = t.prompt();
      tab.type("from /packs/fabrika use changerequest");
      await tab.starts(`${writer} fabrikalfa/first`, "change");
      await tab.close();
      await project.stop();
      await queue.stop();
      await host.stop();
    } finally {
      t.close();
      await discard(await containersOf(t.mini).catch(() => []));
    }
  },
  240_000,
);

// Each program alone, in one project: the one before it was ended by hand. A queue process that never ran is one whose file is gone.
// Plants: leave the services out without a look at the saved jobs; look at the first of the three programs alone; count a job that is stopping or closing.
it("O2 a project that lacks what a saved job of one of its programs needs says so and takes nothing away, until it is there or the job is ended", async () => {
  const t = await team("saved");
  const changes = join(t.mini, ".kalfa-mini", "changes.db");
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

      const before = await historyOf(t.mini);
      await rename(changes, changes + ".away");
      expect(await t.refuses()).toBe(
        `There is a saved job of ${name}. ${RULES}. ${START[0]!.toUpperCase() + START.slice(1)}.`,
      );
      await rename(changes + ".away", changes);
      const kept = await historyOf(t.mini);
      expect(kept.slice(0, before.length)).toEqual(before);
      // All that a start writes before it reads the project's file.
      expect(kept.slice(before.length).map(({ type }) => type)).toEqual(["Signed", "code.loaded"]);
      await t.configure(NO_COMMANDS);
      expect(await t.refuses()).toBe(
        `There is a saved job of ${name}. The project's file lacks ci.local.commands. Add it to kalfa.toml. ${fix}`,
      );
      expect((await historyOf(t.mini)).slice(0, before.length)).toEqual(before);
      await t.configure(FILE);
      t.env["KALFA_CODEHOST_LOCAL_POLL_INTERVAL"] = "x";
      const reason = await t.refuses();
      expect(reason).toContain(`There is a saved job of ${name}. `);
      expect(reason).toContain("KALFA_CODEHOST_LOCAL_POLL_INTERVAL");
      delete t.env["KALFA_CODEHOST_LOCAL_POLL_INTERVAL"];
      expect((await historyOf(t.mini)).slice(0, before.length)).toEqual(before);

      project = await t.opens();
      tab = t.prompt();
      tab.type(`kill @kept_${name} --yes`);
      // A prompt that shows this job for the first time holds the line back until the next Enter.
      await until("the end of the job", async () => {
        tab.press("\n");
        await setTimeout(500);
        return tab.count(`Ended @kept_${name}.`) > 0;
      });
      await tab.close();
      await project.stop();
      // A project that dies in the middle of that has the job half ended. It ends it without the services of the program.
      for (const saved of ["closing", "stopping"]) {
        cutAfter(t.mini, saved, `kept_${name}`);
        await t.configure(NO_COMMANDS);
        project = await t.opens();
        expect(project.said, saved).toEqual(noCommands);
        await project.stop();
      }
      await t.configure(FILE);
    }
  } finally {
    t.close();
  }
}, 240_000);
