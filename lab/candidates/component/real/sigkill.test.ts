/** Real processes on one SQLite file, ended by a real SIGKILL. */
import { execFileSync, spawn } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"

const world = join(import.meta.dirname, "world.ts")
const args = (...rest: ReadonlyArray<string>) => ["--no-warnings", world, ...rest]
const run = (file: string, mode: string, prefix: string, from: number, to: number, killAfter?: number) =>
  new Promise<{ acks: Array<string>; closed: number; killed: boolean }>((resolve, reject) => {
    const child = spawn(process.execPath, args(file, mode, prefix, String(from), String(to)))
    let out = "", err = ""
    child.stdout.on("data", (chunk) => {
      if (out === "" && killAfter !== undefined) setTimeout(() => child.kill("SIGKILL"), killAfter)
      out += chunk
    })
    child.stderr.on("data", (chunk) => err += chunk)
    child.on("exit", (code, signal) => code === 0 || signal === "SIGKILL"
      ? resolve({ acks: [...out.matchAll(/^ack (\S+)$/gm)].map((match) => match[1]!), closed: out.split("closed taken").length - 1, killed: signal === "SIGKILL" })
      : reject(new Error(err)))
  })
const look = (file: string, mode: string) => {
  execFileSync(process.execPath, args(file, mode, "", "0", "0"))
  return JSON.parse(readFileSync(`${file}.seen`, "utf8"))
}

it("lives cut by SIGKILL: every answered save is there once, each change is told once, each wire delivers once", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "component-")), "world.db")
  const acked = new Set<string>()
  let next = 0, kills = 0
  for (let n = 0; n < 25; n++) {
    const { acks, killed } = await run(file, "work", "n", next, 100_000, 5 + (n * 37) % 90)
    if (killed) kills++
    for (const ack of acks) acked.add(ack)
    // The next life sends the last one again, as a sender with no answer does.
    next = Math.max(0, acked.size - 1)
  }
  const { briefLog, next: nextId, notes, notesLog, watchLog } = look(file, "look-all")
  const texts = notes.map((note: any) => note.text.split(" ")[0])
  expect(kills).toBe(25)
  expect([...acked].filter((each) => !texts.includes(each))).toEqual([])
  expect(new Set(texts).size).toBe(texts.length)
  expect(new Set(notes.map((note: any) => note.id)).size).toBe(notes.length)
  expect(nextId).toBe(notes.length + 1)
  const events = (log: any, tag: string) => log.flatMap((entry: any) => entry.events ?? []).filter((event: any) => event._tag === tag)
  const changes = events(watchLog, "changed").map((event: any) => event.change)
  expect(new Set(changes).size).toBe(changes.length)
  const delivered = (process: string) => briefLog.filter((entry: any) => entry.from?.process === process)
  expect(delivered("watch").length).toBe(changes.length)
  expect(delivered("notes").length).toBe(events(notesLog, "found").length)
  expect(briefLog.filter((entry: any) => entry.refused !== undefined)).toEqual([])
  console.log(`${kills} kills, ${acked.size} answered saves, ${changes.length} changes told, ${delivered("notes").length} lists delivered`)
}, 60_000)

it("two live copies of one process: whatever was answered is there, and the loser knows that it lost", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "component-")), "two.db")
  const [a, b] = await Promise.all([run(file, "notes", "a", 0, 150), run(file, "notes", "b", 0, 150)])
  const { notes } = look(file, "look")
  const texts = new Set(notes.map((note: any) => note.text))
  expect([...a.acks, ...b.acks].filter((each) => !texts.has(each))).toEqual([])
  expect(texts.size).toBe(300)
  expect(notes.length).toBe(300)
  expect(a.closed + b.closed).toBeGreaterThan(0)
  console.log(`300 saves, ${a.closed + b.closed} takeovers`)
}, 60_000)
