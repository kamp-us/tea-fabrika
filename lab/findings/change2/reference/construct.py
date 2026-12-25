"""My own answers in the construction form, to show that the hidden tests can pass. usage: construct.py <task> <workspace>"""
import re, sys
from pathlib import Path
task, ws = sys.argv[1], Path(sys.argv[2])
N = ws / "programs/Notes.ts"
def edit(path, *pairs):
    text = path.read_text()
    for old, new in pairs:
        assert old in text, old
        text = text.replace(old, new)
    path.write_text(text)
RECENT_IN = ('    archive: { id: Schema.Int },\n', '    archive: { id: Schema.Int },\n    recent: {},\n')
RECENT_EV = ('    missing: { id: Schema.Int },\n', '    missing: { id: Schema.Int },\n    recalled: { texts: Schema.Array(Schema.String) },\n')
UNDO = "  const undo = yield* Undo.make()\n"
STATE = '  const searches = yield* State.make("searches", Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([]))), { reversible: false })\n'
HANDLER = '    recent: () => Effect.flatMap(State.get(searches), (texts) => Notes.emit("recalled", { texts })),\n'
PUSH = '      if (text !== "") yield* State.update(searches, (all) => [text, ...all].slice(0, 5))\n'
FOUND = '      yield* Notes.emit("found", { text, notes: found })\n'
if task == "rename-state":
    edit(N, ('const notes = yield* State.make("notes", ', 'const cards = yield* State.make("cards", '), ("Effect.succeed([]))))\n  const ids", 'Effect.succeed([]))), { renamedFrom: ["notes"] })\n  const ids'), ("State.get(notes)", "State.get(cards)"), ("State.update(notes", "State.update(cards"))
elif task == "recent":
    edit(N, RECENT_IN, RECENT_EV, (UNDO, UNDO + STATE), (FOUND, PUSH + FOUND), ("  return undo.around({\n", "  return undo.around({\n" + HANDLER))
elif task == "setting":
    edit(N, RECENT_IN, RECENT_EV, (UNDO, UNDO + STATE + "  const settings = yield* Settings\n"), (FOUND, PUSH.replace('text !== ""', 'settings.recent && text !== ""') + FOUND),
         ("  return undo.around({\n", "  return undo.around({\n" + HANDLER.replace("{ texts }", "{ texts: settings.recent ? texts : [] }")), ('import * as Undo', 'import { Settings } from "../settings.ts"\nimport * as Undo'))
elif task == "split":
    text = N.read_text()
    a = text.index("    archive: Effect.fnUntraced"); b = text.index("  })\n}))")
    body = text[a:b]
    N.write_text(text[:a].rstrip() + "\n    archive: archive(notes)\n" + text[b:].replace("", ""))
    edit(N, ('import * as Undo', 'import { archive } from "./archive.ts"\nimport * as Undo'))
    (ws / "programs/archive.ts").write_text('''import { Array, Effect } from "effect"
import { State } from "../kalfa/index.ts"
import { Note, Notes } from "./Notes.ts"

export const archive = (notes: State.State<ReadonlyArray<Note>>) =>
''' + body.replace("    archive: ", "  ", 1).replace("(yield* active).find((note) => note.id === id)", "(yield* State.get(notes)).find((note) => note.id === id && !note.archived)"))
elif task == "library":
    (ws / "lib/Tally.ts").write_text('''import { Effect, Schema } from "effect"
import { State } from "../kalfa/index.ts"

const Count = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
export const make = (name: string) =>
  Effect.map(State.make(`${name}/count`, Count, { reversible: false }), (count) => ({
    add: State.update(count, (n) => n + 1),
    get: State.get(count)
  }))
''')
    edit(N, ('    archive: { id: Schema.Int },\n', '    archive: { id: Schema.Int },\n    counts: {},\n'), ('    missing: { id: Schema.Int },\n', '    missing: { id: Schema.Int },\n    counted: { searches: Schema.Int, archives: Schema.Int },\n'),
         (UNDO, UNDO + '  const searches = yield* Tally.make("searches")\n  const archives = yield* Tally.make("archives")\n'), (FOUND, "      yield* searches.add\n" + FOUND),
         ('      yield* Notes.emit("archived"', '      yield* archives.add\n      yield* Notes.emit("archived"'), ("  return undo.around({\n", '  return undo.around({\n    counts: Effect.fnUntraced(function*() {\n      yield* Notes.emit("counted", { searches: yield* searches.get, archives: yield* archives.get })\n    }),\n'),
         ('import * as Undo', 'import * as Tally from "../lib/Tally.ts"\nimport * as Undo'))
elif task == "test":
    (ws / "programs/Notes.test.ts").write_text('''import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { open } from "../world.ts"

const folder = mkdtempSync(join(tmpdir(), "notes-test-"))
let world = await open(folder)
const save = async (text: string) => (await world.send("notes", "save", { text }))[0]!.data.note.id as number
const ids = [await save("one"), await save("two"), await save("three")]
await world.send("notes", "archive", { id: ids[1] })
const taken = await save("four")
await world.send("notes", "undo", {})
const five = await save("Five")
assert.ok(![...ids, taken].includes(five))
await world.send("notes", "undo", {})
await world.close()
world = await open(folder)
assert.ok(![...ids, taken, five].includes(await save("Six")))
assert.equal((await world.send("notes", "find", { text: "sIX" }))[0]!.data.notes.length, 1)
await world.close()
const db = new DatabaseSync(join(folder, "ledger.db"), { readOnly: true })
const bodies = db.prepare("SELECT body FROM ledger_entries WHERE stream = 'steps/notes' ORDER BY position").all() as Array<{ body: string }>
const patch = JSON.stringify(bodies.map(({ body }) => JSON.parse(body).changes).flat().filter((c: any) => c?.state === "notes"))
assert.match(patch, /archived","value":true/)
assert.match(patch, /"text":"two"/)
process.exit(0)
''')
elif task == "broken-name": edit(N, ("Effect.succeed([]))))\n  const ids", 'Effect.succeed([]))), { renamedFrom: ["notes"] })\n  const ids'))
elif task == "broken-field": edit(N, ("  pinned: Schema.Boolean\n", "  pinned: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false)))\n"))
elif task == "broken-ids": edit(N, ('Sequence.make("card-ids")', 'Sequence.make("card-ids", { renamedFrom: ["note-ids"] })'))
elif task == "broken-undo": edit(N, ('  const active =', '  yield* State.retire("@kalfa/undo/stacks")\n  const active ='))
