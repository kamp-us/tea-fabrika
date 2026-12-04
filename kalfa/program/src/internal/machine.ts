import { Cmd, Machine } from "@demlik/tea/effect";
import { Effect, Schema } from "effect";
import { DeliveryId, Metadata } from "../Step.ts";
import type { Message } from "./step.ts";

/** What a process keeps: one key per state name, each holding that state's encoded value. */
const Model = Schema.Record(Schema.String, Schema.Unknown);

/**
 * A delivery id and metadata as the machine keeps them: checked, never decoded, so the step reads the same metadata object that was handed
 * in, and the engine's messages stay their own saved form.
 */
const Id = Schema.declare(Schema.is(DeliveryId));

const Slots = Schema.declare(Schema.is(Metadata));

/**
 * A message arrived from the input stream, with its delivery id and metadata. They ride with the message, so a step run again reads the ones its
 * first run read. The machine reads neither.
 */
const Input = Schema.TaggedStruct("input", { message: Schema.Unknown, id: Id, metadata: Slots });

/** One step's work: the message, its delivery id and metadata, and the Model it starts from. It answers the step's writes, all at once. */
const Step = Cmd.make("step", {
  input: Schema.Struct({ message: Schema.Unknown, id: Id, metadata: Slots, states: Model }),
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
    input: (model, m) => [model, [Step({ message: m.message, id: m.id, metadata: m.metadata, states: model })]],
    step_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    // The step declares no failure, so this never arrives: a step that fails is reported to the run, and nothing is folded.
    step_err: (model) => [model, []],
    init_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    // Nor does init: an init that fails is kept by the run, which stops the start.
    init_err: (model) => [model, []],
  },
});

const isId = Schema.is(Id);

const isSlots = Schema.is(Slots);

/**
 * The one message the machine takes for each message of the stream, with the delivery id and metadata it arrived with. Both are checked here,
 * against the machine's own schemas, since a caller from JavaScript can pass anything: an id that is no delivery id, or metadata that is no
 * record of JSON values, is a defect of the process that names which one was wrong.
 */
export const arrival = (program: string, message: Message, id: unknown, metadata: unknown) => {
  if (!isId(id)) {
    return Effect.die(new Error(`program ${program}: a delivery id must be 1 to 255 letters, digits, -, _, . or :`));
  }

  if (!isSlots(metadata)) {
    return Effect.die(new Error(`program ${program}: a delivery's metadata must be a record of JSON values`));
  }

  return Effect.succeed(Input.make({ message, id, metadata }));
};
