import { Cmd, Machine } from "@demlik/tea/effect";
import { Effect, Schema } from "effect";

import { DeliveryId, Metadata } from "../Step.ts";
import { Ticket } from "./deferred.ts";
import { Private, refusedEnd } from "./schemas.ts";
import { Publication } from "./step.ts";
import { applied, Changes, KeptRef, Link, Timer } from "./timers.ts";
import { Key } from "./tool.ts";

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

/** A use number or inbox revision: a whole number from 1. */
const Positive = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** The first part of a deferred use, durable before its first outside call. */
const Requested = Schema.TaggedStruct("requested", {
  id: Id,
  use: Positive,
  tool: Schema.String,
  params: Schema.Json,
  token: Schema.declare(Schema.is(Ticket)),
  key: Schema.declare(Schema.is(Key)),
  source: Schema.optionalKey(Slots),
  link: Schema.optionalKey(Link),
});
export type Requested = typeof Requested.Type;

/** The second part records the return separately so an unfinished step can skip the call. */
const Returned = Schema.TaggedStruct("returned", {
  id: Id,
  use: Positive,
  failure: Schema.optionalKey(Schema.Json),
});
const Part = Schema.Union([Answered, Requested, Returned]);
export type Part = typeof Part.Type;

/**
 * What a process keeps: its states, the tool answers of the steps that may still run again, by delivery id, its timers, in start order, and
 * the last inbox revision it took. A step's answers stay until a later step answers: a step answered but not yet confirmed runs again and
 * needs them. A process with no timer has no `timers` key, so a log written before timers reads as none; a process that never took a message
 * from an inbox has no `inbox` key, so a log written before it reads as none too.
 */
const Model = Schema.Struct({
  states: States,
  answers: Schema.Record(Schema.String, Schema.Array(Part)),
  timers: Schema.optionalKey(Schema.Array(Timer)),
  inbox: Schema.optionalKey(Positive),
  /** The last delivery, kept even for a timeout or local answer that moved no inbox cursor. */
  finished: Schema.optionalKey(Id),
  /** That delivery ended the program by failing, so it shows nothing. This is what its `refused` entry names. */
  refused: Schema.optionalKey(Schema.String),
  /** The latest replay's output can still be missing from the host after journal confirmation. */
  replayed: Schema.optionalKey(
    Schema.Struct({ id: Id, refusal: Schema.optionalKey(Schema.String) }),
  ),
});

export type Model = typeof Model.Type;

/** The last inbox revision a Model took: 0 when it took none. */
export const cursorOf = (model: Model): number => model.inbox ?? 0;

/**
 * A message arrived from the input stream, in its JSON form, with its delivery id and metadata. They ride with the message, so a step run
 * again reads the ones its first run read. The machine reads neither.
 */
const Input = Schema.TaggedStruct("input", {
  message: Schema.Json,
  id: Id,
  metadata: Slots,
  /** The writer's span, from the entry's trace slot: the step links to it, in this life or a later one. */
  link: Schema.optionalKey(Link),
  /**
   * The inbox revision the message came from, when a host that sleeps took it from its inbox: kept in the same record as the message, so a
   * host cut after the record was kept knows the entry was taken, and one cut before it takes the entry again.
   */
  inbox: Schema.optionalKey(Positive),
});

export type Input = typeof Input.Type;

/** An unmatched answer in the inbox moves the cursor without starting a step. */
export const Ignored = Schema.TaggedStruct("ignored", { inbox: Positive });
const Work = { request: Requested, failure: Schema.optionalKey(Schema.Json) };
const HandoffWork = Schema.TaggedStruct("handoff", Work);
export const Handoff = Cmd.make("handoff", { input: Schema.Struct(Work), ok: Input, err: [] });

/**
 * A due timer, handed in by the life: its ref, its `Timeout` in its JSON form, and the delivery id of the step that handles it. The machine
 * takes the timer out and starts that step in one fold, so a timeout comes once, even when its step is cut and runs again.
 */
export const Fired = Schema.TaggedStruct("fired", {
  ref: KeptRef,
  message: Schema.Json,
  id: Id,
  source: Schema.optionalKey(Slots),
  skip: Schema.optionalKey(Schema.Literal(true)),
});

/** What a step starts from: the message, its delivery id and metadata, the Model's states, and a timeout's link to its starter. */
const StepFields = {
  message: Schema.Json,
  id: Id,
  metadata: Slots,
  source: Schema.optionalKey(Slots),
  states: States,
  request: Schema.optionalKey(Link),
  link: Schema.optionalKey(Link),
};

