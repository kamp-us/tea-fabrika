// A real computer for the laws of `edit` and `verify`: our own repository on disk, folders for each builder's session, and the shell a builder uses
// there. Real programs run in temp folders, so only an integration law imports this file.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CommitId } from "@kalfa/git/CommitId";
import * as GitProcess from "@kalfa/git/process";
import * as Repository from "@kalfa/git/Repository";
import type * as Worktree from "@kalfa/git/Worktree";
import { Config, Context, Duration, Effect, Layer, Schema, type Scope, Stream } from "effect";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { gitSettings } from "./Changes.test-support.ts";
import { buildingOn, Closed, MARK, type Real } from "./Edits.test-support.ts";
import { filling } from "./Edits.ts";
import { project } from "./Tracker.test-support.ts";

type Origin = Parameters<Real["work"]>[0];
const LIMIT: Worktree.Limit = { bytes: 1_000_000, time: Duration.minutes(1) };
/** What a service's own environment could hold. None of it may reach a script. */
const HOSTILE = { GIT_DIR: "/nonexistent", GIT_WORK_TREE: "/nonexistent" };

/** The accepted commit: plain files, a file that is ignored and tracked, an executable, a link, a submodule and a file that is not UTF-8. */
const HISTORY = String.raw`
git init -q -b main .
echo one > a.txt
echo b > b.txt
mkdir d
echo z > d/z
echo run > run
chmod +x run
ln -s a.txt link
printf 'ignored/\n*.log\n' > .gitignore
echo kept > kept.log
printf 'caf\351\n' > latin.txt
git add -A
git add -f kept.log
git update-index --add --cacheinfo 160000,1111111111111111111111111111111111111111,sub
git commit -q -m base
`;
/** The two commits an edit must be, made as plainly as a builder can. */
export const TWO = `
echo t > a.test.ts
git add -A
git commit -q -m laws
echo two > a.txt
git add -A
git commit -q -m change
`;
/** The first commit's worktree again, whatever a turn before left. */
export const AFRESH = `
git checkout -q -f -B work "$(git rev-list --max-parents=0 HEAD)"
git clean -q -fdx
`;

/** Our repository, the sessions beside it, and what the next turns do in theirs. */
export const world = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: MARK }));
  const start = (
    [program, ...args]: readonly [string, ...string[]],
    options: ChildProcess.CommandOptions,
  ) =>
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(program, args, {
          extendEnv: false,
          stdin: "ignore",
          forceKillAfter: Duration.seconds(5),
          ...options,
        }),
      );
      const [out, error, code] = yield* Effect.all(
        [
          Stream.mkUint8Array(handle.stdout),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: 3 },
      );
      return { out, error, code };
    }).pipe(Effect.scoped, Effect.orDie);
  const path = yield* Effect.orDie(Config.String("PATH"));
  /** A script as a builder runs it: nothing but a home, and no setting of the computer. It must end well. */
  const shell = Effect.fnUntraced(function* (
    script: string,
    { cwd, home, env }: { cwd: string; home: string; env?: Record<string, string> },
  ) {
    const { out, error, code } = yield* start(["sh", "-ec", script], {
      cwd,
      env: { PATH: path, GIT_CONFIG_NOSYSTEM: "1", HOME: home, ...env },
    });
    if (code !== 0) return yield* Effect.die(new Error(`${script}\nended with ${code}: ${error}`));
    return new TextDecoder().decode(out);
  });
  const read =
    (env: Record<string, string>): Worktree.Read<Closed> =>
    (args, { bytes, time }, stdin) =>
      start(args, { env: { ...HOSTILE, ...env }, ...(stdin ? { stdin } : {}) }).pipe(
        Effect.timeoutOrElse({ duration: time, orElse: () => Effect.fail(new Closed()) }),
        Effect.flatMap(({ out, code }) =>
          code === 0 && out.length <= bytes ? Effect.succeed(out) : Effect.fail(new Closed()),
        ),
      );

  const ours = { cwd: `${root}/ours`, home: "/nonexistent" };
  yield* shell("mkdir -p made ours sessions", { ...ours, cwd: root });
  yield* shell(HISTORY, {
    ...ours,
    cwd: `${root}/made`,
    env: {
      GIT_AUTHOR_NAME: "Ada",
      GIT_AUTHOR_EMAIL: "ada@example.test",
      GIT_COMMITTER_NAME: "Ada",
      GIT_COMMITTER_EMAIL: "ada@example.test",
      // The same commit in every world.
      GIT_AUTHOR_DATE: "1700000000 +0000",
      GIT_COMMITTER_DATE: "1700000000 +0000",
    },
  });
  yield* shell(
    "git init -q --bare . && git fetch -q ../made +refs/heads/main:refs/heads/main",
    ours,
  );
  const base = Schema.decodeUnknownSync(CommitId)(
    (yield* shell("git rev-parse refs/heads/main", ours)).trim(),
  );
  /** Our repository, as a new process opens it. */
  const repository = Layer.build(GitProcess.layer({ path: ours.cwd, settings: gitSettings })).pipe(
    Effect.map(Context.get(Repository.Repository)),
  );

  /** A session's home, its worktree and the folder of its takes. */
  const sessionOf = (job: string) => {
    const home = `${root}/sessions/${job}`;
    return { home, folder: `${home}/tree`, scratch: `${home}/scratch` };
  };
  /** Runs a script in the worktree of a job. */
  const inside = (job: string, script: string) => {
    const { home, folder } = sessionOf(job);
    return shell(script, { cwd: folder, home });
  };
  const prepare = (job: string) => {
    const { home, folder, scratch } = sessionOf(job);
    return shell(`mkdir -p "${folder}" "${scratch}"`, { cwd: root, home });
  };
  const script = {
    /** What the next turns do in their worktree. */
    turn: TWO,
    /** What is in a home before its session opens. */
    home: ":",
  };
  /** The sessions an agent ran in. None of them is filled again. */
  const ran = new Set<string>();
  const homeOf = ({ work }: Origin) => {
    const { home, folder, scratch } = sessionOf(work.job);
    return { folder, scratch, read: read({ HOME: home }) };
  };
  const real: Real = {
    base,
    git: yield* repository,
    disk: fs,
    open: Effect.fnUntraced(function* (origin, ledger, port) {
      const { job } = origin.work;
      if (ran.has(job)) return;
      yield* prepare(job);
      yield* inside(job, `cd "$HOME"; ${script.home}`);
      const each =
        (run: Worktree.Read<Closed>): Worktree.Read<Closed> =>
        (...args) =>
          port("fill", run(...args));
      const at = homeOf(origin);
      yield* filling(
        ledger,
        project,
        { store: ours.cwd, read: each(read({})) },
        LIMIT,
      )(origin, { ...at, read: each(at.read) }).pipe(Effect.orDie);
    }),
    work: ({ work: { job } }) =>
      Effect.suspend(() => {
        ran.add(job);
        return inside(job, script.turn);
      }).pipe(Effect.asVoid),
    home: (origin) => Effect.succeed(homeOf(origin)),
  };
  return {
    ...(yield* buildingOn(real)),
    root,
    turn: script,
    inside,
    sessionOf,
    repository,
    /** Runs a script in our own repository. */
    ours: (text: string) => shell(text, ours),
  };
});
export type World = Effect.Success<typeof world>;

/** Runs a law with real programs, on the real disk and in real time. */
export const really = <A, E>(law: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>) =>
  law.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
