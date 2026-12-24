// The small declaration the counterexamples and the compile errors use.
import { Program } from "@kalfa/program";
import { Context, Effect, Schema } from "effect";

import { decl } from "./lib.ts";

export const box = {
  role: "box",
  path: [],
  operation: "get",
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Int,
  events: {},
} as const;
export class Box extends Context.Service<Box, Program.Provider<typeof box>>()("probe-a/box") {}
export class Hidden extends Context.Service<Hidden, { readonly go: () => Effect.Effect<void> }>()(
  "probe-a/hidden",
) {}
export const Num = Schema.Struct({ n: Schema.Int }).annotate({ actions: [] });
export const spec = {
  args: {},
  inputs: { first: Num, second: Num },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Box, contract: box }],
} as const;
export const pair = Program.make("pair", spec);
/** Made again from the same parts: another declaration, with the very same type. */
export const twin = Program.make("pair", spec);
export const cousin = Program.make("cousin", spec);
export const Pair = decl(pair);
export const Twin = decl(twin);
export const Cousin = decl(cousin);
export const ok = () => Effect.void;
