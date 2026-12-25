/**
 * Route A1, built for real on a copy: `@kalfa/program` with `states` taken out of the engine's `step` command. The step
 * reads them from the engine's model instead. No product file is touched: it copies the package, edits the copy, and
 * links it beside a copy of `contenders/today`, so that today's bench runs on it.
 *
 *   node candidates/ledger/bench/a1.mjs <new folder> [unchanged]     # `unchanged`: the same copy with no edit, to compare
 *   cd <new folder>/kalfa/program && npx vitest run     # the product's own laws, on the copy
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..")
const out = resolve(process.argv[2] ?? "")
if (process.argv[2] === undefined || existsSync(out)) throw new Error("name a folder that is not there yet")
const program = join(out, "kalfa/program")
mkdirSync(join(out, "kalfa"), { recursive: true })
for (const file of ["pnpm-workspace.yaml", "layer-rules.json"]) cpSync(join(root, file), join(out, file))
const plain = { recursive: true, filter: (path) => !path.endsWith("node_modules") }
cpSync(join(root, "kalfa/program"), program, plain)
mkdirSync(join(program, "node_modules"))
for (const name of readdirSync(join(root, "kalfa/program/node_modules"))) {
  if (name !== ".vite") symlinkSync(join(root, "kalfa/program/node_modules", name), join(program, "node_modules", name))
}
const today = join(out, "today")
cpSync(join(root, "lab/contenders/today"), today, plain)
cpSync(join(root, "lab/candidates/ledger/bench/today"), join(today, "bytes"), plain)
for (const [name, target] of Object.entries({
  "@kalfa/program": program,
  "@kalfa/ledger": join(root, "kalfa/ledger"),
  "@demlik/tea": join(root, "kalfa/program/node_modules/@demlik/tea"),
  effect: join(root, "kalfa/program/node_modules/effect")
})) {
  mkdirSync(dirname(join(today, "node_modules", name)), { recursive: true })
  symlinkSync(target, join(today, "node_modules", name))
}

const edits = process.argv[3] === "unchanged" ? {} : {
  "machine.ts": [
    ["  source: Schema.optionalKey(Slots),\n  states: States,\n  request", "  source: Schema.optionalKey(Slots),\n  request"],
    ["      metadata: m.metadata,\n      states: model.states,\n", "      metadata: m.metadata,\n"],
    ["                states: model.states,\n", ""]
  ],
  "process.ts": [
    ["        readonly states: Readonly<Record<string, Schema.Json>>;\n        readonly link", "        readonly link"],
    ["      return usesFor(cmd.id, ctx).pipe(\n        Effect.tap(", `      // The engine runs one step at a time, so its model still holds what the step was admitted with.
      const held: Effect.Effect<Saved> = again
        ? Effect.flatMap(Effect.promise(() => storeFor(opened).load()), (raw) => {
            const read = logged.state.safeParse(raw);
            return read.success
              ? Effect.succeed(read.data.states)
              : Effect.die(new Error(\`program \${parts.name}: the saved Model does not fit\`));
          })
        : Effect.sync(() => live.getState().states);

      return usesFor(cmd.id, ctx).pipe(
        Effect.tap(`],
    ["        Effect.flatMap((uses) =>\n          runStep(", "        Effect.zip(held),\n        Effect.flatMap(([uses, states]) =>\n          runStep("],
    ["              states: cmd.states,\n", "              states,\n"],
    ["import { lifeOn, storeFor, timerOrigin } from \"./journal.ts\";", "import { lifeOn, type Saved, storeFor, timerOrigin } from \"./journal.ts\";"]
  ],
  "ledgerPublications.ts": [
    ["function matches({ cmd, value }: typeof Success.Type, next: Model) {", "function matches({ cmd, value }: typeof Success.Type, before: Model | undefined, next: Model) {"],
    ["{ ...cmd.states, ...value.writes }", "{ ...before?.states, ...value.writes }"],
    ["      model = record.state;\n      if (saved) {\n        if (!matches(saved.answer, model))", "      const before = model;\n      model = record.state;\n      if (saved) {\n        if (!matches(saved.answer, before, model))"],
    ["      if (!model || !Equal.equals(model.states, saved.answer.cmd.states)) return Option.none();\n      model = applySuccess(model, saved.answer);\n      if (!matches(saved.answer, model)", "      if (!model) return Option.none();\n      const held = model;\n      model = applySuccess(model, saved.answer);\n      if (!matches(saved.answer, held, model)"]
  ]
}
let removed = 0
let added = 0
for (const [file, changes] of Object.entries(edits)) {
  const path = join(program, "src/internal", file)
  let text = readFileSync(path, "utf8")
  for (const [from, to] of changes) {
    if (text.split(from).length !== 2) throw new Error(`${file} has not one place like: ${from}`)
    text = text.replace(from, () => to)
    const lines = (part) => part.split("\n")
    removed += lines(from).filter((line) => !lines(to).includes(line)).length
    added += lines(to).filter((line) => !lines(from).includes(line)).length
  }
  writeFileSync(path, text)
}
console.log(`${out}: ${Object.keys(edits).length} files edited, about ${added} lines in and ${removed} out`)
