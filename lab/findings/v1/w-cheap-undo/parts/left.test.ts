/**
 * What is left at 10,000 notes once the history is small: the passes that the library's watcher makes over the
 * whole list at every step, timed alone on a list of `NOTES` notes. Numbers go to `results/left-<NOTES>.json`.
 */
import { writeFileSync } from "node:fs";

import { Schema } from "effect";
import { it } from "vitest";

import { codec, strict } from "../../../../candidates/joined/kalfa/Construction.ts";
import * as Patch from "../../../../candidates/joined/kalfa/Patch.ts";

const NOTES = Number(process.env.NOTES ?? 10000);
const List = Schema.Array(
  Schema.Struct({ id: Schema.Int, text: Schema.String, pinned: Schema.Boolean }),
);
// The library's own mark, copied: it is not exported.
const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};
const frozen = <A>(value: A): A => {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) frozen(item);
  return Object.freeze(value);
};
const median = (act: () => unknown, times = 15) => {
  const all: Array<number> = [];
  for (let i = 0; i < times; i++) {
    const from = performance.now();
    act();
    all.push(performance.now() - from);
  }
  return Math.round(all.toSorted((a, b) => a - b)[Math.floor(times / 2)]! * 100) / 100;
};

it("the passes of the watcher over the list", () => {
  const saved = Array.from({ length: NOTES }, (_, i) => ({
    id: i + 1,
    text: `note number ${i}`,
    pinned: false,
  }));
  const value = Schema.decodeUnknownSync(codec(List))(saved, strict);
  const undo: Patch.Patch = { ops: [{ op: "replace", path: "/5/pinned", value: true }] };
  const table = {
    notes: NOTES,
    "the kernel decodes the list for the watcher's read, and freezes it": median(() =>
      frozen(Schema.decodeUnknownSync(codec(List))(structuredClone(saved), strict)),
    ),
    "of which the deep copy that only this timing needs": median(() => structuredClone(saved)),
    "one mark of the list (the library makes two)": median(() => mark(value)),
    "the undo change put on the list, to know what it held before": median(() =>
      Patch.apply(undo, value as never),
    ),
  };
  writeFileSync(
    new URL(`../results/left-${NOTES}.json`, import.meta.url),
    `${JSON.stringify(table, null, 2)}\n`,
  );
});
