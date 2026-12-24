// Breaks the libraries and the kernel on purpose, one line at a time, and checks that the tests notice.
// Usage, from lab/: node candidates/tree/mutants.mjs
import { spawn } from "node:child_process"
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
const here = dirname(fileURLToPath(import.meta.url))
const mutants = [
  ["(nothing is broken: this one must pass)", "README.md", "\n", "\n\n"],
  ["an end is told before what the process said", "lib/Tree.ts", "        yield* forward(box, saved.events)\n", ""],
  ["a request has no id, so it is carried out again", "lib/Tree.ts", '{ from: box.key, request }, id)', "{ from: box.key, request })"],
  ["a message has no id, so it is delivered again", "lib/Tree.ts", "payload: request.payload, id, encoded", "payload: request.payload, id: undefined, encoded"],
  ["a new host does not carry on what was said before", "lib/Tree.ts", "yield* forward(boxOf(entry.key), (yield* savedOf(program, entry.key)).events)", "yield* savedOf(program, entry.key)"],
  ["the message in hand is lost with the life", "lib/Tree.ts", "        box.hard = Deferred.makeUnsafe()\n", "        box.hard = Deferred.makeUnsafe()\n        box.head = undefined\n"],
  ["an ended process is forgotten before its letters arrive", "lib/Tree.ts", /      yield\* Effect\.forEach\(\[\.\.\.box\.out\].*\n/, ""],
  ["two runners for one process", "lib/Tree.ts", ", startImmediately: false", ""],
  ["a kill does not interrupt", "lib/Tree.ts", "Deferred.doneUnsafe(box.hard, Exit.succeed(entry.stop.reason))", "void 0"],
  ["a stop has no time limit", "lib/Tree.ts", /          yield\* FiberSet\.run\(fibers.*\n/, ""],
  ["the restart count is lost", "lib/Supervisor.ts", "[...(progressed ? [] : before.at), now]", "[now]"],
  ["progress does not reset the count", "lib/Supervisor.ts", "[...(progressed ? [] : before.at), now]", "[...before.at, now]"],
  ["a new host starts the wait again", "lib/Supervisor.ts", "yield* wake(name, now.due)", "yield* wake(name, now.due + 5000)"],
  ["a restart forgets to watch the next life", "lib/Supervisor.ts", '{ _tag: "restart", name, watch }', '{ _tag: "restart", name }'],
  ["a monitor fires and stays", "lib/Monitor.ts", "  yield* forget(monitors(pid))\n", ""],
  ["anybody can stop a monitor", "lib/Monitor.ts", "  if (!ref.startsWith(`${watcher}/`)) return\n", ""],
  ["a normal end takes linked lives with it", "lib/Table.ts", 'if (reason._tag !== "normal") yield* halt', "yield* halt"],
  ["a link is not a set", "lib/Link.ts", "(all) => all.includes(a) ? all : [...all, a]", "(all) => [...all, a]"],
  ["anybody can end a child", "lib/Table.ts", "if (!mine && from !== app) return", "if (false) return"],
  ["the last reason stands, not the first", "lib/Table.ts", "{ reason: found.stop.reason, kill", "{ reason, kill"],
  ["children end first to last", "lib/Table.ts", "(yield* entries).findLast(", "(yield* entries).find("],
  ["a flow does not wait for the child before", "lib/Flow.ts", "if ((yield* State.get(asked)) === 0) yield* start", "while ((yield* State.get(asked)) < children.length) yield* start"],
  ["a name is not freed", "lib/Table.ts", "      yield* names.release(found.name, found.key)\n", ""],
  ["the last step is not the last", "kalfa/Process.ts", "at.ended ? Effect.succeed(Effect.never) :", ""],
  ["the store does not check the place", "test/host.ts", "if (lines.length !== at) return", "if (false) return"],
  ["opening writes no line", "kalfa/Process.ts", "    if (!at.ended) yield* append({ changes: [], events: [] })\n", ""]
]
const lab = join(here, "../..")
const run = ([title, file, from, to], i) =>
  new Promise((resolve) => {
    const name = `tree-mutant-${i}`
    const at = join(here, "..", name)
    cpSync(here, at, { recursive: true, filter: (path) => !path.endsWith("mutants.mjs") })
    const text = readFileSync(join(at, file), "utf8")
    const next = text.replace(from, () => to)
    if (next === text) throw new Error(`nothing to break: ${title}`)
    writeFileSync(join(at, file), next)
    const report = join(tmpdir(), `${name}.json`)
    rmSync(report, { force: true })
    const child = spawn("npx", ["vitest", "run", `candidates/${name}/test`, "--testTimeout", "10000", "--bail", "1", "--exclude", "**/conformance*", "--reporter", "json", "--outputFile", report], { cwd: lab, stdio: "ignore", detached: true })
    const timer = setTimeout(() => process.kill(-child.pid, "SIGKILL"), 45_000)
    child.on("close", () => {
      clearTimeout(timer)
      rmSync(at, { recursive: true })
      let failed
      try {
        failed = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap((r) => r.assertionResults).filter((r) => r.status === "failed").map((r) => r.title)
      } catch { failed = ["(the run hung)"] }
      resolve([title, failed])
    })
  })
const only = process.argv.slice(2).map(Number)
const queue = mutants.map((mutant, i) => [mutant, i]).filter(([, i]) => only.length === 0 || only.includes(i))
let missed = 0
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let job; (job = queue.shift());) {
    const [title, failed] = await run(...job)
    if (failed.length === 0 && !title.startsWith("(")) missed++
    console.log(`| ${title} | ${failed[0] ?? "**nothing**"} |`)
  }
}))
console.log(`${missed} not noticed`)
