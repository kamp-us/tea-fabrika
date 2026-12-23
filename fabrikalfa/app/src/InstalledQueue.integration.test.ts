// Ticket 4307: the queue process as an installed person runs it, by this project's own kalfa, built and copied away. The last law runs all three
// processes and types at a room prompt. Where another one needs the project, it is `projectHosts` over the same files, in this process.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";
import { QueueHosts } from "@kalfa/os";
import { Effect, type Layer, Option, Schema, type Scope } from "effect";

import {
  ask,
  COMMIT,
  computer,
  configure,
  CONFIGURE,
  containersOf,
  discard,
  free,
  give,
  programs,
  refusal,
  run,
  settings,
  temp,
  until,
  without,
} from "./InstalledKalfa.test-support.ts";
import {
  approves,
  changesQuery,
  clone,
  gitOf as git,
  mainOf,
  mayPush,
  mayQueue,
  repository,
  team,
} from "./InstalledProject.test-support.ts";
import { placeOf, projectHosts } from "./LocalHosts.ts";

const image = await imageOf("kalfa-app-4307-queue-test:1");
const BUILDS = "project serve builds";
const QUEUE = "project serve queue";
const READY = { state: "ready", role: "queue process" };
const WAITS = {
  state: "waiting",
  say: "The queue waits for the build host, which has not started yet. Start it in another terminal: kalfa project serve builds",
};
const ANOTHER = "Another queue process runs for this project. Stop it before you start this one.";
const quick = { more: '[codehost.local]\npoll-interval = "50 millis"' };
const FILE = settings(quick);

const folder = (home: string) => join(home, ".kalfa-mini");
type Hosts = Layer.Success<ReturnType<typeof projectHosts>>;
/** Does this in a project that opens for it, and is down again after it. */
const inProject = <A, E>(
  home: string,
  body: Effect.Effect<A, E, Hosts | Scope.Scope>,
  path = repository,
) =>
  Effect.runPromise(
    body.pipe(
      Effect.provide(
        projectHosts(placeOf({ settings: folder(home), git: git(home), repository: path })),
      ),
      Effect.scoped,
      Effect.provide(NodeServices.layer),
    ),
  );
/** A project computer whose build host has run once, so the queue process has no one to wait for. */
const hosted = async (label: string) => {
  const home = await computer(label, FILE);
  const host = run(home, BUILDS);
  await host.sees("ready");
  await host.stop();
  return home;
};

// Plants: say `ready` before the wait; leave the command out of the line; log the commit apart from the words; name `changes.db` elsewhere than
// the project does.
it("R3 the queue process says that it waits for the build host, starts once the command it names was run, and opens the files that the project opens", async () => {
  const home = await computer("waits", FILE);
  const before = readdirSync(folder(home));
  const queue = run(home, QUEUE);
  expect(await queue.sees("waiting")).toEqual(WAITS);
  await setTimeout(500);
  expect(queue.said).toEqual([WAITS]);
  const host = run(home, WAITS.say.split("terminal: kalfa ")[1]!);
  expect(await queue.sees("ready")).toEqual(READY);
  // It opens, so it found the commands of the one and the rule of the other.
  await inProject(home, Effect.void);
  await host.stop();
  // A build of a commit that is not in the repository is said, and stops nothing.
  ask(home, "build:gone");
  const [, , gone] = await until("the missing commit", () => queue.said.length > 2 && queue.said);
  expect(gone).toMatchObject({ state: "waiting", say: expect.stringContaining(COMMIT) });
  expect(await queue.stop()).toEqual({ state: "stopped" });
  expect(queue.said.map(({ state }) => state)).toEqual(["waiting", "ready", "waiting", "stopped"]);
  expect(
    readdirSync(folder(home))
      .filter((name) => !before.includes(name))
      .toSorted(),
  ).toEqual(["builds.db", "builds.db.host", "changes.db", "changes.db.queue"]);
}, 120_000);

// Plants: take no lock; a lock that is a file made at the start and removed at the end.
it.each([true, false].flatMap((up) => [true, false].map((together) => ({ up, together }))))(
  "R4 one queue process runs for a project, also while a second starts, and the next one starts once it is killed: project up $up, started together $together",
  async ({ up, together }) => {
    const home = await hosted(`one-${up}-${together}`);
    const law = async () => {
      const first = run(home, QUEUE);
      if (!together) await first.sees("ready");
      const second = run(home, QUEUE);
      const both = [first, second];
      const winner = await until("one that runs", () =>
        both.find(({ said }) => said[0]?.state === "ready"),
      );
      const loser = both.find((each) => each !== winner)!;
      if (!together) expect(winner).toBe(first);
      expect(await loser.only(1)).toEqual({ state: "refused", reason: ANOTHER });
      expect(winner.said).toEqual([READY]);
      await winner.kill();
      const third = run(home, QUEUE);
      expect(await third.sees("ready")).toEqual(READY);
      expect(await third.stop()).toEqual({ state: "stopped" });
    };
    if (!up) return law();
    // The project opens only on the rules that a queue process put in place.
    const earlier = run(home, QUEUE);
    await earlier.sees("ready");
    await earlier.stop();
    await inProject(home, Effect.promise(law));
  },
  120_000,
);

