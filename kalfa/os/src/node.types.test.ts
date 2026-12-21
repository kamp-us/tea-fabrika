import { expectTypeOf, it } from "@effect/vitest";
import type { Door, Target } from "@kalfa/kernel";
import { Process, Program, Tool } from "@kalfa/program";
import { Context, Effect, Schema, type Scope } from "effect";

import { open } from "./node.ts";

class Doer extends Context.Service<Doer, Effect.Effect<void>>()("test/Doer") {}
const ask = Tool.deferred("ask", {
  parameters: Schema.Int,
  success: Schema.Int,
  error: Schema.String,
  execute: () => Effect.flatten(Doer),
});
const program = Program.make("job").pipe(Program.inputs(ask.answer, () => Effect.void));
const witness = (
  options: Parameters<typeof open<readonly [typeof program]>>[0],
  target: typeof Target.Type,
  id: typeof Process.Id.Type,
) => {
  const file = open(options);
  expectTypeOf<Effect.Services<typeof file>>().toEqualTypeOf<Scope.Scope | Doer>();
  return Effect.map(file, (p) => {
    const start = p.start(target, { name: target.name, program });
    const send = p.send({ name: target.name, id }, target.id, {});
    expectTypeOf<Effect.Services<typeof start>>().toEqualTypeOf<Door>();
    expectTypeOf<Effect.Services<typeof send>>().toEqualTypeOf<Door>();
  });
};
it("R1 type: cold work keeps its doer and each command needs a door", () => {
  expectTypeOf(witness).toBeFunction();
});
