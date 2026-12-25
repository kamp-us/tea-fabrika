/**
 * Which part of a step is slow, and on which state. The original library is run to depth `DEPTH` on `NOTES` notes.
 * Then the kernel's own passes (decode, encode, compare) are timed alone on the two real saved states of that
 * record: the history (`edits/log`) and the list (`notes`). Numbers go to `results/parts.json`.
 */
import { writeFileSync } from "node:fs";

import { Schema } from "effect";
import { it } from "vitest";

import { codec, strict, toSaved } from "../../../../candidates/joined/kalfa/Construction.ts";
import { Step } from "../../../../candidates/joined/kalfa/index.ts";
import * as Patch from "../../../../candidates/joined/kalfa/Patch.ts";
import { folder, open } from "../../test/kit.ts";
import { Book, bookLayer } from "../pages.ts";

const NOTES = Number(process.env.NOTES ?? 1000);
const DEPTH = Number(process.env.DEPTH ?? 1000);
// The shapes of the two states, written again here because the library does not export its own.
const Act = Schema.Struct({
  of: Schema.String,
  late: Schema.optionalKey(Schema.Literal(true)),
  whole: Schema.optionalKey(Schema.String),
  asked: Schema.optionalKey(Schema.Literal(true)),
  at: Schema.optionalKey(Schema.Number),
  id: Schema.optionalKey(Schema.String),
  changes: Schema.Array(Step.Change),
});
const Log = Schema.Struct({
  done: Schema.Array(Act),
  undone: Schema.Array(Act),
  marks: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  origin: Schema.optionalKey(Schema.String),
});
const List = Schema.Array(
  Schema.Struct({ id: Schema.Int, text: Schema.String, pinned: Schema.Boolean }),
);

const median = (act: () => unknown, times = 15) => {
  const all: Array<number> = [];
  for (let i = 0; i < times; i++) {
    const from = performance.now();
    act();
    all.push(performance.now() - from);
  }
  return Math.round(all.toSorted((a, b) => a - b)[Math.floor(times / 2)]! * 100) / 100;
};

it("the parts of a step", async () => {
  const dir = folder();
  const seeder = await open(dir, Book, bookLayer("plain"));
  await seeder.ask("seed", { count: NOTES });
  await seeder.kill();
  const p = await open(dir, Book, bookLayer("original"));
  for (let i = 0; i < DEPTH; i++) await p.ask("flip", { id: (i % NOTES) + 1 });
  const stepTimes: Array<number> = [];
  for (let i = 0; i < 15; i++) {
    const from = performance.now();
    await p.ask("flip", { id: i + 1 });
    stepTimes.push(performance.now() - from);
  }
  const log = (await p.run(p.p.saved("edits/log"))) as any;
  const notes = (await p.run(p.p.saved("notes"))) as any;
  await p.kill();
  const parts = (schema: Schema.Top, before: any, after: any) => {
    const value = Schema.decodeUnknownSync(codec(schema))(after, strict);
    // The kernel compares what it kept with a value that was just encoded: the two share no part.
    const apartCopy = structuredClone(after);
    return {
      jsonBytes: JSON.stringify(after).length,
      decode: median(() => Schema.decodeUnknownSync(codec(schema))(after, strict)),
      encode: median(() => toSaved(schema, value)),
      between: median(() => Patch.between(before, apartCopy)),
      same: median(() => Patch.same(after, apartCopy)),
      clone: median(() => structuredClone(after)),
      stringify: median(() => JSON.stringify(after)),
    };
  };
  // One step's change to each state: one more act in the history, one note flipped in the list.
  const logAfter = { ...log, done: [...log.done, { ...log.done.at(-1), at: 999999 }] };
  const notesAfter = notes.map((note: any, i: number) =>
    i === 0 ? { ...note, pinned: !note.pinned } : note,
  );
  const table = {
    notes: NOTES,
    depth: log.done.length,
    stepMsMedian: Math.round(stepTimes.toSorted((a, b) => a - b)[7]! * 10) / 10,
    history: parts(Log, log, logAfter),
    list: parts(List, notes, notesAfter),
  };
  writeFileSync(
    new URL(`../results/parts-${NOTES}-${DEPTH}.json`, import.meta.url),
    `${JSON.stringify(table, null, 2)}\n`,
  );
}, 3_000_000);
