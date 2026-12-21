import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Match, Schedule, Schema } from "effect";

import { ProgramVersion } from "../version.ts";

const { to, send } = ProcessLedger.Addressed.fields;
export const Route = Schema.Struct({ to, send });
export const Input = Schema.TaggedUnion({
  start: {
    alias: Schema.optionalKey(Schema.NonEmptyString),
    start: Schema.Struct({
      program: Schema.Struct({
        name: Schema.NonEmptyString,
        version: ProgramVersion,
        source: Schema.Struct({ room: Schema.NonEmptyString, registration: Schema.NonEmptyString }),
      }),
      args: Schema.JsonObject,
      bindings: Schema.Array(
        Schema.Struct({ role: Schema.NonEmptyString, actor: Schema.NonEmptyString }),
      ),
    }),
    selections: Schema.Array(Schema.JsonObject),
  },
  edge: {
    from: Schema.JsonObject,
    to: Schema.JsonObject,
    cap: Schema.optionalKey(Schema.JsonObject),
  },
});
export const Outcome = Schema.TaggedUnion({
  started: { to },
  refused: { reason: Schema.Literals(["occupied", "invalid"]) },
});
export class FlowSteps extends Context.Service<
  FlowSteps,
  (
    input: typeof Input.Type,
    step: Program.Step["Service"],
  ) => Effect.Effect<
    | {
        readonly route: typeof Route.Type;
        readonly child: ProcessLedger.ChildSpec<Program.Any>;
        readonly record: (result: typeof Outcome.Type) => Effect.Effect<void>;
      }
    | undefined
  >
>()("@kalfa/os/FlowSteps") {}

/** A line receipt says nothing about ownership. Only this delivery's journaled start can win. */
export const decide = Effect.fnUntraced(function* (input: typeof Input.Type) {
  const selection = yield* (yield* FlowSteps)(input, yield* Program.Step);
  if (!selection) return;
  const { child, record } = selection;
  const answer = yield* Process.startChild(child);
  const refused = Outcome.cases.refused.make;
  const occupied = () => refused({ reason: "occupied" });
  yield* record(
    Match.valueTags(answer, {
      already_present: occupied,
      already_started: occupied,
      not_started: () => refused({ reason: "invalid" }),
      started: ({ id }) => {
        if (!id) throw new Error("missing registration");
        const { to: receiver } = selection.route;
        return Outcome.cases.started.make({ to: { ...receiver, name: child.name, id } });
      },
    }),
  );
});
export const shared = {
  program: Program.supervise(Program.make("/bin/flow").pipe(Program.inputs(Input, decide)), {
    restart: Schedule.recurs(3),
  }),
  version: ProgramVersion.make("1e487e886eea4c5d6a6ae32b060a0870c3de5356231fdc903a23f3973465a58b"),
};
