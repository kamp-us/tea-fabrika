/** Counts the lines the bridge owns, without blanks and comments, by what they do. Run: node lines.mjs */
import { readFileSync } from "node:fs"

const parts = {
  "What an entry may hold, and the store's errors": [["Store", 1, 77], ["Store", 292, 293]],
  "Find the end of a stream, and follow it": [["Store", 78, 108]],
  "Take a message in under its id": [["Store", 134, 142]],
  "Tell how a message ended, now or years later": [["Store", 110, 132]],
  "Take the process over, and check what it was born with": [["Store", 144, 174]],
  "Read the states back: snapshot, then steps": [["Store", 176, 215]],
  "Append one step, or hear that a newer copy owns it": [["Store", 217, 246]],
  "Take a snapshot": [["Store", 248, 265]],
  "Tell events": [["Store", 267, 291]],
  "Small changes: make, apply, turn around": [["Patch", 1, 999]],
  "Read a state, and refuse two under one name": [["Process", 80, 90], ["Process", 142, 167]],
  "Run a step on a draft, in a fiber a host can end": [["Process", 182, 218], ["Process", 237, 254], ["Host", 1, 999]],
  "Keep a tool's answer": [["Process", 219, 236], ["Tool", 1, 999]],
  "One message, one entry, one answer": [["Process", 118, 140], ["Process", 274, 329], ["Process", 382, 418]],
  "Steps of background work": [["Process", 256, 270]],
  "Lives and restarts": [["Process", 169, 180], ["Process", 359, 380]],
  "Build the handlers of a program and its libraries": [["Process", 272, 272], ["Process", 331, 357]],
  "The process's face, its options and imports": [["Process", 1, 79], ["Process", 92, 117], ["index", 1, 999]],
  "Connections": [["Connection", 1, 999]],
  "The page, from the reading study": [["Program", 1, 999], ["State", 1, 999], ["Step", 1, 999], ["Middleware", 1, 999]]
}
const seen = new Map()
const code = (file, from, to) => {
  const text = readFileSync(new URL(`kalfa/${file}.ts`, import.meta.url), "utf8").split("\n")
  let comment = false
  let count = 0
  for (const [i, raw] of text.entries()) {
    const line = raw.trim()
    if (line.startsWith("/*")) comment = true
    const skip = comment || line === "" || line.startsWith("//")
    if (line.endsWith("*/")) comment = false
    if (skip || i + 1 < from || i + 1 > to) continue
    const key = `${file}:${i + 1}`
    if (seen.has(key)) throw new Error(`${key} is counted twice`)
    seen.set(key, true)
    count++
  }
  return count
}
let runner = 0
for (const [what, ranges] of Object.entries(parts)) {
  const lines = ranges.reduce((sum, range) => sum + code(...range), 0)
  if (!what.startsWith("The page")) runner += lines
  console.log(String(lines).padStart(5), what)
}
console.log(String(runner).padStart(5), "all but the page")
for (const file of ["Store", "Process"]) {
  const missing = readFileSync(new URL(`kalfa/${file}.ts`, import.meta.url), "utf8").split("\n")
    .map((line, i) => [line.trim(), i + 1]).filter(([line, i]) => line !== "" && !/^(\/\/|\/?\*)/.test(line) && !seen.has(`${file}:${i}`))
  if (missing.length > 0) console.log(`      not counted in ${file}:`, missing.map(([, i]) => i).join(" "))
}
