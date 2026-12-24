/**
 * Undo: a program opts in by listing the states to watch and wrapping each step that can be taken back. It is written
 * as a stranger would, on the public surface alone, and knows nothing about Notes.
 *
 * It works because a read inside a step sees the step's own writes: `step` reads every listed state before the body and
 * again after it, and keeps the old value of each one that changed. Its own history is one more named state, so it commits with the
 * step, survives a restart, and an undo is itself one step.
 *
 * What it cannot do on today's surface is in the report under T9: it sees only the states it was handed.
 */
import type { State } from "@kalfa/program";
import { Effect, Schema } from "effect";

/** One state's value on the other side of a step: before it in `past`, after it in `future`. */
const Kept = Schema.Struct({ state: Schema.String, value: Schema.Json });
const Entry = Schema.Array(Kept);
const History = Schema.Struct({ past: Schema.Array(Entry), future: Schema.Array(Entry) });
export type History = typeof History.Type;

/** The options a caller hands to `State.make` beside its own literal name. */
export const history = {
  schema: History,
  defaultValue: (): History => ({ past: [], future: [] }),
};

const codecOf = (state: State.Any): Schema.Codec<unknown, Schema.Json> => Schema.toCodecJson(state.schema) as never;

export const make = <Name extends string, const Watched extends ReadonlyArray<State.Any>>(
  held: State.State<Name, History>,
  options: {
    /** The states to take back. A state left out is never touched by an undo, and nothing warns that it was written. */
    readonly states: Watched;
    /** The most steps kept. Without a bound the saved record of every step grows with the whole history. */
    readonly keep?: number;
  },
) => {
  type Needs = Watched[number] | State.State<Name, History> | State.Write;
  const keep = options.keep ?? 100;
  const known = new Map(options.states.map((state) => [state.name as string, state] as const));

  const read = Effect.forEach(options.states, (state) =>
    Effect.flatMap(state as Effect.Effect<unknown>, (value) => Effect.orDie(Schema.encodeEffect(codecOf(state))(value))),
  );

  /** Puts an entry's values in place, and gives the entry that takes them back again. */
  const swap = (entry: typeof Entry.Type) =>
    Effect.forEach(entry, ({ state: name, value }) => {
      const state = known.get(name);
      // The history names a state that this version of the program no longer lists.
      if (state === undefined) return Effect.die(new Error(`undo: no state named ${name} is listed`));
      const codec = codecOf(state);
      return Effect.gen(function* () {
        const now = yield* Schema.encodeEffect(codec)(yield* state as unknown as Effect.Effect<unknown>);
        yield* state.set(yield* Schema.decodeEffect(codec)(value)) as Effect.Effect<void>;
        return { state: name, value: now };
      }).pipe(Effect.orDie);
    });

  /** Runs one step's body and keeps what it changed. */
  const step = <A, E, R>(body: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Needs> =>
    Effect.gen(function* () {
      const before = yield* read;
      const answer = yield* body;
      const after = yield* read;
      const changed = options.states.flatMap((state, i) =>
        JSON.stringify(before[i]) === JSON.stringify(after[i])
          ? []
          : [{ state: state.name as string, value: before[i]! }],
      );
      if (changed.length > 0)
        yield* held.update(({ past }) => ({ past: [...past, changed].slice(-keep), future: [] }));
      return answer;
    });

  const undo: Effect.Effect<void, never, Needs> = Effect.gen(function* () {
    const { past, future } = yield* held;
    const entry = past.at(-1);
    if (entry === undefined) return;
    yield* held.set({ past: past.slice(0, -1), future: [yield* swap(entry), ...future] });
  });

  const redo: Effect.Effect<void, never, Needs> = Effect.gen(function* () {
    const { past, future } = yield* held;
    const [entry, ...rest] = future;
    if (entry === undefined) return;
    yield* held.set({ past: [...past, yield* swap(entry)], future: rest });
  });

  return { step, undo, redo };
};
