/** What a step, a resend and an open cost with many answers kept: without the library, with it, and with the last 1,000. */
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

import { first, later } from "../reply-ways/versions.ts";
import { clean, copyOf, type Desk, fresh, type Hold, open, type Setting } from "./kit.ts";

afterEach(clean);
const zero: Hold = { room: "a", hour: 0, who: "ada" };
const round = (n: number) => Math.round(n * 100) / 100;
const mean = async (times: number, work: (n: number) => Promise<unknown>) => {
  const from = performance.now();
  for (let n = 0; n < times; n++) await work(n);
  return round((performance.now() - from) / times);
};
// Two settings at a time would share the box and spoil the times, so they run one after another.
const settings: Record<string, Setting> = {
  "no library": { library: false },
  "the library": {},
  "the second form": { late: true },
  "the library, the last 1,000": { last: 1000 },
};
const sizes = [100, 1000, 10_000];

it("times", async () => {
  const times: Record<string, Record<string, unknown>> = {};
  for (const [name, setting] of Object.entries(settings)) {
    const row: Record<string, unknown> = (times[name] = {});
    const send = (desk: Desk) => (setting.library === false ? desk.kernel : desk.door);
    const dir = fresh();
    let desk = await open(dir, first, setting);
    let n = 0;
    const next = () => send(desk)(`m${n++}`, zero);
    for (const size of sizes) {
      while (n < size - 50) await Promise.all(Array.from({ length: 50 }, next));
      row[`a step, ${size} kept (ms)`] = await mean(50, next);
    }
    row["the newest id again, 10,000 kept (ms)"] = await mean(20, () =>
      send(desk)(`m${n - 1}`, zero),
    );
    if (setting.library !== false && setting.last === undefined) {
      row["the oldest id again (ms)"] = await mean(20, () => send(desk)("m0", zero));
      expect(await desk.door("m0", zero)).toEqual({ ok: zero });
    }
    await desk.stop();
    row["the ledger file (MB)"] = round(statSync(join(dir, "ledger.db")).size / 1e6);
    const opened: Array<number> = [];
    for (let i = 0; i < 5; i++) {
      desk = await open(dir, first, setting);
      opened.push(desk.opened);
      await desk.stop();
    }
    row["a reopen, median of 5 (ms)"] = round(opened.toSorted((a, b) => a - b)[2]!);
    const to = copyOf(dir);
    const from = performance.now();
    row["a reopen that migrates every answer"] = await open(
      to,
      later["a changed type"],
      setting,
    ).then(
      () => `${round(performance.now() - from)} ms`,
      (error) => String(error.problems ?? error).slice(0, 200),
    );
  }
  writeFileSync(join(import.meta.dirname, "times.json"), `${JSON.stringify(times, null, 2)}\n`);
}, 300_000);
