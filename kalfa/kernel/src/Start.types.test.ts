import { expectTypeOf, it } from "@effect/vitest";
import { Journal, Process, Program } from "@kalfa/program";
import { Effect } from "effect";

import { Door, start } from "./index.ts";

it.effect("K1 type: the journal alone cannot run a start", () => {
  const target = {
    room: "room",
    name: Process.Name.make("child"),
    id: Program.DeliveryId.make("first"),
  };
  const echo = Program.make("echo").pipe(
    Program.inputs(Process.Name, () => Effect.void),
    Program.outputs(Process.Name, function* () {
      return yield* Effect.succeed(target.name);
    }),
  );
  const waiting = start(target, echo).pipe(Effect.provide(Journal.layerMemory));
  expectTypeOf<Effect.Services<typeof waiting>>().toEqualTypeOf<Door>();
  expectTypeOf<Effect.Services<typeof waiting>>().not.toEqualTypeOf<never>();
  const ready = waiting.pipe(Effect.provideService(Door, { check: () => Effect.succeed({}) }));
  expectTypeOf<Effect.Services<typeof ready>>().toEqualTypeOf<never>();
  return ready.pipe(Effect.asVoid);
});
