import { expectTypeOf, it } from "@effect/vitest";
import { Effect, Result } from "effect";

import { browse, Directory, RoomDoor } from "./index.ts";

it.effect("T1 type: a bare browse needs the room door", () => {
  const waiting = browse(new Directory(), "/");
  expectTypeOf<Effect.Services<typeof waiting>>().toEqualTypeOf<RoomDoor>();
  const ready = Effect.provideService(waiting, RoomDoor, { check: () => Result.void });
  expectTypeOf<Effect.Services<typeof ready>>().toEqualTypeOf<never>();
  return ready.pipe(Effect.asVoid);
});
