/** B5 again, with a real second process: the names are no longer made again, but every saved value is still read again at each try. */
import { spawn } from "node:child_process"
import { join } from "node:path"
import { expect, it } from "vitest"
import { folder, one } from "../kit.ts"
import { Many, ManyLayer } from "../busy.ts"

const race = async (members: number, seconds: number) => {
  const dir = folder()
  const child = spawn(process.execPath, ["redteam/joined/busy.ts", join(dir, "ledger.db"), String(members), String(seconds)], { stdio: ["ignore", "pipe", "inherit"] })
  let out = ""
  child.stdout.on("data", (text) => (out += text))
  const over = new Promise((resolve) => child.on("close", resolve))
  while (!out.includes("open")) await new Promise((r) => setTimeout(r, 10))
  const from = performance.now()
  const next = await one(dir, Many, ManyLayer, { busy: 5_000 })
  const took = performance.now() - from
  await over
  await next.kill()
  return { took: Math.round(took), out: out.trim().split("\n").at(-1)! }
}
it("B5b: beside a busy old copy with 20,000 saved notes, the new one does not get in until the old one has finished", async () => {
  const { out, took } = await race(20_000, 5)
  expect(out).toMatch(/^steps/) // The old copy was never taken over.
  expect(took).toBeGreaterThan(4_500)
}, 60_000)
it("HOLDS: with 100 notes it gets in at once", async () => {
  const { out, took } = await race(100, 3)
  expect(out).toMatch(/^ended/)
  expect(took).toBeLessThan(2_000)
}, 60_000)
