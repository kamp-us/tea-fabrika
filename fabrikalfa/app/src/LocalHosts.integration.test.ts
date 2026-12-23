// AC2, T2 and the mismatches of ticket 4192 over real processes: the build host and the queue process each run on their own, over one bare
// Git repository and two SQLite files, and the project is this process, with only what `projectHosts` gives.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { Build, BuildHost, CI, Read as CiRead, Settings } from "@kalfa/ci";
import { Builds, history, layer as localBuilds } from "@kalfa/ci/local";
import { ChangeRequest, CodeHost, Read } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import type { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, ChangeHosts, QueueHosts } from "@kalfa/os";
import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Schema,
  Stream,
} from "effect";
import type { ChildProcessSpawner } from "effect/process";

import {
  FILE,
  jobs,
  law,
  olderGit,
  queued,
  repository,
  scene,
  until,
} from "./LocalHosts.test-support.ts";
import { buildOptions, type Place, queueProcess } from "./LocalHosts.ts";
import { select } from "./Verdict.ts";

/** The build host's file, opened by the law itself. */
const fileOf = ({ builds }: Place) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(builds, { timeout: 5_000 })),
    (db) => Effect.sync(() => db.close()),
  ).pipe(Effect.map(Sqlite.fromNodeSqlite));

/** Builds a commit and answers its checks once none is pending, through the project's own hosts. */
const checked = Effect.fnUntraced(function* (commit: CommitId, id: string) {
  const builds = yield* BuildHost.BuildHost;
  yield* builds.start(Build.buildFor(Build.RequestId.make(id)), commit, jobs);
  const { host } = yield* ChangeHosts;
  const { checks } = yield* until(
    "a check",
    host.get(Read.Read.checks(repository, commit)),
    (found) => found.checks.length === 2 && found.checks.every(({ state }) => state !== "Pending"),
  );
  return Object.fromEntries(checks.map(({ name, state }): [string, string] => [name, state]));
});

// Plants: save the merge after the move; no caller of the merge.
it.live.each(["before", "after"] as const)(
  "AC2: two entries wait with the project down, the queue process is killed just %s main moves, and the next one merges each once",
  (when) =>
    law(
      Effect.gen(function* () {
        const { base, push, child, ready, bare } = yield* scene;
        const commits = [push("work/one", "one"), push("work/two", "two")] as const;
        yield* child("builds");
        const first = yield* child("queue");
        const ids = yield* Effect.scoped(
          Effect.gen(function* () {
            const hosts = yield* ready;
            const all = { lint: "Passed", tests: "Passed" };
            for (const commit of commits)
              expect(yield* checked(commit, commit).pipe(Effect.provideContext(hosts))).toEqual(
                all,
              );
            yield* first.kill({ killSignal: "SIGKILL" });
            return [
              yield* queued("work/one", commits[0]).pipe(Effect.provideContext(hosts)),
              yield* queued("work/two", commits[1]).pipe(Effect.provideContext(hosts)),
            ];
          }),
        );
        expect(bare("rev-parse", "main")).toBe(base);

        const dying = yield* child("queue", when);
        yield* Effect.exit(dying.exitCode);
        const moved = bare("rev-parse", "main");
        expect(moved !== base, "main moved").toBe(when === "after");

        yield* child("queue");
        const hosts = yield* ready;
        const { place } = Context.get(hosts, QueueHosts);
        const landed = yield* until(
          "the merge",
          Effect.forEach(ids, (id) => place(id)),
          (found) =>
            found.every((each) => Option.exists(each, ({ merged }) => Option.isSome(merged))),
        );
        const places = landed.map(Option.getOrThrow);
        expect(places.map(({ merged }) => Option.getOrThrow(merged))).toEqual(commits);
        const history = bare("rev-list", "--first-parent", "--parents", "main").split("\n");
        expect(history).toHaveLength(3);
        const [second, only] = history.map((line) => line.split(" "));
        expect(second!.slice(1)).toEqual([only![0], commits[1]]);
        expect(only!.slice(1)).toEqual([base, commits[0]]);
        if (when === "after") expect(only![0]).toBe(moved);
        expect(
          places.map(({ change }) => Schema.is(ChangeRequest.Merged)(change) && change.mergedAs),
          "each change says the commit that main holds",
        ).toEqual([only![0], second![0]]);
      }),
    ),
);

