import { AgentId, AgentName, HumanId, ProjectId, Sender } from "@kalfa/identity";
import { Door, Target } from "@kalfa/kernel";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, FileSystem, Path, Schema } from "effect";

import { Computer } from "./node.ts";

export const fileOf = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return (yield* Path.Path).join(yield* fs.makeTempDirectoryScoped(), "history.db");
});
export const delivery = Program.DeliveryId.make;
export const started = Schema.decodeUnknownSync(
  Schema.TaggedStruct("started", { id: Process.Id, pid: Process.Pid }),
);
export const waitFor = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let i = 0; i < 2000; i++) {
      if (done()) return;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(new Error("missing delivery"));
  });

const sender = Sender.cases.agent.make({
  id: AgentId.make("test"),
  name: AgentName.make("test"),
  actsFor: HumanId.make("agent"),
});
const project = ProjectId.make("project");
export const allowed = Door.of({ check: () => Effect.succeed({ project, sender }) });
export const target = Target.make({
  room: "room",
  name: Process.Name.make("checks/a"),
  id: delivery("check"),
});
export const Call = Schema.Struct({
  recipient: Process.Id,
  key: Tool.Key,
  token: Schema.Struct({ tool: Schema.String, id: Schema.String }),
});
export const installation = (
  file: string,
  record: (call: typeof Call.Type) => Effect.Effect<void>,
) => {
  const check = Tool.deferred("check", {
    parameters: Schema.Int,
    success: Schema.Int,
    error: Schema.String,
    execute: (_value, key, token) =>
      Effect.gen(function* () {
        const recipient = yield* ProcessLedger.Recipient;
        if (recipient === undefined) return yield* Effect.die("missing process");
        yield* record({ recipient, key, token });
      }),
  });
  const program = Program.make("checks").pipe(
    Program.inputs(Schema.Union([Schema.Int, check.answer]), function* (input) {
      if (typeof input === "number") yield* check(input);
    }),
  );
  const computer = Computer.cases.project.make({ project, place: Process.Place.make("local") });
  return { file, computer, senders: [sender], programs: [program] } as const;
};
