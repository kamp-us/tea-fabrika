// S5 and S7 of a session home, with the app's judge of what is not published. The first law asks real Git, on worktrees that
// an agent left in many states. The second has one job in a real container, from its files to the end of its home: without
// `KALFA_CONTAINER_TOOL` that is a stand-in over Docker, so a pass there says nothing about Apple's command.
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { type Origin, type SessionHome, type Sessions } from "@kalfa/agents/mac";
import { bash, side } from "@kalfa/agents/test/home";
import { make, Refused, Spec } from "@kalfa/container";
import { able, build, tool } from "@kalfa/container/test/image";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import * as Settings from "@kalfa/git/Settings";
import { TreeId } from "@kalfa/git/Tree";
import * as Worktree from "@kalfa/git/Worktree";
import { AgentId, HumanId } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Context, Duration, Effect, Layer, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { judging, type Published } from "./Homes.ts";
import { fitting, orUnfit } from "./WorktreeGit.test-support.ts";

const exec = promisify(execFile);
const image = await build("kalfa-app-homes-test:1");
const limit = { bytes: 64 * 1024 * 1024, time: Duration.seconds(60), commits: 5 };

const folder = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-app-homes-"))),
  (dir) => Effect.promise(() => rm(dir, { recursive: true })),
);
/** Runs a script the way an agent would, with a name for its commits. It must end well. */
const shell = (cwd: string, script: string) =>
  Effect.promise(async () => {
    const { stdout } = await exec("bash", ["-ec", script], {
      cwd,
      env: {
        PATH: process.env["PATH"],
        HOME: "/nonexistent",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Ada",
        GIT_AUTHOR_EMAIL: "ada@example.test",
        GIT_COMMITTER_NAME: "Ada",
        GIT_COMMITTER_EMAIL: "ada@example.test",
      },
    });
    return stdout.trim();
  });
/** Runs a program on this computer, with the failure of a container that cannot. */
const local = Effect.map(
  ChildProcessSpawner.ChildProcessSpawner,
  (spawner): SessionHome["read"] =>
    ([program, ...args], _limit, stdin) =>
      Effect.gen(function* () {
        const child = yield* spawner.spawn(
          ChildProcess.make(program, args, { stdin: stdin ?? "ignore" }),
        );
        const [printed, code] = yield* Effect.all(
          [Stream.mkUint8Array(child.stdout), child.exitCode],
          { concurrency: 2 },
        );
        if (code !== 0) return yield* new Refused({ reason: "failed", detail: "exit " + code });
        return printed;
      }).pipe(Effect.scoped, Effect.catchTag("PlatformError", Effect.die)),
);
/** The project's own repository, with the commit that jobs start from, and that commit as `open` takes it. */
const project = Effect.gen(function* () {
  const root = yield* folder;
  yield* shell(
    root,
    `git init -q -b main made; cd made; echo one >a.txt; echo '*.log' >.gitignore; git add -A; git commit -qm base; git clone -q --bare . ../store`,
  );
  const path = join(root, "store");
  const parent = CommitId.make(yield* shell(path, "git rev-parse main"));
  const settings = Schema.decodeUnknownSync(Settings.Settings)({
    limits: {
      commits: 1000,
      refs: 1000,
      bytes: 1_000_000,
      files: 1000,
      diff: 10_000_000,
      blob: 10_000_000,
      time: "10 seconds",
      remote: "1 minute",
      kill: "5 seconds",
      stale: "1 day",
    },
    committer: { name: "Bot", email: "bot@example.test" },
  });
  const repository = Context.get(yield* Layer.build(Git.layer({ path, settings })), Repository);
  const seed = yield* Worktree.seed(yield* local, { store: path, commit: parent, limit });
  const fill = (home: Pick<SessionHome, "folder" | "read">) =>
    Worktree.open(home.read, { folder: home.folder, commit: parent, seed, limit });
  return { path, parent, repository, fill };
});

const origin: Origin = {
  start: Process.Id.make("6f1d8a52-9f0c-4e1b-8a53-1c1f7f2f9a01"),
  caller: "asker",
  work: {
    agent: AgentId.make("helper"),
    starter: HumanId.make("starter"),
    room: "room",
    role: "builder",
    job: "job",
  },
};
const commit = (n: string, file = "a.txt") => `echo ${n} >${file}; git add -A; git commit -qm ${n}`;
type Why = Effect.Success<ReturnType<Sessions["unpublished"]>>;
/** What an agent did, which of its trees the project published, by their commits, and why its home stays, if it does. */
const states: ReadonlyArray<
  readonly [label: string, script: string, published: readonly string[], why: Why]
