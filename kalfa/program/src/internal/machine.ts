import { Cmd, Machine } from "@demlik/tea/effect";
import { Effect, Schema } from "effect";
import { DeliveryId, Metadata } from "../Step.ts";

/** What a process keeps: one key per state name, each holding that state's value in its JSON form. */
const Model = Schema.Record(Schema.String, Schema.Json);

/**
 * A delivery id and metadata as the machine keeps them: checked, never decoded, so the step reads the same metadata object that was handed
 * in. Both are JSON already, so the log keeps them as they are.
 */
const Id = Schema.declare(Schema.is(DeliveryId));

const Slots = Schema.declare(Schema.is(Metadata));

/**
 * A message arrived from the input stream, in its JSON form, with its delivery id and metadata. They ride with the message, so a step run
 * again reads the ones its first run read. The machine reads neither.
 */
const Input = Schema.TaggedStruct("input", { message: Schema.Json, id: Id, metadata: Slots });

/** One step's work, as the log keeps it: the message, its delivery id and metadata, and the Model it starts from. */
const StepWork = Schema.TaggedStruct("step", { message: Schema.Json, id: Id, metadata: Slots, states: Model });

/** The init's work, as the log keeps it: nothing but its tag. */
const InitWork = Schema.TaggedStruct("init", {});

/**
 * One step's work. It answers the step's writes, all at once, or `dropped`: a typed error, which folds nothing. A typed error is an answer,
 * so the log confirms its step and it never runs again. Its `Cause` is not JSON, so it never goes on the log: the run keeps it.
 */
const Step = Cmd.make("step", {
  input: Schema.Struct({ message: Schema.Json, id: Id, metadata: Slots, states: Model }),
  ok: Schema.Struct({ writes: Model }),
  err: ["dropped"],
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
    // A typed error: nothing is folded, and the next message starts from the values before it.
    step_err: (model) => [model, []],
    init_ok: (model, m) => [{ ...model, ...m.value.writes }, []],
    // Init declares no failure, so this never arrives: an init that fails stays unconfirmed, and the run keeps its Cause to stop the start.
    init_err: (model) => [model, []],
  },
});

const isId = Schema.is(Id);

const isSlots = Schema.is(Slots);

/**
 * The one message the machine takes for each message of the stream, in its JSON form, with the delivery id and metadata it arrived with.
 * Both are checked here, against the machine's own schemas, since a caller from JavaScript can pass anything: an id that is no delivery id,
 * or metadata that is no record of JSON values, is a defect of the process that names which one was wrong.
 */
export const arrival = (program: string, message: Schema.Json, id: unknown, metadata: unknown) => {
  if (!isId(id)) {
    return Effect.die(new Error(`program ${program}: a delivery id must be 1 to 255 letters, digits, -, _, . or :`));
  }

  if (!isSlots(metadata)) {
    return Effect.die(new Error(`program ${program}: a delivery's metadata must be a record of JSON values`));
  }

  return Effect.succeed(Input.make({ message, id, metadata }));
};

/** The answer a typed error leaves on the log. */
export const dropped = { _tag: "dropped" } as const;

/** A schema as the log reads it: a check, which gives the value back as the log wrote it, every key kept. */
const reader = <A>(schema: Schema.Codec<A, unknown>) => ({
  safeParse: (raw: unknown): { readonly success: true; readonly data: A } | { readonly success: false } =>
    Schema.is(schema)(raw) ? { success: true, data: raw } : { success: false },
});

/** An answer, as the log keeps it: when it was made, the work it answers, and what it says. */
const answers = (tag: "step" | "init", work: typeof StepWork | typeof InitWork) => [
  Schema.TaggedStruct(`${tag}_ok`, { at: Schema.Finite, cmd: work, value: Schema.Struct({ writes: Model }) }),
  Schema.TaggedStruct(`${tag}_err`, { at: Schema.Finite, cmd: work, error: Schema.Json }),
];

/** What the log of a process holds: its Model, each message the machine took, an answer included, and each piece of work. */
export const logged = {
  state: reader(Model),
  message: reader(Schema.Union([Input, ...answers("step", StepWork), ...answers("init", InitWork)])),
  command: reader(Schema.Union([StepWork, InitWork])),
};
