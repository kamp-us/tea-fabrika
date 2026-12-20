---
summary: What the archived fabsh step reader does with proposed pack declarations and import forms.
---

# Pack declarations through the step reader

Input to [3793](https://github.com/kamp-us/tea-fabrika/issues/3793). Tested December 20, 2026, with Node 26.13.0
and the [archived reader](https://github.com/kamp-us/tea-fabrika/blob/b973e356d123e9a4f04b8ef2716530df0b7e9069/kalfa/fabsh/prototype/parser/reader.mjs).

- The rejected Elm spellings, `pack fabrika exposing (read_ticket)` and `pack fabrika exposing (read_ticket, tracker)`,
  fail at `fabrika`. So do the shorter `pack fabrika` and the same list without parentheses. The reader reports
  "Unexpected text at the end of this line." It sees the parentheses and names as tokens but returns no start.
- Both `from ./tickets use` and `from ./tickets expose` fail at the path. The reader permits `.`, absolute project
  paths, and paths beginning with `~/`. With an allowed path, `expose` still fails with "Expected use."
  Each accepted `use read_ticket, tracker` becomes two imports.
- `schedule --step (catch_up)` produces a start node containing a nested step value. The
  [parentheses decision](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883454407)
  says the nested call is checked at read time and only started later by its caller.

## What names an argument

The old reader gives these results both at the prompt and in a script. A start node is a description of a
possible start. The reader has no idea whether a program named `pack` exists.

| Line                                           | Reader result                                               |
| ---------------------------------------------- | ----------------------------------------------------------- |
| `read_ticket 7`                                | Refuses the bare `7`                                        |
| `read_ticket --ticket 7 as lookup`             | Start with one argument, named `ticket`, and a process name |
| `pack fabrika`                                 | Refuses the bare `fabrika`                                  |
| `pack --name fabrika`                          | Start with one argument, named `name`                       |
| `pack as fabrika`                              | Start with zero arguments. The process gets a name          |
| `pack`                                         | Start with zero arguments                                   |
| `ps`                                           | A fabsh word with no arguments                              |
| `summon schedule --step (catch_up) as nightly` | A request to the root carrying a step                       |

Program arguments are named. That leaves room for a declaration like `pack fabrika` without taking away
a valid call. The converse fails. The absence of a flag cannot distinguish `ps` from `pack`. A word can
also carry a whole step with arguments. The [first word and the kind of file](../guidelines/programs/fabsh.md#principles)
let the reader choose a grammar before looking up programs. One candidate treats `pack` as a declaration
only at the head of a pack's main file. It would add no [process control or other prompt word](../guidelines/programs/fabsh.md#the-seven-words).

A bad pack declaration followed by a valid read still leaves the read node in the returned result, alongside
the error. A file loader needs to reject a file with errors before starting its body. This experiment has no
program lookup, type check or process starter. It cannot establish what an executor would do with a bare pack
name, or whether a main file starts any work.

## Rerun

From the repo root, with the pinned commit available locally and Node 26.13.0 on PATH.

```sh
set -eu
trial=$(mktemp -d)
git show b973e356d123e9a4f04b8ef2716530df0b7e9069:kalfa/fabsh/prototype/parser/reader.mjs > "$trial/reader.mjs"
node --input-type=module - "$trial/reader.mjs" <<'JS'
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const { readFab } = await import(pathToFileURL(process.argv[2]));
const read = (source) => readFab(source, "script", undefined, "()");

function rejected(source, message, text) {
  const result = read(source);
  assert.equal(result.nodes.length, 0);
  assert.equal(result.errors.length, 1);
  const error = result.errors[0];
  assert.equal(error.message, message);
  assert.equal(source.slice(error.start, error.end), text);
  console.log(source, error.message, text);
}

for (const source of [
  "pack fabrika exposing (read_ticket)",
  "pack fabrika exposing (read_ticket, tracker)",
  "pack fabrika exposing read_ticket, tracker",
  "pack fabrika",
]) {
  rejected(source, "Unexpected text at the end of this line.", "fabrika");
}
const tokens = read("pack fabrika exposing (read_ticket, tracker)").tree.tokens
  .filter((token) => token.kind !== "space")
  .map((token) => [token.kind, token.value]);
assert.deepEqual(tokens, [
  ["word", "pack"], ["word", "fabrika"], ["word", "exposing"],
  ["sign", "("], ["word", "read_ticket"], ["sign", ","],
  ["word", "tracker"], ["sign", ")"]
]);
const bare = read("pack");
assert.deepEqual(bare.errors, []);
assert.equal(bare.nodes[0].kind, "start");
assert.equal(bare.nodes[0].program.value, "pack");

for (const mode of ["prompt", "script"]) {
  const parse = source => readFab(source, mode, undefined, "()");
  for (const [line, word] of [["pack fabrika", "fabrika"], ["read_ticket 7", "7"]]) {
    const result = parse(line);
    assert.equal(result.nodes.length, 0);
    assert.equal(result.errors.length, 1);
    const { start, end } = result.errors[0];
    assert.equal(line.slice(start, end), word);
  }
  for (const [line, kind, arg, alias] of [
    ["read_ticket --ticket 7 as lookup", "start", "--ticket", "lookup"],
    ["pack --name fabrika", "start", "--name"],
    ["pack as fabrika", "start", undefined, "fabrika"],
    ["pack", "start"],
    ["ps", "word"],
    ["summon schedule --step (catch_up) as nightly", "summon"],
  ]) {
    const result = parse(line);
    assert.deepEqual(result.errors, []);
    assert.equal(result.nodes.length, 1);
    const node = result.nodes[0];
    assert.equal(node.kind, kind);
    if (kind === "start") {
      assert.deepEqual(node.fields.map(f => f.key.value), arg ? [arg] : []);
      assert.equal(node.alias?.value, alias);
    }
  }
}

for (const verb of ["use", "expose"]) {
  rejected("from ./tickets " + verb + " read_ticket, tracker",
    "Use a project path, ~/ or .", "./tickets");
}
rejected("from /tickets expose read_ticket, tracker", "Expected use.", "expose");
rejected("from . expose read_ticket, tracker", "Expected use.", "expose");
for (const room of [".", "/tickets", "~/tickets"]) {
  const result = read("from " + room + " use read_ticket, tracker");
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.nodes.map((node) => [node.kind, node.room, node.name.value]),
    [["import", room, "read_ticket"], ["import", room, "tracker"]]);
}
const schedule = read("schedule --step (catch_up)");
assert.deepEqual(schedule.errors, []);
assert.equal(schedule.nodes[0].program.value, "schedule");
const value = schedule.nodes[0].fields[0].value;
assert.equal(value.kind, "step");
assert.equal(value.child.program.value, "catch_up");

const main = read("pack fabrika exposing (read_ticket)\nread_ticket --ticket 7");
assert.equal(main.errors.length, 1);
assert.deepEqual(main.nodes.map((node) => node.program.value), ["read_ticket"]);
console.log("Passed reader checks");
JS
```
