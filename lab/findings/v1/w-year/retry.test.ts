/**
 * The answered-ids table. A message id sent again is found by reading the inbox from its start
 * (`candidates/joined/kalfa/Store.ts`, `accept`). So a retry of a late id should cost more than a retry of an early one.
 * `npx vitest run findings/v1/w-year/retry.test.ts`. Numbers go to `results/retry.json`.
 */
import { writeFileSync } from "node:fs";

import { expect, it } from "vitest";

import { Book, bookLayer } from "../cost/pages.ts";
import { folder, open } from "../test/kit.ts";

it("a retry of the first id and of the newest id", async () => {
  const table: Record<string, unknown> = {};
  const dir = folder();
  const p = await open(dir, Book, bookLayer("keyed"));
  let have = 0;
  for (const size of (process.env.SIZES ?? "100,10000,40000").split(",").map(Number)) {
    for (; have < size; have++) await p.ask("save", { text: `n ${have}` }, `seed-${have}`);
    const time = async (n: number) => {
      const all: Array<number> = [];
      for (let i = 0; i < 7; i++) {
        const from = performance.now();
        expect(await p.ask("save", { text: `n ${n}` }, `seed-${n}`)).toBe(n + 1);
        all.push(Math.round((performance.now() - from) * 100) / 100);
      }
      return all.sort((a, b) => a - b);
    };
    const fresh: Array<number> = [];
    for (let i = 0; i < 7; i++) {
      const from = performance.now();
      await p.ask("save", { text: `n ${have}` }, `seed-${have++}`);
      fresh.push(Math.round((performance.now() - from) * 100) / 100);
    }
    table[`${size}`] = {
      retryFirstIdMs: await time(0),
      retryNewestIdMs: await time(size - 1),
      aNewMessageMs: fresh.sort((a, b) => a - b),
    };
    writeFileSync(
      new URL(`./results/${process.env.OUT ?? "retry"}.json`, import.meta.url),
      `${JSON.stringify(table, null, 2)}\n`,
    );
  }
  expect(await p.read("count")).toBe(have);
  await p.kill();
}, 600_000);
