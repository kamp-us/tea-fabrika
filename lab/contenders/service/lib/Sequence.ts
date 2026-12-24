/** Ids that are never reused and survive a restart. Written against the public surface only. */
import { Schema } from "effect";

import { State } from "../kernel/index.ts";

/** One counter, stored under the name its caller picks. Two sequences with two names do not share a counter. */
export const make = <const Name extends string>(name: Name) => {
  const state = State.make(`${name}/next`, { schema: Schema.Int, defaultValue: () => 1 });
  return { state, next: state.modify((id) => [id, id + 1] as const) };
};
