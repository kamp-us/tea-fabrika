/**
 * The grid: notebook size against history depth, for `WAY` (plain, original, keyed). The notebook is seeded in one
 * step by the plain page, so the history starts at depth 0. Then the page under test is opened on that record and
 * the history is deepened with `flip`, which changes one note and leaves the size alone.
 * Env: WAY, SIZES, DEPTHS (comma lists), RUN (a label). Numbers go to `results/grid-<WAY>-<RUN>.json`.
 */
import { writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import { folder, open, rows } from "../../test/kit.ts";
import { Book, bookLayer, type Way } from "../pages.ts";

const way = (process.env.WAY ?? "keyed") as Way;
const sizes = (process.env.SIZES ?? "100,1000").split(",").map(Number);
const depths = (process.env.DEPTHS ?? "0,100").split(",").map(Number);
const run = process.env.RUN ?? "1";
const SAMPLES = 15;

const stats = (times: ReadonlyArray<number>) => {
  const sorted = times.toSorted((a, b) => a - b);
  const round = (n: number) => Math.round(n * 10) / 10;
  return {
    median: round(sorted[Math.floor(sorted.length / 2)]!),
    min: round(sorted[0]!),
    max: round(sorted.at(-1)!),
  };
};
const timed = async (act: () => Promise<unknown>) => {
  const from = performance.now();
  await act();
  return performance.now() - from;
};
const sample = async (act: (i: number) => Promise<unknown>, times = SAMPLES) => {
  const all: Array<number> = [];
  for (let i = 0; i < times; i++) all.push(await timed(() => act(i)));
  return stats(all);
};
const recordBytes = (dir: string) => rows(dir, "").reduce((sum, row) => sum + row.size, 0);

it(`the grid for ${way}`, async () => {
  const table: Record<string, unknown> = {};
  const out = new URL(`../results/grid-${way}-${run}.json`, import.meta.url);
  for (const size of sizes) {
    const dir = folder();
    const seeder = await open(dir, Book, bookLayer("plain"));
    const seedMs = await timed(() => seeder.ask("seed", { count: size }));
    await seeder.kill();
    let p = await open(dir, Book, bookLayer(way));
    let depth = 0;
    let flips = 0;
    for (const target of depths) {
      const buildFrom = performance.now();
      for (; depth < target; depth++) await p.ask("flip", { id: (flips++ % size) + 1 });
      const buildMs = Math.round(performance.now() - buildFrom);
      const stepsBefore = rows(dir, "steps/p").length;
      const save = await sample((i) => p.ask("save", { text: `more ${i}` }));
      const bytesPerSave = Math.round(
        rows(dir, "steps/p")
          .slice(stepsBefore)
          .reduce((sum, row) => sum + row.size, 0) / SAMPLES,
      );
      const pin = await sample((i) => p.ask("flip", { id: i + 1 }));
      depth += way === "plain" ? 0 : 2 * SAMPLES;
      let undo, redo;
      if (way !== "plain") {
        const answers: Array<string> = [];
        undo = await sample(async () => {
          const next = await p.read("nextUndo");
          answers.push(await p.ask("undo", { edit: next.edit }));
        }, 5);
        redo = await sample(async () => {
          const next = await p.read("nextRedo");
          answers.push(await p.ask("redo", { edit: next.edit }));
        }, 5);
        expect(answers).toEqual([...Array(5).fill("undone"), ...Array(5).fill("redone")]);
      }
      const count = await p.read("count");
      const bytes = recordBytes(dir);
      await p.kill();
      let first: number;
      const reopen = await timed(async () => {
        p = await open(dir, Book, bookLayer(way));
        const from = performance.now();
        expect(await p.read("count")).toBe(count);
        first = performance.now() - from;
      });
      const firstStep = await timed(() => p.ask("flip", { id: size }));
      const secondStep = await timed(() => p.ask("flip", { id: size }));
      depth += way === "plain" ? 0 : 2;
      table[`${size} notes, depth ${target}`] = {
        notes: count,
        depthAfter: depth,
        seedMs: Math.round(seedMs),
        buildMs,
        save,
        pin,
        undo,
        redo,
        reopenMs: Math.round(reopen * 10) / 10,
        firstReadMs: Math.round(first! * 10) / 10,
        firstStepAfterReopenMs: Math.round(firstStep * 10) / 10,
        secondStepAfterReopenMs: Math.round(secondStep * 10) / 10,
        bytesPerSave,
        recordBytes: bytes,
      };
      writeFileSync(out, `${JSON.stringify(table, null, 2)}\n`);
    }
    await p.kill();
  }
}, 3_000_000);
