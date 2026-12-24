/**
 * Ids that are never reused and survive a restart. Written against the public surface only.
 */
import { Schema } from "effect";
import { State } from "../kalfa/index.ts";

export interface Sequence {
  readonly next: State.State<number>;
}

/** The caller names the instance. Two sequences in one program are two names and two counters. */
export const make = (name: string): Sequence => ({
  next: State.make(`Sequence/${name}`, { schema: Schema.Int, initial: 1, forwardOnly: true }),
});

/** The state a sequence keeps, for a caller that must name it (Undo's `keep`, for one). */
export const state = (self: Sequence): State.Any => self.next;

/** Hands out the next id. */
export const next = (self: Sequence) => State.modify(self.next, (n) => [n, n + 1] as const);
