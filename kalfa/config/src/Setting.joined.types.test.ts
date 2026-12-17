// Ticket 3504, kalfa/config (new work): C11 of the approved plan (.kalfa/quests/3504-PLAN.md), the type of `Setting.joined`.
// Only the compiler judges it (`tsc`, and the root `typecheck`): each `@ts-expect-error` is a mistake that must stay a compile
// error, and the body holds type checks only, so the file also runs under vitest by path.
//
// Plant: type `joined` over `Setting.Any` in Declaration.ts: the number line compiles, its `@ts-expect-error` is unused, and
// the exact-type line fails.
import { expectTypeOf, it } from "@effect/vitest";
import { Schema } from "effect";

import { Setting } from "./index.ts";

const joinedTypes = () => {
  const list = Setting.make("l.items", Schema.Array(Schema.String));
  const joined = Setting.joined(list);

  // A joined list keeps the setting's type and its marks.
  expectTypeOf(joined).toEqualTypeOf<typeof list>();
  expectTypeOf(joined.joined).toEqualTypeOf<boolean>();

  const live = Setting.live(list);

  expectTypeOf(Setting.joined(live)).toEqualTypeOf<typeof live>();

  const fileOnly = Setting.fileOnly(list);

  expectTypeOf(Setting.joined(fileOnly)).toEqualTypeOf<typeof fileOnly>();

  // @ts-expect-error a number is not a list, so it cannot be joined
  const number = Setting.joined(Setting.make("a.number", Schema.Int));

  // @ts-expect-error a table is not a list either
  const table = Setting.joined(Setting.make("a.table", Schema.Struct({ a: Schema.Int })));

  expectTypeOf([number, table]).toBeArray();
};

it("C11 type: `Setting.joined` takes a setting whose value is a list, keeps its type and marks, and refuses any other value", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(joinedTypes).toBeFunction();
});
