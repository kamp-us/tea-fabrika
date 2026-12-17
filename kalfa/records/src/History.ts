/**
 * What git knows that a folder walk cannot: the repo a folder is in, that repo's remotes, and the record files it
 * deleted. Only `kalfa records search` asks; the listing verbs never do. `layer` runs the git binary.
 */
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

/**
 * One deleted record file: its path from its repo's top, and the abbreviated id of the newest commit that deleted it.
 * A renamed file's old path counts as deleted.
 *
 * @category models
 */
export class Deletion extends Schema.Class<Deletion>("@kalfa/records/Deletion")({
  path: Schema.String,
  commit: Schema.String,
}) {}

/**
 * Git could not be asked: it did not start, or it ended with a code its call does not expect. The message names the
 * call and the code, never a path or git's output.
 *
 * @category errors
 */
export class HistoryError extends Schema.TaggedError<HistoryError>()("HistoryError", {
  message: Schema.String,
}) {}

/** One run of git: its exit code and what it printed. */
interface Ran {
  readonly code: number;
  readonly out: string;
}

// `git log` prints each commit as `\x01<id>`, then a line break before its first path; with `-z`, each entry ends in a NUL.
const COMMIT = "\u0001";

/** The deletions in `git log -z --name-only --format=%x01%h` output: one per path, its newest, newest first. */
const parseLog = (out: string): ReadonlyArray<Deletion> => {
  const found = new Map<string, Deletion>();
  let commit: string | undefined;
  let first = false;

  for (const entry of out.split("\u0000")) {
    if (entry.startsWith(COMMIT)) {
      commit = entry.slice(COMMIT.length);
      first = true;
    } else if (entry !== "" && commit !== undefined) {
      const path = first && entry.startsWith("\n") ? entry.slice(1) : entry;

      first = false;

      if (path !== "" && !found.has(path)) {
        found.set(path, new Deletion({ path, commit }));
      }
    }
  }

  return [...found.values()];
};

/** The URLs in `git config -z --get-regexp` output: each entry is `<key>\n<value>`. */
const parseRemotes = (out: string): ReadonlyArray<string> =>
  out
    .split("\u0000")
    .filter((entry) => entry !== "")
    .map((entry) => entry.slice(entry.indexOf("\n") + 1));

/**
 * The git history of the repos a search reads.
 *
 * @category services
 */
export class History extends Context.Service<
  History,
  {
    /** The top of the git repo that holds `folder`, an absolute path; none when it is in none. */
    readonly top: (folder: string) => Effect.Effect<Option.Option<string>, HistoryError>;
    /** Every remote URL of the repo whose top is `top`. */
    readonly remotes: (top: string) => Effect.Effect<ReadonlyArray<string>, HistoryError>;
    /** Every deleted `.md` path of the repo whose top is `top`, renames counted as deletes, newest deletion first, one per path. */
    readonly deleted: (top: string) => Effect.Effect<ReadonlyArray<Deletion>, HistoryError>;
  }
>()("@kalfa/records/History") {
  /**
   * Asks the git binary:
   *
   *   git -C <folder> rev-parse --show-toplevel
   *   git -C <top> config -z --get-regexp ^remote\..*\.url$
   *   git -C <top> log --diff-filter=D --no-renames --name-only -z --format=%x01%h -- *.md
   */
  static readonly layer: Layer.Layer<History, never, ChildProcessSpawner.ChildProcessSpawner> =
    Layer.effect(
      History,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

        /** Runs `git -C <folder> ...args` and reads all it prints. */
        const git = (call: string, folder: string, args: ReadonlyArray<string>) =>
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(ChildProcess.make("git", ["-C", folder, ...args]));
            const [out, code] = yield* Effect.all(
              [
                Stream.mkString(Stream.decodeText(Stream.drainFork(handle.stdout, handle.stderr))),
                handle.exitCode,
              ],
              { concurrency: 2 },
            );

            return { code, out } satisfies Ran;
          }).pipe(
            Effect.scoped,
            Effect.catchTag("PlatformError", () =>
              Effect.fail(new HistoryError({ message: `git ${call} could not run` })),
            ),
          );

        const refused = (call: string, code: number) =>
          new HistoryError({ message: `git ${call} exited with ${code}` });

        const top = Effect.fn("records.history.top")(function* (folder: string) {
          const ran = yield* git("rev-parse", folder, ["rev-parse", "--show-toplevel"]);

          // Outside a repo, and in a folder that is not there, git ends 128: no top, not a fault.
          return ran.code === 0 ? Option.some(ran.out.replace(/\n$/u, "")) : Option.none();
        });

        const remotes = Effect.fn("records.history.remotes")(function* (at: string) {
          const ran = yield* git("config", at, [
            "config",
            "-z",
            "--get-regexp",
            "^remote\\..*\\.url$",
          ]);

          // Exit 1 is git's answer for a key it does not find: a repo with no remote.
          if (ran.code === 1) {
            return [];
          }

          return ran.code === 0 ? parseRemotes(ran.out) : yield* refused("config", ran.code);
        });

        const deleted = Effect.fn("records.history.deleted")(function* (at: string) {
          const ran = yield* git("log", at, [
            "log",
            "--diff-filter=D",
            "--no-renames",
            "--name-only",
            "-z",
            "--format=%x01%h",
            "--",
            "*.md",
          ]);

          return ran.code === 0 ? parseLog(ran.out) : yield* refused("log", ran.code);
        });

        return History.of({ top, remotes, deleted });
      }),
    );
}
