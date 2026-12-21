import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { Runner } from "./node.ts";
import type { SendDoor } from "./Tree.ts";

it("F1 type: only the door can supply authority, and revisions are distinct", () => {
  type Files = NonNullable<Runner<[]>["files"]>;
  type Save = ReturnType<Files["save"]>;
  type Saved = Effect.Success<Save>;
  expectTypeOf<Effect.Services<Save>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Files["read"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Files["diagnostics"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Files["remove"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<Files["offers"]>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Files["choose"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<keyof Parameters<Files["save"]>[0]>().toEqualTypeOf<
    "request" | "at" | "text" | "base"
  >();
  expectTypeOf<Saved["revision"]>().not.toMatchTypeOf<Saved["id"]>();
  expectTypeOf<Saved["id"]>().not.toMatchTypeOf<Saved["revision"]>();
  expectTypeOf<
    Extract<keyof Files, "issuer" | "db" | "ledger" | "content">
  >().toEqualTypeOf<never>();
});
