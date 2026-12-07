/**
 * Which copy of `@kalfa/cli` runs: the one that was started, or the nearest one the repo installed.
 *
 * **Details**
 *
 * A global `kalfa` hands the run to the copy installed from the nearest package, as turbo's does: it runs `node <bin>` with the repo's root as its folder, the run folder in `KALFA_HERE` and `KALFA_SKIP_INFER` set, both standard streams shared, and ends with that copy's exit code. The decision is a pure function of facts, so every case is held without a process.
 */
import { Console, Effect, Option, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import type { Found } from "./folders.ts";
import * as Print from "./print.ts";

/**
 * Which copy runs: this one, the nearest installed one, or this one because the nearest installed one names no `kalfa` bin.
 *
 * @category models
 */
export const Copy = Schema.TaggedUnion({
  here: {},
  defer: { bin: Schema.String },
  broken: { reason: Schema.Literals(["no-bin"]) },
});

export type Copy = typeof Copy.Type;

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

/** The code a deferred run ends with: a copy of kalfa ends 0, 1 or 2, and anything else it was stopped with is 2. */
const code = (exit: number): 0 | 1 | 2 => (exit === 0 ? 0 : exit === 1 ? 1 : 2);

/** Runs the nearest copy on the same arguments, in the repo's root, with the run folder and the guard set, and ends with its code. Stopped before the copy ends, the scope closes the child. */
export const defer = (
  bin: string,
  args: ReadonlyArray<string>,
  found: Found,
): Effect.Effect<0 | 1 | 2, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(
      ChildProcess.make(process.execPath, [bin, ...args], {
        cwd: found.root,
        extendEnv: true,
        env: { KALFA_HERE: found.here, KALFA_SKIP_INFER: "1" },
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }),
    );

    return code(yield* handle.exitCode);
  }).pipe(
    Effect.scoped,
    Effect.catch(() =>
      Effect.as(Console.error(Print.failure("the nearest installed kalfa could not be run.")), 2 as const),
    ),
  );
