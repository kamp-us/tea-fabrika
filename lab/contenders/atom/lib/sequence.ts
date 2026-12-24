// Sequence: ids that are never reused and survive a restart. It imports nothing from Kalfa: only upstream atoms.
// The caller names the state, so one program can hold two sequences that do not share a counter.
import { Schema } from "effect";
import { Atom } from "effect/reactivity";

export const make = (name: string) => {
  const state = Atom.make(1).pipe(Atom.serializable({ key: `${name}/next`, schema: Schema.Int }));
  return { state, next: Atom.modify(state, (next) => [next, next + 1]) };
};
