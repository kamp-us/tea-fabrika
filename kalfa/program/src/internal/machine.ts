import { Cmd, Machine } from "@demlik/tea/effect";
import { Schema } from "effect";
import type { Message } from "./step.ts";

/** What a process keeps: one key per state name, each holding that state's encoded value. */
const Model = Schema.Record(Schema.String, Schema.Unknown);

/** A message arrived from the input stream. */
const Input = Schema.TaggedStruct("input", { message: Schema.Unknown });

/** One step's work: the message, and the Model it starts from. It answers the step's writes, all at once. */
const Step = Cmd.make("step", {
  input: Schema.Struct({ message: Schema.Unknown, states: Model }),
  ok: Schema.Struct({ writes: Model }),
  err: [],
});

/** The program's init: it starts from the empty Model, so every state reads its first value, and answers its writes, all at once. */
const Init = Cmd.make("init", {
  input: Schema.Struct({}),
  ok: Schema.Struct({ writes: Model }),
  err: [],
});

/** What a process tells its machine at boot: whether its program has an init. */
interface Boot {
  readonly hasInit: boolean;
}

/** The shape of `Boot`, for the machine's types: the run passes the real one. */
const bootShape: Boot = { hasInit: false };

/**
 * The machine every process runs. At birth, a program with an init runs it once, as a Cmd of boot, and its writes come back as one result;
 * a process that loaded a saved Model does not run it again. Then a message becomes one step, and the step's writes come back as one
 * result that is folded into the Model at once. Tags are made by the schemas above, never written by hand.
 */
export const machine = Machine.make({
  model: Model,
  msg: Input,
  cmds: [Step, Init],
  types: { ctx: bootShape },
  init: (loaded, boot) => [loaded ?? {}, loaded === null && boot.hasInit ? [Init({})] : []],
  update: {
    input: (model, m) => [model, [Step({ message: m.message, states: model })]],
    step_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    // The step declares no failure, so this never arrives: a step that fails is reported to the run, and nothing is folded.
    step_err: (model) => [model, []],
    init_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    // Nor does init: an init that fails is kept by the run, which stops the start.
    init_err: (model) => [model, []],
  },
});

/** The one message the machine takes for each message of the stream. */
export const arrival = (message: Message) => Input.make({ message });