// Ticket 4496. Plant: refuse a merge below Git 2.40.
it.live(
  "AC4496: with a Git that is 2.39.3, a change that waits with its checks passed merges into a main that moved, and a file one side renamed keeps the other side's edit",
  () =>
    law(
      Effect.gen(function* () {
        yield* olderGit("2.39.3");
        const { root, push, child, ready, bare, git } = yield* scene;
        const text = (last: string) =>
          Array.from({ length: 10 }, (_, i) => `line ${i}\n`).join("") + last + "\n";
        const commit = (branch: string) => {
          git("add", "--all");
          git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", "x");
          git("push", "--quiet", "origin", branch);
          return git("rev-parse", "HEAD");
        };
        writeFileSync(root + "/work/notes", text("old"));
        commit("main");
        const moving = push("work/move", "one");
        git("mv", "notes", "moved");
        const asked = commit("work/move") as typeof moving;
        git("switch", "--quiet", "main");
        writeFileSync(root + "/work/notes", text("new"));
        const target = commit("main");

        yield* child("builds");
        yield* child("queue");
        const hosts = yield* ready;
        expect(yield* checked(asked, "move").pipe(Effect.provideContext(hosts))).toEqual({
          lint: "Passed",
          tests: "Passed",
        });
        const id = yield* queued("work/move", asked).pipe(Effect.provideContext(hosts));
        const { place } = Context.get(hosts, QueueHosts);
        const landed = Option.getOrThrow(
          yield* until("the merge", place(id), (found) =>
            Option.exists(found, ({ merged }) => Option.isSome(merged)),
          ),
        );
        const [merge, ...parents] = bare("rev-list", "--parents", "-1", "main").split(" ");
        expect(parents, "one merge with both parents").toEqual([target, asked]);
        expect(bare("rev-list", "--count", `${target}..main`, `^${asked}`)).toBe("1");
        expect(bare("ls-tree", "--name-only", "main").split("\n")).toEqual([
          "good",
          "moved",
          "one",
        ]);
        expect(bare("show", "main:moved") + "\n").toBe(text("new"));
        expect(
          Schema.is(ChangeRequest.Merged)(landed.change) && landed.change.mergedAs,
          "the change says the commit that main holds",
        ).toBe(merge);
      }),
    ),
);

// Plants: a fixed account in place of the file's, for both processes and then for the project alone; a fixed name for the build host.
it.live(
  "R1: a change is opened, its merge commit written and a build canceled by the account that the project's file lists",
  () =>
    law(
      Effect.gen(function* () {
        const { base, push, child, ready, bare, place } = yield* scene;
        const commit = push("work/one", "one");
        const running = yield* child("builds");
        yield* child("queue");
        const hosts = yield* ready;
        yield* checked(commit, "one").pipe(Effect.provideContext(hosts));
        const id = yield* queued("work/one", commit).pipe(Effect.provideContext(hosts));
        const { host } = Context.get(hosts, ChangeHosts);
        const change = Option.getOrThrow(yield* host.get(Read.Read.changeRequest(id)));
        expect(change.author).toMatchObject({ account: { id: 9, name: "robot", kind: "bot" } });
        yield* until(
          "the merge",
          Effect.sync(() => bare("rev-parse", "main")),
          (head) => head !== base,
        );
        expect(bare("log", "-1", "--format=%an", "main")).toBe("robot");

        // With the build host down, the build cannot end before it is canceled.
        yield* running.kill();
        const builds = Context.get(hosts, BuildHost.BuildHost);
        const work = Build.buildFor(Build.RequestId.make("stopped"));
        yield* builds.start(work, commit, jobs);
        const { after } = yield* history({ database: yield* fileOf(place) });
        const state = Effect.map(
          after(0),
          (all) => all.findLast(({ request }) => request.build === work)?.state,
        );
        const waiting = yield* until("the build", state, Predicate.isNotUndefined);
        yield* builds.cancel(waiting!);
        yield* child("builds");
        const canceled = yield* until("the cancel", state, Predicate.isTagged("HostCanceled"));
        expect(canceled).toMatchObject({ account: "robot" });
      }),
    ),
);