// Plants: one general refusal; tell a person to fix the file for a build host that runs an older one.
it("R2 a queue process says which table its file lacks, or that the build host runs an older file, and what to do", async () => {
  const home = await hosted("lacks-queue");
  const fix = `Fix the file and run: ${CONFIGURE}`;
  for (const [key, header] of [
    ["ci.jobs", "[ci.jobs]"],
    ["ci.local.commands", "[ci.local.commands]"],
    ["codehost.rules", "[codehost.rules"],
    ["codehost.accounts", "[codehost.accounts]"],
  ] as const) {
    await configure(home, without(FILE, header));
    const reason = await refusal(home, QUEUE);
    expect(reason).toMatch(new RegExp(`^${key} is required, and nothing sets it\\.`, "u"));
    expect(reason).toMatch(new RegExp(`${fix}$`, "u"));
  }
  await configure(home, FILE.replace("lint = {", "tests = { counts = true }\nlint = {"));
  expect(await refusal(home, QUEUE)).toBe(
    `These jobs have no command: tests. Add one for each under [ci.local.commands] in kalfa.toml. ${fix}`,
  );
  await configure(home, FILE.replace("/usr/bin/true", "/usr/bin/false"));
  expect(await refusal(home, QUEUE)).toBe(
    "The build host does not run the commands in the project's kalfa.toml: lint differs. Restart the build host.",
  );
}, 120_000);

// Plants: leave the opening of a file outside the refusals; try a file that is no database again and again.
it("a queue process that cannot use one of its files says which, and ends", async () => {
  const home = await hosted("unusable");
  const queue = run(home, QUEUE);
  await queue.sees("ready");
  await queue.stop();
  for (const name of ["builds.db", "changes.db"]) {
    const path = join(folder(home), name);
    const kept = readFileSync(path);
    for (const spoil of [() => writeFile(path, "no database".repeat(100)), () => mkdir(path)]) {
      await rm(path);
      await spoil();
      expect(await refusal(home, QUEUE)).toBe(
        `This file of the project cannot be used: ${path}. Check that this account may write it and that nothing else was saved in its place. Then run this again.`,
      );
      await rm(path, { recursive: true });
      await writeFile(path, kept);
    }
  }
  const again = run(home, QUEUE);
  await again.sees("ready");
  await again.stop();
}, 120_000);

// Plant: say one line for both faults.
it("a queue process says which Git it found and which it needs, or that it cannot read the project's Git folder", async () => {
  const home = await hosted("queue-git");
  const old = await programs("queue-old-git", { git: "echo git version 2.30.1" });
  expect(await refusal(home, QUEUE, old)).toBe(
    "The queue process needs Git 2.39 or newer, and found Git 2.30.1. Install a newer Git and run this again.",
  );
  await rm(join(git(home), "HEAD"));
  expect(await refusal(home, QUEUE)).toBe(
    "The project's Git folder could not be read. Check that Git 2.39 or newer is installed and that this account may read the folder. Then run this again.",
  );
}, 120_000);

// The image's row is this law's own, so it holds whether the file names an image or not.
// Plant: remove the project's account from the file.
it("R6 this repository's own file starts the build host, the queue process and the project, and without an image the build host asks for that alone", async () => {
  const text = readFileSync(new URL("../../../.kalfa/kalfa.toml", import.meta.url), "utf8")
    .replace(/^image = .*\n/mu, "")
    .replace(/^\[ci\.local\]\n/mu, "");
  const row = `[ci.local]\nimage = "x@sha256:${"a".repeat(64)}"\n`;
  const home = join(temp, "own");
  await mkdir(home, { mode: 0o700 });
  await run(home, `project init mini.local 127.0.0.1 ${await free()}`).only(0);
  const approve = async (file: string) => {
    await give(home, { "start.fab": "# nothing yet\n", "kalfa.toml": file });
    const digest = createHash("sha256").update(file).digest("hex");
    expect(
      await run(home, `project configure start.fab kalfa.toml ${COMMIT} ${digest}`).only(0),
    ).toMatchObject({ state: "saved" });
  };
  await approve(text);
  expect(await refusal(home, BUILDS)).toBe(
    `ci.local.image is required, and nothing sets it. Set it in kalfa.toml. Fix the file and run: ${CONFIGURE}`,
  );
  const early = run(home, QUEUE);
  expect(await early.sees("waiting")).toEqual(WAITS);
  await early.stop();

  await approve(text.replace("[ci.local.commands]", row + "\n[ci.local.commands]"));
  const host = run(home, BUILDS);
  await host.sees("ready");
  const queue = run(home, QUEUE);
  expect(await queue.sees("ready")).toEqual(READY);
  await inProject(home, Effect.void, RepositoryPath.RepositoryPath.make("kamp-us/tea-fabrika"));
  await queue.stop();
  await host.stop();
}, 120_000);

