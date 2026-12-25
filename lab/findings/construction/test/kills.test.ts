/**
 * The ledger candidate's own sweep, on the construction form: a kill at every committed write
 * until no operation reaches the next one, and at statements inside those writes. Each time the copy starts again and
 * the same input is sent again.
 */
import { describe, expect, it } from "vitest"

import { sweep } from "../../../conformance/suite.ts"
import { driver } from "./adapter.ts"
import { type Grain, stats } from "../../../candidates/ledger/test/disk.ts"

const at = async (grain: Grain, call: number, seeds: number) => {
  stats.fired = 0
  const failures = await sweep(driver(grain), seeds, 40, (_, ops) => ({
    name: `a kill at ${grain} ${call} of every operation`,
    plan: { killInside: new Map(ops.map((_op, i) => [i, call] as const)) }
  }))
  return { failures, fired: stats.fired }
}

describe("a kill at every storage call, then the same input again, is the same run", () => {
  it.each(Array.from({ length: 15 }, (_, i) => i + 1))("committed write %i", async (call) => {
    const { failures, fired } = await at("commit", call, 2)
    expect(failures).toEqual([])
    expect(fired).toBeGreaterThan(0)
  }, 120_000)
  it("committed write 16 is reached by no operation drawn", async () => {
    expect(await at("commit", 16, 2)).toEqual({ failures: [], fired: 0 })
  }, 120_000)
  it.each([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 25, 30, 40, 60, 90])("statement %i", async (call) => {
    const { failures, fired } = await at("statement", call, 2)
    expect(failures).toEqual([])
    expect(fired).toBeGreaterThan(0)
  }, 120_000)
})
