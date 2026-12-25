/**
 * The control for "open". 100 notes, then many steps that add nothing (the same note is pinned again and again).
 * If opening follows the steps ever taken, it grows here. If it follows the state now, it stays flat.
 * `npx vitest run findings/v1/w-year/small-state.test.ts`. Numbers go to `results/small-state.json`.
 */
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { Book, bookLayer } from "../cost/pages.ts";
import { folder, open, rows } from "../test/kit.ts";

it("many steps, a small state", async () => {
  const table: Record<string, unknown> = {};
  const dir = folder();
  let p = await open(dir, Book, bookLayer("keyed"));
  for (let i = 0; i < 100; i++) await p.ask("save", { text: `note number ${i}` });
  let steps = 100;
  for (const size of (process.env.SIZES ?? "1000,10000,40000").split(",").map(Number)) {
    // Each pin flips nothing after the first, but it is still one message, one inbox entry and one step record.
    for (; steps < size; steps++) await p.ask("pin", { id: 1 + (steps % 100) });
    const opens: Array<number> = [];
    for (let i = 0; i < 5; i++) {
      await p.kill();
      const from = performance.now();
      p = await open(dir, Book, bookLayer("keyed"));
      expect(await p.read("count")).toBe(100);
      opens.push(Math.round((performance.now() - from) * 10) / 10);
    }
    const size_ = (stream: string) => rows(dir, stream).reduce((n, row) => n + row.size, 0);
    table[`${size}`] = {
      openMs: opens.sort((a, b) => a - b),
      stepsBytes: size_("steps/p"),
      inboxBytes: size_("inbox/p"),
      snapshotBytes: size_("snapshots/p"),
      snapshots: rows(dir, "snapshots/p").length,
      file: statSync(join(dir, "ledger.db")).size,
    };
    writeFileSync(
      new URL(`./results/${process.env.OUT ?? "small-state"}.json`, import.meta.url),
      `${JSON.stringify(table, null, 2)}\n`,
    );
  }
  await p.kill();
}, 600_000);
