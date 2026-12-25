/** The shared suite with kills that fall after a write was kept and before anybody heard. */
import { appendFileSync } from "node:fs"
import { afterAll, describe, expect, it } from "vitest"
import { conformance, sweep } from "../../../conformance/suite.ts"
import { driver } from "./adapter-after.ts"
import { stats } from "./disk-after.ts"

let kills = 0
conformance(driver(), { seeds: Number(process.env["SEEDS"] ?? 5) })
describe("a kill after a call", () => {
  it.each([["commit", 1], ["commit", 2], ["commit", 3], ["commit", 4], ["commit", 6], ["commit", 8], ["statement", 5], ["statement", 9], ["statement", 14], ["statement", 21], ["statement", 33], ["statement", 50]] as const)("%s %i of every operation", async (grain, n) => {
    const before = stats.fired
    expect(await sweep(driver(grain), 2, 40, (_, ops) => ({ name: `after ${grain} ${n}`, plan: { killInside: new Map(ops.map((_op, i) => [i, n] as const)) } }))).toEqual([])
    expect(stats.fired).toBeGreaterThan(before)
    kills += stats.fired - before
  }, 120_000)
})
afterAll(() => { if (process.env["COUNT"]) appendFileSync(process.env["COUNT"], JSON.stringify({ kills, all: stats.fired }) + "\n") })
