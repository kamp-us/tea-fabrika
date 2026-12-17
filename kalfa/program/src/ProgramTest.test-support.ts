/**
 * The package's own test support: the laws every journal passes, and one step of a program run alone. It ships in no entry
 * point (the readiness bar keeps law suites out of `exports`); a caller outside fakes with the memory
 * layers: the root's `Journal.layerMemory` and `Process.layerMemory()`, and `SupervisorMemory.layer` from `./memory`.
 *
 * **Details**
 *
 * `suite` is the laws, J1 to J6, J10 and J12, as one Vitest `describe` block: a journal's own test file calls it with a fresh layer for each run. `step`
 * runs one step of a program from the state values a test names, with no stream and no journal, and gives how it ended and each value after
 * it. It imports Vitest, so only a test imports this file.
 */
import type { Effect, Exit } from "effect";

import { runAlone } from "./internal/alone.test-support.ts";
import { partsOf } from "./internal/parts.ts";
import type * as Program from "./Program.ts";
import type * as State from "./State.ts";

export { type Subject, type SuiteOptions, suite } from "./laws/journal.test-support.ts";

/** One state's value, as a test names it: the declaration and a value of its type. */
type Given = readonly [State.Any, unknown];

/** One pair held to its declaration's type. */
type Pair<P> = P extends readonly [State.State<infer N, infer A>, unknown]
  ? readonly [State.State<N, A>, A]
  : never;

/** Every pair a test names, each held to its own declaration's type. */
type Checked<T> = { readonly [K in keyof T]: Pair<T[K]> };

/**
 * What one step alone left: how it ended, and each state's value after it.
 *
 * @category models
 */
export interface Stepped<E> {
  readonly exit: Exit.Exit<void, E>;
  /** The value after the step: its write when it ended well, else the value it was given, else the state's first value. */
  readonly read: <N extends string, A>(state: State.State<N, A>) => A;
}

/** What `step` takes beside the message: the state values, and the args when the program declares them. */
type Options<Args, T> = [Args] extends [never]
  ? [options?: { readonly states?: T & Checked<T> }]
  : [options: { readonly states?: T & Checked<T>; readonly args: Args }];

/**
 * Runs one step of a program alone, from the state values the test names, with no stream and no journal. The values and the message go
 * through their JSON form as a real step's do, so a value its schema cannot save is a defect here too. It never fails: a typed error, a
 * defect or a step that interrupts itself is in `exit`, and nothing the step wrote is kept then.
 *
 * @category testing
 */
export const step: <
  Name extends string,
  Args,
  In,
  Out,
  E,
  R,
  const T extends ReadonlyArray<Given> = readonly [],
>(
  program: Program.Program<Name, Args, In, Out, E, R>,
  message: In,
  ...options: Options<Args, T>
) => Effect.Effect<Stepped<E>, never, Exclude<R, State.Any | State.Write>> = (
  program: object,
  message: unknown,
  options?: { readonly states?: ReadonlyArray<Given>; readonly args?: unknown },
): any =>
  runAlone(partsOf(program), message, { states: options?.states ?? [], args: options?.args });
