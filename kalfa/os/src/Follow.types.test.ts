import { expectTypeOf, it } from "@effect/vitest";
import type { Program } from "@kalfa/program";
import type { Effect } from "effect";

import type { SendDoor } from "./index.ts";
import type { Runner } from "./node.ts";

it("J1 type: the host supplies the door and only a request can enter a follow", () => {
  type Read = Runner<[]>["follow"];
  expectTypeOf<Effect.Services<ReturnType<Read>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Parameters<Read>[0]>().toEqualTypeOf<typeof Program.FollowRequest.Type>();
  expectTypeOf<Effect.Success<ReturnType<Read>>>().toEqualTypeOf<typeof Program.FollowReply.Type>();
  expectTypeOf<typeof Program.FollowReply.Type>().not.toExtend<Parameters<Read>[0]>();
});
