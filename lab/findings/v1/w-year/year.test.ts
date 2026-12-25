/**
 * What an old record costs. One way for each run: `WAY=keyed SIZES=100,1000,10000 npx vitest run findings/v1/w-year`.
 * The record is made the honest way, one real `save` for each step. Numbers go to `results/<way>.json`.
 */
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

import { Book, bookLayer, type Way } from "../cost/pages.ts";
import { folder, open, rows } from "../test/kit.ts";

const way = (process.env.WAY ?? "keyed") as Way;
const sizes = (process.env.SIZES ?? "100,1000").split(",").map(Number);
/** Seeding stops at this time of day (UTC, minutes past the hour), so a slow way still hands in. */
const stopAt = Number(process.env.STOP_MINUTE ?? "99");
const late = () => new Date().getUTCMinutes() >= stopAt;

const median = (all: ReadonlyArray<number>) => [...all].sort((a, b) => a - b)[all.length >> 1]!;
const round = (n: number) => Math.round(n * 100) / 100;
const stats = (all: ReadonlyArray<number>) => ({
  median: round(median(all)),
  min: round(Math.min(...all)),
  max: round(Math.max(...all)),
});
const timed = async (run: () => Promise<unknown>) => {
  const from = performance.now();
  await run();
  return performance.now() - from;
};
const sum = (dir: string, stream: string) => {
  const all = rows(dir, stream);
  return { rows: all.length, bytes: all.reduce((n, row) => n + row.size, 0) };
};

it(`an old record, ${way}`, async () => {
  const table: Record<string, unknown> = {};
  const dir = folder();
  let p = await open(dir, Book, bookLayer(way));
  let have = 0;
  /** The first answer of each seeded message id. */
  const first = new Map<string, number>();
  for (const size of sizes) {
    const seedFrom = performance.now();
    const from = have;
    for (; have < size && !late(); have++)
      first.set(
        `seed-${have}`,
        await p.ask("save", { text: `note number ${have}` }, `seed-${have}`),
      );
    if (have < size) {
      table[`${size}`] = { stopped: `the clock, at ${have} steps` };
      break;
    }
    const seedMs = (performance.now() - seedFrom) / Math.max(1, have - from);
    // The disk.
    const disk = {
      steps: sum(dir, "steps/p"),
      inbox: sum(dir, "inbox/p"),
      snapshots: sum(dir, "snapshots/p"),
      file: statSync(join(dir, "ledger.db")).size,
    };
    // Open: kill, open again, first read. Five times.
    const opens: Array<number> = [];
    for (let i = 0; i < 5; i++) {
      await p.kill();
      opens.push(
        await timed(async () => {
          p = await open(dir, Book, bookLayer(way));
          expect(await p.read("count")).toBe(have);
        }),
      );
    }
    // An old message id, sent again: the first answer comes back and nothing is added.
    const retries: Array<number> = [];
    const old = [...first.keys()];
    for (let i = 0; i < 10; i++) {
      const id = old[Math.floor((old.length * i) / 10)]!;
      const text = `note number ${id.slice(5)}`;
      retries.push(
        await timed(async () => expect(await p.ask("save", { text }, id)).toBe(first.get(id))),
      );
    }
    expect(await p.read("count")).toBe(have);
    // Reads: one note by id, near the start and near the end.
    const reads: Array<number> = [];
    for (let i = 0; i < 20; i++)
      reads.push(
        await timed(() =>
          p.run((p.p.view as any)("read:one", { id: have - (i % 2) * (have - 2) })),
        ),
      );
    // 100 at once, and one read sent with them.
    const order: Array<number> = [];
    let readMs = 0;
    const loadMs = await timed(async () => {
      const sends = Array.from({ length: 100 }, (_, i) =>
        p.ask("save", { text: `load ${i}` }).then((id: number) => order.push(id)),
      );
      const read = timed(() => p.read("count")).then((ms) => (readMs = ms));
      await Promise.all([...sends, read]);
    });
    have += 100;
    const inOrder = order.every((id, i) => i === 0 || id > order[i - 1]!);
    table[`${size}`] = {
      seedMsEachStep: round(seedMs),
      openMs: stats(opens),
      retryOldIdMs: stats(retries),
      readOneMs: stats(reads),
      load100: { lastMs: round(loadMs), readMs: round(readMs), answeredInSendOrder: inOrder },
      disk,
      bytesEachStep: round((disk.steps.bytes + disk.inbox.bytes + disk.snapshots.bytes) / size),
      fileBytesEachStep: round(disk.file / size),
    };
    writeFileSync(
      new URL(`./results/${way}.json`, import.meta.url),
      `${JSON.stringify(table, null, 2)}\n`,
    );
  }
  writeFileSync(
    new URL(`./results/${way}.json`, import.meta.url),
    `${JSON.stringify(table, null, 2)}\n`,
  );
  await p.kill();
}, 1_200_000);
