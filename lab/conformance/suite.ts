/**
 * The suite. A contender's adapter calls `conformance(driver)` in a test file of its own.
 * Every case is drawn from a seed, and a failure names the seed, so it can be run again.
 */
import { describe, expect, it } from "vitest";

import type { Driver } from "./driver.ts";
import { draw, type Op, random } from "./model.ts";
import { type Outcome, type Plan, run } from "./run.ts";

export interface Options {
  /** How many seeds each property draws. */
  readonly seeds?: number;
  /** How many operations each drawn case has. */
  readonly length?: number;
}

const report = (seed: number, plan: string, outcome: Outcome): string =>
  outcome.ok ? "" : `seed ${seed}, ${plan}: ${outcome.parted}`;

/** Runs one property over its seeds and returns every failure, so that one test shows them all. */
export const sweep = async (
  driver: Driver,
  seeds: number,
  length: number,
  plan: (
    seed: number,
    ops: ReadonlyArray<Op>,
  ) => { readonly name: string; readonly plan: Plan },
): Promise<ReadonlyArray<string>> => {
  const failures: Array<string> = [];
  const mix = {
    undo: driver.can.undo,
    watch: driver.can.watch,
    brief: driver.can.brief,
  };
  for (let seed = 1; seed <= seeds; seed++) {
    const ops = draw(seed, length, mix);
    const { name, plan: drawn } = plan(seed, ops);
    const outcome = await run(driver, ops, drawn);
    if (!outcome.ok) failures.push(report(seed, name, outcome));
  }
  return failures;
};

