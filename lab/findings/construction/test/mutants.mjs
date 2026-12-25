/**
 * Breaks one promise at a time in a copy of this folder, and says which tests see it. Run from `lab/`:
 *   node findings/construction/test/mutants.mjs
 */
import { spawn } from "node:child_process"
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs"

const from = "findings/construction"
const mutants = [
  ["none", "Names", "", ""],
  ["a clash is not told", "Names", "const problems = [...this.#clashes]", "const problems: Array<string> = []"],
  ["an unknown saved name is let through", "Names", "if (schema === undefined) {", "if (schema === undefined) {\n        if (1 > 0) continue"],
  ["a field too many is let through at the start", "Names", "(value, strict)", "(value)"],
  ["an old name may be taken by another state", "Names", "if (this.knows(old)) problems", "if (1 > 2) problems"],
  ["first values are not saved", "Names", "return { problems: undefined, renamed: Object.fromEntries(kept), born }", "return { problems: undefined, renamed: Object.fromEntries(kept), born: [] }"],
  ["undo's old names are not followed", "Process", "Object.hasOwn(renamed, change.state) ? renamed[change.state]! : change.state", "change.state"],
  ["the value does not move with its name", "Store", "states.set(now, value)", "void now"],
  ["a refusal comes after the first write", "Process", "if (checked.problems !== undefined) return yield*", "if (checked.problems !== undefined) yield* log.claim([], {})\n        if (checked.problems !== undefined) return yield*"],
  ["a write between the look and the claim is not looked at", "Process", `if (!claimed) return "again" as const`, "void claimed"],
  ["a snapshot is believed", "Store", "Patch.print(body.text) === body.print", "body.print !== undefined"],
  ["any handle is taken", "Process", "if (!names.owns(state))", "if (1 > 2)"]
]
const run = (name, i) => {
  const [, file, a, b] = mutants[i]
  const folder = `findings/construction-mutant-${i}`
  cpSync(from, folder, { recursive: true, verbatimSymlinks: true })
  const path = `${folder}/kalfa/${file}.ts`
  const text = readFileSync(path, "utf8")
  if (a !== "" && text.split(a).length !== 2) throw new Error(`"${name}" does not fit the code any more`)
  writeFileSync(path, a === "" ? text : text.replace(a, () => b))
  return new Promise((resolve) => {
    const child = spawn("npx", ["vitest", "run", `${folder}/examples`, `${folder}/test/kernel`, "--testTimeout", "5000"], { env: { ...process.env, NO_COLOR: "1" } })
    let out = ""
    child.stdout.on("data", (text) => (out += text))
    child.stderr.on("data", (text) => (out += text))
    child.on("close", () => {
      rmSync(folder, { recursive: true, force: true })
      const failed = [...out.matchAll(/^\s+× (.*?)( \d+ms)?$/gm)].map((found) => found[1])
      resolve(`${name}: ${failed.length === 0 ? (/Tests .*passed/.test(out) ? "all pass" : "did not run") : `${failed.length} failed, first "${failed[0].slice(0, 90)}"`}`)
    })
  })
}
for (let i = Number(process.argv[2] ?? 0); i < mutants.length; i += 3) {
  console.log((await Promise.all(mutants.slice(i, i + 3).map(([name], j) => run(name, i + j)))).join("\n"))
}
