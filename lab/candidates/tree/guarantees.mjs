// Marks each process guarantee of today's product, checks that every test named here exists, and writes GUARANTEES.md.
// Usage, from lab/: node candidates/tree/guarantees.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
const here = dirname(fileURLToPath(import.meta.url))
const audit = join(here, "../../upstream/kalfa-today")

// E: Effect gives it. L: a library keeps it. K<n>: a library keeps it given kernel fact n. N: not reached.
// Then the test (a piece of its title), then what is different or missing.
const marks = {
  "G5a.1": ["N", "", "No rule on names. One schema check."],
  "G5a.2": ["L", "names, lives, parents and monitors follow the model"],
  "G5a.3": ["L", "G5a.3 a start with an id used before"],
  "G5a.4": ["L", "start, monitor and send in one step", "The child starts after the step, so the step reads no answer. A child whose host stopped has its setup run again, as today."],
  "G5a.5": ["L", "G5a.5 G5a.7 only the parent ends a child", "The app may end anybody's child. A process that may not gets a silent refusal, not `NotChild`."],
  "G5a.6": ["L", "G5a.6 G5a.10 while a restart is owed", "One answer, `taken`, for both of today's."],
  "G5a.7": ["L", "G5b.20 a monitor lasts through its watcher's restart"],
  "G5a.8": ["L", "G5a.8 G5a.30 a failed init answers not_started", "For a start from the app. A process hears `Ready` or `Down` as a message."],
  "G5a.9": ["L", "G5a.9 a stop lets work in hand"],
  "G5a.10": ["L", "G5a.6 G5a.10 while a restart is owed"],
  "G5a.11": ["E", "G5a.11 G5a.13 two processes of one program", "The audit's mark: an entity address gives it. Here the kernel's journal id does."],
  "G5a.12": ["N", "", "No places here: one host runs the tree."],
  "G5a.13": ["L", "G5a.5 G5a.7 only the parent ends a child"],
  "G5a.14": ["L", "supervisor: a restart keeps the state", "Different: a setup may ask, and then it asks as the child itself, never as its parent."],
  "G5a.15": ["N", "", "A record's shape. The table's own steps are the record here."],
  "G5a.16": ["L", "supervisor: a restart keeps the state"],
  "G5a.17": ["L", "who ends, why, and who hears is what the model says"],
  "G5a.18": ["L", "supervisor: a restart keeps the state", "The parent's key, not the pid of its life."],
  "G5a.19": ["L", "killed four times at drawn moments", "One library for every store: memory, a test disk and real files."],
  "G5a.20": ["N", "", "A record's shape."],
  "G5a.21": ["N", "", "A second host takes the tree over. Two hosts do not share one."],
  "G5a.22": ["L", "names, lives, parents and monitors follow the model"],
  "G5a.23": ["L", "G5a.23 G5a.29 a line that landed", "The error is `JournalError`."],
  "G5a.24": ["N", "", "Not tested."],
  "G5a.25": ["L", "Watch dies on a bug of its host and comes back"],
  "G5a.26": ["K3", "G5b.13 what a dead process said still arrives"],
  "G5a.27": ["L", "flow: when one cannot start"],
  "G5a.28": ["N", "", "A process whose program is missing waits, by the code. Not tested."],
  "G5a.29": ["L", "G5a.23 G5a.29 a line that landed"],
  "G5a.30": ["L", "G5a.8 G5a.30 a failed init answers not_started"],
  "G5a.31": ["N", "", "The kernel has no size limit to hit."],
  "G5a.32": ["N", "", "Not tested. The kernel dies on such a value, which ends the life."],
  "G5a.33": ["E", "Watch dies on a bug of its host and comes back", "A program's `Layer` carries its own services: Desk starts Watch and never has Watch's `Worktree`."],
  "G5a.34": ["K3", "NOW: `Process.saved` needs no handler"],
  "G5a.35": ["N", "", "No approvals. `revive` is the nearest: one more life for a child that was given up."],
  "G5a.36": ["N", "", "No spans on process calls."],
  "G5b.1": ["L", "G5b.1 G5b.12 a signal to a pid"],
  "G5b.2": ["L", "who ends, why, and who hears is what the model says"],
  "G5b.3": ["L", "G5b.1 G5b.12 a signal to a pid"],
  "G5b.4": ["L", "G5b.4 G5b.9 a link to nobody", "Different on purpose: a child that is still starting is tied, not refused."],
  "G5b.5": ["L", "G5b.5 a signal to an old pid"],
  "G5b.6": ["L", "G5b.6 unlink from either end"],
  "G5b.7": ["L", "G5b.7 G5b.14 links and monitors fire at the death"],
  "G5b.8": ["L", "who ends, why, and who hears is what the model says"],
  "G5b.9": ["L", "G5b.4 G5b.9 a link to nobody"],
  "G5b.10": ["L", "G5b.10 G5b.11 the first reason stands"],
  "G5b.11": ["L", "G5b.10 G5b.11 the first reason stands"],
  "G5b.12": ["L", "names, lives, parents and monitors follow the model"],
  "G5b.13": ["K3", "G5b.13 what a dead process said still arrives"],
  "G5b.14": ["L", "G5b.7 G5b.14 links and monitors fire at the death"],
  "G5b.15": ["L", "G5b.15 G5b.16 a name with no life gives noproc", "Different on purpose: a child that is still starting is watched."],
  "G5b.16": ["L", "G5b.15 G5b.16 a name with no life gives noproc", "Another watcher's ref does nothing. Today it is a defect."],
  "G5b.17": ["L", "G5b.15 G5b.16 a name with no life gives noproc"],
  "G5b.18": ["L", "names, lives, parents and monitors follow the model"],
  "G5b.19": ["L", "monitor: one down message, with the pid and the class"],
  "G5b.20": ["L", "G5b.20 a monitor lasts through its watcher's restart"],
  "G5b.21": ["L", "G5b.21 a watcher that does not list a down message", "Caught by the compiler, not at the call. An input with no fields slips through."],
  "G5b.22": ["N", "", "No permissions here."],
  "G5b.23": ["N", "", "The host stamps who asks, by the code. Malformed and forged rows are not tested."],
  "G5b.24": ["N", "", "A cut is retried. A permanent bad row is not tested."],
  "G5b.25": ["N", "", "No spans on process calls."],
  "G5c.1": ["L", "supervisor: a restart keeps the state"],
  "G5c.2": ["L", "supervisor: the schedule ends after the same number", "The level above hears `RestartsSpent`, not the last life's whole Cause."],
  "G5c.3": ["L", "G5c.3 one child's restarts are its own"],
  "G5c.4": ["L", "G5c.4 a stop and a normal end never restart"],
  "G5c.5": ["L", "G5b.7 G5b.14 links and monitors fire at the death"],
  "G5c.6": ["K3", "G5c.6 the count starts from zero once a life handled a message"],
  "G5c.7": ["N", "", "A record's shape. The supervisor's own events carry the same facts, without program and pid."],
  "G5c.8": ["N", "", "No spans on restarts."],
  "G5c.9": ["L", "Watch dies on a bug of its host and comes back"],
  "G5c.10": ["L", "supervisor: the schedule ends after the same number", "Nothing parks: a decision is a kept step or it was not made."],
  "G5c.11": ["K2", "G5a.21 G5c.11 two hosts on one store"],
  "G5c.12": ["L", "G5a.9 a stop lets work in hand"],
  "G5c.13": ["N", "", "No sleeping root."]
}

