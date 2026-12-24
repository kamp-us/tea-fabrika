// A real computer for the laws of `edit` and `verify`: our own repository on disk, folders for each builder's session, and the shell a builder uses
// there. Real programs run in temp folders, so only an integration law imports this file.
import { createHash } from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Agent from "@kalfa/agents/program";
import { CommitId } from "@kalfa/git/CommitId";
import * as GitProcess from "@kalfa/git/process";
import * as Repository from "@kalfa/git/Repository";
import type * as Worktree from "@kalfa/git/Worktree";
import { Ledger } from "@kalfa/ledger";
import { Config, Context, Duration, Effect, Layer, Schema, type Scope, Stream } from "effect";
import { Digest } from "effect/crypto";
import * as FileSystem from "effect/FileSystem";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { gitSettings } from "./Changes.test-support.ts";
import { buildingOn, Closed, MARK, type Real } from "./Edits.test-support.ts";
import { filling } from "./SessionFill.ts";
import { type Ending, fitting, orUnfit } from "./WorktreeGit.test-support.ts";

type Origin = Parameters<Real["work"]>[0];
const LIMIT: Worktree.Limit = { bytes: 1_000_000, time: Duration.minutes(1) };
/** What a service's own environment could hold. None of it may reach a script. */
const HOSTILE = { GIT_DIR: "/nonexistent", GIT_WORK_TREE: "/nonexistent" };

/** The commit a job starts from, and on it one more that no job does. The first holds plain files, a file that is ignored and tracked, an executable, a link, a submodule and a file that is not UTF-8. */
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
git checkout -q -b second
echo else > else.txt
git add else.txt
git commit -q -m second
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

/** Runs programs as an agent does in its home: `shell` a script that must end well, `read` one program within a limit. */
export const shells = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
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
  const fits = yield* fitting;
  const read = (env: Record<string, string>) =>
    fits<Closed>((args, { bytes, time }, stdin) =>
      start(args, { env: { ...HOSTILE, ...env }, ...(stdin ? { stdin } : {}) }).pipe(
        Effect.timeoutOrElse({ duration: time, orElse: () => Effect.fail(new Closed()) }),
        Effect.flatMap(({ out, code }) =>
          code === 0 && out.length <= bytes ? Effect.succeed(out) : Effect.fail(new Closed()),
        ),
      ),
    );
  return { shell, read };
});

/** Our repository, the sessions beside it, and what the next turns do in theirs. */
export const world = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: MARK }));
  const { shell, read } = yield* shells;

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
  yield* shell("git init -q --bare . && git fetch -q ../made '+refs/heads/*:refs/heads/*'", ours);
  const [base, elsewhere] = Schema.decodeUnknownSync(Schema.Tuple([CommitId, CommitId]))(
    (yield* shell("git rev-parse main second", ours)).trim().split("\n"),
  );
  /** Our repository, as a new process opens it. */
  const repository = Layer.build(GitProcess.layer({ path: ours.cwd, settings: gitSettings })).pipe(
    Effect.map(Context.get(Repository.Repository)),
  );

  /** A session's home, its worktree and the folder of its takes. */
  const sessionOf = (origin: Origin) => {
    const name = createHash("sha256").update(Agent.key(origin)).digest("hex");
    const home = `${root}/sessions/${name}`;
    return { home, folder: `${home}/tree`, scratch: `${home}/scratch` };
  };
  /** Runs a script in the worktree of a session. */
  const inside = (origin: Origin, script: string) => {
    const { home, folder } = sessionOf(origin);
    return shell(script, { cwd: folder, home });
  };
  const script = {
    /** What the next turns do in their worktree. */
    turn: TWO,
    /** What is done in a home before its session is filled. */
    home: ":",
  };
  /** The sessions an agent ran in. None of them is filled again. */
  const ran = new Set<string>();
  const homeOf = (origin: Origin) => {
    const { home, folder, scratch } = sessionOf(origin);
    return { folder, scratch, read: read({ HOME: home }) };
  };
  /** Prepares the folders of a session and fills them, as its container does before any agent runs there. */
  const fill = Effect.fnUntraced(function* (
    ...[origin, files, ledger, port]: Parameters<Real["open"]>
  ) {
    const { home, folder, scratch } = sessionOf(origin);
    yield* shell(`mkdir -p "${folder}" "${scratch}"; ${script.home}`, { cwd: root, home });
    const each =
      (run: Worktree.Read<Closed>): Worktree.Read<Closed> =>
      (...args) =>
        port("fill", run(...args));
    const filled = yield* filling(files, { store: ours.cwd, read: each(read({})) }, LIMIT).pipe(
      Effect.provideService(Ledger, ledger),
      Effect.provide(Digest.layerWebCrypto),
    );
    const at = homeOf(origin);
    yield* filled(origin, { ...at, read: each(at.read) });
  });
  const real: Real = {
    base,
    elsewhere,
    git: yield* repository,
    disk: fs,
    open: (...session) =>
      Effect.suspend(() =>
        ran.has(Agent.key(session[0])) ? Effect.void : Effect.orDie(fill(...session)),
      ),
    work: (origin) =>
      Effect.suspend(() => {
        ran.add(Agent.key(origin));
        return inside(origin, script.turn);
      }).pipe(Effect.asVoid),
    home: (origin) => Effect.succeed(homeOf(origin)),
  };
  const built = yield* buildingOn(real);
  return {
    ...built,
    real,
    root,
    turn: script,
    /** Runs a script in the worktree of a session, or of the builder of a job. */
    inside: (session: string | Origin, text: string) =>
      inside(typeof session === "string" ? built.originOf(session) : session, text),
    /** Fills one session, beside any turn. */
    fill: (origin: Origin) => fill(origin, built.files, built.ledger, (_name, run) => run),
    repository,
    /** Runs a script in our own repository. */
    ours: (text: string) => shell(text, ours),
  };
});
export type World = Effect.Success<typeof world>;

/** Runs a law with real programs, on the real disk and in real time. */
export const really = <A, E>(
  law: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope | Ending>,
) => orUnfit(law.pipe(Effect.scoped)).pipe(Effect.provide(NodeServices.layer));
