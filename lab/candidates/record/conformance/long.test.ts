/** The long run: `sh candidates/record/conformance/long.sh 200`. It is skipped without `SEEDS`. */
import { expect, it } from "vitest";
import { random } from "../../../conformance/model.ts";
import { sweep } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

const seeds = Number(process.env.SEEDS ?? 0);
const inside = (call: number) => (_: number, ops: ReadonlyArray<unknown>) => ({ name: `a kill at call ${call}`, plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) } });
const parts: Record<string, () => Promise<ReadonlyArray<string>>> = {
  "no kill, 80 operations": () => sweep(make(), seeds, 80, () => ({ name: "no kill", plan: {} })),
  "a stop after every operation": () => sweep(make({ snapshotEvery: 5, remember: 40 }), seeds, 40, (_, ops) => ({ name: "a kill after every operation", plan: { killAfter: new Set(ops.map((_op, at) => at)) } })),
  "repeats, at once and late": () =>
    sweep(make(), seeds, 60, (seed, ops) => {
      const next = random(seed * 7919);
      const repeat = new Map<number, number>();
      const late: Array<readonly [number, number]> = [];
      ops.forEach((_op, at) => {
        if (next() < 0.4) repeat.set(at, 2 + Math.floor(next() * 3));
        if (next() < 0.4) late.push([at, Math.min(ops.length - 1, at + 1 + Math.floor(next() * 12))]);
      });
      return { name: "repeats", plan: { repeat, late } };
    }),
  ...Object.fromEntries((["before", "after"] as const).flatMap((side) => [1, 2, 3, 4].map((call) => [`killed ${side} call ${call}`, () => sweep(make({ side }), Math.ceil(seeds / 4), 40, inside(call))]))),
};
const names = Object.keys(parts).filter((_, at) => at % 4 === Number(process.env.PART ?? 0));
it.skipIf(seeds === 0).each(names)("%s", async (name) => expect(await parts[name]!()).toEqual([]), 600_000);
