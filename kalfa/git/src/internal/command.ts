// How the git adapter runs one command: the arguments every command starts with, a child in the caller's scope, and its output read whole,
// or read only as far as a list's limit. A command's stderr is kept to a number of bytes, cut at a whole character.
import { Duration, Effect, Fiber, Sink, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

import * as Repository from "../Repository.ts";
import type * as Settings from "../Settings.ts";
import { fit, joined, PAST_THE_CUT, readText } from "./bytes.ts";

// The empty tree, which every merge reads its attributes from: no tree's `.gitattributes` and no `attr.tree` steers a merge. git
// before 2.41 ignores the variable and reads no tree's attributes in a bare repository.
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/**
 * Beside PATH, the only variables a command sees: no user or system config, no prompt, no lock taken to refresh, one language, and no attributes from any tree.
 *
 * @internal
 */
export const PINNED = {
  GIT_ATTR_SOURCE: EMPTY_TREE,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_ATTR_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_REPLACE_OBJECTS: "1",
  LC_ALL: "C",
};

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
export const unavailable = (
  reason: Repository.GitUnavailable["reason"],
): Repository.GitUnavailable => new Repository.GitUnavailable({ reason });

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
export type Run = (
  args: ReadonlyArray<string>,
  input?: Uint8Array,
) => Effect.Effect<Output, Repository.GitUnavailable>;

/**
 * A command whose stdout is read only until it holds one entry more than `entries` entries of `diff-tree -z`, and then it
 * is let go: the answer is then the files limit and no more of the list is read. A list that holds no more than `entries`
 * entries is read whole.
 *
 * @internal
 */
export type Listed = (
  args: ReadonlyArray<string>,
  entries: number,
) => Effect.Effect<Output, Repository.GitUnavailable | Repository.TooMany>;

/**
 * How a command keeps its stderr: as text of at most a number of bytes, plain or scrubbed, with the rest read and dropped so a full pipe never stalls git.
 *
 * @internal
 */
export type Keep = <E>(stderr: Stream.Stream<Uint8Array, E>) => Effect.Effect<string, E>;

/**
 * What a stream said so far, kept as the chunks it gave and never copied until the one join, and how many bytes they hold.
 *
 * @internal
 */
export interface Firsts {
  readonly chunks: Array<Uint8Array>;
  readonly size: number;
}

/**
 * The first `most` bytes of what a stream says, as a fold: each chunk is kept as given, the last as a `subarray` of it, and past `most` a chunk is read and dropped.
 *
 * **Details**
 *
 * The fold's start is made fresh for each read, so the step adds to its list in place, and a step costs the same however much is kept.
 *
 * @internal
 */
export const firstBytes =
  (most: number) =>
  (kept: Firsts, chunk: Uint8Array): Firsts => {
    if (kept.size >= most) {
      return kept;
    }

    const part = chunk.subarray(0, most - kept.size);
    kept.chunks.push(part);

    return { chunks: kept.chunks, size: kept.size + part.length };
  };

/**
 * What a stream says, as text of at most `most` bytes: the first bytes are kept, a few past the cut so that a character the cut would split is left out whole and
 * never decoded in part.
 *
 * @internal
 */
export const firstText =
  (most: number): Keep =>
  (stream) =>
    Stream.runFold(
      stream,
      (): Firsts => ({ chunks: [], size: 0 }),
      firstBytes(most + PAST_THE_CUT),
    ).pipe(Effect.map((firsts) => fit(readText(joined(firsts.chunks)), most)));

// What each line of git's advice starts with.
const HINT = new TextEncoder().encode("hint:");

const LINE_END = 0x0a;

// Where a read of stderr is, at its start: `matched` bytes of a line's `hint:` have come, a hint's line is passed over to its end, or a line that is no hint has
// begun and all from there on is kept. It holds no text, so a git that never stops its hints costs no memory.
type Leading =
  | { readonly _tag: "LineStart"; readonly matched: number }
  | { readonly _tag: "InHint" }
  | { readonly _tag: "Past" };

const past = (so: Leading, chunk: Uint8Array): readonly [Leading, ReadonlyArray<Uint8Array>] => {
  let at = 0;
  let now = so;

  while (now._tag !== "Past" && at < chunk.length) {
    if (now._tag === "InHint") {
      const end = chunk.indexOf(LINE_END, at);
      at = end === -1 ? chunk.length : end + 1;
      now = end === -1 ? now : { _tag: "LineStart", matched: 0 };
    } else if (chunk[at] === HINT[now.matched]) {
      at += 1;
      now =
        now.matched + 1 === HINT.length
          ? { _tag: "InHint" }
          : { _tag: "LineStart", matched: now.matched + 1 };
    } else {
      // The bytes matched so far are no hint: they may have come in an earlier chunk, so they are given from `HINT`, whose bytes they are.
      return [{ _tag: "Past" }, [HINT.subarray(0, now.matched), chunk.subarray(at)]];
    }
  }

  return [now, now._tag === "Past" ? [chunk] : []];
};

/**
 * What a stream says after git's hints at its very start, as `firstText` keeps it: each line there that begins with `hint:` is left out and takes no byte of
 * `most`, and a line further on stays, whatever it begins with.
 *
 * @internal
 */
export const firstTextPastHints =
  (most: number): Keep =>
  (stream) =>
    stream.pipe(
      Stream.mapAccum((): Leading => ({ _tag: "LineStart", matched: 0 }), past, {
        onHalt: (so) => (so._tag === "LineStart" ? [HINT.subarray(0, so.matched)] : []),
      }),
      firstText(most),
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
  cwd: string | undefined = undefined,
) =>
  spawner
    .spawn(
      ChildProcess.make("git", [...start(path), ...args], {
        cwd,
        extendEnv: false,
        env,
        forceKillAfter: kill,
        stdin: input === undefined ? "ignore" : Stream.make(input),
        additionalFds:
          fd3 === undefined ? undefined : { fd3: { type: "input", stream: Stream.make(fd3) } },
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
 * One command, in a scope that ends with it. It keeps its stderr as `keep` says, and hands `fd3` to the child on descriptor 3 when it has bytes. It starts in
 * `cwd`, or with none in the folder of this process.
 *
 * @internal
 */
export const exec =
  (
    spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
    path: string,
    env: Record<string, string>,
    kill: Duration.Duration,
    cwd: string | undefined = undefined,
  ) =>
  (keep: Keep, fd3: Uint8Array | undefined = undefined): Run =>
    Effect.fnUntraced(function* (args, input) {
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* child(spawner, path, env, kill, args, input, fd3, cwd);

          const [stdout, stderr, code] = yield* Effect.all(
            [Stream.mkUint8Array(handle.stdout), keep(handle.stderr), handle.exitCode],
            { concurrency: 3 },
          ).pipe(Effect.mapError(unreadable));

          return { code, stdout, stderr };
        }),
      );
    });

/**
 * One command, as `exec` runs it, with the most stderr the settings keep, the way `keep` says.
 *
 * @internal
 */
export const runner = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  path: string,
  env: Record<string, string>,
  settings: { readonly limits: Pick<Settings.Settings["limits"], "bytes"> },
  kill: Duration.Duration,
  cwd: string | undefined = undefined,
  keep: (most: number) => Keep = firstText,
): Run => exec(spawner, path, env, kill, cwd)(keep(settings.limits.bytes));

