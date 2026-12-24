/**
 * Is the suite awake? It breaks a copy of the kernel in one place at a time and counts the tests that notice.
 * Run from `lab/`: node candidates/ledger/test/mutants.mjs. It takes about a minute and removes its copies.
 */
import { spawn } from "node:child_process"
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs"

const S = "kalfa/Store.ts"
const P = "kalfa/Process.ts"
const mutants = [
  ["an unchanged copy", P, "", ""],
  ["a step is written with no expected revision", S, `{ type, body }, { expectedRevision: revision(head) })`, `{ type, body })`],
  ["another owner's entry of the same step counts as ours", S, "if (placed.revision !== head + 1) return lose(new TakenOver({ process: id }))", ""],
  ["a life writes on after a failed write", S, "if (lost !== undefined) return Effect.fail(lost)", ""],
  ["a snapshot says it covers one step more", S, "base = { at, from", "base = { at: at + 1, from"],
  ["saved tool answers are not used", P, "known !== undefined && message !== undefined", "false"],
  ["a refusal is an ordinary interrupt", P, `if (refused !== undefined) return { _tag: "refused" as const, cursor, reason: refused }`, ""],
  ["a refused step keeps what it wrote", P, `if (refused !== undefined) return { _tag: "refused" as const, cursor, reason: refused }`, `if (refused !== undefined) return { _tag: "step" as const, cursor, ...wrote }`],
  ["a late write is taken", P, "open ? Effect.succeed(write())", "true ? Effect.succeed(write())"],
  ["unknown fields are dropped", P, `onExcessProperty: "error"`, `onExcessProperty: "ignore"`],
  ["a small change is applied to any value", P, `if ("ops" in change.redo && Patch.print(now) !== change.from) return refuse(\`moved:\${change.state}\`)`, ""],
  ["a sender whose step ended just before a restart is not told", P, "if (at > current.cursor) continue", "continue"],
  ["a typed error leaves its message unhandled", P, `return { _tag: "failed" as const, cursor,`, `return { _tag: "failed" as const, cursor: cursor - 1,`],
  ["the restarts are never counted anew", P, "if (progress) again =", "if (false) again ="],
  ["a copy that lost the process says nothing to its senders", P, `why._tag === "TakenOver" ? Effect.flatMap`, `why._tag === "TakenOver" && false ? Effect.flatMap`]
]
const files = ["guarantees", "libraries", "evolution", "connections"]
const run = async ([name, file, from, to], i) => {
  const copy = `candidates/ledger-mutant-${i}`
  cpSync("candidates/ledger", copy, { recursive: true, verbatimSymlinks: true })
  try {
    const text = readFileSync(`${copy}/${file}`, "utf8")
    if (from !== "" && !text.includes(from)) throw new Error(`"${name}" finds nothing to change`)
    writeFileSync(`${copy}/${file}`, text.replace(from, to))
    const args = ["vitest", "run", ...files.map((test) => `${copy}/test/${test}.test.ts`), "--reporter=json", `--outputFile=${copy}/out.json`, "--testTimeout", "8000"]
    await new Promise((resolve) => spawn("npx", args, { stdio: "ignore", env: { ...process.env, VITEST_MAX_WORKERS: "2" } }).on("close", resolve))
    const report = JSON.parse(readFileSync(`${copy}/out.json`, "utf8"))
    const failed = report.testResults.flatMap((file) => file.assertionResults).filter((test) => test.status === "failed")
    return `${String(failed.length).padStart(3)} of ${report.numTotalTests} fail | ${name}${failed[0] ? ` | first: ${failed[0].title.slice(0, 90)}` : ""}`
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}
const only = process.argv[2]
const queue = mutants.map((mutant, i) => [mutant, i]).filter(([[name]]) => only === undefined || name.includes(only))
await Promise.all(Array.from({ length: 3 }, async () => {
  for (let next = queue.shift(); next; next = queue.shift()) console.log(await run(...next).catch((error) => `error: ${error.message}`))
}))
