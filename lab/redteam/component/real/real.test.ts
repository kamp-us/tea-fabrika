/** Real processes on one SQLite file. Each test named BREAKS passes while the failure is there. */
import { type ChildProcess, spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"

const start = (file: string, mode: string, who: string) => {
  const child: ChildProcess = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "shop.ts"), file, mode, who], { stdio: ["pipe", "pipe", "inherit"] })
  let out = ""
  const waiting = new Set<() => void>()
  child.stdout!.on("data", (chunk) => { out += chunk; for (const each of waiting) each() })
  const over = new Promise<void>((resolve) => child.on("exit", () => resolve()))
  const said = (line: string) => new Promise<void>((resolve) => { const look = () => { if (out.split("\n").includes(line)) { waiting.delete(look); resolve() } }; waiting.add(look); look() })
  return { child, over, said, out: () => out.trim().split("\n") }
}
const lines = (file: string) => existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []
const fresh = () => join(mkdtempSync(join(tmpdir(), "shop-")), "db")

it("holds, at least once: SIGKILL between the request and the answer. The next life asks again, and the Model gets there", async () => {
  const file = fresh()
  const first = start(file, "pay", "one")
  await first.said("asked")
  while (lines(`${file}.asked`).length === 0) await new Promise((resolve) => setTimeout(resolve, 2))
  first.child.kill("SIGKILL")
  await first.over
  const second = start(file, "pay", "two")
  await second.over
  expect(second.out().at(-1)).toBe("paid")
  expect([lines(`${file}.asked`), lines(`${file}.paid`)]).toEqual([["one", "two"], ["two"]])
}, 20_000)

it("BREAKS C4: no kill at all. A second copy opens while a payment is on its way, and the payment is made twice", async () => {
  const file = fresh()
  const first = start(file, "pay", "one")
  await first.said("asked")
  const second = start(file, "hold", "two")
  await second.said("open")
  second.child.stdin!.write("go\n")
  await Promise.all([first.over, second.over])
  const paid = lines(`${file}.paid`).sort()
  // On a slow machine the first may be done before the second opens. Then there is nothing to show.
  if (lines(`${file}.asked`).length === 2) expect(paid).toEqual(["one", "two"])
  else expect(paid).toEqual(["one"])
  expect(lines(`${file}.asked`).length).toBe(2)
}, 20_000)

it("BREAKS C5: the newest open is ended by an older copy that writes first", async () => {
  const file = fresh()
  const old = start(file, "hold", "old")
  await old.said("open")
  const newest = start(file, "hold", "newest")
  await newest.said("open")
  old.child.stdin!.write("go\n")
  await old.said("saved")
  newest.child.stdin!.write("go\n")
  await newest.said("closed")
  await Promise.all([old.over, newest.over])
}, 20_000)

it("holds: a copy that was stopped with SIGSTOP and woke after its replacement wrote cannot write", async () => {
  const file = fresh()
  const old = start(file, "hold", "old")
  await old.said("open")
  old.child.kill("SIGSTOP")
  const next = start(file, "once", "next")
  await next.over
  expect(next.out()).toContain("saved")
  old.child.stdin!.write("go\n")
  old.child.kill("SIGCONT")
  await old.said("closed")
  await old.over
}, 20_000)