/** One step's work, as the log keeps it. */
const StepWork = Schema.TaggedStruct("step", StepFields);

/** The init's work, as the log keeps it: nothing but its tag. */
const InitWork = Schema.TaggedStruct("init", {});

/**
 * One step's work. It answers the step's writes, all at once, or `dropped`: a typed error, which folds nothing. A typed error is an answer,
 * so the log confirms its step and it never runs again. Its `Cause` is not JSON, so it never goes on the log: the run keeps it.
 */
/** What a step or an init ends with: its writes, and what it did to the timers, when it touched any. */
const Ended = Schema.Struct({
  writes: States,
  events: Schema.optionalKey(Schema.Array(Publication)),
  timers: Schema.optionalKey(Changes),
  finish: Schema.optionalKey(Schema.Literal(true)),
  replayed: Schema.optionalKey(Schema.Literal(true)),
  /** The step failed and ended a program that answers once. The reason is for whoever asked, and never an event. */
  refused: Schema.optionalKey(Private),
});

export type Ended = typeof Ended.Type;

export const Success = Schema.TaggedStruct("step_ok", {
  at: Schema.Finite,
  cmd: StepWork,
  value: Ended,
});

const Step = Cmd.make("step", {
  input: Schema.Struct(StepFields),
  ok: Ended,
  err: ["dropped"],
});

