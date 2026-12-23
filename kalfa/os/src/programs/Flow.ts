import { Process, Program } from "@kalfa/program";

const { Schema } = Program;
/** A process by its id, as the host addresses it. */
const To = Schema.Struct({
  name: Process.Name,
  id: Process.Id,
  computer: Process.Place,
  room: Schema.NonEmptyString,
});
const Answer = Process.StartAnswer.pipe(Schema.toTaggedUnion("_tag"));
export const Input = Schema.TaggedUnion({
  start: {
    alias: Schema.optionalKey(Schema.NonEmptyString),
    start: Schema.Struct({
      program: Schema.Struct({
        name: Schema.NonEmptyString,
        version: Schema.NonEmptyString,
        source: Schema.Struct({ room: Schema.NonEmptyString, registration: Schema.NonEmptyString }),
      }),
      args: Schema.JsonObject,
      bindings: Schema.Array(
        Schema.Union([
          Schema.Struct({
            role: Schema.NonEmptyString,
            to: To,
            /** Nobody chose it: the project's start file has a process of the role's name, so the script's own program is still the one meant. */
            project: Schema.optionalKey(Schema.Literal(true)),
          }),
          // An earlier build saved only the name. It names no process, so it lends none.
          Schema.Struct({ role: Schema.NonEmptyString, actor: Schema.NonEmptyString }),
        ]),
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
/**
 * The processes a line lends its script, by role, each with the last change of version it had made when the line was accepted. Admission
 * saves it beside the line, never the sender. A process that had made none is left out.
 */
export const Changes = Schema.Record(Schema.String, Schema.NonEmptyString);
export const Outcome = Schema.TaggedUnion({
  started: { id: Process.Id },
  refused: { reason: Schema.Literals(["occupied", "invalid"]) },
});
export class FlowSteps extends Program.Service<
  FlowSteps,
  (
    input: typeof Input.Type,
    step: Program.Step["Service"],
  ) => Program.Effect<
    | {
        readonly child: Parameters<typeof Process.startChild>[0];
        readonly record: (result: typeof Outcome.Type) => Program.Effect<void>;
      }
    | undefined
  >
>()("@kalfa/os/FlowSteps") {}

/** A line receipt says nothing about ownership. Only this delivery's journaled start can win. */
export const decide = (input: typeof Input.Type) =>
  Program.gen(function* () {
    const selection = yield* (yield* FlowSteps)(input, yield* Program.Step);
    if (!selection) return;
    const { child, record } = selection;
    const answer = yield* Process.startChild(child);
    const refused = Outcome.cases.refused.make;
    const occupied = () => refused({ reason: "occupied" });
    yield* record(
      Answer.match(answer, {
        already_present: occupied,
        already_started: occupied,
        not_started: () => refused({ reason: "invalid" }),
        started: ({ id }) => {
          if (!id) throw new Error("missing registration");
          return Outcome.cases.started.make({ id });
        },
      }),
    );
  });