// The run of ticket 4314. Plants: order by the start of a build; tell the build host of a check only as it starts.
it.live(
  "a check whose start fails while the build host's file is held never hides that a later check of the commit failed, over restarts of both processes",
  () =>
    law(
      Effect.gen(function* () {
        const { base, push, child, ready, bare, write, place } = yield* scene;
        // The first build passes, the second fails, and each later one passes.
        const flips = `n=$(cat ${place.builds}.runs 2>/dev/null || echo 0); echo $((n+1)) > ${place.builds}.runs; [ $n -ne 1 ]`;
        write(
          FILE.replace(
            '["git", "cat-file", "-e", "HEAD:good"]',
            JSON.stringify(["sh", "-c", flips]),
          ),
        );
        const commit = push("work/one", "one");
        const builds = yield* child("builds");
        const first = yield* child("queue");
        const hosts = yield* ready;
        const db = yield* Effect.acquireRelease(
          Effect.sync(() => new DatabaseSync(":memory:")),
          (opened) => Effect.sync(() => opened.close()),
        );
        // The project's connection to the build host's file, with a short wait for a held file in place of 5 seconds.
        const quick = yield* Effect.acquireRelease(
          Effect.sync(() => new DatabaseSync(place.builds, { timeout: 50 })),
          (opened) => Effect.sync(() => opened.close()),
        );
        const connection = Context.get(
          yield* Layer.build(
            localBuilds({ database: Sqlite.fromNodeSqlite(quick), poll: Duration.millis(20) }).pipe(
              Layer.provide(Layer.mock(Repository, {})),
            ),
          ),
          BuildHost.BuildHost,
        );
        const { holds } = Context.get(hosts, BuildHost.BuildHost);
        const klass = Build.PriorityClass.make("normal");
        const today = [
          { name: jobs[0], counts: true },
          { name: jobs[1], counts: true },
        ] as const;
        const context = yield* Layer.build(
          CI.layer(
            {
              classes: [klass],
              slots: Settings.SlotCount.make(2),
              jobs: today,
              conflicts: Settings.ConflictLimit.make(5),
            },
            Build.Repository.make("local/try"),
          ).pipe(
            Layer.provide([
              Sqlite.layer(Sqlite.fromNodeSqlite(db)),
              Layer.succeed(BuildHost.BuildHost, { ...connection, holds }),
            ]),
          ),
        );
        const ci = Context.get(context, CI.CI);
        const ask = (id: string) =>
          ci.request(new Build.BuildRequest({ commit, class: klass }), Build.RequestId.make(id));
        /** The newest build of the commit by `ci`, once every build on its record is over. */
        const newest = until(
          "the end of every build",
          ci.get(CiRead.Read.slots),
          ({ builds: all }) =>
            all.length > 0 && all.every(({ _tag }) => _tag === "Ended" || _tag === "Canceled"),
        ).pipe(
          Effect.map((slots) =>
            slots.build(Option.getOrThrow(select(slots, commit, today)).build).pipe(
              Option.map(({ build, _tag }) => ({ build, _tag })),
              Option.getOrThrow,
            ),
          ),
        );
        const buildOf = (id: string) => Build.buildFor(Build.RequestId.make(id));
        const { host } = Context.get(hosts, ChangeHosts);
        const states = host
          .get(Read.Read.checks(repository, commit))
          .pipe(
            Effect.map(({ checks }) =>
              Object.fromEntries(checks.map(({ name, state }): [string, string] => [name, state])),
            ),
          );

        yield* ask("old");
        yield* until("the first pass", states, ({ tests }) => tests === "Passed");
        yield* first.kill({ killSignal: "SIGKILL" });
        yield* queued("work/one", commit).pipe(Effect.provideContext(hosts));

        // The build host's own connection waits longer than this hold.
        const holder = new DatabaseSync(place.builds);
        holder.exec("BEGIN EXCLUSIVE");
        expect(Exit.isFailure(yield* Effect.exit(ask("a")))).toBe(true);
        holder.close();
        // A start that failed is tried again after a second, so the later check runs first.
        yield* ask("b");
        expect(yield* newest).toEqual({ build: buildOf("b"), _tag: "Failed" });
        yield* builds.kill({ killSignal: "SIGKILL" });
        yield* child("builds");

        yield* child("queue");
        yield* until(
          "the red check or a merge",
          states,
          ({ tests }) => tests === "Failed" || bare("rev-parse", "main") !== base,
        );
        yield* Effect.sleep("500 millis");
        expect(bare("rev-parse", "main")).toBe(base);

        // Asked again, the check is the newest, passes and frees the change.
        yield* ask("a");
        yield* until(
          "the merge",
          Effect.sync(() => bare("rev-parse", "main")),
          (head) => head !== base,
        );
        expect(yield* newest).toEqual({ build: buildOf("a"), _tag: "Passed" });
      }),
    ),
  60_000,
);

