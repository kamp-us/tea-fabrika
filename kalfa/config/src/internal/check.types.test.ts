// Ticket 2057, kalfa/config (new work): SH7 of the approved plan (.kalfa/quests/kalfa-config-foreign-keys-PLAN.md), the
// type law, written first. Only the compiler judges it: the lead's one `pnpm typecheck` reads this file, and Vitest does
// not typecheck, so the body holds type checks only. Each `@ts-expect-error` is a line that must not compile; a plant that
// lets it compile leaves the directive unused, which fails the typecheck. Until `Reader` exists, the import below is the red.
//
// What the code does, as this law holds it to: a file's check is given a `Reader`, a group and what it does with a key no
// setting of the group names, `ignore` or `refuse`. The field has no default, so a caller that forgets it does not compile.
//
// Plant, run once and never kept: make `others` optional on `Reader` with `"ignore"` as the default: the
// `@ts-expect-error` lines compile, tsc red.
import { expectTypeOf, it } from "@effect/vitest";
import { Schema } from "effect";

import { Setting } from "../index.ts";
import * as change from "./change.ts";
import { check, type Group, type Reader } from "./check.ts";
import type { Loaded, Names } from "./place.ts";
import { load } from "./start.ts";
import { toml } from "./toml.ts";

const port = Setting.make("a.port", Schema.Int).pipe(
  Setting.withDefault(1),
  Setting.withDescription("A port."),
);

/** A group with no word about the keys around its settings. */
const plain = { app: "demo", settings: [port] } satisfies Group;

const place = {
  file: "repo",
  names: { repo: ".demo/demo.toml", user: "~/.demo/demo.toml" },
} as const;

// This function is never called, and it hands every expression back, so none is a dropped Effect.
const refusals = (loaded: Loaded, names: Names) => [
  // @ts-expect-error SH7: a reader with no `others` is not a reader
  { app: "demo", settings: [port] } satisfies Reader,

  // @ts-expect-error SH7: `others` is `ignore` or `refuse`, nothing else
  { app: "demo", settings: [port], others: "maybe" } satisfies Reader,

  // @ts-expect-error SH7: the check reads a reader, not a plain group
  check(plain, "repo", loaded, names),

  // @ts-expect-error SH7: the start's read takes a reader, not a plain group
  load(plain, toml, { version: "1.0.0" }, "demo did not start."),

  // @ts-expect-error SH7: an edit takes a reader, not a plain group
  change.set(plain, toml, place, "", port, 1),
];

it("SH7 type: a reader says what it does with the keys no setting of its group names, `ignore` or `refuse`, and a plain group is not one", () => {
  expectTypeOf(refusals).toBeFunction();
  expectTypeOf<Reader["others"]>().toEqualTypeOf<"ignore" | "refuse">();
  expectTypeOf<Reader>().toExtend<Group>();
  expectTypeOf<Group>().not.toExtend<Reader>();
  expectTypeOf({ ...plain, others: "ignore" } as const).toExtend<Reader>();
  expectTypeOf({ ...plain, others: "refuse" } as const).toExtend<Reader>();
});
