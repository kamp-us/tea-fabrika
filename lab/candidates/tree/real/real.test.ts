/** Real Node processes, a real disk and real SIGKILLs at drawn moments. */
import { spawn } from "node:child_process"
import { mkdtempSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { read } from "./journal.ts"

const host = (dir: string, killAfter?: number) =>
  new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "host.ts"), dir], { stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    let timer: NodeJS.Timeout | undefined
    // The clock of a kill starts with the first line on disk, so that it lands in the work and not in Node's start.
    const watch = killAfter === undefined ? undefined : setInterval(() => {
      if (timer !== undefined || readdirSync(dir).length === 0) return
      timer = setTimeout(() => child.kill("SIGKILL"), killAfter)
    }, 1)
    child.stdout.on("data", (data) => {
      out += data
      if (out.includes("done")) child.kill("SIGKILL")
    })
    child.on("close", () => {
      clearInterval(watch)
      clearTimeout(timer)
      resolve(out.trim())
    })
  })
const lines = (dir: string, process: string) => read(dir, process).map((line) => JSON.parse(line))
const states = (dir: string, process: string) => {
  const all: Record<string, any> = {}
  for (const { changes } of lines(dir, process)) for (const { after, state } of changes) all[state] = after
  return all
}
const check = (dir: string) => {
  const worker = `a#${lines(dir, "table").flatMap(({ events }) => events).map(({ event }) => event.key ?? "").find((key: string) => key.startsWith("a#"))!.slice(2)}`
  expect(states(dir, worker).total).toBe(1020)
  expect(states(dir, "eye#1").heard).toHaveLength(1)
  expect(states(dir, "eye#1").heard[0]).toMatch(/^down w w#\d\.1 defect:Bug$/)
  expect(lines(dir, "boss#2").flatMap(({ events }) => events).filter(({ tag }) => tag === "restarting")).toHaveLength(2)
}

it("killed four times at drawn moments, the tree ends as if it never stopped", async () => {
  let killed = 0
  for (let round = 0; round < 6; round++) {
    const dir = mkdtempSync(join(tmpdir(), "tree-"))
    for (let i = 0; i < 4; i++) if ((await host(dir, Math.random() * 120)) === "") killed++
    expect(await host(dir)).toBe("done")
    check(dir)
  }
  console.log(`${killed} of 24 hosts were killed in the middle`)
  expect(killed).toBeGreaterThan(6)
}, 90_000)

it("two hosts on one disk at once: each line has one writer, and the work is done once", async () => {
  for (let round = 0; round < 4; round++) {
    const dir = mkdtempSync(join(tmpdir(), "tree-"))
    const first = host(dir)
    await new Promise((resolve) => setTimeout(resolve, Math.random() * 60))
    const answers = await Promise.all([first, host(dir)])
    if (!answers.includes("done")) expect(await host(dir)).toBe("done")
    check(dir)
  }
}, 90_000)
