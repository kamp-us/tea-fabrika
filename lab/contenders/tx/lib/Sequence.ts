/** Ids that are never reused. Written as a stranger would: it imports `Cell` and nothing else. */
import { Schema } from "effect";
import { Cell } from "../kernel/index.ts";

export const make = (name: string) => {
  const cell = Cell.make(`${name}/next`, { schema: Schema.Int, initial: 1 });
  return { cell, next: Cell.modify(cell, (n) => [n, n + 1]) };
};
