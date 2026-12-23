// What the laws of an untrusted worktree share: a repository to start from, a private worktree opened from it, a way to run a program where it is, and the
// shell an agent would use there. Real programs run in temp folders, so only an integration law imports this file.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Config, Duration, Effect, Option, Result, Schema, Stream, type Scope } from "effect";
import * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as CommitId from "./CommitId.ts";
import { bareRepository, git, openRepository, underPath } from "./ProcessSeed.test-support.ts";
import { settings } from "./Repository.test-support.ts";
import * as Repository from "./Repository.ts";
import type * as Settings from "./Settings.ts";
import * as Worktree from "./Worktree.ts";

type Needs = ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path;

/** A program that did not answer: it ended with another code than 0, said more than the limit or took longer. */
class ReadFailed extends Schema.TaggedError<ReadFailed, { readonly brand: unique symbol }>()(
  "ReadFailed",
  { why: Schema.Literals(["code", "bytes", "time"]) },
) {}

type Read = Worktree.Read<ReadFailed>;

export const LIMIT: Worktree.Limit = { bytes: 64 * 1024 * 1024, time: Duration.seconds(60) };

// What the service's own environment could hold: none of it may reach a script.
const HOSTILE = {
  GIT_DIR: "/nonexistent",
  GIT_WORK_TREE: "/nonexistent",
  GIT_INDEX_FILE: "/nonexistent",
  GIT_OBJECT_DIRECTORY: "/nonexistent",
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "core.bare",
  GIT_CONFIG_VALUE_0: "broken",
};

/** Runs a program and answers what it printed, under a limit, in an environment that would mislead git. */
export const local: Effect.Effect<Read, never, ChildProcessSpawner.ChildProcessSpawner> =
  Effect.map(
    ChildProcessSpawner.ChildProcessSpawner,
    (spawner): Read =>
      ([program, ...args], limit, stdin) =>
        Effect.gen(function* () {
          const handle = yield* spawner.spawn(
            ChildProcess.make(program, args, {
              extendEnv: false,
              env: HOSTILE,
              forceKillAfter: Duration.seconds(5),
              stdin: stdin ?? "ignore",
            }),
          );

          const [printed, code] = yield* Effect.all(
            [Stream.mkUint8Array(handle.stdout), handle.exitCode],
            {
              concurrency: 2,
            },
          );

          if (code !== 0) {
            return yield* new ReadFailed({ why: "code" });
          }

          return printed.length > limit.bytes ? yield* new ReadFailed({ why: "bytes" }) : printed;
        }).pipe(
          Effect.scoped,
          Effect.timeoutOrElse({
            duration: limit.time,
            orElse: () => Effect.fail(new ReadFailed({ why: "time" })),
          }),
          Effect.catchTag("PlatformError", Effect.die),
        ),
  );

/** A read that finds the programs of `folder` before all others, or those alone. */
export const shimmed =
  (read: Read, folder: string, alone?: "alone"): Read =>
  ([program, ...args], limit, stdin) =>
    read(
      [
        program,
        ...args.map((arg) =>
          arg.startsWith("PATH=") ? `PATH=${folder}${alone ? "" : `:${arg.slice(5)}`}` : arg,
        ),
      ],
      limit,
      stdin,
    );

// A folder with the git of our side alone, which `seed` and `check` run, for a run by hand with an older one than the worktree's. CI does not set it.
const OURS = Config.option(Config.String("KALFA_GIT_OURS"));

/** The read of our side, for `seed`. */
export const ours = Effect.gen(function* () {
  const [folder, read] = [yield* OURS, yield* local];

  return Option.isSome(folder) ? shimmed(read, folder.value) : read;
}).pipe(Effect.orDie);

/** Runs a shell script the way an agent would in `dir`: a name and an email for its commits, and every git setting git finds by itself. It must end well. */
export const agent = (
  dir: string,
  script: string,
  env: Readonly<Record<string, string>> = {},
): Effect.Effect<string, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(
      ChildProcess.make("sh", ["-ec", script], {
        cwd: dir,
        extendEnv: false,
        env: {
          PATH: yield* Config.String("PATH"),
          HOME: "/nonexistent",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_AUTHOR_NAME: "Ada",
          GIT_AUTHOR_EMAIL: "ada@example.test",
          GIT_COMMITTER_NAME: "Ada",
          GIT_COMMITTER_EMAIL: "ada@example.test",
          ...env,
        },
        stdin: "ignore",
      }),
    );

    const [stdout, stderr, code] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: 3 },
    );

    return code === 0
      ? stdout
      : yield* Effect.die(new Error(`the script ended with ${code}: ${script}\n${stderr}`));
  }).pipe(Effect.scoped, Effect.orDie);

export const idFrom = (text: string): CommitId.CommitId =>
  Schema.decodeUnknownSync(CommitId.CommitId)(text.trim());

/** Bytes that lie outside every worktree, so no bundle may hold them. */
export const SECRET = "secret-5d1c0e";

