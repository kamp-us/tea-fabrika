// K3 on the project as `node.ts` opens it: a real file, with the rules the installed host has and no others.
import { it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect } from "effect";

import { installed } from "./Installed.test-support.ts";
import { house, ownKey, removals } from "./Passkey.test-support.ts";

// Plants: leave out the comparison with the computer's own device key; submit straight to Identity.
it.live.prop(
  "K3 the installed project takes a grant only from a current computer's own key",
  removals,
  ({ draw, ...at }) =>
    Effect.gen(function* () {
      yield* ownKey(yield* house(draw, { open: installed }), at);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 12, full: 25 }) } },
);
