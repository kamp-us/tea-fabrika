import { expectTypeOf, it } from "@effect/vitest";
import type { Door, Target } from "@kalfa/kernel";
import { Process, Program, Tool } from "@kalfa/program";
import { Context, Effect, Schema, type Scope } from "effect";

import type { SendDoor } from "./index.ts";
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
    const shell = p.fabsh({});
    expectTypeOf<Effect.Services<ReturnType<typeof shell.prompt>>>().toEqualTypeOf<
      SendDoor | Scope.Scope
    >();
    expectTypeOf<Effect.Services<ReturnType<typeof shell.exec>>>().toEqualTypeOf<SendDoor>();
    expectTypeOf<Effect.Services<ReturnType<typeof p.step>>>().toEqualTypeOf<SendDoor>();
    // @ts-expect-error the installed host owns the shell's issuer
    void p.fabsh({ issuer: id });
    const start = p.start(target, { name: target.name, program });
    const send = p.send({ name: target.name, id }, target.id, {});
    expectTypeOf<Effect.Services<typeof start>>().toEqualTypeOf<Door>();
    expectTypeOf<Effect.Services<typeof send>>().toEqualTypeOf<SendDoor>();
    const to = { name: target.name, room: target.room, id, computer: options.computer.place };
    const answer = p.submit(to, target.id, {});
    expectTypeOf<Effect.Services<typeof answer>>().toEqualTypeOf<SendDoor>();
    expectTypeOf<Effect.Services<ReturnType<typeof p.find>>>().toEqualTypeOf<SendDoor>();
    expectTypeOf<Parameters<typeof p.submit>["length"]>().toEqualTypeOf<3>();
    // @ts-expect-error an issuer comes from the host
    const forged = () => p.submit({ ...to, issuer: id }, target.id, {});
    expectTypeOf(forged).toBeFunction();
    // @ts-expect-error no raw writer
    void p.ledger;
    return Effect.map(answer, (outcome) => {
      if (outcome._tag === "accepted") return outcome.position;
      // @ts-expect-error only acceptance has a placement
      return outcome.position;
    });
  });
};
it("R1 S1 type: cold work keeps its doer and each command needs a door", () => {
  expectTypeOf(witness).toBeFunction();
});
