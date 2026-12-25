"""The second version of the construction form's refusal and README, for the arm `construct-v2`. usage: v2.py <workspace>
What it changes comes from what subjects of rounds 1 to 3 said was missing. Nothing that a program can call changes."""
import sys
from pathlib import Path

ws = Path(sys.argv[1])


def edit(path, pairs):
    text = path.read_text()
    for old, new in pairs:
        assert text.count(old) == 1, (path.name, old, text.count(old))
        text = text.replace(old, new)
    path.write_text(text)


edit(ws / "kalfa/Names.ts", [
    ('''        problems.push(`no state is named "${name}", and one is saved${older.length > 0 ? ` (its old names: ${older.join(", ")})` : ""}`)
''', '''        problems.push(`"${name}" is saved, and no state has that name${older.length > 0 ? ` (its old names: ${older.join(", ")})` : ""}. ` +
          `If its state has a new name, say the old one where it is made: renamedFrom: ["${name}"]. ` +
          `If it was taken out on purpose: State.retire("${name}"), and nobody reads that value again. ` +
          `Made here with nothing saved: ${fresh.length > 0 ? fresh.map((key) => `"${key}"`).join(", ") : "none"}`)
'''),
    ("    const present = new Set<string>()\n", '''    const present = new Set<string>()
    const held = new Set([...saved].map(([name]) => nowOf(name)))
    const fresh = [...this.states.keys()].filter((key) => !held.has(key))
'''),
])
readme = ws / "README.md"
if "has no guide yet" not in readme.read_text():
    edit(readme, [
        ('- `renamedFrom: ["old"]` lists names it was saved under before.\n',
         '''- `renamedFrom: ["old"]` lists names it was saved under before. To rename a state, change its name and say the old one:

```ts
const cards = yield* State.make("cards", Cards, { renamedFrom: ["notes"] })
const cardIds = yield* Sequence.make("card-ids", { renamedFrom: ["note-ids"] })   // a library takes the names that you gave it
```

A new state on old data starts with its default. A new field on a saved value needs a decoding default.
Construction can read a service, such as a setting. Make a state always, and let the setting decide what a handler does with it.
A state is a value: pass it to a function in another file. That function's parameter has the type `State.State<Value>`.
'''),
        ("and nobody reads it.\n", "and nobody reads it. If the value still counts, this loses it: say `renamedFrom` instead.\n"),
    ])
