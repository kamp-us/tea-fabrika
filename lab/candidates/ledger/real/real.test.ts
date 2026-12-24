/** Real Node processes on one SQLite file. It sends SIGKILL to its own children, so it runs only when asked: REAL=1 */
import { spawn } from "node:child_process"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { describe, expect, it } from "vitest"

import { folder, rows, said } from "../test/support.ts"

const script = fileURLToPath(new URL("./child.ts", import.meta.url))
const copy = (file: string, who: string, first: number, count: number) => {
  const child = spawn(process.execPath, ["--no-warnings", script, file, who, String(first), String(count)], { stdio: ["ignore", "pipe", "pipe"] })
  let out = ""
  let errors = ""
  child.stdout.on("data", (text) => (out += text))
  child.stderr.on("data", (text) => (errors += text))
  const lines = () => out.split("\n").slice(0, -1)
  const ended = new Promise<void>((resolve) => child.on("close", () => resolve()))
  const until = async (n: number) => {
    while (lines().length < n && child.exitCode === null && child.signalCode === null) await new Promise((r) => setTimeout(r, 2))
  }
  return { child, lines, ended, until, errors: () => errors, done: () => lines().filter((l) => l.startsWith("done ")).map((l) => l.slice(5)) }
}
const saved = (dir: string) => said(dir).filter((event) => event.saved).map((event) => event.saved.note as { id: number; text: string })

describe.skipIf(!process.env["REAL"])("real processes", () => {
  it("two live copies on one file: every save either was told is done is there once, and no id is given twice", async () => {
    const dir = folder()
    const file = join(dir, "ledger.db")
    const a = copy(file, "a", 0, 300)
    await a.until(11)
    const b = copy(file, "b", 0, 200)
    await b.ended
    // The first copy lost the process when the second one opened it. Once the second is gone, nobody does its inputs.
    const stop = setTimeout(() => a.child.kill("SIGKILL"), 1_000)
    await a.ended
    clearTimeout(stop)
    const notes = saved(dir)
    const texts = notes.map((note) => note.text)
    const amid = texts.slice(texts.indexOf("b-0"), texts.indexOf("b-199")).filter((text) => a.done().includes(text)).length
    const report = { a: a.done().length, b: b.done().length, amid, said: texts.length, lost: a.lines().includes("TakenOver"), errors: (a.errors() + b.errors()).slice(0, 500) }
    process.stderr.write(`${JSON.stringify(report)}\n`)
    expect(b.done().length).toBe(200)
    expect(report.lost).toBe(true)
    expect(amid).toBeGreaterThan(0) // Both were at work at once.
    expect([...a.done(), ...b.done()].filter((text) => !texts.includes(text))).toEqual([])
    expect(new Set(texts).size).toBe(texts.length)
    expect(notes.map((note) => note.id)).toEqual(notes.map((_, i) => i + 1))
  }, 60_000)

  it("SIGKILL at a random moment, 30 times over: every confirmed save is there once, in order, and none has another's id", async () => {
    const dir = folder()
    const file = join(dir, "ledger.db")
    const confirmed: Array<string> = []
    let next = 0
    for (let life = 0; life < 30; life++) {
      const one = copy(file, "s", next, 1000)
      await one.until(1)
      await new Promise((r) => setTimeout(r, 5 + ((life * 37) % 90)))
      one.child.kill("SIGKILL")
      await one.ended
      confirmed.push(...one.done())
      next += one.done().length // The one that was not confirmed is sent again under its id.
    }
    const last = copy(file, "s", next, 1)
    await last.ended
    confirmed.push(...last.done())
    const notes = saved(dir)
    process.stderr.write(`${JSON.stringify({ kills: 30, confirmed: confirmed.length, said: notes.length, snapshots: rows(dir, "snapshots/").length, last: last.errors().slice(0, 300) })}\n`)
    expect(confirmed.length).toBeGreaterThan(60)
    expect(notes.map((note) => note.text)).toEqual(confirmed)
    expect(notes.map((note) => note.id)).toEqual(confirmed.map((_, i) => i + 1))
    expect(rows(dir, "snapshots/").length).toBeGreaterThan(0)
  }, 90_000)
})
