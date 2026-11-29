// Pushes: how a commit leaves the laptop (every commit is pushed when it is made, with a draft pull request from the first commit). The push
// sends it, never forced. This file is the contract only (a service file holds only its contract, and each layer is its own file): `PushesProcess.layer`
// runs botpush.mjs, `PushesTest.layer` answers from memory. Today's lead tooling.
import { Context, Schema } from "effect";
import type { Effect } from "effect";

/** The push did not happen: refused by GitHub, no step notes, no key, or no network. */
export class PushRefused extends Schema.TaggedError<PushRefused, { readonly brand: unique symbol }>()("PushRefused", {
  reason: Schema.String,
}) {}

export class Pushes extends Context.Service<
  Pushes,
  {
    /** Pushes `head` to `branch` on origin, with the step notes, from the checkout `dir`. */
    readonly push: (dir: string, branch: string, head: string) => Effect.Effect<void, PushRefused>;
  }
>()("lead/pr/Pushes") {}
