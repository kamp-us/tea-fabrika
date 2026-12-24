// The worst moments to stop or to be two: a clean shutdown in the middle, and two copies of one place alive at once.
import { Effect, Layer, Schema } from "effect"
import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"
import { program, state, step } from "../../contenders/workflow/kernel.ts"
import { Host, Watch, WatchLive } from "../../contenders/workflow/programs/watch.ts"
import { life, outcome, rows, sleep, start, tmpFile, until } from "./kit.ts"

const none = Schema.Struct({})
const n = state("n", Schema.Number, () => 0)
const P = program("p", { inputs: { go: none }, events: { did: none } })
const slow = P.toLayer({
  go: () =>
    step("go", Effect.gen(function*() {
      yield* n.update((x) => x + 1)
      yield* Effect.sleep(400)
      yield* n.update((x) => x + 1)
      yield* P.say("did", {})
    }))
})

it("a clean shutdown in the middle of a step: after a start the input is done once, whole", async () => {
  const file = tmpFile()
  const one = await start(file, slow)
  void one.run(P.post("p", "m1", "go", {})).catch(() => {})
  await sleep(150)
  await one.stop()
  const said = await life(file, slow, (l) => outcome(l.run(P.send("p", "m1", "go", {})), 4000))
  expect(said).toMatch(/^ok.*did/)
  expect(rows(file)["p/n"]).toBe(2)
}, 30_000)

it("a clean shutdown in the middle of a host call: the stop waits for the answer and stores it, so the host is asked once (better than a kill)", async () => {
  const file = tmpFile()
  let asked = 0
  const watch = WatchLive.pipe(Layer.provide(Layer.succeed(Host, {
    changedFiles: () => Effect.suspend(() => (asked++, Effect.as(Effect.sleep(400), [{ path: "a.ts", change: "m" }])))
  })))
  const one = await start(file, watch)
  void one.run(Watch.post("w", "m1", "scan", { folder: "src" })).catch(() => {})
  await sleep(150)
  await one.stop()
  const said = await life(file, watch, (l) => outcome(l.run(Watch.send("w", "m1", "scan", { folder: "src" })), 4000))
  expect(said).toMatch(/^ok.*scanned/)
  expect(asked).toBe(1)
}, 30_000)

const copy = (file: string, ...args: Array<string>) => {
  const child = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "copy.ts"), file, ...args], { stdio: ["ignore", "pipe", "inherit"] })
  let out = ""
  child.stdout.on("data", (d) => (out += d))
  const exit = new Promise<string>((r) => child.on("exit", () => r(out)))
  return { child, exit, out: () => out }
}

const both = async (what: "save" | "scan", many: number, gap: number) => {
  const file = tmpFile()
  const a = copy(file, String(many), what)
  await until(() => a.out().includes("up"), 8000)
  await sleep(gap)
  const b = copy(file, String(many), what)
  return { file, answers: await Promise.all([a.exit, b.exit]) }
}

it("two copies of one place on one file, both alive (real processes), 100 saves under the same ids sent to both: each lands once (holds)", async () => {
  const runs = await Promise.all([0, 40, 120].map((gap) => both("save", 100, gap)))
  for (const { answers, file } of runs) {
    for (const answer of answers) expect(answer).toContain("100 answered, 0 failed")
    const notes = rows(file)["n/notes"] as Array<any>
    expect(notes).toHaveLength(100)
    expect(new Set(notes.map((e) => e.text)).size).toBe(100)
    expect(rows(file)["n/sequence/note-ids"]).toBe(100)
  }
}, 60_000)

it("the same two copies BOTH do the outside work: a host call is not fenced", async () => {
  const { file } = await both("scan", 20, 0) // the second copy starts while the first one's 2 second calls are out
  expect(readFileSync(`${file}.host`, "utf8").trim().split("\n")).toHaveLength(40)
}, 60_000)

it("SIGKILL at a random moment, 12 times, while a hundred saves are under way: each save lands once, with its own id", async () => {
  const file = tmpFile()
  for (let i = 0; i < 12; i++) {
    const { child, exit, out } = copy(file, "100")
    await until(() => out().includes("up"), 8000)
    await sleep(30 + (i * 37) % 200)
    child.kill("SIGKILL")
    await exit
  }
  await copy(file, "100").exit
  const notes = rows(file)["n/notes"] as Array<any>
  expect(notes).toHaveLength(100)
  expect(new Set(notes.map((e) => e.text)).size).toBe(100)
  expect(new Set(notes.map((e) => e.id)).size).toBe(100)
}, 90_000)
