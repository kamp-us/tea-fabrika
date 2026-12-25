/** C1 to C7 through my adapter, cut before a statement and after one, and a sweep of deeper cuts than the suite's own 1 to 4. */
import { appendFileSync } from "node:fs"
import { afterAll, describe, expect, it } from "vitest"
import { conformance, sweep } from "../../../conformance/suite.ts"
import { count, driver } from "./adapter.ts"

const seeds = Number(process.env["SEEDS"] ?? 5)
for (const cut of ["before", "after"] as const) {
  conformance(driver(cut), { seeds })
  describe(`deeper cuts, ${cut} a statement`, () => {
    it.each([6, 9, 12, 15, 18, 22, 27, 33, 45, 70])("statement %i of every operation", async (n) => {
      const before = count.kills
      expect(await sweep(driver(cut), 2, 40, (_, ops) => ({ name: `cut ${n}`, plan: { killInside: new Map(ops.map((_op, i) => [i, n] as const)) } }))).toEqual([])
      expect(count.kills).toBeGreaterThan(before)
    }, 240_000)
  })
}
afterAll(() => { if (process.env["COUNT"]) appendFileSync(process.env["COUNT"], JSON.stringify({ seeds, ...count }) + "\n") })
