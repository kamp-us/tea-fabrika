import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { Runner } from "./node.ts";
import type { SendDoor } from "./Tree.ts";

it("S1 type: attached shares require the file door and take only the offer and answer", () => {
  type Connection = Effect.Success<ReturnType<Runner<[]>["attach"]>>;
  type Shares = Effect.Success<ReturnType<Connection["connect"]>>["shares"];
  type Preview = ReturnType<Shares["preview"]>;
  type Choose = ReturnType<Shares["choose"]>;
  type Lookup = ReturnType<Shares["lookup"]>;
  expectTypeOf<Effect.Services<Preview>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<Choose>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<Lookup>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Parameters<Shares["choose"]>>().toEqualTypeOf<
    [
      | { readonly _tag: "share"; readonly offer: string }
      | { readonly _tag: "cancel"; readonly offer: string },
    ]
  >();
  expectTypeOf<Effect.Success<Choose>>().toEqualTypeOf<Effect.Success<Lookup>>();
  expectTypeOf<Effect.Success<Choose>>().toEqualTypeOf<
    | { readonly _tag: "waiting" }
    | { readonly _tag: "ended" }
    | { readonly _tag: "delivered"; readonly receipt: string }
  >();
  expectTypeOf<keyof Effect.Success<Preview>>().toEqualTypeOf<
    | "offer"
    | "file"
    | "text"
    | "name"
    | "requester"
    | "room"
    | "agent"
    | "start"
    | "role"
    | "job"
    | "session"
    | "reference"
    | "delivery"
  >();
  expectTypeOf<keyof Shares>().toEqualTypeOf<"preview" | "choose" | "lookup">();
});
