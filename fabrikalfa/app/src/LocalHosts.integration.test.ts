// AC2, T2 and the mismatches of ticket 4192 over real processes: the build host and the queue process each run on their own, over one bare
// Git repository and two SQLite files, and the project is this process, with only what `projectHosts` gives.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Build, BuildHost } from "@kalfa/ci";
import { Builds } from "@kalfa/ci/local";
import { ChangeRequest, CodeHost, HostAccount, Read, RepositoryPath, Write } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import { CommitId } from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import { BranchHosts, ChangeHosts, QueueHosts } from "@kalfa/os";
import {
  Context,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Schedule,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { ChildProcess } from "effect/process";

import { Place, projectHosts } from "./LocalHosts.ts";

const repository = RepositoryPath.RepositoryPath.make("local/try");
const main = Ref.BranchName.make("main");
const jobs = [Build.JobName.make("lint"), Build.JobName.make("tests")] as const;
const FILE = `
[ci.jobs]
lint = { counts = true }
tests = { counts = true }
[ci.local]
poll-interval = "20 millis"
[ci.local.commands]
lint = ["git", "--version"]
tests = ["git", "cat-file", "-e", "HEAD:good"]
[codehost.local]
poll-interval = "20 millis"
[codehost.rules.main]
qualified = [12]
needs = []
`;

/** A bare repository whose `main` holds one commit, and the project's file. */
const scene = Effect.gen(function* () {
  const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root + "/work", encoding: "utf8" }).trim();
  for (const path of ["/work", "/home/.kalfa"]) mkdirSync(root + path, { recursive: true });
  const write = (text: string) => writeFileSync(root + "/home/.kalfa/kalfa.toml", text);
  write(FILE);
  git("init", "--quiet", "--bare", "-b", "main", root + "/repo.git");
  git("init", "--quiet", "-b", "main");
  git("remote", "add", "origin", root + "/repo.git");
  /** Commits one file on a branch made from `main`, and pushes it. A red one takes away what the `tests` job looks for. */
  const push = (branch: string, file: string, red = false) => {
    if (branch !== "main") git("switch", "--quiet", "-c", branch, "main");
    if (red) git("rm", "--quiet", "good");
    writeFileSync(root + "/work/" + file, file + "\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "--quiet", "-m", file);
    git("push", "--quiet", "origin", branch);
    return CommitId.make(git("rev-parse", "HEAD"));
  };
  const base = push("main", "good");
  const place = Place.make({
    settings: root + "/home",
    git: root + "/repo.git",
    builds: root + "/builds.db",
    changes: root + "/changes.db",
    repository,
    account: new HostAccount.HostAccount({ id: HostAccount.AccountId.make(7), name: "bot" }),
  });
  const child = (mode: "builds" | "queue", kill = "never") =>
    ChildProcess.make(
      process.execPath,
      [
        import.meta.dirname + "/LocalHosts.process.test-support.ts",
        mode,
        Schema.encodeSync(Schema.fromJsonString(Place))(place),
        kill,
      ],
      { stdin: "ignore" },
    );
  const project = Layer.build(projectHosts(place));
  /** The project's hosts, once the two processes have put in place what it needs. */
  const ready = Effect.retry(
    project,
    Schedule.max([Schedule.spaced("50 millis"), Schedule.recurs(200)]),
  );
  const bare = (...args: string[]) => git("--git-dir", root + "/repo.git", ...args);
  return { base, push, place, child, project, ready, write, bare, git };
});

const until = <A, E, R>(what: string, read: Effect.Effect<A, E, R>, is: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (let left = 400; left > 0; left--) {
      const value = yield* read;
      if (is(value)) return value;
      yield* Effect.sleep("25 millis");
    }
    return yield* Effect.die(what + " never came");
  });
const law = <A, E>(
  body: Effect.Effect<A, E, Layer.Success<typeof NodeServices.layer> | Scope.Scope>,
) => body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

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
/** Opens a branch as a change and asks to queue it, as `changerequest` and `deliver` do. */
const queued = Effect.fnUntraced(function* (branch: string, commit: CommitId) {
  const change = yield* (yield* (yield* ChangeHosts).opener(repository)).write(
    Write.Write.open(
      repository,
      new ChangeRequest.OpenAsk({
        source: { repository, name: Ref.BranchName.make(branch) },
        target: main,
        title: branch,
        description: "",
        draft: false,
      }),
    ),
  );
  const hosts = yield* QueueHosts;
  const rule = Option.getOrThrow(yield* hosts.rule(repository, main));
  yield* (yield* hosts.writer(repository)).write(
    Write.Write.queue({
      request: "ask " + branch,
      change: change.id,
      expected: commit,
      terms: { rule, ci: [".github/**", ".kalfa/kalfa.toml"] },
    }),
  );
  return change.id;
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
        expect(words).toContain("The queue's lock file cannot be used.");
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
