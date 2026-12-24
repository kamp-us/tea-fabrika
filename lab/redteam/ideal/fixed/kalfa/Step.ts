/**
 * A step is one input handled all or nothing. Inside a step, code reads through `Reads` and writes through `Writes`.
 * What a finished step did is a `Commit`: a value that Undo, audit and delivery all read.
 */
import { Context, Effect, Schema } from "effect";

/**
 * One state's change in a step: a JSON Patch (upstream `JsonPatch`) from the old encoded value to the new one, and the
 * patch back. The patched document is `{ v: value }`, or `{}` for a state with no saved value, so paths start at `/v`.
 */
export class Write extends Schema.Class<Write>("kalfa/Step/Write")({
  state: Schema.String,
  forward: Schema.Array(Schema.Json),
  backward: Schema.Array(Schema.Json),
  /** [F13] The step that wrote the value this write replaced, and the step whose value stands after it. */
  was: Schema.optionalKey(Schema.Int),
  now: Schema.optionalKey(Schema.Int),
  /** [F14] The state only ever moves forward (a counter, a limit), so an undo must leave it alone. */
  forwardOnly: Schema.optionalKey(Schema.Boolean),
}) {}

/** Where a delivered message came from: event number `index` of step `seq` of process `process`. */
export class Origin extends Schema.Class<Origin>("kalfa/Step/Origin")({
  process: Schema.String,
  seq: Schema.Int,
  index: Schema.Int,
  /** [F2] The wire: event tag and input. Each wire has its own position. */
  route: Schema.optionalKey(Schema.String),
  /** [F3] The birth mark of the sender's journal, so that a wiped sender is a new sender. */
  born: Schema.optionalKey(Schema.String),
}) {}

/** One committed step, as it is stored: one line of the journal. */
export class Commit extends Schema.TaggedClass<Commit>()("step", {
  seq: Schema.Int,
  version: Schema.Int,
  input: Schema.String,
  payload: Schema.Json,
  id: Schema.optionalKey(Schema.String),
  from: Schema.optionalKey(Origin),
  writes: Schema.Array(Write),
  events: Schema.Array(Schema.Json),
  failed: Schema.optionalKey(Schema.String),
  /** [F3] On the first line only. */
  born: Schema.optionalKey(Schema.String),
  /** [F15] The shape of each written state, when it differs from the last shape saved. */
  shapes: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
}) {}

/** [F13] A write cannot be taken back or put back, because a later step wrote the same state. */
export class Overtaken extends Schema.TaggedError<Overtaken>()("Overtaken", { state: Schema.String, message: Schema.String }) {}

/** A recorded answer of the outside world, kept so a second try of the same message does not ask again. */
export class Answer extends Schema.TaggedClass<Answer>()("answer", {
  seq: Schema.Int,
  id: Schema.String,
  key: Schema.String,
  value: Schema.Json,
}) {}

/** [F16] Everything the lines before it add up to. The lines after it are ordinary. */
export class Snapshot extends Schema.TaggedClass<Snapshot>()("snapshot", {
  seq: Schema.Int,
  version: Schema.Int,
  born: Schema.String,
  states: Schema.Record(Schema.String, Schema.Json),
  versions: Schema.Record(Schema.String, Schema.Int),
  shapes: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  /** Message ids already handled. The events they said are gone, so a repeat gets none back. */
  seen: Schema.Array(Schema.String),
  cursors: Schema.Array(Origin),
  answers: Schema.Record(Schema.String, Schema.Json),
}) {}

export const Line = Schema.fromJsonString(Schema.toCodecJson(Schema.Union([Commit, Answer, Snapshot])));

/** A state as the kernel needs it. `State.State` is the typed view. */
export interface AnyState {
  readonly name: string;
  readonly schema: Schema.Codec<any, any>;
  readonly initial: unknown;
  readonly renamedFrom: ReadonlyArray<string>;
  readonly forwardOnly: boolean;
}

export class Reads extends Context.Service<
  Reads,
  {
    readonly get: (state: AnyState) => Effect.Effect<unknown>;
    readonly history: Effect.Effect<ReadonlyArray<Commit>>;
  }
>()("lab/ideal/kalfa/Step/Reads") {}

export class Writes extends Context.Service<
  Writes,
  {
    readonly set: (state: AnyState, value: unknown) => Effect.Effect<void>;
    readonly patch: (write: Write, direction: "backward" | "forward") => Effect.Effect<void, Overtaken>;
    readonly once: <A, E, R>(
      key: string,
      schema: Schema.Codec<A, any>,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
  }
>()("lab/ideal/kalfa/Step/Writes") {}

/** Every committed step of this process, oldest first. */
export const history: Effect.Effect<ReadonlyArray<Commit>, never, Reads> = Effect.flatMap(Reads, (reads) => reads.history);

/** Takes one write of an earlier step back, inside the current step. */
export const revert = (write: Write): Effect.Effect<void, Overtaken, Writes> =>
  Effect.flatMap(Writes, (writes) => writes.patch(write, "backward"));

/** Makes one reverted write again, inside the current step. */
export const reapply = (write: Write): Effect.Effect<void, Overtaken, Writes> =>
  Effect.flatMap(Writes, (writes) => writes.patch(write, "forward"));

/**
 * Asks the outside world once per message. The answer is stored under `key` before the step goes on, so a second try
 * of the same message (same id) reads the stored answer and does not ask again.
 */
export const once: {
  <A>(key: string, schema: Schema.Codec<A, any>): <E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R | Writes>;
  <A, E, R>(effect: Effect.Effect<A, E, R>, key: string, schema: Schema.Codec<A, any>): Effect.Effect<A, E, R | Writes>;
} = ((...args: ReadonlyArray<any>) =>
  typeof args[0] === "string"
    ? (effect: Effect.Effect<any, any, any>) => Effect.flatMap(Writes, (writes) => writes.once(args[0], args[1], effect))
    : Effect.flatMap(Writes, (writes) => writes.once(args[1], args[2], args[0]))) as any;
