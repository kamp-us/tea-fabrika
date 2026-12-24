/**
 * Undo and redo for a whole program. Written against the public surface only: `State`, `Step.changes` and
 * `Step.restore`. It knows nothing about the states it reverses.
 */
import { Effect, Schema } from "effect";

import { State, Step } from "../kernel/index.ts";

const Entry = Schema.Struct({ step: Schema.NullOr(Schema.String), changes: Schema.Array(Step.Change) });
const Stacks = Schema.Struct({ done: Schema.Array(Entry), undone: Schema.Array(Entry) });

/** What `undo` and `redo` answer, for the caller to say as an event. The undone step's own events stay said. */
export const Outcome = Schema.Struct({
  step: Schema.NullOr(Schema.String),
  states: Schema.Array(Schema.String),
});
export type Outcome = typeof Outcome.Type;

/** Add these to a program's events. */
export const events = { undone: Outcome, redone: Outcome, nothing: Schema.Struct({}) };

export const make = <const Name extends string>(
  name: Name,
  options?: {
    /** States undo leaves alone, such as a sequence whose ids must never come back. */
    readonly except?: ReadonlyArray<State.Any>;
    /** How many steps to remember. */
    readonly depth?: number;
  },
) => {
  const stacks = State.make(`${name}/stacks`, {
    schema: Stacks,
    defaultValue: () => ({ done: [], undone: [] }),
  });
  const skip = new Set([stacks.name, ...(options?.except ?? []).map((state) => state.name as string)]);
  type R = typeof stacks | State.Write;

  /** Goes in the program's `around`: after each step, puts what it changed on the stack, in the same save. */
  const track = <A, E, R0>(step: Effect.Effect<A, E, R0>): Effect.Effect<A, E, R0 | R> =>
    Effect.tap(step, () =>
      Effect.gen(function* () {
        const all = yield* Step.changes;
        if (all.some((change) => change.name === stacks.name)) return; // the step was an undo or a redo
        const changes = all.filter((change) => !skip.has(change.name));
        if (changes.length === 0) return;
        const step = (yield* Step.input).pipe((id) => (id._tag === "Some" ? id.value : null));
        yield* stacks.update(({ done }) => ({
          done: [...done, { step, changes }].slice(-(options?.depth ?? 100)),
          undone: [],
        }));
      }),
    );

  const move = (direction: "undo" | "redo"): Effect.Effect<Outcome | undefined, never, R> =>
    Effect.gen(function* () {
      const { done, undone } = yield* stacks;
      const entry = (direction === "undo" ? done : undone).at(-1);
      if (entry === undefined) return undefined;
      for (const change of entry.changes)
        yield* Step.restore(change.name, direction === "undo" ? change.before : change.after);
      yield* stacks.set(
        direction === "undo"
          ? { done: done.slice(0, -1), undone: [...undone, entry] }
          : { done: [...done, entry], undone: undone.slice(0, -1) },
      );
      return { step: entry.step, states: entry.changes.map((change) => change.name) };
    });

  return { stacks, track, undo: move("undo"), redo: move("redo") };
};