/** The program's init: it starts from the empty Model, so every state reads its first value, and answers its writes, all at once. */
const Init = Cmd.make("init", {
  input: Schema.Struct({}),
  ok: Ended,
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

/** The Model with its timers, and no `timers` key when there are none. */
const withTimers = (model: Model, timers: ReadonlyArray<Timer>): Model => {
  const { timers: _old, ...rest } = model;

  return timers.length === 0 ? rest : { ...rest, timers };
};

/** The Model after a body that ended well: its writes over the states, and its timer changes, when it made any. */
const folded = (model: Model, ended: typeof Ended.Type, answers: Model["answers"]): Model => {
  const states = { ...model, states: { ...model.states, ...ended.writes }, answers };

  return ended.timers === undefined
    ? states
    : withTimers(states, applied(model.timers ?? [], ended.timers));
};

/** The same successful transition runs live and when reading an answer left by a released process. */
export const applySuccess = (model: Model, answer: typeof Success.Type): Model => {
  const { replayed: _, ...before } = model;
  const next = folded(
    answer.value.replayed ? { ...before, replayed: { id: answer.cmd.id } } : before,
    answer.value,
    keepOnly(model.answers, answer.cmd.id),
  );
  return answer.value.finish
    ? {
        ...next,
        finished: answer.cmd.id,
        ...(answer.value.refused
          ? { refused: answer.value.refused.tag ?? refusedEnd.reason.class }
          : {}),
      }
    : next;
};

const advance = (model: Model, inbox: number | undefined): Model =>
  inbox === undefined ? model : { ...model, inbox: Math.max(model.inbox ?? 0, inbox) };

/** An ordinary input or an admitted answer starts from the states at admission. */
const start = (model: Model, m: Input, request?: Link): [Model, Array<ReturnType<typeof Step>>] => [
  advance(model, m.inbox),
  [
    Step({
      message: m.message,
      id: m.id,
      metadata: m.metadata,
      states: model.states,
      ...(m.link === undefined ? {} : { link: m.link }),
      ...(request === undefined ? {} : { request }),
    }),
  ],
];

const save = (model: Model, m: Part): Model => ({
  ...model,
  answers: {
    ...model.answers,
    [m.id]: [
      ...(model.answers[m.id] ?? []).filter((one) => one.use !== m.use || one._tag !== m._tag),
      m,
    ],
  },
});

const isReplayRefusal = Schema.is(Schema.TaggedStruct("dropped", { refusal: Schema.String }));

/**
 * The machine every process runs. At birth, a program with an init runs it once, as a Cmd of boot, and its writes come back as one result;
 * a process that loaded a saved Model does not run it again. Then a message becomes one step, and the step's writes come back as one
 * result that is folded into the Model at once. A quick answer or both parts of a deferred use stay under the step's delivery id
 * until a later step answers. Each deferred use leaves an independent command outstanding until a reply starts a new step.
 */
export const machine = Machine.make({
  model: Model,
  msg: Schema.Union([Input, Answered, Requested, Returned, Ignored, Fired]),
  cmds: [Step, Init, Handoff],
  types: { ctx: bootShape },
  init: (loaded, boot) => [
    loaded ?? { states: {}, answers: {} },
    loaded === null && boot.hasInit ? [Init({})] : [],
  ],
  update: {
    // The inbox cursor moves with the record of the message it took, never back: a resend of an older revision leaves it where it is.
    input: (model, m) => start(model, m),
    ignored: (model, m) => [advance(model, m.inbox), []],
    answered: (model, m) => [save(model, m), []],
    requested: (model, m) => [save(model, m), []],
    returned: (model, m) => {
      const request = model.answers[m.id]?.find(
        (one) => one.use === m.use && one._tag === "requested",
      );
      if (request?._tag !== "requested") throw new Error("hand-off returned without its request");
      return [
        save(model, m),
        [Handoff({ request, ...(m.failure === undefined ? {} : { failure: m.failure }) })],
      ];
    },
    handoff_ok: (model, m) => start(model, m.value, m.cmd.request.link),
    handoff_err: (model) => [model, []],
    // The timer leaves the Model in the fold that starts its step. A ref not there starts nothing: the life checks first.
    fired: (model, m) => {
      const timers = model.timers ?? [];
      const timer = timers.find((one) => one.ref === m.ref);

      if (timer === undefined) {
        return [model, []];
      }

      const source = timer.metadata ?? m.source;
      const link = timer.link === undefined ? {} : { link: timer.link };

      return [
        withTimers(
          model,
          timers.filter((one) => one !== timer),
        ),
        m.skip
          ? []
          : [
              Step({
                message: m.message,
                id: m.id,
                // A timeout is a system delivery. Only the driver sees who started the timer.
                metadata: {},
                ...(source ? { source } : {}),
                states: model.states,
                ...link,
              }),
            ],
      ];
    },
    step_ok: (model, m) => [applySuccess(model, m), []],
    // A typed error: nothing is folded, and the next message starts from the values before it.
    step_err: (model, m) => {
      const { replayed: _, ...before } = model;
      return [
        {
          ...before,
          answers: keepOnly(model.answers, m.cmd.id),
          ...(isReplayRefusal(m.error)
            ? { replayed: { id: m.cmd.id, refusal: m.error.refusal } }
            : {}),
        },
        [],
      ];
    },
    init_ok: (model, m) => [folded(model, m.value, model.answers), []],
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
export const arrival = (
  program: string,
  message: Schema.Json,
  id: unknown,
  metadata: unknown,
  link?: Link,
  inbox?: number,
) => {
  if (!isId(id)) {
    return Effect.die(
      new Error(`program ${program}: a delivery id must be 1 to 255 letters, digits, -, _, . or :`),
    );
  }

  if (!isSlots(metadata)) {
    return Effect.die(
      new Error(`program ${program}: a delivery's metadata must be a record of JSON values`),
    );
  }

  return Effect.succeed(
    Input.make({
      message,
      id,
      metadata,
      ...(link === undefined ? {} : { link }),
      ...(inbox === undefined ? {} : { inbox }),
    }),
  );
};

/** The answer a typed error leaves on the log. */
export const dropped = { _tag: "dropped" } as const;

/** A schema as the log reads it: a check, which gives the value back as the log wrote it, every key kept. */
const reader = <A>(schema: Schema.Codec<A, unknown>) => ({
  safeParse: (
    raw: unknown,
  ): { readonly success: true; readonly data: A } | { readonly success: false } =>
    Schema.is(schema)(raw) ? { success: true, data: raw } : { success: false },
});

/** An answer, as the log keeps it: when it was made, the work it answers, and what it says. */
const answers = (tag: "step" | "init", work: typeof StepWork | typeof InitWork) => [
  Schema.TaggedStruct(`${tag}_ok`, { at: Schema.Finite, cmd: work, value: Ended }),
  Schema.TaggedStruct(`${tag}_err`, { at: Schema.Finite, cmd: work, error: Schema.Json }),
];

/** What the log of a process holds: its Model, each message the machine took, a step's answer and a tool use's included, and each piece of work. */
export const logged = {
  state: reader(Model),
  message: reader(
    Schema.Union([
      Input,
      Answered,
      Requested,
      Returned,
      Ignored,
      Schema.TaggedStruct("handoff_ok", { at: Schema.Finite, cmd: HandoffWork, value: Input }),
      Schema.TaggedStruct("handoff_err", {
        at: Schema.Finite,
        cmd: HandoffWork,
        error: Schema.Json,
      }),
      Fired,
      ...answers("step", StepWork),
      ...answers("init", InitWork),
    ]),
  ),
  command: reader(Schema.Union([StepWork, InitWork, HandoffWork])),
};
