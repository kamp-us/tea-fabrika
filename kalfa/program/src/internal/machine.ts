import { Cmd, Machine } from "@demlik/tea/effect";
import { Schema } from "effect";

/** What a process keeps: one key per state name, each holding that state's value in its JSON form. */
const Model = Schema.Record(Schema.String, Schema.Json);

/** A message arrived from the input stream, in its JSON form. */
const Input = Schema.TaggedStruct("input", { message: Schema.Json });

/** One step's work, as the log keeps it: the message, and the Model it starts from. */
const StepWork = Schema.TaggedStruct("step", { message: Schema.Json, states: Model });

/**
 * One step's work. It answers the step's writes, all at once, or `dropped`: a typed error, which folds nothing. A typed error is an answer,
 * so the log confirms its step and it never runs again. Its `Cause` is not JSON, so it never goes on the log: the run keeps it.
 */
const Step = Cmd.make("step", {
  input: Schema.Struct({ message: Schema.Json, states: Model }),
  ok: Schema.Struct({ writes: Model }),
  err: ["dropped"],
});

/**
 * The machine every process runs: a message becomes one step, and the step's writes come back as one result that is folded into the Model
 * at once. Tags are made by the schemas above, never written by hand.
 */
export const machine = Machine.make({
  model: Model,
  msg: Input,
  cmds: [Step],
  init: (loaded) => [loaded ?? {}, []],
  update: {
    input: (model, m) => [model, [Step({ message: m.message, states: model })]],
    step_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    // A typed error: nothing is folded, and the next message starts from the values before it.
    step_err: (model) => [model, []],
  },
});

/** The one message the machine takes for each message of the stream, in its JSON form. */
export const arrival = (message: Schema.Json) => Input.make({ message });

/** The answer a typed error leaves on the log. */
export const dropped = { _tag: "dropped" } as const;

/** A schema as the log reads it: a check, which gives the value back as the log wrote it, every key kept. */
const reader = <A>(schema: Schema.Codec<A, unknown>) => ({
  safeParse: (raw: unknown): { readonly success: true; readonly data: A } | { readonly success: false } =>
    Schema.is(schema)(raw) ? { success: true, data: raw } : { success: false },
});

/** When an answer was made, and the work it answers. */
const Answer = { at: Schema.Finite, cmd: StepWork };

/** What the log of a process holds: its Model, each message the machine took, an answer included, and each step's work. */
export const logged = {
  state: reader(Model),
  message: reader(
    Schema.Union([
      Input,
      Schema.TaggedStruct("step_ok", { ...Answer, value: Schema.Struct({ writes: Model }) }),
      Schema.TaggedStruct("step_err", { ...Answer, error: Schema.Json }),
    ]),
  ),
  command: reader(StepWork),
};
