/**
 * Which copy of `@kalfa/cli` runs: the one that was started, or the nearest one the repo installed.
 *
 * **Details**
 *
 * A global `kalfa` hands the run to the copy installed from the nearest package, as turbo's does: it runs `node <bin>` with the repo's root as its folder, the run folder in `KALFA_HERE` and `KALFA_SKIP_INFER` set, both standard streams shared, and ends with that copy's exit code. The decision is a pure function of facts, so every case is held without a process.
 */
import { Console, Effect, FileSystem, Option, Path, Predicate, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import type { Found } from "./folders.ts";
import * as Print from "./print.ts";

/**
 * Which copy runs: this one, the nearest installed one, or this one because the nearest installed one names no `kalfa` bin.
 *
 * @category models
 */
const Copy = Schema.TaggedUnion({
  here: {},
  defer: { bin: Schema.String },
  broken: { reason: Schema.Literals(["no-bin"]) },
});

type Copy = typeof Copy.Type;

/** What the choice is made from: whether the person said to skip, the running copy's folder and the nearest installed copy, both as real paths. */
interface Facts {
  readonly skip: boolean;
  readonly own: string;
  readonly nearest: Option.Option<{ readonly folder: string; readonly bin: Option.Option<string> }>;
}

/** Skip, no nearest copy, or the nearest copy being this one runs this copy; another copy is deferred to when it names a bin. */
export const decide = ({ skip, own, nearest }: Facts): Copy =>
  skip
    ? Copy.cases.here.make({})
    : Option.match(nearest, {
        onNone: () => Copy.cases.here.make({}),
        onSome: ({ folder, bin }) =>
          folder === own
            ? Copy.cases.here.make({})
            : Option.match(bin, {
                onNone: () => Copy.cases.broken.make({ reason: "no-bin" }),
                onSome: (found) => Copy.cases.defer.make({ bin: found }),
              }),
      });

/** The folder of a copy of `@kalfa/cli` as a real path, from its `package.json`: a link is followed, so a workspace link and the folder it points to are one copy. */
export const folderOf = (manifest: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.realPath(path.dirname(manifest));
  });

/** The running copy's folder, as `folderOf` gives a copy's: from its `package.json` when one is found, else from the file it runs from. A folder that cannot be resolved stays as it is written. */
export const own = (manifest: string | undefined, fallback: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    // With no manifest found, the folder above the file it runs from is the copy's.
    const written = manifest === undefined ? path.dirname(fallback) : path.dirname(manifest);

    return yield* folderOf(path.join(written, "package.json")).pipe(
      Effect.orElseSucceed(() => written),
    );
  });

/** The file an installed copy's manifest names for the `kalfa` command, as the manifest writes it; none when it names none. */
export const kalfaBin = (bin: unknown): Option.Option<string> =>
  Predicate.isString(bin)
    ? Option.some(bin)
    : Predicate.isObject(bin) && Predicate.isString(Reflect.get(bin, "kalfa"))
      ? Option.some(String(Reflect.get(bin, "kalfa")))
      : Option.none();

/** The code a deferred run ends with: a copy of kalfa ends 0, 1 or 2, and anything else it was stopped with is 2. */
const code = (exit: number): 0 | 1 | 2 => (exit === 0 ? 0 : exit === 1 ? 1 : 2);

/** Runs the nearest copy on the same arguments, in the repo's root, with the run folder and the guard set, and ends with its code. Stopped before the copy ends, the scope closes the child. A bin file that is not there, or a copy that will not start, is one `kalfa:` line and code 2. */
export const defer = (
  bin: string,
  args: ReadonlyArray<string>,
  found: Found,
): Effect.Effect<
  0 | 1 | 2,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    // Without this look Node prints its own stack, with the path of this machine, and ends 1.
    if (!(yield* fs.exists(bin).pipe(Effect.orElseSucceed(() => false)))) {
      return yield* Effect.fail("missing");
    }

    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, [bin, ...args], {
        cwd: found.root,
        extendEnv: true,
        env: { KALFA_HERE: found.here, KALFA_SKIP_INFER: "1" },
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
        // In the run's own process group, so a signal sent to the group, a closed terminal's included, reaches the copy too.
        detached: false,
      }),
    );

    return code(yield* handle.exitCode);
  }).pipe(
    Effect.scoped,
    Effect.catch((why) =>
      Effect.as(
        Console.error(
          Print.failure(
            why === "missing"
              ? "the nearest installed @kalfa/cli names a kalfa bin that is not there."
              : "the nearest installed kalfa could not be run.",
          ),
        ),
        2 as const,
      ),
    ),
  );

/** What `kalfa` does with the copy `decide` chose: runs `here` for this copy, with a warning first when the nearest copy names no `kalfa` bin, or hands the run to the nearest copy. */
export const route = <A, E, R>(
  copy: Copy,
  run: {
    readonly args: ReadonlyArray<string>;
    readonly found: Found;
    readonly here: Effect.Effect<A, E, R>;
  },
) =>
  Copy.match(copy, {
    here: () => run.here,
    defer: ({ bin }) => defer(bin, run.args, run.found),
    broken: () =>
      Effect.andThen(
        Console.error(
          Print.warning("the nearest installed @kalfa/cli names no kalfa bin, so this copy runs."),
        ),
        run.here,
      ),
  });
