/**
 * T2, deeper than the suite's C4: a kill at every committed write until no operation reaches the next one, and at statements
 * inside those writes. Each time the copy starts again and the same input is sent again. The last block takes a snapshot at
 * nearly every step, so that kills fall inside those too.
 */
import { describe, expect, it } from "vitest"

import { sweep } from "../../../conformance/suite.ts"
import { driver } from "./adapter.ts"
import { type Grain, stats } from "./disk.ts"

const at = async (grain: Grain, call: number, seeds: number, settings = {}) => {
  stats.fired = 0
  const failures = await sweep(driver(grain, settings), seeds, 40, (_, ops) => ({
    name: `a kill at ${grain} ${call} of every operation`,
    plan: { killInside: new Map(ops.map((_op, i) => [i, call] as const)) }
  }))
  return { failures, fired: stats.fired }
}
const nothingLost = async (...args: Parameters<typeof at>) => {
  const { failures, fired } = await at(...args)
  expect(failures).toEqual([])
  expect(fired).toBeGreaterThan(0)
}

describe("a kill at every storage call, then the same input again, is the same run", () => {
  it.each(Array.from({ length: 12 }, (_, i) => i + 1))("committed write %i", (call) => nothingLost("commit", call, 2), 120_000)
  it.each([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 25, 30, 40, 60])("statement %i", (call) => nothingLost("statement", call, 2), 120_000)
  it.each([1, 2, 3, 4, 5, 6])("committed write %i, with a snapshot at nearly every step", (call) => nothingLost("commit", call, 2, { snapshot: 200 }), 120_000)
})
