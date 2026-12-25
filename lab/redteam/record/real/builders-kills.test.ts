/** The builder's own real kills, with the clock of each life started at its first answer. Nothing else is changed. */
/** Real processes on one SQLite file, ended by real `SIGKILL`s. */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { State } from "../../../candidates/record/state/index.ts";
import { heard, open, orders, storage } from "../../../candidates/record/test/real/world.ts";

const dirs: Array<string> = [];
const running = new Set<ChildProcess>();
afterAll(() => {
  for (const child of running) child.kill("SIGKILL");
  for (const dir of dirs) rmSync(dir, { recursive: true });
});
const place = () => {
  const dir = mkdtempSync(join(tmpdir(), "kalfa-kill-"));
  dirs.push(dir);
  return dir;
};

interface Child {
  readonly answered: Array<number>;
  readonly done: Promise<void>;
  readonly kill: () => Promise<void>;
  readonly errors: () => string;
  /** So long after its first answer. The builder counts from the spawn, and a slow machine is then killed before it opens, for ever. */
  readonly lived: (ms: number) => Promise<void>;
}
const start = (dir: string, from: number, to: number): Child => {
  const child = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "../../../candidates/record/test/real/world.ts"), dir, `${from}`, `${to}`]);
  running.add(child);
  const answered: Array<number> = [];
  let errors = "";
  let text = "";
  const gone = new Promise<void>((resolve) => child.once("close", () => (running.delete(child), resolve())));
  const done = new Promise<void>((resolve, reject) => {
    child.stdout.on("data", (chunk) => {
      const lines = (text += chunk).split("\n");
      text = lines.pop()!;
      for (const line of lines) if (line === "done") resolve(); else answered.push(Number(line));
    });
    child.once("close", () => (errors === "" ? resolve() : reject(new Error(errors))));
  });
  done.catch(() => undefined);
  child.stderr.on("data", (chunk) => (errors += chunk));
  const first = new Promise<void>((resolve) => child.stdout.once("data", () => resolve()));
  return { answered, done, lived: (ms) => first.then(() => new Promise((resolve) => setTimeout(resolve, ms))), errors: () => errors, kill: () => (child.kill("SIGKILL"), gone) };
};

/** Opens the world once more, lets it finish what waits, and checks everything that must be true at the end. */
const settle = async (dir: string, count: number, answered: ReadonlyArray<number>) => {
  const all = Array.from({ length: count }, (_, n) => n + 1);
  const program = Effect.gen(function* () {
    const { desk, shop, wire } = yield* open(dir);
    const before = (yield* shop.query(State.entries(orders))).map(([, order]) => order.item);
    // Everybody sends again what they are not sure of. What was answered is known, and is not a second step.
    const again = yield* Effect.forEach(all, (n) => shop.send("order", { item: `item ${n}` }, { id: `m${n}` }));
    while ((yield* shop.waiting).length > 0 || (yield* wire.behind) > 0) yield* Effect.sleep(10);
    return { before, again, orders: yield* shop.query(State.entries(orders)), told: yield* desk.query(State.get(heard)) };
  });
  const end = await Effect.runPromise(Effect.scoped(Effect.provide(program, storage(dir))));
  for (const n of answered) expect(end.before, `order ${n} was answered`).toContain(`item ${n}`);
  // Each order is there once, under its own id, with one payment, and the desk heard both events once.
  expect(end.orders.map(([id]) => id).toSorted((a, b) => a - b)).toEqual(all);
  expect(new Set(end.orders.map(([, order]) => order.item)).size).toBe(count);
  expect(end.orders.every(([, order]) => order.paid === 1)).toBe(true);
  expect(end.told.toSorted()).toEqual(all.flatMap((id) => [`ordered ${id}`, `paid ${id}`]).toSorted());
  end.again.forEach((events, at) => expect(events).toMatchObject([{ _tag: "ordered", item: `item ${at + 1}` }]));
  // The bank may be asked twice for one payment, and then under the same request id.
  const asked = readFileSync(join(dir, "bank.log"), "utf8").trim().split("\n");
  expect(new Set(asked).size).toBe(count);
  return asked.length - count;
};

describe("SIGKILL", () => {
  it.concurrent.each([1, 2, 3])("one process, killed again and again at a random moment: nothing answered is lost, nothing is doubled (%i)", async (run) => {
    const dir = place();
    const answered: Array<number> = [];
    let lives = 0;
    for (let next = 1; next <= 400; lives++) {
      const child = start(dir, next, 400);
      await Promise.race([child.done, child.lived(20 + Math.random() * 250)]);
      await child.kill();
      expect(child.errors()).toBe("");
      answered.push(...child.answered);
      // The next life starts with the first message that has no answer: the last one may have landed unseen.
      next = (answered.at(-1) ?? 0) + 1;
    }
    const twice = await settle(dir, 400, answered);
    console.log(`SIGKILL run ${run}: ${lives} kills, ${answered.length} answered, ${twice} payments were asked for again`);
    expect(lives).toBeGreaterThan(3);
  }, 60_000);

  it.concurrent("two live processes on one file send the same messages: each is one step, and both keep going", async () => {
    const dir = place();
    const both = [start(dir, 1, 200), start(dir, 1, 200)];
    await Promise.all(both.map((child) => child.done));
    await Promise.all(both.map((child) => child.kill()));
    expect(both.map((child) => child.answered.length)).toEqual([200, 200]);
    const twice = await settle(dir, 200, both.flatMap((child) => child.answered));
    console.log(`two live processes: ${twice} of 200 payments were asked for by both`);
  }, 60_000);

  it.concurrent("two live processes with work of their own, one of them killed and started again", async () => {
    const dir = place();
    const steady = start(dir, 1, 150);
    const answered: Array<number> = [];
    for (let next = 151; next <= 300; ) {
      const child = start(dir, next, 300);
      await Promise.race([child.done, child.lived(150)]);
      await child.kill();
      expect(child.errors()).toBe("");
      answered.push(...child.answered);
      next = (answered.at(-1) ?? 150) + 1;
    }
    await steady.done;
    await steady.kill();
    await settle(dir, 300, [...steady.answered, ...answered]);
  }, 60_000);
});
