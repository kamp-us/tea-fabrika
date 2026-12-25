/**
 * A step is a piece of work on states that is kept all or nothing, as one record. What a step did is a value that any
 * library may read: undo, an audit trail and a rate limit need no hook.
 */
import { type Context, Effect, Schema } from "effect";
import { Current } from "./internal.ts";
import type { Read, Write as WriteState } from "./State.ts";

/** What one step did to one state: a JSON Patch (upstream `JsonPatch`) over `{ v: <saved value> }`, and the way back. */
export const Write = Schema.Struct({
  state: Schema.String,
  /** Which member of a family. */
  key: Schema.optionalKey(Schema.Json),
  to: Schema.Array(Schema.Json),
  back: Schema.Array(Schema.Json),
  /** The step whose value this write found, and the step whose value stands after it. 0 is "never written". */
  was: Schema.Int,
  now: Schema.Int,
  /** The state's `version`, when it is not 0. */
  version: Schema.optionalKey(Schema.Int),
  /** The version of the value this write found, when it is another one. */
  before: Schema.optionalKey(Schema.Int),
  /** The state only moved forward when this was written. Asked of a state that the code no longer has. */
  forward: Schema.optionalKey(Schema.Literal(true)),
});
export type Write = typeof Write.Type;

/** One step, as it is stored. */
export const Record = Schema.Struct({
  seq: Schema.Int,
  /** When the step ran, in milliseconds. */
  at: Schema.Finite,
  /** The id of the input. A second step with this id is refused by the store. */
  id: Schema.optionalKey(Schema.String),
  /** What was asked: the input's name. */
  name: Schema.optionalKey(Schema.String),
  /** The step that set this one off. An input's step names itself. */
  root: Schema.optionalKey(Schema.Int),
  writes: Schema.Array(Write),
  /** States that have a new name from this record on: old name, new name. So a record never leans on the code to be read. */
  renamed: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
  /** What the layer above keeps with the step. A process keeps the payload and the events here. */
  note: Schema.optionalKey(Schema.Json),
  /** On the first record only: a mark that tells this journal from any other of its name. */
  born: Schema.optionalKey(Schema.String),
});
export type Record = typeof Record.Type;

/** A write of an earlier step, with what the state's declaration says about it today. */
export interface PastWrite extends Write {
  readonly annotations: Context.Context<never>;
}
/** An earlier step. The note is left out: it can be large, and `Journal.records` has it. */
export interface Past extends Omit<Record, "note" | "writes"> {
  readonly writes: ReadonlyArray<PastWrite>;
}

/** The step that is running: its place, its time, and what was asked. */
export type Info = Pick<Record, "seq" | "at" | "id" | "name" | "root">;
export const info: Effect.Effect<Info, never, Read<never>> = Effect.map(Current, (step) => step.info) as any;

/**
 * The latest steps that changed something that can be taken back, oldest first: as many as the journal was told to
 * remember. A step that only moved forward, such as a timer's, is not one of them and takes no room.
 */
export const history: Effect.Effect<ReadonlyArray<Past>, never, Read<never>> = Effect.map(Current, (step) => step.history()) as any;

/** Steps before this place may be missing from the history. */
export const since: Effect.Effect<number, never, Read<never>> = Effect.map(Current, (step) => step.since()) as any;

/**
 * A write cannot be taken back or made again by itself: a later step wrote the same state (`overtaken`), no state of
 * this program has the name (`unknown`), or today's schema cannot read the old value (`unreadable`).
 */
export class CannotMove extends Schema.TaggedError<CannotMove>()("CannotMove", {
  state: Schema.String,
  reason: Schema.Literals(["overtaken", "unknown", "unreadable"]),
}) {}

const move = (write: Write, direction: "back" | "to"): Effect.Effect<void, CannotMove, WriteState<never>> =>
  Effect.flatMap(Current, (step) => {
    const reason = step.move(write, direction);
    return reason === undefined ? Effect.void : Effect.fail(new CannotMove({ state: write.state, reason }));
  }) as any;

/** Takes one write of an earlier step back. */
export const revert = (write: Write) => move(write, "back");
/** Makes one reverted write again. */
export const reapply = (write: Write) => move(write, "to");

/** Runs a part of a step that may fail alone: when it fails, its own writes are gone and the step may go on. */
export const attempt = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Current, (step) => {
    const restore = step.save();
    return Effect.tapCause(effect, () => Effect.sync(restore));
  }) as any;