const States = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ check: Schema.Struct({ state: Schema.String }) })),
);
/** What the checks of a commit say in the code host's file, read with no project. */
const checksOf = (home: string, commit: string) => {
  const db = new DatabaseSync(join(folder(home), "changes.db"), { timeout: 5_000 });
  try {
    return db
      .prepare("SELECT row FROM checks WHERE revision=?")
      .all(commit)
      .map(({ row }) => States(row).check.state);
  } finally {
    db.close();
  }
};
const line =
  'file_ticket --title "Help link" --body "Link to support" --criteria "[\\"Keyboard access\\"]" as filing';
// R7 held the kills and the container before the installed project had these hosts. It put the change in the queue by hand, and here a person
// types each line. A review has no installed way in yet, so this law adds it as the code host's own page would.
// Plants: say `ready` and copy no result; read another `changes.db` or `builds.db` than the other two; leave out what `deliver` is given; ask for
// no review.
it.runIf(able)(
  "R7 W1 W2 R3 a change that a person made and queued by typed lines is merged once, after its check and its review, with the project down and by queue processes that are killed on the way, and the project then tells it once",
  async () => {
    const t = await team("merges");
    const { mini } = t;
    await t.configure(
      settings({
        ...quick,
        image,
        commands: 'lint = ["/usr/bin/test", "-e", "one"]',
        relationships: [mayPush, mayQueue],
        needs: '{ paths = ["**"], approvals = 1, from = [1], person = true }',
      }),
    );
    const path = await programs("queue-container", { container: `exec ${tool} "$@"` });
    try {
      const host = run(mini, BUILDS, path);
      await host.sees("ready");
      const first = run(mini, QUEUE);
      await first.sees("ready");
      let project = await t.opens();
      expect(project.said).toEqual([]);
      const { base, commit, push } = await clone(mini, "merges");
      const one = await commit("one");
      push(one, "fabrikalfa/first");

      const tab = t.prompt();
      tab.type("from /packs/fabrika use changerequest, ci, deliver");
      await tab.starts("changerequest --repository sample/one --branch fabrikalfa/first", "change");
      tab.type(`@change propose --job hand --turn 1 --base ${one} --title "My first change"`);
      await tab.see(`pushed ${one.slice(0, 7)}, patch set 1 of change 1`);
      await tab.starts("ci", "builds");
      tab.type("@builds check --commit " + one);
      await tab.starts("deliver", "merger");
      tab.type("@merger ready --commit " + one);
      await until("the check", () => checksOf(mini, one).join() === "Passed", 90).catch((cause) => {
        throw new Error(JSON.stringify([host.said, first.said, project.text()]), { cause });
      });
      await tab.see("passed " + one.slice(0, 7));
      await tab.close();
      // Its check passed and nobody reviewed it. Ten more looks of each process change nothing.
      await setTimeout(500);
      const entries = () => changesQuery(mini, "SELECT * FROM queue_entries").length;
      expect([entries(), mainOf(mini)]).toEqual([0, [[base]]]);
      await first.kill();
      await approves(mini, 1, one);
      await until("the queue", () => entries() === 1);
      await project.kill();
      expect(mainOf(mini)).toEqual([[base]]);

      const second = run(mini, QUEUE);
      await until("the merge", () => mainOf(mini).length > 1);
      await second.kill();
      const third = run(mini, QUEUE);
      await third.sees("ready");
      // Ten more of its turns.
      await setTimeout(500);
      const [merge, ...rest] = mainOf(mini);
      const merged = merge![0]!;
      expect(merge!.slice(1)).toEqual([base, one]);
      expect(rest).toEqual([[base]]);

      project = await t.opens();
      const back = t.prompt();
      await back.see("landed as " + merged.slice(0, 7));
      // Ticket 4320: a ticket program finds this merge, and says why it is no evidence for a ticket that nobody worked on.
      back.type("from /packs/fabrika/tickets use file_ticket, verify_landing");
      back.type(line);
      await back.see("filed ticket 1");
      const evidence = "verify_landing --ticket 1 --criterion 1 --opening 1";
      const cannot = "failed to accept the merge as evidence: ";
      await back.starts(evidence, "wrong");
      back.type("@wrong verify --commit " + one);
      await back.see(cannot + "this commit is not a verified merge");
      await back.starts(evidence, "right");
      back.type("@right verify --commit " + merged);
      await back.see(cannot + "this merge is not from work on this ticket");
      const all = await back.close();
      expect(all.split("landed as ").length - 1, all).toBe(1);
      await project.stop();
      const place = await inProject(
        mini,
        QueueHosts.use((hosts) =>
          hosts.place(
            new ChangeRequest.ChangeRequestId({
              repository,
              number: ChangeRequest.ChangeNumber.make(1),
            }),
          ),
        ),
      );
      const { merged: from, change: ended } = Option.getOrThrow(place);
      expect(Option.getOrThrow(from)).toBe(one);
      expect(Schema.is(ChangeRequest.Merged)(ended) && ended.mergedAs).toBe(merged);
      expect(mainOf(mini)).toHaveLength(2);
      expect(await third.stop()).toEqual({ state: "stopped" });
      expect(await host.stop()).toEqual({ state: "stopped" });
    } finally {
      t.close();
      await discard(await containersOf(mini).catch(() => []));
    }
  },
  240_000,
);
