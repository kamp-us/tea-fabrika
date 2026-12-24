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
  /** The state only goes forward: `revert` and `reapply` leave it alone. */
  forwardOnly: Schema.optionalKey(Schema.Literal(true)),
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

/** An input this process has taken but not finished. It is stored before the handler runs, so its sender may forget it. */
export class Accepted extends Schema.TaggedClass<Accepted>()("accepted", {
  seq: Schema.Int,
  id: Schema.String,
  input: Schema.String,
  payload: Schema.Json,
}) {}

/** A recorded answer of the outside world, kept so a second try of the same message does not ask again. */
export class Answer extends Schema.TaggedClass<Answer>()("answer", {
  seq: Schema.Int,
  id: Schema.String,
  key: Schema.String,
  value: Schema.Json,
}) {}

export const Line = Schema.fromJsonString(Schema.toCodecJson(Schema.Union([Commit, Answer, Accepted])));

/** A state as the kernel needs it. `State.State` is the typed view. */
export interface AnyState {
  readonly name: string;
  readonly schema: Schema.Codec<any, any>;
  readonly defaultValue: () => unknown;
  readonly renamedFrom: ReadonlyArray<string>;
  readonly forwardOnly: boolean;
  /** The family that made it, for one state per key. */
  readonly family?: AnyFamily;
}
/** One state per key. A program lists the family, not its members. */
export interface AnyFamily {
  readonly name: string;
  readonly renamedFrom: ReadonlyArray<string>;
  readonly isFamily: true;
}
/** In the requirements of code that says `E`. `Program.input` checks it against `says` and takes it out. */
export interface Says<in out E> {
  readonly _says: (_: E) => E;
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
    readonly say: (event: { readonly _tag: string }) => Effect.Effect<void>;
    readonly patch: (state: string, patch: ReadonlyArray<Schema.Json>) => Effect.Effect<void>;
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
export const revert = (write: Write): Effect.Effect<void, never, Writes> =>
  write.forwardOnly ? Effect.void : Effect.flatMap(Writes, (writes) => writes.patch(write.state, write.backward));

/** Makes one reverted write again, inside the current step. */
export const reapply = (write: Write): Effect.Effect<void, never, Writes> =>
  write.forwardOnly ? Effect.void : Effect.flatMap(Writes, (writes) => writes.patch(write.state, write.forward));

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
