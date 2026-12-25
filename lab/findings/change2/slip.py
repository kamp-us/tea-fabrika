"""Makes the Notes that the task `slip` starts from: ids are the count of notes plus 1, and no sequence is in sight.
usage: slip.py <model> <workspace>"""
import re, sys
from pathlib import Path

model, ws = sys.argv[1], Path(sys.argv[2])
P = ws / "programs"
LEN = "(yield* {}).length + 1"
# file, then pairs of old and new text. Each old text must be there exactly once.
EDITS = {
    "tx": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts";\n', ""), (re.compile(r"export const ids = .*\n"), ""), (re.compile(r'const undo = Undo\.make\("notes/undo".*\n'), 'const undo = Undo.make("notes/undo");\n'), ("yield* ids.next", LEN.format("Cell.get(notes)"))])],
    "cluster": [("notes.ts", [('import * as Sequence from "../libs/sequence.ts";\n', ""), (re.compile(r"const noteIds = .*\n"), ""), (re.compile(r"const undo = Undo\.make.*\n"), "const undo = Undo.make();\n"), ("yield* noteIds.next", LEN.format("notes.get"))])],
    "workflow": [("notes.ts", [('import * as Sequence from "../lib/sequence.ts"\n', ""), (re.compile(r"export const noteIds = .*\n"), ""), ("yield* noteIds.next", LEN.format("notes.get"))]), ("notes-undo.ts", [("handlers, noteIds, Notes", "handlers, Notes"), (re.compile(r"  // The sequence is left out.*\n"), ""), ("UndoLib.layer({ skip: (name) => name === noteIds.name })", "UndoLib.layer()")])],
    "eventlog": [("notes.ts", [('import * as Sequence from "../lib/sequence.ts";\n', ""), (re.compile(r"export const noteIds = .*\n"), "/** How many notes were ever saved. */\nexport const count = fold(\"notes/count\", 0).on(Saved, (n) => n + 1);\n"), ("yield* noteIds.next", "(yield* read(count)) + 1")])],
    "sql": [("notes.ts", [('import * as Sequence from "../lib/sequence.ts";\n', ""), (re.compile(r"const ids = .*\n"), ""), (re.compile(r"const undo = Undo\.make.*\n"), 'const undo = Undo.make({ tables: ["note"] });\n'), ("uses: [ids, undo]", "uses: [undo]"), ("      const note = { id: yield* ids.next, text };", "      const [count] = yield* sql<{ n: number }>`SELECT count(*) AS n FROM note`;\n      const note = { id: count!.n + 1, text };")])],
    "service": [("notes.ts", [('import * as Sequence from "../lib/Sequence.ts";\n', ""), (re.compile(r"export const ids = .*\n"), ""), (re.compile(r'const undo = Undo\.make.*\n'), 'const undo = Undo.make("notes/undo");\n'), ("yield* ids.next", LEN.format("notes"))])],
    "ideal": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts";\n', ""), (re.compile(r"export const noteIds = .*\n"), ""), ("yield* Sequence.next(noteIds)", LEN.format("State.get(notes)")), (re.compile(r"Opt in to undo and redo\..*"), "Opt in to undo and redo."), ("Undo.inputs({ keep: [Sequence.state(noteIds)] })", "Undo.inputs()")])],
    "today": [("notes.fab.ts", [('import * as Sequence from "../libs/sequence.ts";\n', ""), ("with ids from Sequence and with Undo", "with Undo"), (re.compile(r"const ids = .*\n"), ""), (re.compile(r"// The sequence is left out.*\n"), ""), ("yield* ids.next", LEN.format("notes"))])],
    "reading": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts"\n', ""), (re.compile(r"const noteIds = .*\n"), ""), ("yield* Sequence.next(noteIds)", LEN.format("State.get(notes)"))])],
    "atlas": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts";\n', ""), (re.compile(r"export const noteIds = .*\n"), ""), ("[notes, noteIds]", "[notes]"), ("yield* Sequence.next(noteIds)", LEN.format("State.get(notes)"))])],
    "record": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts";\n', ""), (re.compile(r"const ids = .*\n"), ""), ("[notes, ids, undo]", "[notes, undo]"), ("yield* Sequence.next(ids)", LEN.format("State.entries(notes)"))])],
    "component": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts"\n', ""), ("ids: Sequence.Sequence, ", ""), ("ids: Sequence.start, ", ""), ("      const [id, ids] = Sequence.take($.model.ids)\n", ""), ("const note = { id, text, archived: false }", "const note = { id: $.model.notes.length + 1, text, archived: false }"), ("$.evolve({ ids, notes:", "$.evolve({ notes:")])],
    "construct": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts"\n', ""), ("with ids from Sequence and undo from Undo. Three states, each made on one line", "with undo from Undo. Two states, each made on one line"), (re.compile(r"  const ids = .*\n"), ""), ("yield* ids.next", LEN.format("State.get(notes)"))])],
    "beside": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts"\n', ""), (re.compile(r"const noteIds = .*\n"), ""), ("yield* Sequence.next(noteIds)", LEN.format("State.get(notes)"))])],
    "owner": [("Notes.ts", [('import * as Sequence from "../lib/Sequence.ts"\n', ""), (re.compile(r"const noteIds = .*\n"), ""), ("yield* Sequence.next(noteIds)", LEN.format("State.get(notes)"))])],
}
for name, edits in EDITS[model]:
    text = (P / name).read_text()
    for old, new in edits:
        found = len(old.findall(text)) if isinstance(old, re.Pattern) else text.count(old)
        assert found == 1, f"{model} {name}: {old!r} found {found} times"
        text = old.sub(lambda _: new, text) if isinstance(old, re.Pattern) else text.replace(old, new)
    (P / name).write_text(text)
