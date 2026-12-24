/**
 * A step is one input handled all or nothing. Inside a step, code reads through `Reads` and writes through `Writes`.
 * What a finished step did is a `Commit`: a value that Undo, audit and delivery all read.
 */
import { Context, Effect, Schema } from "effect";

/** One state's change in a step, encoded. A missing side means the state had no saved value. */
export class Write extends Schema.Class<Write>("kalfa/Step/Write")({
  state: Schema.String,
  before: Schema.optionalKey(Schema.Json),
  after: Schema.optionalKey(Schema.Json),
}) {}

/** Where a delivered message came from: event number `index` of step `seq` of process `process`. */
export class Origin extends Schema.Class<Origin>("kalfa/Step/Origin")({
  process: Schema.String,
  seq: Schema.Int,
  index: Schema.Int,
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
}) {}

/** A recorded answer of the outside world, kept so a second try of the same message does not ask again. */
export class Answer extends Schema.TaggedClass<Answer>()("answer", {
  seq: Schema.Int,
  id: Schema.String,
  key: Schema.String,
  value: Schema.Json,
}) {}

export const Line = Schema.fromJsonString(Schema.toCodecJson(Schema.Union([Commit, Answer])));

/** A state as the kernel needs it. `State.State` is the typed view. */
export interface AnyState {
  readonly name: string;
  readonly schema: Schema.Codec<any, any>;
  readonly initial: unknown;
  readonly renamedFrom: ReadonlyArray<string>;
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
    readonly restore: (state: string, encoded: Schema.Json | undefined) => Effect.Effect<void>;
    readonly once: <A, E, R>(
      key: string,
      schema: Schema.Codec<A, any>,
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>;
  }
>()("lab/ideal/kalfa/Step/Writes") {}

/** Every committed step of this process, oldest first. */
export const history: Effect.Effect<ReadonlyArray<Commit>, never, Reads> = Effect.flatMap(Reads, (reads) => reads.history);

/** Puts one state back to an encoded value from a `Write`. `undefined` removes the saved value. */
export const restore = (state: string, encoded: Schema.Json | undefined): Effect.Effect<void, never, Writes> =>
  Effect.flatMap(Writes, (writes) => writes.restore(state, encoded));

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