// Two commits: one only our store may hold, and the accepted one. The second holds what a worktree has to keep as it is: a file git would write with other line
// ends, a tracked file that is ignored, an executable, a link and a submodule.
const HISTORY = String.raw`
git init -q -b main .
echo old > old.txt
git add -A
git commit -q -m old
rm old.txt
echo one > a.txt
echo b > b.txt
mkdir d
echo z > d/z
echo run > run
chmod +x run
ln -s a.txt link
printf 'ignored/\n*.log\n' > .gitignore
printf '*.dos text eol=crlf\n' > .gitattributes
printf 'x\ny\n' > w.dos
echo kept > kept.log
printf 'caf\351\n' > latin.txt
git add -A
git add -f kept.log
git update-index --add --cacheinfo 160000,1111111111111111111111111111111111111111,sub
git commit -q -m base
`;

/** Our store, and the two commits in it. */
export interface Store {
  readonly dir: string;
  readonly old: CommitId.CommitId;
  readonly base: CommitId.CommitId;
  readonly repository: Repository.Repository["Service"];
}

export const store = (
  limits: Parameters<typeof settings>[0] = {},
): Effect.Effect<Store, never, Needs | Scope.Scope> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const made = yield* fs.makeTempDirectoryScoped();
    yield* agent(made, HISTORY);
    const base = idFrom(yield* agent(made, "git rev-parse HEAD"));
    const old = idFrom(yield* agent(made, "git rev-parse HEAD~1"));
    const dir = yield* bareRepository;
    yield* git(dir, ["fetch", "--quiet", made, "+refs/heads/main:refs/heads/main"]);
    const config: Settings.Settings = settings(limits);

    const folder = yield* OURS;
    const open = openRepository(dir, config);

    return {
      dir,
      old,
      base,
      repository: yield* Option.isSome(folder) ? underPath(folder.value)(open) : open,
    };
  }).pipe(Effect.orDie);

/** Where a worktree is: its folder, a folder for scratch files beside it, and a folder for what a law needs. */
export interface Place {
  readonly folder: string;
  readonly scratch: string;
  readonly outside: string;
}

/** The folders that are there before any worktree: `folder`, its `.git` and the `objects` in it, all private. */
export const place: Effect.Effect<Place, never, Needs | Scope.Scope> = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  yield* agent(root, "umask 077; mkdir -p tree/.git/objects scratch outside");

  return { folder: `${root}/tree`, scratch: `${root}/scratch`, outside: `${root}/outside` };
}).pipe(Effect.orDie);

/** Fills a place with a worktree on the accepted commit. */
export const opened = (from: Store) =>
  Effect.gen(function* () {
    const read = yield* local;
    const at = yield* place;
    const seed = yield* Worktree.seed(yield* ours, {
      store: from.dir,
      commit: from.base,
      limit: LIMIT,
    });
    yield* Worktree.open(read, { folder: at.folder, commit: from.base, seed, limit: LIMIT });

    return at;
  }).pipe(Effect.orDie);

/** An agent's two good commits. */
export const TWO = `
echo t > a.test.ts
git add -A
git commit -q -m laws
echo two > a.txt
git add -A
git commit -q -m change
`;

/** Takes the worktree and checks the bundle, and holds that no scratch file and no ref is left of it. */
export const judged = (
  from: Store,
  at: Place,
  more: {
    readonly read?: Read;
    readonly limit?: Worktree.Limit;
    readonly parent?: CommitId.CommitId;
    readonly commits?: number;
  } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const read = more.read ?? (yield* local);
    const refs = yield* git(from.dir, ["for-each-ref"]);

    const result = yield* Effect.result(
      Effect.gen(function* () {
        const bundle = yield* Worktree.take(read, {
          folder: at.folder,
          scratch: at.scratch,
          parent: more.parent ?? from.base,
          limit: more.limit ?? LIMIT,
        });

        return yield* checked(from, bundle, more);
      }),
    );

    return {
      result,
      left: yield* fs.readDirectory(at.scratch),
      moved: (yield* git(from.dir, ["for-each-ref"])) !== refs,
    };
  }).pipe(Effect.catchTag("PlatformError", Effect.die));

/** Our side's check of a bundle. */
export const checked = (
  from: Store,
  bundle: Uint8Array,
  more: { readonly parent?: CommitId.CommitId; readonly commits?: number } = {},
) =>
  Worktree.check({
    bundle,
    parent: more.parent ?? from.base,
    limit: { commits: more.commits ?? 20, time: Duration.seconds(60) },
  }).pipe(Effect.provideService(Repository.Repository, from.repository));

/** What a law says of a result: how many commits, and whether the index and the files are the last commit's, or why it was refused. */
export type Verdict = `${number}${"" | " index"}${"" | " files"}` | `refused ${string}`;

export const verdict = (
  from: Store,
  result: Result.Result<Worktree.Snapshot, unknown>,
): Effect.Effect<Verdict, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    if (Result.isFailure(result)) {
      return `refused ${Schema.is(Worktree.Refused)(result.failure) ? result.failure.reason : String(result.failure)}` as const;
    }

    const { commits, index, files } = result.success;
    const last =
      commits.at(-1)?.tree ?? (yield* git(from.dir, ["rev-parse", `${from.base}^{tree}`])).trim();

    return `${commits.length}${index === last ? "" : " index"}${files === last ? "" : " files"}` as const;
  });

/** Every object our store holds, as bytes read one to one into text. */
export const everyObject = (from: Store) =>
  git(from.dir, ["cat-file", "--batch-all-objects", "--batch"]);

/** Runs a law with the real programs and the real disk. */
export const really = <A, E>(
  law: Effect.Effect<A, E, NodeServices.NodeServices | Scope.Scope>,
): Effect.Effect<A> => law.pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.orDie);
