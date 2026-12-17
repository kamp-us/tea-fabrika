// Ticket 2712, kalfa/config (today's tooling), slice 1: D5 of the approved plan (.kalfa/quests/kalfa-config-2712-PLAN.md),
// the type law, written first. Only the compiler judges it: Vitest does not typecheck, so the body holds type checks
// only, and the package's `typecheck` reads this file.
//
// Plant (run once, never kept): decode to `Schema.Duration` in the schema, as `Schema.DurationFromString`: the value is
// no plain data, so `Setting.make` does not compile and the exact-type line fails.
import { expectTypeOf, it } from "@effect/vitest";

import { Setting } from "./index.ts";

const wait = Setting.make("demo.wait", Setting.DurationText).pipe(
  Setting.withDefault("10 seconds"),
);

it("D5 type: duration text is a setting's plain data: Setting.make takes Setting.DurationText, and the setting's value is a string", () => {
  expectTypeOf<Setting.Type<typeof wait>>().toEqualTypeOf<string>();
  expectTypeOf<typeof Setting.DurationText.Type>().toEqualTypeOf<string>();
});
