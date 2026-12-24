import { expect, it } from "vitest"
import { conformance, sweep } from "../../../conformance/suite.ts"
import { Outside } from "../../../candidates/component/kalfa/index.ts"
import { make, seen } from "./driver.ts"

const driver = make("component by statement, upstream", Outside.upstream)
conformance(driver)
// The suite stops at the fourth call. The last statement of a step is its COMMIT.
for (const call of [1, 2, 3, 4, 5, 6])
  it(`a kill at SQL statement ${call} of every operation, then the same input again, is the same run`, async () => {
    seen.kills.clear()
    expect(await sweep(driver, 6, 40, (_, ops) => ({ name: `statement ${call}`, plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) } }))).toEqual([])
    console.log(`statement ${call}: most in one send ${seen.most}, kills ${JSON.stringify([...seen.kills])}`)
    if (call <= 5) expect(seen.kills.size).toBeGreaterThan(0)
  })
