/** Q9. What one save, one pin and one read cost at 100, 500 and 1,000 notes, eight ways. The numbers go to `results/step-cost.json`. */
import { writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import { Book, bookLayer, type Way } from "../cost/pages.ts";
import { folder, open, rows } from "./kit.ts";

const ways: ReadonlyArray<Way> = [
  "plain",
  "undo",
  "undo-50",
  "fold",
  "both",
  "keyed",
  "keyed-undo",
  "keyed-undo-50",
];
const sizes = [100, 500, 1000];

it("MEASURED. The kernel alone is nearly flat. What grows is a library that keeps a history with no end in one state: every edit costs more than the last. A history of 50 is flat", async () => {
  const table: Record<string, Record<string, number>> = {};
  for (const way of ways) {
    const dir = folder();
    const p = await open(dir, Book, bookLayer(way));
    let have = 0;
    for (const size of sizes) {
      for (; have < size; have++) await p.ask("save", { text: `note number ${have}` });
      const before = rows(dir, "steps/p").length;
      const time = async (run: (i: number) => Promise<unknown>, times = 20) => {
        const from = performance.now();
        for (let i = 0; i < times; i++) await run(i);
        return Math.round(((performance.now() - from) / times) * 10) / 10;
      };
      const save = await time((i) => p.ask("save", { text: `more ${i}` }));
      have += 20;
      const bytes = Math.round(
        rows(dir, "steps/p")
          .slice(before)
          .reduce((sum, row) => sum + row.size, 0) / 20,
      );
      // Notes that were not pinned before, so that every pin is an edit.
      const pin = await time((i) => p.ask("pin", { id: size - i }));
      const read = await time((i) => p.run((p.p.view as any)("read:one", { id: i + 1 })));
      table[`${way}, ${size}`] = { save, pin, read, bytes };
    }
    await p.kill();
  }
  writeFileSync(
    new URL("../results/step-cost.json", import.meta.url),
    `${JSON.stringify(table, null, 2)}\n`,
  );
  // The shape, not the numbers.
  const grows = (way: string, what: "save" | "pin" = "save") =>
    table[`${way}, 1000`]![what]! / table[`${way}, 100`]![what]!;
  expect(grows("keyed")).toBeLessThan(2);
  expect(grows("plain")).toBeLessThan(5);
  expect(grows("undo")).toBeGreaterThan(4);
  expect(grows("undo-50")).toBeLessThan(grows("undo") / 2);
}, 600000);
