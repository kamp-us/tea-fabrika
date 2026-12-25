/**
 * Experiments 1 and 2. Every door, on the kernel as it is (`before`) and on the copy with the one rule (`after`).
 * Each row: a healthy message, the bad one, a read, the next message, then a reopen with the same code and one more message.
 */
import { afterEach, describe, expect, it } from "vitest";

import { doors, fault } from "./Doors.ts";
import { closeAll, folder, kernels, open, rows, sleep } from "./kit.ts";

afterEach(async () => {
  await closeAll();
  fault.on = true;
  fault.everyStep = false;
});

const inputDoors = [
  "goodError",
  "die",
  "wait",
  "badEvent",
  "badState",
  "badReply",
  "badError",
  "trip",
  "tripWrite",
  "big",
] as const;
const askDoors = ["good", "unfitAnswer", "onSuccessDies", "onSuccessBadWrite"] as const;

const walk = async (K: (typeof kernels)[number][1], door: string, ask: boolean) => {
  const { Doors, DoorsLive } = doors(K);
  const dir = folder();
  let p = await open(K, dir, Doors, DoorsLive, { bytes: 8000 });
  await p.how("ok");
  const bad = ask ? await p.how("ask", { mode: door }) : await p.how(door);
  if (ask) await sleep(400);
  const requests = ask
    ? (await p.requests())
        .map(({ stuck }) => (stuck === undefined ? "running" : `stuck: ${stuck.slice(0, 24)}`))
        .join()
    : "";
  const read = await p.view("count");
  const next = await p.how("ok");
  await p.kill();
  let reopened: string;
  try {
    p = await open(K, dir, Doors, DoorsLive, { bytes: 8000 });
    await sleep(200);
    reopened = await p.how("ok");
  } catch (error) {
    reopened = `NOT OPENED: ${String((error as Error).message).slice(0, 40)}`;
  }
  const records = rows(dir, "steps/p")
    .filter(({ type }) => type !== "opened")
    .map(({ type }) => type)
    .join();
  return ask
    ? { bad, requests, read, next, reopened, records }
    : { bad, read, next, reopened, records };
};

describe.each(kernels)("%s the rule", (which, K) => {
  it("every door through an input", async () => {
    const table: Record<string, unknown> = {};
    for (const door of inputDoors) table[door] = await walk(K, door, false);
    expect(table).toMatchSnapshot();
  }, 120_000);
  it("every door through a command", async () => {
    const table: Record<string, unknown> = {};
    for (const door of askDoors) table[door] = await walk(K, door, true);
    expect(table).toMatchSnapshot();
  }, 120_000);
  it("doors that are not in a step: a view that dies, a payload that does not fit", async () => {
    const { Doors, DoorsLive } = doors(K);
    const p = await open(K, folder(), Doors, DoorsLive);
    expect(await p.view("boom")).toBe("defect for the caller");
    expect(await p.how("put", { n: 0.5 })).toBe("defect for the caller");
    expect(await p.how("ok")).toBe("ok 1");
    expect(which).toBeTypeOf("string");
  });
});
