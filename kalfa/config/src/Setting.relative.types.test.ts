// Ticket 3505, kalfa/config (new work): C5 of the approved plan (.kalfa/quests/3505-PLAN.md), the type of
// `Setting.relative`. Only the compiler judges it (`tsc`, and the root `typecheck`): each `@ts-expect-error` is a mistake
// that must stay a compile error, and the body holds type checks only, so the file also runs under vitest by path.
//
// Plant: type `relative`'s rebase over `unknown` in Declaration.ts: the wrong-type lines compile, each
// `@ts-expect-error` is unused, and the exact-type line fails.
import { expectTypeOf, it } from "@effect/vitest";
import { Schema } from "effect";

import { Setting } from "./index.ts";

const relativeTypes = () => {
  const text = Setting.make("p.text", Schema.String);
  const rebased = Setting.relative((value: string, folder: string) => `${folder}${value}`)(text);

  // A relative setting keeps the setting's type and its marks.
  expectTypeOf(rebased).toEqualTypeOf<typeof text>();

  const live = Setting.live(text);

  expectTypeOf(
    Setting.relative((value: string, folder: string) => `${folder}${value}`)(live),
  ).toEqualTypeOf<typeof live>();

  const list = Setting.joined(Setting.make("l.items", Schema.Array(Schema.String)));

  expectTypeOf(
    Setting.relative((items: ReadonlyArray<string>, folder: string): ReadonlyArray<string> =>
      items.map((item) => `${folder}${item}`),
    )(list),
  ).toEqualTypeOf<typeof list>();

  // @ts-expect-error a rebase that gives a number for a text setting
  const gives = Setting.relative((value: string, folder: string) => value.length + folder.length)(
    text,
  );

  // @ts-expect-error a rebase of numbers on a text setting
  const takes = Setting.relative((value: number, folder: string) => `${value}${folder}`)(text);

  // @ts-expect-error the folder is text
  const folder = Setting.relative((value: string, folder: number) => `${value}${folder}`)(text);

  expectTypeOf([gives, takes, folder]).toBeArray();
};

it("C5 type: `Setting.relative` takes a rebase of the setting's own type and keeps the setting's type and marks", () => {
  // These compile-time laws need tsc, which the lead runs after the build.
  expectTypeOf(relativeTypes).toBeFunction();
});
