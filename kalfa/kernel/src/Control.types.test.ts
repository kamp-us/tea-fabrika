import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import { type ControlDoor, type ControlFailed, type ControlOutcome, control } from "./index.ts";

it("X9 type: a control needs the host's door", () => {
  expectTypeOf(control).returns.toEqualTypeOf<
    Effect.Effect<ControlOutcome, ControlFailed, ControlDoor>
  >();
});

it("P1 type: pause and resume use the installed door and leave exits confirmed", () => {
  type Ask = Parameters<typeof control>[0];
  expectTypeOf<import("./Control.ts").PauseRequest>().toExtend<Ask>();
  expectTypeOf<Omit<import("./Control.ts").ControlRequest, "confirmation">>().not.toExtend<Ask>();
  expectTypeOf(control).returns.toEqualTypeOf<
    Effect.Effect<ControlOutcome, ControlFailed, ControlDoor>
  >();
});