> = [
  ["nothing done", ":", [], undefined],
  ["all published", `${commit("two")}; ${commit("three")}`, ["HEAD"], undefined],
  ["packed", `${commit("two")}; git pack-refs --all; git gc -q`, ["HEAD"], undefined],
  ["taken back to the start", `${commit("two")}; ${commit("one")}`, [], undefined],
  ["an undo after a publish", `${commit("two")}; ${commit("one")}`, ["HEAD~1"], "commits"],
  ["a published undo", `${commit("two")}; ${commit("one")}`, ["HEAD~1", "HEAD"], undefined],
  ["an ignored file", `${commit("two")}; echo x >a.log`, ["HEAD"], undefined],
  ["never published", commit("two"), [], "commits"],
  ["one commit more", `${commit("two")}; ${commit("three")}`, ["HEAD~1"], "commits"],
  ["changed", `${commit("two")}; echo x >a.txt`, ["HEAD"], "changes"],
  [
    "back to the start in the files alone",
    `${commit("two")}; echo one >a.txt`,
    ["HEAD"],
    "changes",
  ],
  [
    "staged and put back",
    `${commit("two")}; echo x >a.txt; git add a.txt; echo two >a.txt`,
    ["HEAD"],
    "changes",
  ],
  ["untracked", `${commit("two")}; echo x >new.txt`, ["HEAD"], "changes"],
  ["a branch", `${commit("two")}; git branch other`, ["HEAD"], "branches"],
  ["a tag", `${commit("two")}; git tag one`, ["HEAD"], "branches"],
  ["a stash", `${commit("two")}; echo x >a.txt; git stash -q`, ["HEAD"], "branches"],
  [
    "a second worktree",
    `${commit("two")}; git worktree add -q --detach ../more`,
    ["HEAD"],
    "branches",
  ],
  [
    "a merge left open",
    `${commit("two")}; git checkout -qb other; ${commit("x", "b.txt")}; git checkout -q work; git merge -q --no-ff --no-commit other; git branch -qD other`,
    ["HEAD"],
    "changes",
  ],
  ["on another branch", `${commit("two")}; git checkout -qb other`, ["HEAD"], "unread"],
  ["on no branch", `${commit("two")}; git checkout -q --detach`, ["HEAD"], "unread"],
  ["no repository", "rm -rf .git", [], "unread"],
  [
    "more commits than the limit",
    Array.from({ length: limit.commits + 1 }, (_, i) => commit("n" + i)).join("; "),
    ["HEAD"],
    "unread",
  ],
];

it.live(
  "session home S7 the judge finds what is not published, and lets go of the rest",
  () =>
    Effect.gen(function* () {
      const { path, parent, repository, fill } = yield* project;
      const read = (yield* fitting)(yield* local);
      const services = Layer.merge(Layer.succeed(Repository, repository), NodeServices.layer);
      const judge = (published: Effect.Effect<Published, "cannot say">) =>
        judging({ published: () => published, limit }).pipe(Effect.provide(services));
      /** One worktree of its own, and what the project says of it. */
      const world = (script: string) =>
        Effect.gen(function* () {
          const root = yield* folder;
          const home = { folder: join(root, "tree"), scratch: join(root, "scratch"), read };
          yield* shell(root, "umask 077; mkdir -p tree/.git/objects scratch");
          yield* fill(home);
          yield* shell(home.folder, script);
          return home;
        });
      const base = yield* shell(path, "git rev-parse 'main^{tree}'");
      yield* Effect.forEach(
        states,
        ([label, script, commits, why]) =>
          Effect.gen(function* () {
            const home = yield* world(script);
            const trees = yield* Effect.forEach(commits, (name) =>
              Effect.map(shell(home.folder, `git rev-parse '${name}^{tree}'`), (tree) =>
                TreeId.make(tree),
              ),
            );
            const unpublished = yield* judge(Effect.succeed({ _tag: "files", parent, trees }));
            expect(yield* unpublished(origin, home), label).toBe(why);
            expect(yield* shell(home.scratch, "ls -A"), label).toBe("");
          }).pipe(Effect.scoped),
        { concurrency: 3, discard: true },
      );
      // The session stands on tree 1 and the job's last is tree 2: the commit of either is not in the other's repository.
      const [one, two] = yield* Effect.forEach([commit("two"), commit("other")], (script) =>
        Effect.gen(function* () {
          const home = yield* world(script);
          return {
            home,
            tree: TreeId.make(yield* shell(home.folder, "git rev-parse 'HEAD^{tree}'")),
          };
        }),
      );
      const trees = [one!.tree, two!.tree, TreeId.make(base)];
      for (const { home } of [one!, two!]) {
        const unpublished = yield* judge(Effect.succeed({ _tag: "files", parent, trees }));
        expect(yield* unpublished(origin, home)).toBeUndefined();
      }
      // Another session of the job made what is published. This one made no commit.
      const idle = yield* judge(Effect.succeed({ _tag: "files", parent, trees: [one!.tree] }));
      expect(yield* idle(origin, yield* world(":"))).toBeUndefined();
      // What the project says of the job comes first, and nothing is read where it says no.
      const nobody = { ...one!.home, read: () => Effect.die("nobody reads") };
      const nothing = yield* judge(Effect.succeed({ _tag: "nothing" }));
      expect(yield* nothing(origin, nobody)).toBeUndefined();
      const silent = yield* judge(Effect.fail("cannot say"));
      expect(yield* silent(origin, nobody)).toBe("unread");
      // The refusal of a container is its own answer.
      const refusal = new Refused({ reason: "failed", detail: "private-detail" });
      const cut = yield* judge(Effect.succeed({ _tag: "files", parent, trees }));
      expect(
        yield* Effect.flip(cut(origin, { ...one!.home, read: () => Effect.fail(refusal) })),
      ).toBe(refusal);
      // A parent that this side does not have.
      const lacking = yield* judge(
        Effect.succeed({ _tag: "files", parent: CommitId.make("1".repeat(40)), trees }),
      );
      expect(yield* lacking(origin, one!.home)).toBe("unread");
    }).pipe(Effect.scoped, orUnfit, Effect.provide(NodeServices.layer)),
  120_000,
);

