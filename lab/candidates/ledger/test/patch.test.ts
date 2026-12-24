/** A saved change is all that is left of a step, so the comparison is held to a law: any two values, both ways. */
import { describe, expect, it } from "vitest"

import { random } from "../../../conformance/model.ts"
import * as Patch from "../kalfa/Patch.ts"

const value = (next: () => number, depth: number): any => {
  const kind = Math.floor(next() * (depth > 0 ? 7 : 4))
  const pick = <A>(...all: ReadonlyArray<A>) => all[Math.floor(next() * all.length)]!
  if (kind < 2) return pick(0, 1, 2, -1.5)
  if (kind === 2) return pick("a", "b", "", "a/b", "~")
  if (kind === 3) return pick(true, false, null)
  if (kind < 6) return Array.from({ length: Math.floor(next() * 12) }, () => value(next, depth - 1))
  return Object.fromEntries(Array.from({ length: Math.floor(next() * 4) }, () => [pick("a", "b", "x/y", "~t", "__proto__"), value(next, depth - 1)]))
}
/** A value near another one: what a step does to a state. */
const near = (next: () => number, from: any): any => {
  if (!Array.isArray(from)) return next() < 0.5 ? from : value(next, 2)
  const list = [...from]
  for (let i = Math.floor(next() * 4); i > 0; i--) {
    const at = Math.floor(next() * (list.length + 1))
    if (next() < 0.4) list.splice(at, 1)
    else if (next() < 0.7) list.splice(at, 0, value(next, 1))
    else if (at < list.length) list[at] = near(next, list[at])
  }
  return next() < 0.3 ? list.slice(1) : list
}

describe("a patch", () => {
  it("turns any value into any other, and back, for 20,000 drawn pairs. The print agrees with equality", () => {
    const next = random(7)
    let small = 0
    for (let i = 0; i < 20_000; i++) {
      const before = value(next, 3)
      const after = next() < 0.7 ? near(next, before) : value(next, 3)
      const [redo, undo] = [Patch.between(before, after), Patch.between(after, before)]
      if (redo === undefined || undo === undefined) {
        expect(before).toEqual(after)
        continue
      }
      if ("ops" in redo) small++
      const kept = JSON.parse(JSON.stringify([redo, undo]))
      expect(Patch.same(Patch.apply(kept[0], before), after)).toBe(true)
      expect(Patch.same(Patch.apply(kept[1], after), before)).toBe(true)
      expect(Patch.print(JSON.parse(JSON.stringify(after)))).toBe(Patch.print(after))
    }
    expect(small).toBeGreaterThan(3_000)
  })

  it("a list that loses its first item and gets one at its end costs those two items, however long it is", () => {
    const list = Array.from({ length: 1000 }, (_, i) => ({ id: i, text: `note ${i}` }))
    expect(Patch.between(list, [...list.slice(1), { id: 1000, text: "new" }])).toEqual({
      ops: [{ op: "remove", path: "/0" }, { op: "add", path: "/999", value: { id: 1000, text: "new" } }]
    })
  })
})