// Plant: give the project the local host's whole context.
it.live(
  "T2: what the project gets holds no way to write a check, set a rule, add a review or merge, whatever its type says",
  () =>
    law(
      Effect.gen(function* () {
        const { push, child, ready } = yield* scene;
        yield* child("builds");
        yield* child("queue");
        const hosts = yield* ready;
        const expected = [BuildHost.BuildHost, Builds, BranchHosts, ChangeHosts, QueueHosts];
        expect(
          [...hosts.mapUnsafe.keys()].filter((key) => key.startsWith("@kalfa/")).toSorted(),
        ).toEqual(expected.map(({ key }) => key).toSorted());
        for (const service of [
          CodeHost.PostCheckWriter,
          Local.RefRules,
          Local.Reviews,
          Local.Queue,
        ])
          expect(hosts.mapUnsafe.has(service.key)).toBe(false);
        const red = push("work/red", "red", true);
        expect(yield* checked(red, "red").pipe(Effect.provideContext(hosts))).toEqual({
          lint: "Passed",
          tests: "Failed",
        });
      }),
    ),
);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "");
it.live(
  "F2 scenario: a changed file stops whatever starts on it before the hosts behind it have",
  () =>
    law(
      Effect.gen(function* () {
        const { child, ready, project, write } = yield* scene;
        const builds = yield* child("builds");
        const queue = yield* child("queue");
        yield* Effect.scoped(ready);
        write(
          FILE.replace('"--version"]', '"version"]').replace(
            "qualified = [12]",
            "qualified = [13]",
          ),
        );
        const said = () =>
          Effect.map(Effect.scoped(Effect.exit(project)), (exit) =>
            messageOf(Option.getOrUndefined(Exit.findErrorOption(exit))),
          );
        expect(yield* said()).toContain("Restart the build host.");
        yield* queue.kill();
        const early = yield* child("queue");
        const words = yield* Stream.mkString(Stream.decodeText(early.stderr));
        expect(words).toContain("Restart the build host.");
        expect(yield* early.exitCode).toBe(3);

        yield* builds.kill();
        yield* child("builds");
        yield* until("the new commands", said(), (text) => !text.includes("build host"));
        expect(yield* said()).toContain("Restart the queue process.");
        yield* child("queue");
        yield* until("the new rule", said(), (text) => text === "");
      }),
    ),
);