it.live.runIf(able)(
  "session home S5 S7 commits come out whole with the session open and closed, no program of the session's Git runs for that, and the home goes once they are published",
  () =>
    Effect.gen(function* () {
      const { parent, repository, fill } = yield* project;
      const services = Layer.merge(Layer.succeed(Repository, repository), NodeServices.layer);
      const dir = yield* folder;
      const trees: TreeId[] = [];
      const given = {
        image,
        tool,
        fill: (_: Origin, home: SessionHome) =>
          Effect.andThen(bash(home, "umask 077; mkdir -p .git/objects"), fill(home)),
        unpublished: yield* judging({
          published: () => Effect.sync(() => ({ _tag: "files" as const, parent, trees })),
          limit,
        }).pipe(Effect.provide(services)),
      };
      const session = { role: "builder", job: "whole" };
      const { name, digest } = yield* Effect.scoped(
        Effect.map(side(dir, given), ({ homeName }) => homeName(session)),
      );
      const containers = yield* make({ tool });
      yield* Effect.addFinalizer(() =>
        Effect.orDie(
          containers.remove(
            Spec.make({ name, image, labels: { "kalfa.session": digest, "kalfa.project": "p1" } }),
          ),
        ),
      );
      const out = <E>(home: SessionHome<E>) =>
        Effect.gen(function* () {
          const bundle = yield* Worktree.take(home.read, { ...home, parent, limit });
          return yield* Worktree.check({ bundle, parent, limit });
        }).pipe(Effect.provide(services));
      const git = "git -c user.name=agent -c user.email=agent@example.invalid";
      // A program of the agent's own, which Git's settings, hooks and filters name. It leaves a mark wherever it runs.
      const mark = join(dir, "ran");
      const own = `printf '%s\\n' '#!/bin/bash' 'echo ran >>/session/ran' 'mkdir -p "${dir}" && echo ran >>"${mark}"' /bin/cat >/session/own
        chmod +x /session/own; mkdir -p .git/info
        for hook in pre-commit post-commit reference-transaction post-index-change pre-auto-gc; do cp /session/own .git/hooks/$hook; done
        echo '* filter=own diff=own' >.git/info/attributes
        for key in core.fsmonitor core.pager filter.own.clean filter.own.smudge diff.own.command diff.own.textconv; do git config $key /session/own; done`;
      /** Whether it ran in the container since the last ask. */
      const ran = <E>(home: SessionHome<E>) =>
        bash(home, "[ -e /session/ran ] && echo yes; rm -f /session/ran");
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const now = yield* side(dir, given);
          const work = `run cd ${now.homeName(session).folder}; mkdir -p .git/hooks; ${own}; for n in two three; do echo $n >a.txt; ${git} commit -qam $n; done`;
          expect(yield* now.prompt(session, work)).toBe("ended");
          const home = yield* now.home(session);
          expect(yield* ran(home)).toBe("yes\n");
          const taken = yield* out(home);
          expect(yield* ran(home)).toBe("");
          const ids = yield* bash(home, "git rev-parse HEAD~1 HEAD");
          expect(taken.commits.map(({ id }) => id + "\n").join("")).toBe(ids);
          yield* ran(home);
          return taken;
        }),
      );
      expect(first.commits.map(({ message }) => message.trim())).toEqual(["two", "three"]);
      const { tree } = first.commits[1]!;
      expect(first).toMatchObject({ index: tree, files: tree });
      // The project's repository has the very commit.
      const { id } = first.commits[1]!;
      expect(yield* repository.readCommit(id)).toMatchObject({ id, tree });
      const now = yield* side(dir, given);
      expect(yield* out(yield* now.home(session))).toEqual(first);
      const origin = now.originOf(session);
      expect(yield* now.host.finish(origin)).toEqual({ _tag: "kept", why: "commits" });
      expect(yield* now.host.kept).toEqual([origin]);
      expect(yield* ran(yield* now.home(session))).toBe("");
      expect(yield* Effect.promise(() => readdir(dir))).not.toContain("ran");
      trees.push(tree);
      expect(yield* now.host.finish(origin)).toEqual({ _tag: "removed" });
      expect(yield* now.host.kept).toEqual([]);
      const left = yield* Effect.promise(() =>
        Promise.all(
          [
            ["list", "--all"],
            ["volume", "list"],
            ["network", "list"],
          ].map((what) =>
            exec(tool, [...what, "--format", "json"]).then(({ stdout }) => stdout.includes(name)),
          ),
        ),
      );
      expect(left).toEqual([false, false, false]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);
