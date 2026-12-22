import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { projectPosts } from "./Posts.ts";
import type { Read } from "./Read.ts";
import type { ExportChoice, ExportFile, Operation } from "./RoutingLedger.ts";
import type { SendFailed } from "./Send.ts";
import type { SendDoor } from "./Tree.ts";

it("E1 type: the door owns the export and the caller supplies only a read and choice", () => {
  type Export = ReturnType<typeof projectPosts>["client"]["exportRoom"];
  expectTypeOf<Parameters<Export>>().toEqualTypeOf<[Read, typeof ExportChoice.Type]>();
  expectTypeOf<ReturnType<Export>>().toEqualTypeOf<
    Effect.Effect<typeof ExportFile.Type, SendFailed, SendDoor>
  >();
  expectTypeOf<keyof Extract<Operation, { _tag: "exportRoom" }>>().toEqualTypeOf<
    "_tag" | "read" | "choice" | "attempt" | "agent"
  >();
  expectTypeOf<keyof typeof ExportChoice.Type>().toEqualTypeOf<"format" | "includeMine">();
});