// V2 of ticket 3842. Plant: read the file without the check on the jobs' names.
it.live(
  "V2 scenario: a CI job named review stops the build host, the queue process and the project, each with what to do",
  () =>
    law(
      Effect.gen(function* () {
        const { child, project, write } = yield* scene;
        write(FILE.replace("tests = {", "Review = {").replace('tests = ["git"', 'Review = ["git"'));
        const words =
          "A job cannot be named review. That name belongs to the reviewer's verdict. Rename the job under [ci.jobs] in .kalfa/kalfa.toml.";
        for (const mode of ["builds", "queue"] as const) {
          const started = yield* child(mode);
          // One that starts all the same says nothing and goes on.
          const said = yield* Stream.mkString(Stream.decodeText(started.stderr)).pipe(
            Effect.timeoutOption("20 seconds"),
          );
          expect(said, mode).toEqual(Option.some(words + "\n"));
          expect(yield* started.exitCode).toBe(3);
        }
        const exit = yield* Effect.scoped(Effect.exit(project));
        expect(messageOf(Option.getOrUndefined(Exit.findErrorOption(exit)))).toBe(words);
      }),
    ),
);

// Plant: take no lock.
it.live(
  "one queue process at a time: a second one stops and says so, and a killed one leaves nothing behind",
  () =>
    law(
      Effect.gen(function* () {
        const { base, child, ready, place } = yield* scene;
        yield* child("builds");
        const first = yield* child("queue");
        const hosts = yield* ready;
        const second = yield* child("queue");
        expect(yield* Stream.mkString(Stream.decodeText(second.stderr))).toContain(
          "Another queue process runs for this project.",
        );
        expect(yield* second.exitCode).toBe(3);
        expect(yield* first.isRunning).toBe(true);
        yield* first.kill({ killSignal: "SIGKILL" });
        const third = yield* child("queue");
        // It works, so it holds the queue.
        yield* checked(base, "third").pipe(Effect.provideContext(hosts));
        yield* third.kill({ killSignal: "SIGKILL" });

        writeFileSync(place.changes + ".queue", "no SQLite file".repeat(100));
        const fourth = yield* child("queue");
        const words = yield* Stream.mkString(Stream.decodeText(fourth.stderr));
        expect(words).toContain("The queue's lock file cannot be used: ");
        expect(yield* fourth.exitCode).toBe(3);
      }),
    ),
);

// Plants: open either file outside the retry.
it.live(
  "a file that another process holds while the queue process starts is said once and waited for",
  () =>
    law(
      Effect.gen(function* () {
        const { base, child, ready, place } = yield* scene;
        const hold = (path: string) => {
          const db = new DatabaseSync(path);
          db.exec("BEGIN EXCLUSIVE");
          return () => db.close();
        };
        const builds = yield* child("builds");
        const first = yield* child("queue");
        const hosts = yield* ready;
        yield* first.kill();
        yield* builds.kill();
        const freeChanges = hold(place.changes);
        const freeBuilds = hold(place.builds);
        const queue = yield* child("queue");
        let said = "";
        yield* Stream.runForEach(Stream.decodeText(queue.stdout), (text) =>
          Effect.sync(() => void (said += text)),
        ).pipe(Effect.forkScoped);
        const tries = Effect.sync(() => said.split("will try again").length - 1);
        yield* until("the first trouble", tries, (count) => count === 1);
        freeBuilds();
        yield* until("the second trouble", tries, (count) => count === 2);
        freeChanges();
        yield* child("builds");
        yield* checked(base, "late").pipe(Effect.provideContext(hosts));
        expect(yield* tries).toBe(2);
      }),
    ),
);

// Plant: read the project's file before the lock.
it.live(
  "R4: a queue process that waits for a killed one starts by itself, by the project's file as it is then",
  () =>
    law(
      Effect.gen(function* () {
        const { child, ready, project, write } = yield* scene;
        yield* child("builds");
        const first = yield* child("queue");
        yield* Effect.scoped(ready);
        const second = yield* child("queue");
        // Enough for the second to start and reach the lock, and less than the 5 seconds it waits there.
        yield* Effect.sleep("2 seconds");
        write(FILE.replace("qualified = [12]", "qualified = [13]"));
        const exit = yield* Effect.scoped(Effect.exit(project));
        expect(messageOf(Option.getOrUndefined(Exit.findErrorOption(exit)))).toContain(
          "Restart the queue process.",
        );
        yield* first.kill({ killSignal: "SIGKILL" });
        // The project opens once the rule is the one of the new file.
        yield* Effect.scoped(ready);
        expect(yield* second.isRunning).toBe(true);
      }),
    ),
);

