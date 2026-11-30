// How the git adapter runs one command: the arguments every command starts with, a child in the caller's scope, and its output read whole,
// or read only as far as a list's limit. A command's stderr is kept to a number of bytes, cut at a whole character.
import { Duration, Effect, Fiber, Option, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";
import * as Repository from "../Repository.ts";
import type * as Settings from "../Settings.ts";
import { fit, joined, PAST_THE_CUT, readText } from "./bytes.ts";

// What git's merge reads from a repository's own config, written out at git's defaults, so no config steers a merge. The rename limit
// is git's default 7000 (merge-ort reads a value of 0 or less as 7000): `merge.renameLimit` beats `diff.renameLimit`.
const MERGE_PINS = [
  "merge.renames=true",
  "merge.directoryRenames=conflict",
  "merge.renormalize=false",
  "merge.renameLimit=7000",
];

// What every command starts with: no replacement objects, the path as the git directory (git never looks for a repository
// around it), no hook, no automatic gc or maintenance, and the merge settings at git's defaults.
const start = (path: string): ReadonlyArray<string> => [
  "--no-replace-objects",
  `--git-dir=${path}`,
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "gc.auto=0",
  "-c",
  "maintenance.auto=false",
  ...MERGE_PINS.flatMap((pin) => ["-c", pin]),
];

/**
 * The adapter's failure when git itself cannot answer, for the reason given.
 *
 * @internal
 */
export const unavailable = (reason: Repository.GitUnavailable["reason"]): Repository.GitUnavailable =>
  new Repository.GitUnavailable({ reason });

/**
 * What one command ended with: its exit code, its stdout whole, and the first bytes of its stderr as text.
 *
 * @internal
 */
export interface Output {
  readonly code: number;
  readonly stdout: Uint8Array;
  readonly stderr: string;
}

/**
 * One command, given its arguments after the ones every command starts with, and the bytes for its stdin.
 *
 * @internal
 */
export type Run = (args: ReadonlyArray<string>, input?: Uint8Array) => Effect.Effect<Output, Repository.GitUnavailable>;

/**
 * A command whose stdout is read only until it holds `entries` entries of `diff-tree -z`, and then it is let go: the answer is
 * then the files limit and no more of the list is read. A list that holds no more entries than that is read whole.
 *
 * @internal
 */
export type Listed = (
  args: ReadonlyArray<string>,
  entries: number,
) => Effect.Effect<Output, Repository.GitUnavailable | Repository.TooMany>;

// The first `most` bytes of what a stream says, the rest read and left out so a full pipe never stalls git.
const firstBytes = (most: number) => (kept: Uint8Array, chunk: Uint8Array) => {
  if (kept.length >= most) {
    return kept;
  }

  const added = chunk.subarray(0, most - kept.length);
  const together = new Uint8Array(kept.length + added.length);
  together.set(kept);
  together.set(added, kept.length);

  return together;
};

// What a stream says, as text of at most `most` bytes: the first bytes are kept, a few past the cut so that a character the cut would split is left out whole and never decoded in part.
const firstText = <E>(stream: Stream.Stream<Uint8Array, E>, most: number) =>
  Stream.runFold(stream, () => new Uint8Array(), firstBytes(most + PAST_THE_CUT)).pipe(
    Effect.map((bytes) => fit(readText(bytes), most)),
  );

// A child in the caller's scope: it never outlives the call, and a time limit that interrupts the call ends it.
const child = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  path: string,
  env: Record<string, string>,
  kill: Duration.Duration,
  args: ReadonlyArray<string>,
  input: Uint8Array | undefined,
  fd3: Uint8Array | undefined = undefined,
) =>
  spawner
    .spawn(
      ChildProcess.make("git", [...start(path), ...args], {
        extendEnv: false,
        env,
        forceKillAfter: kill,
        stdin: input === undefined ? "ignore" : Stream.make(input),
        additionalFds: fd3 === undefined ? undefined : { fd3: { type: "input", stream: Stream.make(fd3) } },
      }),
    )
    .pipe(Effect.mapError((cause) => unavailable(new Repository.NotStarted({ cause }))));

/**
 * The adapter's failure when git's output could not be read.
 *
 * @internal
 */
export const unreadable = (cause: unknown): Repository.GitUnavailable =>
  unavailable(new Repository.Unreadable({ cause }));

/**
 * One command, in a scope that ends with it. It keeps the first `most` bytes of stderr, and hands `fd3` to the child on descriptor 3 when it has bytes.
 *
 * @internal
 */
export const exec =
  (
    spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
    path: string,
    env: Record<string, string>,
    kill: Duration.Duration,
  ) =>
  (most: number, fd3: Uint8Array | undefined = undefined): Run =>
    Effect.fnUntraced(function* (args, input) {
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* child(spawner, path, env, kill, args, input, fd3);

          const [stdout, stderr, code] = yield* Effect.all(
            [Stream.mkUint8Array(handle.stdout), firstText(handle.stderr, most), handle.exitCode],
            { concurrency: 3 },
          ).pipe(Effect.mapError(unreadable));

          return { code, stdout, stderr };
        }),
      );
    });

/**
 * One command, as `exec` runs it, with the most stderr the settings keep.
 *
 * @internal
 */
export const runner = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  path: string,
  env: Record<string, string>,
  settings: Settings.Settings,
  kill: Duration.Duration,
): Run => exec(spawner, path, env, kill)(settings.limits.bytes);

// What `diff-tree -z` has read so far: its chunks, and how many NUL bytes they hold. An entry ends with its second NUL.
interface Read {
  readonly chunks: ReadonlyArray<Uint8Array>;
  readonly nuls: number;
}

const nulsIn = (chunk: Uint8Array): number => {
  let count = 0;

  for (let at = chunk.indexOf(0); at !== -1; at = chunk.indexOf(0, at + 1)) {
    count += 1;
  }

  return count;
};

/**
 * Like `runner`, for a list whose length the caller limits: stdout is read until it holds one entry more than `entries`, then
 * the child is let go with the call's scope, with no exit code asked of it. stderr is read beside, so a full pipe never stalls git.
 *
 * @internal
 */
export const lister = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  path: string,
  env: Record<string, string>,
  settings: Settings.Settings,
  kill: Duration.Duration,
): Listed =>
  Effect.fnUntraced(function* (args, entries) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* child(spawner, path, env, kill, args, undefined);

        const errors = yield* Effect.forkScoped(firstText(handle.stderr, settings.limits.bytes));

        const nothing: Read = { chunks: [], nuls: 0 };

        const read = yield* handle.stdout.pipe(
          Stream.scan(
            () => nothing,
            (so, chunk: Uint8Array) => ({ chunks: [...so.chunks, chunk], nuls: so.nuls + nulsIn(chunk) }),
          ),
          Stream.takeUntil((so) => so.nuls >= 2 * (entries + 1)),
          Stream.runLast,
          Effect.mapError(unreadable),
        );

        const seen = Option.getOrElse(read, () => nothing);

        if (seen.nuls >= 2 * (entries + 1)) {
          return yield* new Repository.TooMany({ limit: "files", most: entries });
        }

        const [stderr, code] = yield* Effect.all([Fiber.join(errors), handle.exitCode], { concurrency: 2 }).pipe(
          Effect.mapError(unreadable),
        );

        return { code, stdout: joined(seen.chunks), stderr };
      }),
    );
  });
