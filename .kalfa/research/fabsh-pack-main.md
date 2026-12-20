---
summary: Three ways for a pack's main file to pick public names, tested with a private helper, mixed sources and a duplicate name.
---

# One main file per pack

Input to [the pack question](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7896464726).
Each pack has a main file in `.fab`. Both spellings below and the selected names are examples for this trial.
The spelling and real public program list remain open.

Either main file names the pack and lists its public names. The bare comma-separated list leaves parentheses
for [checked step literals](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883454407), which
[represent steps as values](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883476915).

```text
pack fabrika exposing read_ticket, tracker, file_ticket
```

Or name the source group for each selected public name.

```text
pack fabrika
from ./tickets expose read_ticket, tracker, file_ticket
```

The example puts a reader, its private helper, the [sync script](../guidelines/programs/fabsh.md#choosing-a-ticket-provider)
and a TypeScript program called `file_ticket` together in `tickets/`. A test folder later adds another
`read_ticket`. In the third case a [pack manifest](../decisions/3430-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md)
points to exact files and the first spelling selects from those names. A caller uses the same two lines in each case.

```text
from /packs/fabrika use read_ticket
read_ticket --ticket 7 as lookup
```

The main file chooses what a caller can import. In this sketch `./tickets` names a place in the pack's source.
It creates no new public room. Only the pack's main file accepts these declarations, and it refuses lines that
start programs. This preserves [the ordinary prompt rules](../guidelines/programs/fabsh.md#bringing-names-in).

The [archived reader trial](./fabsh-pack-reader.md) found that `./tickets` itself fails. The reader accepts
`.` for the current room. If the main file sits beside the source declarations, the same selection rule could
use this shorter example. Here the reader, the sync flow and the filing program live alongside the main file.

```text
pack fabrika
from . expose read_ticket, tracker, file_ticket
```

This still adds `pack` and `expose` to the grammar of a main file. Using the existing `from . use` spelling
would save a word, at the cost of making an import publish a name just because of the file it appears in.
The ordinary caller would keep `from /packs/fabrika use read_ticket`.

## Trial

Run with Node 26.13.0 on PATH. The program represents the candidate main lines as data, without a parser.
It checks the public name list and looks up a mock private dependency. No program or actor starts.

```sh
set -eu
node --version
trial=$(mktemp -d)
cd "$trial"
cat > main.mjs <<'JS'
import assert from "node:assert/strict";

const reader = { group: "tickets", name: "read_ticket", file: "read_ticket.fab" };
const helper = { group: "tickets", name: "ticket_brief", file: "ticket_brief.ts" };
const tracker = { group: "tickets", name: "tracker", file: "tracker.fab" };
const fileTicket = { group: "tickets", name: "file_ticket", file: "file_ticket.ts" };
const sources = [reader, helper, tracker, fileTicket];

// Data standing for the two candidate main-file spellings.
const broad = ["read_ticket", "tracker", "file_ticket"].map(name => ({ name }));
const specific = broad.map(entry => ({ ...entry, group: "tickets" }));

function expose(rows, declarations) {
  const publicNames = new Map();
  for (const row of rows) {
    if (!row.name || Object.hasOwn(row, "start")) throw Error("invalid main declaration");
    if (publicNames.has(row.name)) throw Error("duplicate public name");
    const candidates = declarations.filter(
      decl => decl.name === row.name &&
        (!row.group || decl.group === row.group) &&
        (!row.file || decl.file === row.file)
    );
    if (candidates.length !== 1) throw Error("missing or ambiguous public name");
    publicNames.set(row.name, candidates[0]);
  }
  return publicNames;
}

const caller = new Map([["ticket_brief", { name: "ticket_brief", file: "caller.fab" }]]);
const publicReader = expose(broad, sources).get("read_ticket");
caller.set("read_ticket", publicReader);
assert.equal(caller.get("read_ticket"), reader);

// Model dependency lookup inside the reader's own declared source group.
function readerDependency(reader, internalName, declarations) {
  const matches = declarations.filter(
    decl => decl.group === reader.group && decl.name === internalName
  );
  if (matches.length !== 1) throw Error("missing or ambiguous private name");
  return matches[0];
}

assert.equal(readerDependency(publicReader, "ticket_brief", sources), helper);
assert.notEqual(readerDependency(publicReader, "ticket_brief", sources), caller.get("ticket_brief"));
const moved = { ...helper, name: "make_brief", file: "make_brief.ts" };
const upgraded = [reader, tracker, moved, fileTicket];
assert.deepEqual([...expose(specific, upgraded)], [...expose(specific, sources)]);
assert.throws(() => readerDependency(reader, "ticket_brief", upgraded), /missing/);
assert.equal(readerDependency(reader, "make_brief", upgraded), moved);

const duplicate = { group: "test", name: "read_ticket", file: "read_ticket.ts" };
assert.throws(() => expose(broad, [...sources, duplicate]), /ambiguous/);
const publicList = expose(specific, [...sources, duplicate]);
assert.deepEqual([...publicList.keys()], ["read_ticket", "tracker", "file_ticket"]);
assert.equal(publicList.get("read_ticket"), reader);
assert.equal(publicList.get("tracker"), tracker);
assert.equal(publicList.get("file_ticket"), fileTicket);
assert.equal(publicList.get("ticket_brief"), undefined);
assert.equal(publicList.get("test/read_ticket"), undefined);
assert.throws(() => expose(specific, [...sources, { ...duplicate, group: "tickets" }]), /ambiguous/);

// Put the three public definitions and the helper beside the main file.
const beside = decl => ({ ...decl, group: "." });
const local = expose(broad.map(beside), [...sources.map(beside), duplicate]);
assert.deepEqual([...local.keys()], [...publicList.keys()]);
assert.deepEqual(local.get("read_ticket"), beside(reader));
assert.equal(local.has("ticket_brief"), false);

for (const entries of [broad, specific]) {
  assert.throws(() => expose([...entries, entries[0]], sources), /duplicate/);
  assert.throws(() => expose([...entries, { name: "read_tiket" }], sources), /missing/);
  assert.throws(() => expose([...entries, { start: "tracker as tracker" }], sources), /invalid/);
  assert.throws(() => expose([...entries, { name: "tracker", start: "tracker as tracker" }], sources), /invalid/);
}
assert.throws(() => expose([{ name: "tracker", group: "test" }], sources), /missing/);
// Model a separate pack.toml of exact bindings, with a public subset in the main.
const bindings = [
  { name: "read_ticket", group: "tickets", file: "read_ticket.fab" },
  { name: "tracker", group: "tickets", file: "tracker.fab" },
  { name: "file_ticket", group: "tickets", file: "file_ticket.ts" },
  { name: "ticket_brief", group: "tickets", file: "ticket_brief.ts" }
];
function exposeBound(rows, bindings, declarations) {
  const selected = rows.map(row => {
    if (!row.name || Object.hasOwn(row, "start")) throw Error("invalid main declaration");
    const matches = bindings.filter(binding => binding.name === row.name);
    if (matches.length !== 1) throw Error("missing or ambiguous binding");
    return matches[0];
  });
  return expose(selected, declarations);
}
assert.deepEqual([...exposeBound(broad, bindings, [...sources, duplicate])], [...publicList]);
assert.throws(() => exposeBound([...broad, broad[0]], bindings, sources), /duplicate/);
assert.throws(() => exposeBound([{ name: "read_tiket" }], bindings, sources), /missing/);
assert.throws(() => exposeBound([{ name: "tracker", start: "tracker" }], bindings, sources), /invalid/);
assert.throws(() => exposeBound(broad, [...bindings, bindings[0]], sources), /ambiguous/);
const renamedReader = { ...reader, file: "read_ticket_v2.fab" };
const renamedSources = [renamedReader, helper, tracker, fileTicket];
assert.equal(expose(specific, renamedSources).get("read_ticket"), renamedReader);
assert.throws(() => exposeBound(broad, bindings, renamedSources), /missing/);
const updatedBindings = [{ ...bindings[0], file: renamedReader.file }, ...bindings.slice(1)];
assert.equal(exposeBound(broad, updatedBindings, renamedSources).get("read_ticket"), renamedReader);
console.log("all three lists and mixed sources checked, failures refused");
JS
node main.mjs
```

## Results

Both forms produce the example list `read_ticket`, `tracker` and `file_ticket` from TypeScript and
`.fab` declarations. The pack folder and filename by themselves expose nothing. The public list is the map
computed from the main file's rows.

The broad form fails when the internal test group adds another `read_ticket`. The group-specific form
continues to select the same program. Both reject a typo, a repeated public name and a start declaration, even one mixed with a valid name.
The group-specific form also refuses two matching declarations within its selected group.
With the private dependency associated with the supplying group, the caller's helper cannot change the
reader's calculation. Renaming the private helper breaks the old internal reference until the pack updates
it. The public names and their sources stay the same.

A third layout could keep program bindings in `pack.toml` and expose a selected subset from the main file.
The model treats the bindings as exact definitions and omits the internal test. This gives the same public list.
When the reader file is renamed but its declared program name stays fixed, group selection still works.
The exact mapping fails until the binding changes. The checker would need to compare the two files.

The checks illustrate the three assumed lookup rules using mock declarations. Actual TypeScript and fabsh evaluation,
pack versions, imports within source groups, installing and exposing a manifest for help and deps, and
runtime permission checks are untested. A public name gives no authority to use it or its private dependencies.
