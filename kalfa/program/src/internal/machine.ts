import { Cmd, Machine } from "@demlik/tea/effect";
import { Effect, Schema } from "effect";
import { DeliveryId, Metadata } from "../Step.ts";

/** A process's states: one key per state name, each holding that state's value in its JSON form. */
const States = Schema.Record(Schema.String, Schema.Json);

/**
 * A delivery id and metadata as the machine keeps them: checked, never decoded, so the step reads the same metadata object that was handed
 * in. Both are JSON already, so the log keeps them as they are.
 */
const Id = Schema.declare(Schema.is(DeliveryId));

const Slots = Schema.declare(Schema.is(Metadata));

/** What one tool use ended with, in its JSON form: its success, or a typed error the tool lists. A defect is no answer. */
const Answer = Schema.Union([
  Schema.TaggedStruct("success", { value: Schema.Json }),
  Schema.TaggedStruct("failure", { error: Schema.Json }),
]);

/**
 * One tool use's answer, as the log keeps it: the step's delivery id, the use's number from 1, the tool's name, its parameters and what it
 * ended with, each in its JSON form. A use writes it on the log before it gives its answer to the step. Only the name is read back (a step
 * run again that uses another tool there is a defect); the parameters are kept so a reader of the journal sees what the step asked.
 */
export const Answered = Schema.TaggedStruct("answered", {
  id: Id,
  use: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
  tool: Schema.String,
  params: Schema.Json,
  answer: Answer,
});

export type Answered = typeof Answered.Type;

/**
 * What a process keeps: its states, and the tool answers of the steps that may still run again, by delivery id. A step's answers stay until
 * a later step answers: a step answered but not yet confirmed runs again and needs them.
 */
const Model = Schema.Struct({ states: States, answers: Schema.Record(Schema.String, Schema.Array(Answered)) });

export type Model = typeof Model.Type;

/**
 * A message arrived from the input stream, in its JSON form, with its delivery id and metadata. They ride with the message, so a step run
 * again reads the ones its first run read. The machine reads neither.
 */
const Input = Schema.TaggedStruct("input", { message: Schema.Json, id: Id, metadata: Slots });

/** One step's work, as the log keeps it: the message, its delivery id and metadata, and the Model it starts from. */
const StepWork = Schema.TaggedStruct("step", { message: Schema.Json, id: Id, metadata: Slots, states: States });

/** The init's work, as the log keeps it: nothing but its tag. */
const InitWork = Schema.TaggedStruct("init", {});

/**
 * One step's work. It answers the step's writes, all at once, or `dropped`: a typed error, which folds nothing. A typed error is an answer,
 * so the log confirms its step and it never runs again. Its `Cause` is not JSON, so it never goes on the log: the run keeps it.
 */
const Step = Cmd.make("step", {
  input: Schema.Struct({ message: Schema.Json, id: Id, metadata: Slots, states: States }),
  ok: Schema.Struct({ writes: States }),
  err: ["dropped"],
});

/** The program's init: it starts from the empty Model, so every state reads its first value, and answers its writes, all at once. */
const Init = Cmd.make("init", {
  input: Schema.Struct({}),
  ok: Schema.Struct({ writes: States }),
  err: [],
});

/** What a process tells its machine at boot: whether its program has an init. */
interface Boot {
  readonly hasInit: boolean;
}

/** The shape of `Boot`, for the machine's types: the run passes the real one. */
const bootShape: Boot = { hasInit: false };

/** The answers the Model keeps once the step `id` answered: that step's, when it has any, and no earlier step's. */
const keepOnly = (answers: Model["answers"], id: string): Model["answers"] => {
  const kept = answers[id];

  return kept === undefined ? {} : { [id]: kept };
};

/**
 * The machine every process runs. At birth, a program with an init runs it once, as a Cmd of boot, and its writes come back as one result;
 * a process that loaded a saved Model does not run it again. Then a message becomes one step, and the step's writes come back as one
 * result that is folded into the Model at once. A tool use's answer arrives before its step's, and is kept under the step's delivery id,
 * one per use, until a later step answers. Tags are made by the schemas above, never written by hand.
 */
export const machine = Machine.make({
  model: Model,
  msg: Schema.Union([Input, Answered]),
  cmds: [Step, Init],
  types: { ctx: bootShape },
  init: (loaded, boot) => [loaded ?? { states: {}, answers: {} }, loaded === null && boot.hasInit ? [Init({})] : []],
  update: {
    input: (model, m) => [model, [Step({ message: m.message, id: m.id, metadata: m.metadata, states: model.states })]],
    // A use sent again folds to the same value: it replaces the one with its number.
    answered: (model, m) => [
      {
        ...model,
        answers: { ...model.answers, [m.id]: [...(model.answers[m.id] ?? []).filter((one) => one.use !== m.use), m] },
      },
      [],
    ],
    step_ok: (model, m) => [
      { states: { ...model.states, ...m.value.writes }, answers: keepOnly(model.answers, m.cmd.id) },
      [],
    ],
    // A typed error: nothing is folded, and the next message starts from the values before it.
    step_err: (model, m) => [{ ...model, answers: keepOnly(model.answers, m.cmd.id) }, []],
    init_ok: (model, m) => [{ ...model, states: { ...model.states, ...m.value.writes } }, []],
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
  Schema.TaggedStruct(`${tag}_ok`, { at: Schema.Finite, cmd: work, value: Schema.Struct({ writes: States }) }),
  Schema.TaggedStruct(`${tag}_err`, { at: Schema.Finite, cmd: work, error: Schema.Json }),
];

/** What the log of a process holds: its Model, each message the machine took, a step's answer and a tool use's included, and each piece of work. */
export const logged = {
  state: reader(Model),
  message: reader(Schema.Union([Input, Answered, ...answers("step", StepWork), ...answers("init", InitWork)])),
  command: reader(Schema.Union([StepWork, InitWork])),
};
