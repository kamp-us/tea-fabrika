/** Hands out whole numbers that are never given twice, over restarts too. It needs only the state library. */
import { type Effect, Schema } from "effect";
import { State } from "../state/index.ts";

export interface Sequence<out Name extends string> {
  readonly states: readonly [State.State<`Sequence/${Name}`, number>];
}

/** The caller names it. Two names are two counters. An undo never turns it back. */
export const make = <const Name extends string>(name: Name): Sequence<Name> => ({
  states: [
    State.make(`Sequence/${name}`, { schema: Schema.Int, defaultValue: () => 1 }).annotate(State.ForwardOnly, true),
  ],
});

/** Takes the next number. A step that fails uses none up. */
export const next = <Name extends string>(self: Sequence<Name>): Effect.Effect<number, never, State.Write<`Sequence/${Name}`>> =>
  State.modify(self.states[0], (n) => [n, n + 1]);
