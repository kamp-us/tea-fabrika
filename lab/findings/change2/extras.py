"""What a task adds to a workspace beside its text. usage: extras.py <arm> <folder> <task>"""
import re, subprocess, sys
from pathlib import Path
arm, ws, task = sys.argv[1], Path(sys.argv[2]), sys.argv[3]
def edit(path, pairs):
    text = path.read_text()
    for old, new in pairs:
        assert text.count(old) == 1, (arm, task, old, text.count(old))
        text = text.replace(old, new)
    path.write_text(text)

if task == "setting":
    (ws / "settings.ts").write_text('''/** The settings of one team. `world.ts` provides them to the programs. They can only change with a restart. */
import { Context } from "effect";

export class Settings extends Context.Reference<{
  /** Keep the last searches, and show them. */
  readonly recent: boolean;
}>("Settings", { defaultValue: () => ({ recent: false }) }) {}
''')
    if arm == "record":
        edit(ws / "world.ts", [("open = (folder: string)", 'open = (folder: string, settings = { recent: false })'),
            ("    StoreSql.layer.pipe(", "    Layer.succeed(Settings, settings).pipe(Layer.merge(StoreSql.layer.pipe("), ('"db.sqlite") }))),', '"db.sqlite") }))))),'),
            ('import { wire }', 'import { Settings } from "./settings.ts";\nimport { wire }')])
    else:
        edit(ws / "world.ts", [("open = async (folder: string)", 'open = async (folder: string, settings = { recent: false })'),
            ("Layer.provideMerge(store.layer)", "Layer.provideMerge(Layer.merge(store.layer, Layer.succeed(Settings, settings)))"),
            ('import * as Store from', 'import { Settings } from "./settings.ts";\nimport * as Store from')])

if task == "write":
    layer = "LoansImpl" if arm == "record" else "LoansLayer"
    (ws / "world-api.ts").write_text((ws / "world-api.ts").read_text().replace('"notes" | "brief"', '"notes" | "brief" | "loans"').replace("two connected processes, `notes` and `brief`,", "three processes, `notes`, `brief` and `loans`,"))
    if arm == "record":
        edit(ws / "world.ts", [('import { NotesImpl }', 'import { LoansImpl } from "./programs/Loans.ts";\nimport { NotesImpl }'),
            ("      const all = { notes, brief }", '      const loans = yield* Process.make(LoansImpl, { id: "loans" });\n      const all = { notes, brief, loans }'),
            ("{ notes: [], brief: [] }", "{ notes: [], brief: [], loans: [] }"), ('for (const name of ["notes", "brief"])', 'for (const name of ["notes", "brief", "loans"])'),
            ('brief: () => heard["brief"]! }', 'brief: () => heard["brief"]!, loans: () => heard["loans"]! }')])
    else:
        edit(ws / "world.ts", [('import { Notes, NotesLayer }', 'import { Loans, LoansLayer } from "./programs/Loans.ts";\nimport { Notes, NotesLayer }'),
            ("      const all = { notes, brief }", '      const loans = yield* Process.make(Loans, { id: "loans", settings: { recheck: "20 millis" } });\n      const all = { notes, brief, loans }'),
            ("{ notes: 0, brief: 0 }", "{ notes: 0, brief: 0, loans: 0 }"), ('Record<"notes" | "brief", Array<Event>>', 'Record<"notes" | "brief" | "loans", Array<Event>>'),
            ("{ notes: [], brief: [] }", "{ notes: [], brief: [], loans: [] }"), ('for (const name of ["notes", "brief"] as const)', 'for (const name of ["notes", "brief", "loans"] as const)'),
            ("brief: () => heard.brief }", "brief: () => heard.brief, loans: () => heard.loans }"), ("Layer.mergeAll(NotesLayer, BriefLayer)", "Layer.mergeAll(NotesLayer, BriefLayer, LoansLayer)")])
        edit(ws / "store.ts", [('brief: count("brief") }', 'brief: count("brief"), loans: count("loans") }')])
    exports = f"`{layer}`" if arm == "record" else f"`Loans` and `{layer}`"
    (ws / ".task").write_text((Path(__file__).parent / "tasks/write.md").read_text().replace("{{exports}}", exports))
