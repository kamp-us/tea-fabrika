// T12: Watch's "every so often", across a restart. Each life is its own Node process.
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { life, tmpDir } from "./harness.ts"

const changes = (dir: string, list: Array<{ path: string; change: string }>) =>
  writeFileSync(join(dir, "changes.json"), JSON.stringify(list))

it("T12 the tick chain survives a death in the middle of its sleep: no repeat, no loss", () => {
  const dir = tmpDir()
  changes(dir, [{ path: "a.ts", change: "modified" }])
  const start = ["post", "watch", "w1", "tick/0", "tick", { folder: "src", n: 0, everyMillis: 2000 }]
  // Life 1: tick 0 scans, tells `changed a.ts` to Brief, starts a 2 second durable sleep. The process dies inside it.
  const first = life(dir, [start, ["wait", 700]])
  expect(first.out!.hostCalls).toBe(1)
  expect(first.out!.state["w1/told"]).toEqual(["modified a.ts"])
  expect(first.out!.state["b1/told"]).toEqual({ "modified a.ts": [] })
  // While it is down, the folder changes and the timer comes due.
  changes(dir, [{ path: "a.ts", change: "modified" }, { path: "b.ts", change: "added" }])
  // Life 2: nothing is sent. The stored clock wakes tick 0, which starts tick 1, which scans.
  const second = life(dir, [["wait", 3200]])
  expect(second.stderr).toBe("")
  expect(second.out!.hostCalls).toBeGreaterThanOrEqual(2)
  expect(second.out!.hostCalls).toBeLessThanOrEqual(3) // tick 1 for sure, tick 2 if the box was fast
  expect(second.out!.state["w1/told"]).toEqual(["modified a.ts", "added b.ts"])
  // Brief was told each change once: a.ts was not told again after the restart.
  expect(Object.keys(second.out!.state["b1/told"])).toEqual(["modified a.ts", "added b.ts"])
  // Starting the chain again under the same id starts nothing: still one chain.
  const third = life(dir, [start, ["wait", 300]])
  expect(third.out!.hostCalls - second.out!.hostCalls).toBeLessThanOrEqual(1)
}, 60_000)
