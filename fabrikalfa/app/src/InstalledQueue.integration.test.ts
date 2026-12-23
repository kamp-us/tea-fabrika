// Ticket 4307, part 1: the queue process as an installed person runs it, by this project's own kalfa, built and copied away. The installed
// project does not get the local hosts yet, so where a law needs the project, it is `projectHosts` over the same files, in this process.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout } from "node:timers/promises";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Build, BuildHost } from "@kalfa/ci";
import { ChangeRequest, RepositoryPath } from "@kalfa/codehost";
import { able, build as imageOf, tool } from "@kalfa/container/test/image";
import { CommitId } from "@kalfa/git/CommitId";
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
} from "./InstalledKalfa.test-support.ts";
import { queued } from "./LocalHosts.test-support.ts";
import { placeOf, projectHosts } from "./LocalHosts.ts";

const image = await imageOf("kalfa-app-4207-installed-test:1");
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

const repository = RepositoryPath.RepositoryPath.make("sample/one");
const folder = (home: string) => join(home, ".kalfa-mini");
const git = (home: string) => join(folder(home), ".kalfa", "repository.git");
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

// Plants: say `ready` before the wait; leave the command out of the line; log the commit apart from the words; name `changes.db` elsewhere for
// the project; make the queue process a part of the project.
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

// Plants: take no lock; keep the lock after a kill; hold the project's own lock.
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

const without = (header: string) =>
  FILE.split(/^(?=\[)/mu)
    .filter((table) => !table.startsWith(header))
    .join("");
// Plants: one general refusal; tell a person to fix the file for a build host that runs an older one.
it("R2 a queue process says which table its file lacks, or that the build host runs an older file, and what to do", async () => {
  const home = await hosted("lacks-queue");
  const fix = `Fix the file and run: ${CONFIGURE}`;
  for (const [key, header] of [
    ["ci.jobs", "[ci.jobs]"],
    ["ci.local.commands", "[ci.local.commands]"],
    ["codehost.rules", "[codehost.rules.main]"],
    ["codehost.accounts", "[codehost.accounts]"],
  ] as const) {
    await configure(home, without(header));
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
    "The build host does not run the commands in .kalfa/kalfa.toml: lint differs. Restart the build host.",
  );
}, 120_000);

// Plants: leave the opening of a file outside the refusals; try a file that is no database again and again; name the other file.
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

// Plants: let the error through as it is; say one line for both faults.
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
// Plants: remove a row of the file; ask for a second setting that the file lacks.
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
// Plants: run the queue process as a part of the project; say `ready` and copy no result; keep the merge from the next process.
it.runIf(able)(
  "R7 with the project down, a change whose build passed in a container is merged once, by queue processes that are killed on the way",
  async () => {
    const home = await computer(
      "merges",
      settings({ ...quick, image, commands: 'lint = ["/usr/bin/test", "-e", "one"]' }),
    );
    const work = join(temp, "merges-clone");
    const by = (...args: string[]) =>
      execFileSync("git", ["-C", work, ...args], { encoding: "utf8" }).trim();
    execFileSync("git", ["init", "--quiet", "-b", "main", work]);
    const commit = async (name: string) => {
      await writeFile(join(work, name), name + "\n");
      by("add", ".");
      by("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", name);
      return CommitId.make(by("rev-parse", "HEAD"));
    };
    const base = await commit("base");
    by("push", "--quiet", "--no-verify", git(home), "main");
    by("switch", "--quiet", "-c", "work/one");
    const one = await commit("one");
    by("push", "--quiet", "--no-verify", git(home), "work/one");
    const main = () =>
      execFileSync("git", ["-C", git(home), "rev-list", "--first-parent", "--parents", "main"], {
        encoding: "utf8",
      })
        .trim()
        .split("\n")
        .map((line) => line.split(" "));
    const path = await programs("queue-container", { container: `exec ${tool} "$@"` });
    try {
      const host = run(home, BUILDS, path);
      await host.sees("ready");
      const first = run(home, QUEUE);
      await first.sees("ready");
      await inProject(
        home,
        Effect.gen(function* () {
          const builds = yield* BuildHost.BuildHost;
          const build = Build.buildFor(Build.RequestId.make("one"));
          yield* builds.start(build, one, [Build.JobName.make("lint")]);
        }),
      );
      // The project is down from here on, but for the ask.
      await until("the check", () => checksOf(home, one).join() === "Passed", 90).catch((cause) => {
        throw new Error(JSON.stringify([host.said, first.said]), { cause });
      });
      await first.kill();
      const change = await inProject(home, queued("work/one", one, repository));
      expect(main()).toEqual([[base]]);

      const second = run(home, QUEUE);
      await until("the merge", () => main().length > 1);
      await second.kill();
      const third = run(home, QUEUE);
      await third.sees("ready");
      // Ten more of its turns.
      await setTimeout(500);
      const [merge, ...rest] = main();
      expect(merge!.slice(1)).toEqual([base, one]);
      expect(rest).toEqual([[base]]);
      const place = await inProject(
        home,
        QueueHosts.use((hosts) => hosts.place(change)),
      );
      const { merged, change: ended } = Option.getOrThrow(place);
      expect(Option.getOrThrow(merged)).toBe(one);
      expect(Schema.is(ChangeRequest.Merged)(ended) && ended.mergedAs).toBe(merge![0]);
      expect(await third.stop()).toEqual({ state: "stopped" });
      expect(await host.stop()).toEqual({ state: "stopped" });
    } finally {
      await discard(await containersOf(home).catch(() => []));
    }
  },
  180_000,
);