BROKEN = {
    "construct": {
        "name": [(r'const notes = yield\* State\.make\("notes"', 'const cards = yield* State.make("cards"', 1), (r"State\.(get|update)\(notes", r"State.\1(cards", 3)],
        "field": [(r"  archived: Schema\.Boolean\n", "  archived: Schema.Boolean,\n  pinned: Schema.Boolean\n", 1), (r"text, archived: false \}", "text, archived: false, pinned: false }", 1)],
        "ids": [(r"const ids = yield\* Sequence\.make\(\"note-ids\"\)", 'const cardIds = yield* Sequence.make("card-ids")', 1), (r"yield\* ids\.next", "yield* cardIds.next", 1)],
        "undo": [(r'import \* as Undo from "\.\./lib/Undo\.ts"\n', "", 1), (r",\n    \.\.\.Undo\.(inputs|events)", "", 2), (r"  const undo = yield\* Undo\.make\(\)\n", "", 1), (r"undo\.around\(", "Notes.of(", 1),
                 (r" \* Notes, with ids from Sequence and undo from Undo\..*?\n", " * Notes, with ids from Sequence.\n", 1)],
    },
    "beside": {
        "name": [(r'const notes = State\.make\("notes"', 'const cards = State.make("cards"', 1), (r"State\.(get|update)\(notes", r"State.\1(cards", 3)],
        "field": [(r"  archived: Schema\.Boolean\n", "  archived: Schema.Boolean,\n  pinned: Schema.Boolean\n", 1), (r"text, archived: false \}", "text, archived: false, pinned: false }", 1)],
        "ids": [(r"const noteIds = Sequence\.make\(\"note-ids\"\)", 'const cardIds = Sequence.make("card-ids")', 1), (r"Sequence\.next\(noteIds\)", "Sequence.next(cardIds)", 1)],
    },
    "record": {
        "name": [(r'export const notes = State\.family\("notes"', 'export const cards = State.family("cards"', 1), (r"State\.entries\(notes\)", "State.entries(cards)", 1), (r"uses: \[notes,", "uses: [cards,", 1), (r"\(notes\((note\.id|id)\)", r"(cards(\1)", 3)],
        "field": [(r"  archived: Schema\.Boolean,\n", "  archived: Schema.Boolean,\n  pinned: Schema.Boolean,\n", 1), (r"text, archived: false \}", "text, archived: false, pinned: false }", 1)],
        "ids": [(r"const ids = Sequence\.make\(\"note-ids\"\)", 'const cardIds = Sequence.make("card-ids")', 1), (r"uses: \[notes, ids,", "uses: [notes, cardIds,", 1), (r"Sequence\.next\(ids\)", "Sequence.next(cardIds)", 1)],
        "undo": [(r'import \* as Undo from "\.\./lib/Undo\.ts";\n', "", 1), (r"\.pipe\(Program\.include\(Undo\.Protocol\)\)", "", 1), (r'const undo = Undo\.make\("notes"\);\n', "", 1), (r"ids, undo\]", "ids]", 1), (r"    \.\.\.undo\.handlers,\n", "", 1)],
    },
}
QUIET = {  # `beside` has no refusal at the start, so its people see something else.
    "name": ("People's notes are gone.", "nobody sees an old note any more: `find` shows only what was saved since. There is no error."),
    "field": ("Notes does not work.", "it starts, and then every `find` and every `save` fails with this error:\n\n```\n@kalfa/program/Process/Stopped\n```\n"),
    "ids": ("Two notes have one id.", "new notes get ids that old notes already have, so archiving one can put away another. There is no error."),
}
BROKEN["owner"] = {
    "name": [(r'const notes = State\.make\(Notes, "notes"', 'const cards = State.make(Notes, "cards"', 1), (r"State\.(get|update)\(notes", r"State.\1(cards", 3)],
    "field": BROKEN["beside"]["field"],
    "ids": [(r"const noteIds = Sequence\.make\(Notes, \"note-ids\"\)", 'const cardIds = Sequence.make(Notes, "card-ids")', 1), (r"Sequence\.next\(noteIds\)", "Sequence.next(cardIds)", 1)],
}
for forms in BROKEN.values():
    forms["two"] = forms["name"] + forms["field"]
    forms["lib"] = forms["ids"]
terse = task.startswith("terse-")  # The same fault, but the task says only to get Notes to start.
task = task.replace("terse-", "broken-")
if task == "broken-lib":  # A library whose author did not think of a rename.
    lib = ws / "lib/Sequence.ts"
    text = lib.read_text()
    text = re.sub(r"/\*\* `renamedFrom` is a name.*?\*/\n", "", text)
    text = text.replace("(name: string, { renamedFrom = [] }: { readonly renamedFrom?: ReadonlyArray<string> } = {})", "(name: string)").replace("{ reversible: false, renamedFrom: renamedFrom.map((old) => `${old}/next`) }", "{ reversible: false }")
    assert "renamedFrom" not in text
    lib.write_text(text)
if task.startswith("broken-"):
    kind = task.removeprefix("broken-")
    notes = ws / "programs/Notes.ts"
    text = notes.read_text()
    for old, new, n in BROKEN[arm][kind]:
        text, found = re.subn(old, new, text, flags=re.S)
        assert found == n, (arm, kind, old, found)
    notes.write_text(text)
    import os, shutil
    shutil.copytree(Path(os.environ["BENCH"]) / "seed" / arm, ws / "data")
    (ws / "try.ts").write_text('''// Starts the programs over a copy of `data/`, as they start when they go live. `./check` runs it after the types.
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { open } from "./world.ts";

const folder = mkdtempSync(join(tmpdir(), "try-"));
cpSync(join(import.meta.dirname, "data"), folder, { recursive: true });
try {
  const world = await open(folder);
  console.log("the programs have started");
  await world.close();
  process.exit(0);
} catch (error) {
  console.log("the programs did not start:", String(error));
  process.exit(1);
}
''')
    out = subprocess.run(["node", "--no-warnings", "try.ts"], cwd=ws, capture_output=True, text=True)
    if out.returncode == 0:
        headline, symptom = QUIET[kind]
    else:
        said = out.stdout.split("the programs did not start: ", 1)[1].strip()
        headline, symptom = "Notes does not start.", f"it stops at the start with this error:\n\n```\n{said}\n```\n"
    here = Path(__file__).parent
    (ws / ".task").write_text((here / f"tasks/{'broken-terse' if terse else task}.md").read_text().replace("{{headline}}", headline).replace("{{symptom}}", symptom))
