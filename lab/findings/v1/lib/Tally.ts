/**
 * Tally, a library the author calls inside a handler: it counts. Its number is reversible, so that taking back a save
 * could take back its count. It knows the kernel and nothing else.
 */
import { Effect, Schema } from "effect";

import { State } from "../../../candidates/joined/kalfa/index.ts";

export const make = (name = "tally") =>
  State.library(
    name,
    `Tally.make("${name}")`,
    Effect.map(
      State.make(`${name}/count`, { schema: Schema.Int, defaultValue: () => 0 }),
      (count) => ({
        bump: State.update(count, (n) => n + 1),
        count: State.get(count),
        /** The state itself. A library that keeps this to itself cannot be named by another library's options. */
        state: count,
      }),
    ),
  );
