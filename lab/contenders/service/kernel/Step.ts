/**
 * What code inside a step may ask about the step itself. This is the whole hook a library such as Undo is built on:
 * the step's write set as a value, and a write by name.
 */
import { Effect, Option, Schema } from "effect";

import { inStep } from "./internal/buffer.ts";
import * as Records from "./internal/records.ts";
import type { Codec, Write } from "./State.ts";

/** A state's value as stored: the version of its shape and its JSON form. */
export const Saved = Records.Saved;
export type Saved = Records.Saved;

/** One state a step changed: what was stored before, and what the step will store. `null` is "nothing stored". */
export const Change = Schema.Struct({
  name: Schema.String,
  before: Schema.NullOr(Saved),
  after: Schema.NullOr(Saved),
});
export type Change = typeof Change.Type;

/** Everything this step changed so far, across every state and every library. */
export const changes: Effect.Effect<ReadonlyArray<Change>, never, Write> = inStep((buffer) => buffer.changes);

/** Writes a state by its name, in saved form. `null` takes it out of the store. */
export const restore = (name: string, saved: Saved | null): Effect.Effect<void, never, Write> =>
  inStep((buffer) => buffer.put(name, saved ?? undefined));

/** The id of the input this step consumes. A step a library started with `Process.Self` has none. */
export const input: Effect.Effect<Option.Option<string>, never, Write> = inStep((buffer) =>
  Effect.succeed(Option.fromNullishOr(buffer.input)),
);

/**
 * Runs an effect once for this input and this key, and records its answer in the log at once. When the step runs
 * again after a crash, the recorded answer comes back and the effect does not run. The key is a name the code writes.
 */
export const once = <A, E, R>(
  key: string,
  schema: Codec<A>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R | Write> =>
  inStep<A, E, R | Write>((buffer) => buffer.once(key, schema, effect) as Effect.Effect<A, E>);
