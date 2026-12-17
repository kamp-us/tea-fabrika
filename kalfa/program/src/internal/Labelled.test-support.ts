import type { Stream } from "effect";

import type { Journal } from "../Journal.ts";
import type { Program } from "../Program.ts";
import type * as State from "../State.ts";
import type { Delivery } from "../Step.ts";
import { hasArgs, partsOf } from "./parts.ts";
import { type InitError, type Labelled, runProcess } from "./process.ts";

/**
 * Inside the package only, for its laws: a program's run call, giving each output, and each step refused with its typed error, with the delivery id of the
 * step. It takes a program with no args; the public run call gives the shown values alone. Only tests and test support call it, so it lives here.
 */
export const labelled: <Name extends string, Args, In, Out, E, R, I>(
  program: Program<Name, Args, In, Out, E, R, I>,
  ...args: [Args] extends [never] ? [] : [args: Args]
) => <E2, R2>(
  input: Stream.Stream<In | Delivery<In>, E2, R2>,
) => Stream.Stream<
  Labelled<Out>,
  E2 | InitError<I>,
  Exclude<R, State.Any | State.Write> | R2 | Journal
> =
  (program: object, ...args: ReadonlyArray<unknown>) =>
  (input: Stream.Stream<unknown, unknown, unknown>): any => {
    const parts = partsOf(program);

    return runProcess(parts, { args: args[0], hasArgs: hasArgs(parts) }, input);
  };
