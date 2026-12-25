"""Makes the doc comments of the shared kernel say what the construction form does. No code changes.
usage: docs.py <assembled construct folder>"""
import re, sys
from pathlib import Path
k = Path(sys.argv[1]) / "kalfa"
def edit(name, pairs):
    text = (k / name).read_text()
    for old, new in pairs:
        assert text.count(old) == 1, (name, old, text.count(old))
        text = text.replace(old, new)
    (k / name).write_text(text)
edit("Program.ts", [(""" * const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 })
 *
""", ""), (""" * const CounterLayer = Counter.toLayer({
 *   add: Effect.fnUntraced(function*({ by }) {
 *     const now = yield* State.updateAndGet(count, (n) => n + by)
 *     if (now > 10) yield* Counter.emit("passed", { count: now })
 *   })
 * })
""", """ * const CounterLayer = Counter.toLayer(Effect.gen(function*() {
 *   const count = yield* State.make("count", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))))
 *   return Counter.of({
 *     add: Effect.fnUntraced(function*({ by }) {
 *       const now = yield* State.updateAndGet(count, (n) => n + by)
 *       if (now > 10) yield* Counter.emit("passed", { count: now })
 *     })
 *   })
 * }))
""")])
base = (k / "StateBase.ts").read_text()
base = re.sub(r"\A/\*\*.*?\*/", "/** Reading and writing a state. `State.ts` makes one, and is what a program imports. */", base, count=1, flags=re.S)
base = re.sub(r"\n \* \*\*Example\*\*.*?```ts.*?```\n \*", "", base, flags=re.S)
a, b = base.index("/**\n * Declares a state."), base.index("export const make = ")
base = base[:a] + "/** @internal `State.make` in `State.ts` is the one to use. */\n" + base[b:]
a, b = base.index("/**\n * Creates one state for each argument"), base.index("/**\n * Reads a state.")
(k / "StateBase.ts").write_text(base[:a] + base[b:])
for name in ["Connection.ts", "Names.ts", "Process.ts", "State.ts", "Store.ts"]:
    text = (k / name).read_text()
    text = text.replace(" * It differs from the ledger candidate in one thing: a life constructs its program first", " * A life constructs its program first").replace(" * It differs from the ledger candidate in how it opens: `look` only reads", " * `look` only reads").replace(" *\n * Reading and writing are the ledger candidate's own.\n", "")
    text = text.replace("@kalfa/lab/construction/", "@kalfa/program/")
    assert "candidate" not in text and "lab/" not in text, name
    (k / name).write_text(text)
edit_notes = Path(sys.argv[1]) / "programs/Notes.ts"
edit_notes.write_text(re.sub(r"\n \* The declaration is the ledger candidate's.*?\n", "\n", edit_notes.read_text()))
