"""Patches a copy of the prototype's kernel. Each edit must match exactly once. Usage: python3 apply.py <copy>"""
import sys, pathlib
root = pathlib.Path(sys.argv[1]) / "kernel"

def edit(file, *pairs):
    path = root / file
    text = path.read_text()
    for old, new in pairs:
        assert text.count(old) == 1, (file, old, text.count(old))
        text = text.replace(old, new)
    path.write_text(text)

# 1. A step names the step it follows by key, not by place. A repeated line is seen as itself, and a gap is seen as a gap.
# 2. The newest open owns the log: an `open` record, and a step that names its open. The older copy stops.
edit("internal/records.ts",
  ("  base: Schema.Int,\n", "  after: Schema.String,\n  owner: Schema.String,\n"),
  ('  Schema.TaggedStruct("process", { program: Schema.String }),', '  Schema.TaggedStruct("process", { program: Schema.String }),\n  Schema.TaggedStruct("open", { key: Schema.String }),'),
  ("  lastStep: number;\n", "  lastStep: string;\n  owner: string;\n  readonly steps: Set<string>;\n  gap: boolean;\n"),
  ("  lastStep: -1,\n", '  lastStep: "",\n  owner: "",\n  steps: new Set([""]),\n  gap: false,\n'),
  ('    case "input":\n', '    case "open":\n      model.owner = record.key;\n      return;\n    case "input":\n'),
  ("      if (record.base <= model.lastStep) return void model.dropped.add(record.key);\n      model.lastStep = index;\n",
   "      if (model.steps.has(record.key)) return; // the same record twice\n"
   "      if (!model.steps.has(record.after)) model.gap = true;\n"
   "      if (record.after !== model.lastStep || record.owner !== model.owner) return void model.dropped.add(record.key);\n"
   "      model.lastStep = record.key;\n      model.steps.add(record.key);\n"),
  # 3. The first recorded answer stays.
  ("      model.answers.set(`${record.input}/${record.key}`, record.value);\n",
   "      if (!model.answers.has(`${record.input}/${record.key}`)) model.answers.set(`${record.input}/${record.key}`, record.value);\n"),
)
edit("Process.ts",
  ("/** The log belongs to a program", '/** A newer copy of this process opened its log. */\nexport class TakenOver extends Schema.TaggedError<TakenOver>()("TakenOver", { process: Schema.String }) {}\n\n/** The log belongs to a program'),
  ("        Records.fold(model, decoded);\n",
   '        Records.fold(model, decoded);\n        if (model.gap) return yield* new Corrupt({ process: id, index, issue: "a step follows one that is not in the log" });\n'),
  ("      Deferred.doneUnsafe(last, Effect.void);\n    });", "      Deferred.doneUnsafe(last, Effect.void);\n      if (owns && model.owner !== owner) return yield* Effect.die(new TakenOver({ process: id }));\n    });"),
  ("    let pulse = Deferred.makeUnsafe<void>();\n", "    let pulse = Deferred.makeUnsafe<void>();\n    const owner = crypto.randomUUID();\n    let owns = false;\n"),
  ("base: model.length });", "after: model.lastStep, owner });"),
  ("    const retired = program.retired", '    yield* append({ _tag: "open", key: owner });\n    yield* catchUp;\n    owns = true;\n    const retired = program.retired'),
  # 4. A read looks when it runs, and its claims are its own.
  ("    const buffer = (writable: boolean, input?: string) =>\n", "    const buffer = (writable: boolean, input?: string, claims_ = claims) =>\n"),
  ("        claims,\n        writable,", "        claims: claims_,\n        writable,"),
  ("      read: (effect) => Effect.provideService(effect, Buffer, buffer(false)) as never,",
   "      read: (effect) => Effect.suspend(() => Effect.provideService(effect, Buffer, buffer(false, undefined, new Map()))) as never,"),
)
# 5. `clear` takes the old names out as well.
edit("State.ts",
  ("    buffer.put(this.name, undefined),\n", "    Effect.forEach([this.name, ...this.formerly], (name) => buffer.put(name, undefined), { discard: true }),\n"))
# 6. A connection folds the log, so it carries only what was said. Its message id names the input too.
edit("Connection.ts",
  ('import { Line } from "./internal/records.ts";', 'import { empty, fold, Line } from "./internal/records.ts";'),
  ("    let cursor = 0;\n", "    let cursor = 0;\n    const model = empty();\n"),
  ('        if (record._tag === "step")\n', '        const before = model.events.length;\n        if (model.length === cursor) fold(model, record);\n        if (record._tag === "step" && model.lastStep === record.key && (model.events.length > before || sent !== cursor))\n'),
  ("        cursor++;\n", "        sent = cursor++;\n"),
  ("    const { from, to } = options;\n", "    const { from, to } = options;\n    let sent = -1;\n"),
  ("              id: `${from.process}/${cursor}/${at}`,", "              id: `${from.process}/${cursor}/${at}/${options.input}`,"),
)
# 7. A saved field this code does not know is a refusal, not a silent drop at the next write.
edit("internal/buffer.ts",
  ("      return Schema.decodeUnknownEffect(json(codec))(saved.value).pipe(\n", '      return Schema.decodeUnknownEffect(json(codec), { onExcessProperty: "error" })(saved.value).pipe(\n'))
