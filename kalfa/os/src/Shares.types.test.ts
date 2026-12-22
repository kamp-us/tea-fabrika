import { expectTypeOf, it } from "@effect/vitest";
import type { Effect } from "effect";

import type { ProjectHost, Runner } from "./node.ts";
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

it("S8 existing terminal shells require no worker, private operations or new failure", () => {
  type Shell = Parameters<typeof import("./node.ts").terminal>[0];
  type Prompt = Effect.Success<ReturnType<Shell["prompt"]>>;
  type Display = Effect.Success<Prompt["display"]>;
  expectTypeOf<Omit<Display, "questions">>().toExtend<Display>();
  expectTypeOf<Parameters<typeof import("./node.ts").terminal>["length"]>().toEqualTypeOf<3>();
  expectTypeOf<Pick<ProjectHost, "ledger" | "bind">>().toExtend<ProjectHost>();
  expectTypeOf<
    Extract<
      "agentLedger" | "installShares" | "take" | "bindShares" | "contribution",
      keyof Runner<[]>
    >
  >().toBeNever();
  expectTypeOf<Effect.Error<ReturnType<typeof import("./node.ts").terminal>>>().toEqualTypeOf<
    import("./Send.ts").SendFailed | import("effect").PlatformError.PlatformError
  >();
});
