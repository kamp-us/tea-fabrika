/** Ids that are never reused and survive a restart. Written against the public surface only. */
import { Schema } from "effect";
import { State } from "../kalfa/index.ts";

/** The caller names the instance and lists it. It only goes forward, so no undo gives an id out twice. */
export const make = (name: string): State.State<number> => State.make(`Sequence/${name}`, { schema: Schema.Int, defaultValue: () => 1, forwardOnly: true });

/** Hands out the next id. */
export const next = (self: State.State<number>) => State.modify(self, (n) => [n, n + 1] as const);
