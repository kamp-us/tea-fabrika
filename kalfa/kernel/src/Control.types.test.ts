import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import { type ControlDoor, type ControlFailed, type ControlOutcome, control } from "./index.ts";

it("X9 type: a control needs the host's door", () => {
  expectTypeOf(control).returns.toEqualTypeOf<
    Effect.Effect<ControlOutcome, ControlFailed, ControlDoor>
  >();
});
