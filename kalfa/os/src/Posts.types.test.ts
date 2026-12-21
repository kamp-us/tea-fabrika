import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { SendDoor } from "./index.ts";
import type { projectPosts } from "./Posts.ts";
import type { Operation } from "./RoutingLedger.ts";

it("P1 type: decisions require the door and only arrival carries words", () => {
  type Decide = ReturnType<typeof projectPosts>["decide"];
  expectTypeOf<Effect.Services<ReturnType<Decide>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Extract<Operation, { _tag: "post" }>["words"]>().toEqualTypeOf<string>();
  expectTypeOf<
    "words" extends keyof Extract<Operation, { _tag: "settle" }> ? true : false
  >().toEqualTypeOf<false>();
});

it("R1 type: project changes and pages require the door and take no member or draft", () => {
  type Client = ReturnType<typeof projectPosts>["client"];
  expectTypeOf<Effect.Services<ReturnType<Client["change"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Client["page"]>>>().toEqualTypeOf<SendDoor>();
  type Page = Extract<Operation, { _tag: "page" }>["request"];
  type Range = "_tag" | "read" | "after" | "head";
  expectTypeOf<keyof Extract<Page, { _tag: "history" }>>().toEqualTypeOf<Range>();
  expectTypeOf<keyof Extract<Page, { _tag: "personal" }>>().toEqualTypeOf<Range>();
  expectTypeOf<keyof Extract<Page, { _tag: "updates" }>>().toEqualTypeOf<Range | "join">();
  expectTypeOf<Parameters<Client["page"]>[0]>().toEqualTypeOf<Page>();
  type Change = Extract<Operation, { _tag: "changeMembership" }>["change"];
  expectTypeOf<keyof Change>().toEqualTypeOf<"_tag" | "read" | "expected" | "send" | "sentAt">();
  expectTypeOf<keyof Parameters<Client["change"]>[0]>().toEqualTypeOf<
    "_tag" | "read" | "expected" | "local" | "sentAt"
  >();
});