const TABLES = {
  "ci.jobs": "[ci.jobs]",
  "ci.local.commands": "[ci.local.commands]",
  "codehost.rules": "[codehost.rules.main]",
  "codehost.accounts": "[codehost.accounts]",
} as const;
const KEYS = Object.keys(TABLES) as (keyof typeof TABLES)[];
// Plant: one general refusal.
it.live(
  "R2: a file that lacks any of the four tables stops each of the three processes, which names one that is missing",
  () =>
    law(
      Effect.gen(function* () {
        const { place, project, write } = yield* scene;
        const opens = {
          "build host": Effect.asVoid(buildOptions(place)),
          "queue process": Effect.asVoid(Effect.scoped(queueProcess(place))),
          project: Effect.asVoid(Effect.scoped(project)),
        };
        const tables = FILE.split(/^(?=\[)/mu);
        for (let left = 1; left < 2 ** KEYS.length; left++) {
          const lacks = KEYS.filter((_key, at) => (left >> at) % 2 === 1);
          write(
            tables.filter((table) => !lacks.some((key) => table.startsWith(TABLES[key]))).join(""),
          );
          for (const [name, opening] of Object.entries(opens)) {
            const exit = yield* Effect.exit(opening);
            const said = messageOf(Option.getOrUndefined(Exit.findErrorOption(exit)));
            const named = KEYS.filter((key) => said.startsWith(key + " is required"));
            expect(named, `${name} without ${lacks.join(", ")}: ${said}`).toHaveLength(1);
            expect(lacks, name).toContain(named[0]);
          }
        }
      }),
    ),
);

const ANOTHER = "Another build host runs for this project. Stop it before you start this one.\n";

/** The project's file with jobs that each write a word, their name and their commit to `log`, so a law sees which commands ran. */
const saying = (word: string, log: string, then = "") => {
  const run = (job: string) => () =>
    JSON.stringify(["sh", "-c", `echo ${word} ${job} $(git rev-parse HEAD) >> ${log}${then}`]);
  return FILE.replace('["git", "--version"]', run("lint")).replace(
    '["git", "cat-file", "-e", "HEAD:good"]',
    run("tests"),
  );
};
const ran = (log: string) =>
  existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").toSorted() : [];
/** What `saying` writes when each of these commits is built once. */
const once = (word: string, commits: ReadonlyArray<CommitId>) =>
  commits.flatMap((commit) => [`${word} lint ${commit}`, `${word} tests ${commit}`]).toSorted();

/** Asks a build host for builds over its file alone, with no queue process and no project. */
const asking = Effect.fnUntraced(function* (place: Place) {
  const database = yield* fileOf(place);
  const context = yield* Layer.build(
    localBuilds({ database, poll: Duration.millis(20) }).pipe(
      Layer.provide(Layer.mock(Repository, {})),
    ),
  );
  const { after, commands } = yield* history({ database });
  const buildOf = (commit: CommitId) => Build.buildFor(Build.RequestId.make(commit));
  const ask = (commit: CommitId) =>
    Context.get(context, BuildHost.BuildHost).start(buildOf(commit), commit, jobs);
  /** The newest state that the host told of a commit's build. */
  const state = (commit: CommitId) =>
    Effect.map(after(0), (all) => all.findLast(({ request }) => request.commit === commit)?.state);
  const ended = (commit: CommitId) =>
    until("the end of a build", state(commit), Predicate.isTagged("HostEnded"));
  /** The word of the commands the host saved at its start. */
  const saved = Effect.map(commands, (all) =>
    Option.getOrUndefined(all)?.get(jobs[0])?.[2]?.split(" ").at(1),
  );
  const saves = (word: string) => until("the commands", saved, (found) => found === word);
  return { ask, state, ended, saved, saves };
});

/** What a process said as it stopped by itself, or nothing when it still runs after 20 seconds. */
const stopped = Effect.fnUntraced(
  function* (child: ChildProcessSpawner.ChildProcessHandle) {
    const words = yield* Stream.mkString(Stream.decodeText(child.stderr));
    return { words, code: Number(yield* child.exitCode) };
  },
  Effect.timeoutOption("20 seconds"),
  Effect.map(Option.getOrUndefined),
);

// Plants: take no lock; take it once the host serves.
it.live(
  "one build host at a time for a project: a second one stops and says so, and each build runs once with the commands of the first",
  () =>
    law(
      Effect.gen(function* () {
        const { root, push, child, place, write } = yield* scene;
        const log = root + "/ran";
        write(saying("first", log));
        const builds = yield* asking(place);
        const first = yield* child("builds");
        yield* builds.saves("first");
        write(saying("second", log));
        const second = yield* Effect.forkScoped(stopped(yield* child("builds")));
        const commits: CommitId[] = [];
        while (second.pollUnsafe() === undefined) {
          const commit = push("work/" + commits.length, "file" + commits.length);
          commits.push(commit);
          yield* builds.ask(commit);
          yield* Effect.sleep("500 millis");
        }
        expect(yield* Fiber.join(second)).toEqual({ words: ANOTHER, code: 3 });
        expect(yield* builds.saved).toBe("first");
        yield* Effect.forEach(commits, builds.ended);
        expect(ran(log)).toEqual(once("first", commits));
        expect(yield* first.isRunning).toBe(true);

        yield* first.kill();
        yield* child("builds");
        yield* builds.saves("second");
        const last = push("work/last", "last");
        yield* builds.ask(last);
        yield* builds.ended(last);
        expect(ran(log)).toEqual([...once("first", commits), ...once("second", [last])]);
      }),
    ),
);

// Plant: a lock that is a file made at the start and removed at the end.
it.live(
  "one build host at a time for a project: one killed during a job lets the next start while that job still runs, and the cut build is not run again",
  () =>
    law(
      Effect.gen(function* () {
        const { root, push, child, place, write } = yield* scene;
        const [log, long, pid] = [root + "/ran", root + "/long", root + "/pid"];
        // While the file `long` is there, a job writes its process number and goes on for longer than this law.
        write(
          saying("only", log, `; if [ -e ${long} ]; then echo $$ > ${pid}; exec sleep 300; fi`),
        );
        writeFileSync(long, "");
        const [cut, next] = [push("work/cut", "cut"), push("work/next", "next")];
        const builds = yield* asking(place);
        const first = yield* child("builds");
        yield* builds.ask(cut);
        const job = yield* Effect.acquireRelease(
          until(
            "the long job",
            Effect.sync(() => (existsSync(pid) ? Number(readFileSync(pid, "utf8")) : 0)),
            (found) => found > 0,
          ),
          (found) => Effect.sync(() => process.kill(found, "SIGKILL")),
        );
        rmSync(long);
        yield* first.kill({ killSignal: "SIGKILL" });

        const second = yield* child("builds");
        yield* builds.ask(next);
        yield* builds.ended(next);
        // Signal 0 only asks whether the process is there, and throws when it is not.
        expect(process.kill(job, 0)).toBe(true);
        expect(yield* second.isRunning).toBe(true);
        expect(ran(log)).toEqual([`only lint ${cut}`, ...once("only", [next])].toSorted());
        expect((yield* builds.state(cut))?._tag).toBe("HostRunning");
      }),
    ),
);

// Plants: do not wait; read the project's file before the lock.
it.live(
  "one build host at a time for a project: one that waits for a killed one starts by itself, by the project's file as it is then",
  () =>
    law(
      Effect.gen(function* () {
        const { root, base, child, place, write } = yield* scene;
        const log = root + "/ran";
        write(saying("first", log));
        const builds = yield* asking(place);
        const first = yield* child("builds");
        yield* builds.saves("first");
        const second = yield* child("builds");
        // Enough for the second to start and reach the lock, and less than the 5 seconds it waits there.
        yield* Effect.sleep("2 seconds");
        write(saying("second", log));
        yield* first.kill({ killSignal: "SIGKILL" });
        yield* builds.saves("second");
        yield* builds.ask(base);
        yield* builds.ended(base);
        expect(ran(log)).toEqual(once("second", [base]));
        expect(yield* second.isRunning).toBe(true);
      }),
    ),
);

// Plants: open the build host's file before the lock; let go of the lock once it was taken.
it.live.each(["before", "after"] as const)(
  "one build host at a time for a project: one that waits for its file, held %s it started, keeps a second one out",
  (when) =>
    law(
      Effect.gen(function* () {
        const { root, base, child, place, write } = yield* scene;
        const log = root + "/ran";
        write(saying("only", log));
        const builds = yield* asking(place);
        const hold = () => {
          const db = new DatabaseSync(place.builds);
          db.exec("BEGIN EXCLUSIVE");
          return () => db.close();
        };
        const early = when === "before" ? hold() : undefined;
        const first = yield* child("builds");
        let said = "";
        yield* Stream.runForEach(Stream.decodeText(first.stdout), (text) =>
          Effect.sync(() => void (said += text)),
        ).pipe(Effect.forkScoped);
        if (!early) yield* builds.saves("only");
        const free = early ?? hold();
        yield* until(
          "the wait",
          Effect.sync(() => said),
          (text) => text.includes("The build host waits: another process holds its file"),
          20,
        );
        expect(yield* stopped(yield* child("builds"))).toEqual({ words: ANOTHER, code: 3 });
        free();
        yield* builds.ask(base);
        yield* builds.ended(base);
        expect(ran(log)).toEqual(once("only", [base]));
        expect(yield* first.isRunning).toBe(true);
      }),
    ),
);

// Plant: one lock for the whole folder.
it.live(
  "one build host at a time for a project: two projects with their files in one folder each run their own",
  () =>
    law(
      Effect.gen(function* () {
        const { root, base, child, place, write, beside } = yield* scene;
        const log = root + "/ran";
        write(saying("one", log));
        const other = beside(saying("two", log));
        const hosts = [yield* child("builds"), yield* child("builds", "never", other)];
        for (const at of [place, other]) {
          const builds = yield* asking(at);
          yield* builds.ask(base);
          yield* builds.ended(base);
        }
        for (const host of hosts) expect(yield* host.isRunning).toBe(true);
        expect(ran(log)).toEqual([...once("one", [base]), ...once("two", [base])]);
      }),
    ),
);

const LOCKS = [
  { mode: "builds", ending: ".host", owner: "build host", all: "build host" },
  { mode: "queue", ending: ".queue", owner: "queue", all: "queue process" },
] as const;
const FAULTS = ["is no SQLite file", "this account may not write"] as const;
// Plants: say the line for a second process for every fault; do not ask whether the file may be written.
it.live.each(LOCKS.flatMap((lock) => FAULTS.map((fault) => ({ ...lock, fault }))))(
  "a lock file of the $all that $fault stops it and says what to do",
  ({ mode, ending, owner, all, fault }) =>
    law(
      Effect.gen(function* () {
        const { child, place, readOnly } = yield* scene;
        const path = (mode === "builds" ? place.builds : place.changes) + ending;
        let start: typeof child | ReturnType<typeof readOnly> = child;
        if (fault === "this account may not write") start = readOnly(path);
        else writeFileSync(path, "no SQLite file".repeat(100));
        expect(yield* stopped(yield* start(mode))).toEqual({
          words: `The ${owner}'s lock file cannot be used: ${path}. Stop every ${all}, check that this account may write it, then delete it.\n`,
          code: 3,
        });
      }),
    ),
);

// Plant: do not ask whether a file may be written.
it.live.each(["builds", "changes"] as const)(
  "a queue process whose account may not write the file of the %s stops and names it",
  (file) =>
    law(
      Effect.gen(function* () {
        const { place, readOnly } = yield* scene;
        const path = place[file];
        expect(yield* stopped(yield* readOnly(path)("queue"))).toEqual({
          words: `This file of the project cannot be used: ${path}. Check that this account may write it and that nothing else was saved in its place. Then run this again.\n`,
          code: 3,
        });
      }),
    ),
);
