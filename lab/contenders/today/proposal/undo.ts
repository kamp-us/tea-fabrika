/** Undo on `changes.ts`: no list of states, so nothing a step wrote can be forgotten. `except` names what stays. */
import type { Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { changes, restore } from "./changes.ts";

const Entry = Schema.Array(Schema.Struct({ state: Schema.String, before: Schema.Json }));
const History = Schema.Struct({ past: Schema.Array(Entry), future: Schema.Array(Entry) });
export type History = typeof History.Type;
export const history = { schema: History, defaultValue: (): History => ({ past: [], future: [] }) };

export const make = <Name extends string>(
  held: State.State<Name, History>,
  { except = [], keep = 100 }: { readonly except?: ReadonlyArray<State.Any>; readonly keep?: number } = {},
) => {
  type Needs = State.State<Name, History> | State.Write | Program.Step;
  const skip = new Set<string>([held.name, ...except.map((state) => state.name as string)]);
  const step = <A, E, R>(body: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Needs> =>
    Effect.gen(function* () {
      const answer = yield* body;
      const entry = (yield* changes).filter(({ state }) => !skip.has(state));
      if (entry.length > 0) yield* held.update(({ past }) => ({ past: [...past, entry].slice(-keep), future: [] }));
      return answer;
    });
  const undo: Effect.Effect<void, never, Needs> = Effect.gen(function* () {
    const { past, future } = yield* held;
    const entry = past.at(-1);
    if (entry !== undefined)
      yield* held.set({ past: past.slice(0, -1), future: [yield* Effect.forEach(entry, restore), ...future] });
  });
  const redo: Effect.Effect<void, never, Needs> = Effect.gen(function* () {
    const { past, future } = yield* held;
    const [entry, ...rest] = future;
    if (entry !== undefined) yield* held.set({ past: [...past, yield* Effect.forEach(entry, restore)], future: rest });
  });
  return { step, undo, redo };
};