const tests = ["test", "real"].flatMap((dir) =>
  readdirSync(join(here, dir)).filter((file) => file.endsWith(".test.ts")).map((file) => [`${dir}/${file}`, readFileSync(join(here, dir, file), "utf8").replaceAll("\\'", "'")]))
const verdicts = Object.fromEntries(readFileSync(join(audit, "verdicts.tsv"), "utf8").trim().split("\n").map((line) => line.split("\t").slice(0, 2)))
const rows = [...readFileSync(join(audit, "GUARANTEES.md"), "utf8").matchAll(/^\| (G5[abc]\.\d+) \| (.*?) \|/gm)]
const groups = { "5a": "Processes, names, pids", "5b": "Links, monitors, exit signals", "5c": "Supervisors and restart" }
const say = { E: "Effect gives it", L: "library", N: "not reached" }
const counts = {}
let out = `# Today's process guarantees, one by one

Written by \`guarantees.mjs\`, which fails when an id is missing or a named test is gone. The sentences are the audit's
(\`lab/upstream/kalfa-today/GUARANTEES.md\`). The marks are mine. The kernel facts are numbered as in \`REPORT.md\`.
`
let last
for (const [, id, sentence] of rows) {
  const [mark, title, note = ""] = marks[id] ?? (() => { throw new Error(`no mark for ${id}`) })()
  const where = title === "" ? "" : tests.find(([, text]) => text.includes(title))?.[0]
  if (where === undefined) throw new Error(`no test "${title}" for ${id}`)
  const group = id.slice(1, 3)
  if (group !== last) out += `\n## ${group} ${groups[group]}\n\n| id | Guarantee | Mark | Test | Different or missing |\n| --- | --- | --- | --- | --- |\n`
  last = group
  out += `| ${id} | ${sentence} | ${say[mark] ?? `library, with fact ${mark.slice(1)}`} | ${title === "" ? "" : `\`${where}\`: ${title}`} | ${note} |\n`
  for (const key of [group, "all", ...(verdicts[id] === "K" ? ["only"] : [])]) {
    counts[key] ??= { E: 0, L: 0, K: 0, N: 0 }
    counts[key][mark[0]]++
  }
}
if (rows.length !== Object.keys(marks).length) throw new Error("a mark for an id that is not there")
const line = (name, { E, K, L, N }) => `| ${name} | ${E + L + K + N} | ${E} | ${L} | ${K} | ${N} |`
const table = ["| Group | Guarantees | Effect gives it | A library keeps it | A library, given a kernel fact | Not reached |", "| --- | ---: | ---: | ---: | ---: | ---: |",
  ...Object.entries(groups).map(([key, name]) => line(`${key} ${name}`, counts[key])), line("**All**", counts.all), line("Of these, the audit's 63 with no upstream match", counts.only)].join("\n")
writeFileSync(join(here, "GUARANTEES.md"), `${out}\n## Counts\n\n${table}\n`)
console.log(table)