export const conformance = (driver: Driver, options: Options = {}): void => {
  const seeds = options.seeds ?? 25;
  const length = options.length ?? 40;

  describe(`conformance: ${driver.name}`, () => {
    it("C1 says what the reference says, with no kill", async () => {
      expect(
        await sweep(driver, seeds, length, () => ({
          name: "no kill",
          plan: {},
        })),
      ).toEqual([]);
    });

    it("C2 a stop after any step is the same run as no stop", async () => {
      const failures = await sweep(driver, seeds, length, (_, ops) => ({
        name: "a kill after every operation",
        plan: { killAfter: new Set(ops.map((_op, at) => at)) },
      }));
      expect(failures).toEqual([]);
    });

    it("C3 the same input twice, at once or much later, is one step", async () => {
      const failures = await sweep(driver, seeds, length, (seed, ops) => {
        const next = random(seed * 7919);
        const repeat = new Map<number, number>();
        const late: Array<readonly [number, number]> = [];
        ops.forEach((_op, at) => {
          if (next() < 0.3) repeat.set(at, 2 + Math.floor(next() * 2));
          if (next() < 0.3)
            late.push([
              at,
              Math.min(ops.length - 1, at + 1 + Math.floor(next() * 6)),
            ]);
        });
        return { name: "repeats and late repeats", plan: { repeat, late } };
      });
      expect(failures).toEqual([]);
    });

    it.skipIf(!driver.can.killAtStorageCall)(
      "C4 a kill at any storage call inside a step, then the same input again, is the same run",
      async () => {
        const failures: Array<string> = [];
        for (let call = 1; call <= 4; call++) {
          failures.push(
            ...(await sweep(
              driver,
              Math.max(3, Math.floor(seeds / 4)),
              length,
              (_, ops) => ({
                name: `a kill at storage call ${call} of every operation`,
                plan: {
                  killInside: new Map(
                    ops.map((_op, at) => [at, call] as const),
                  ),
                },
              }),
            )),
          );
        }
        expect(failures).toEqual([]);
      },
    );

    it("C5 a hundred saves at once are a hundred notes with a hundred ids, and two processes share nothing", async () => {
      const { mkdtempSync, rmSync } = await import("node:fs");
      const { tmpdir } = await import("node:os");
      const { join } = await import("node:path");
      const dir = mkdtempSync(join(tmpdir(), `conformance-${driver.name}-`));
      const running = await driver.start(dir, { changes: async () => [] });
      try {
        await Promise.all(
          Array.from({ length: 100 }, (_, n) =>
            running.send("notes-a", {
              id: `many-${n}`,
              tag: "save",
              data: { text: `note ${n}` },
            }),
          ),
        );
        await running.send("notes-b", {
          id: "other",
          tag: "save",
          data: { text: "alone" },
        });
        await running.send("notes-a", {
          id: "all-a",
          tag: "find",
          data: { text: "" },
        });
        await running.send("notes-b", {
          id: "all-b",
          tag: "find",
          data: { text: "" },
        });
        await running.settle();
        const found = async (process: string) =>
          (
            (await running.said(process)).findLast(
              (event) => event.tag === "found",
            )?.data as any
          ).notes as Array<{
            id: unknown;
            text: string;
          }>;
        const a = await found("notes-a");
        expect(a.length).toBe(100);
        expect(new Set(a.map((note) => JSON.stringify(note.id))).size).toBe(
          100,
        );
        expect(new Set(a.map((note) => note.text)).size).toBe(100);
        expect((await found("notes-b")).map((note) => note.text)).toEqual([
          "alone",
        ]);
      } finally {
        await running.kill();
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it.skipIf(!driver.can.undo)(
      "C6 a note id is never given twice, undo included (a fact to report, not a law)",
      async () => {
        const reused: Array<string> = [];
        const mix = { undo: true, watch: false, brief: false };
        for (let seed = 1; seed <= seeds; seed++) {
          const outcome = await run(driver, draw(seed, length, mix));
          for (const [process, ids] of Object.entries(outcome.ids)) {
            const seen = new Set(ids.map((id) => JSON.stringify(id)));
            if (seen.size !== ids.length)
              reused.push(
                `seed ${seed}: ${process} gave an id twice: ${JSON.stringify(ids)}`,
              );
          }
        }
        expect(reused).toEqual([]);
      },
    );

    it.skipIf(!driver.can.undo)(
      "C7 two note lists that look the same undo differently, also after a reopen",
      async () => {
        const failures: Array<string> = [];
        for (const [name, { ops, reopen }] of Object.entries(twins)) {
          const plans: ReadonlyArray<readonly [string, Plan]> = [
            ["no kill", {}],
            ["a reopen before the undo", { killAfter: new Set([reopen]) }],
            [
              "a kill after every operation",
              { killAfter: new Set(ops.map((_op, at) => at)) },
            ],
          ];
          for (const [plan, drawn] of plans) {
            const outcome = await run(driver, ops, drawn);
            if (!outcome.ok)
              failures.push(`${name}, ${plan}: ${outcome.parted}`);
          }
        }
        expect(failures).toEqual([]);
      },
    );
  });
};

const all = (on: "notes-a" | "notes-b"): Op => ({ on, tag: "find", text: "" });
const save = (on: "notes-a" | "notes-b", text: string): Op => ({
  on,
  tag: "save",
  text,
});

/**
 * Pairs of histories that end with the same visible notes, same ids and same texts, in two processes. What undo or
 * redo must then do differs, so the visible notes cannot be what decides it: the saved record of the steps is.
 * `look` shows the lists are the same. The other two reopen and then undo or redo.
 */
export const twins: Record<
  string,
  { readonly ops: ReadonlyArray<Op>; readonly reopen: number }
> = {
  look: {
    reopen: 5,
    ops: [
      save("notes-a", "one"),
      save("notes-a", "two"),
      save("notes-a", "three"),
      { on: "notes-a", tag: "archive", note: 2 },
      save("notes-b", "one"),
      save("notes-b", "two"),
      all("notes-a"),
      all("notes-b"),
    ],
  },
  // notes-a gets "three" back. notes-b loses "two". The reopen falls after the last save.
  undo: {
    reopen: 5,
    ops: [
      save("notes-a", "one"),
      save("notes-a", "two"),
      save("notes-a", "three"),
      { on: "notes-a", tag: "archive", note: 2 },
      save("notes-b", "one"),
      save("notes-b", "two"),
      { on: "notes-a", tag: "undo" },
      { on: "notes-b", tag: "undo" },
      all("notes-a"),
      all("notes-b"),
    ],
  },
  // Both show "one" and "two" before the redo. notes-a gets "three" back, notes-b gets "four". The reopen falls
  // after both undos.
  redo: {
    reopen: 7,
    ops: [
      save("notes-a", "one"),
      save("notes-a", "two"),
      save("notes-a", "three"),
      { on: "notes-a", tag: "undo" },
      save("notes-b", "one"),
      save("notes-b", "two"),
      save("notes-b", "four"),
      { on: "notes-b", tag: "undo" },
      { on: "notes-a", tag: "redo" },
      { on: "notes-b", tag: "redo" },
      all("notes-a"),
      all("notes-b"),
    ],
  },
};