/**
 * What `diff-tree -z` has read so far: its chunks, kept as given and never copied until the one join, and how many NUL bytes they hold.
 *
 * @internal
 */
export interface Read {
  readonly chunks: Array<Uint8Array>;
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
 * The read's step: the chunk joins the list the read was started with, and its NULs are counted.
 *
 * **Details**
 *
 * The read's start is made fresh for each read, so the step adds to its list in place, and a step costs the same however much is read.
 *
 * @internal
 */
export const gather = (so: Read, chunk: Uint8Array): Read => {
  so.chunks.push(chunk);

  return { chunks: so.chunks, nuls: so.nuls + nulsIn(chunk) };
};

/**
 * Whether a read holds one entry more than `entries`: an entry of `diff-tree -z` ends with its second NUL.
 *
 * @internal
 */
export const full =
  (entries: number) =>
  (so: Read): boolean =>
    so.nuls >= 2 * (entries + 1);

// stdout read until it is full, then let go: a fresh list for each read, so `gather` may add to it.
const firstEntries = (entries: number) =>
  Sink.reduceWhile(
    (): Read => ({ chunks: [], nuls: 0 }),
    (so: Read) => !full(entries)(so),
    gather,
  );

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

        const errors = yield* Effect.forkScoped(firstText(settings.limits.bytes)(handle.stderr));

        const seen = yield* handle.stdout.pipe(
          Stream.run(firstEntries(entries)),
          Effect.mapError(unreadable),
        );

        if (full(entries)(seen)) {
          return yield* new Repository.TooMany({ limit: "files", most: entries });
        }

        const [stderr, code] = yield* Effect.all([Fiber.join(errors), handle.exitCode], {
          concurrency: 2,
        }).pipe(Effect.mapError(unreadable));

        return { code, stdout: joined(seen.chunks), stderr };
      }),
    );
  });
