import { expectTypeOf, it } from "@effect/vitest";
import type { Door, Target } from "@kalfa/kernel";
import { Process, Program, Tool } from "@kalfa/program";
import { Context, Effect, Schema, type Scope } from "effect";

import type { SendDoor } from "./index.ts";
import { open, type openWith, type ProjectHost } from "./node.ts";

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
  const retained = Program.make("job").pipe(Program.inputs(Schema.Int, () => Effect.void));
  const installed = open({
    ...options,
    programs: [retained, program],
    versions: new Map<Program.Any, string>([
      [retained, "a".repeat(64)],
      [program, "b".repeat(64)],
    ]),
  });
  expectTypeOf<Effect.Services<typeof installed>>().toEqualTypeOf<Scope.Scope | Doer>();
  // @ts-expect-error a description is never executable
  void open({ ...options, programs: [{ name: "job", version: "a".repeat(64) }] });
  expectTypeOf<Effect.Success<typeof installed>["availability"]>().toBeFunction();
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
it("R1 S1 V8 type: cold work keeps its doer and each command needs a door", () => {
  expectTypeOf(witness).toBeFunction();
});

/** An installer written when the host was its Ledger and `bind` alone, as values it takes by name. */
const installer = (host: {
  readonly ledger: ProjectHost["ledger"];
  readonly bind: ProjectHost["bind"];
}) => Effect.as(Effect.succeed(host), Context.empty());
const provides = (use: (provide: Parameters<typeof openWith<readonly [], never>>[1]) => void) => {
  use(installer);
  use(({ ledger, bind }) => installer({ ledger, bind }));
};
/** A host built from its two parts, given apart. */
const hosted = (ledger: ProjectHost["ledger"], bind: ProjectHost["bind"]): ProjectHost => ({
  ledger,
  bind,
});
// Plants: rename `bind` in `ProjectHost`; require `root` in it.
it("ticket 3520 type: an installer that takes the Ledger and `bind` alone still installs, and the two alone are still a `ProjectHost`", () => {
  expectTypeOf(provides).toBeFunction();
  expectTypeOf(hosted).toBeFunction();
});
