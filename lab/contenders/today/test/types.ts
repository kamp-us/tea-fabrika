import { State } from "@kalfa/program";
import { Schema } from "effect";
export const named = <const N extends string>(name: N) =>
  State.make(`${name}/x`, { schema: Schema.Int, defaultValue: () => 0 });
