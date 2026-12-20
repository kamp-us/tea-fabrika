---
summary: A runnable experiment for one pack declaration using the archived fabsh reader, with an optional wrapped name list.
---

# One pack declaration

Input to [3793](https://github.com/kamp-us/tea-fabrika/issues/3793). Ran December 20, 2026, with Node 26.13.0.
The trial patches a temporary copy of the
[archived reader](https://github.com/kamp-us/tea-fabrika/blob/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser/reader.mjs).

```text
pack read_ticket, file_ticket, tracker as fabrika
```

- A new `pack-main` reader entry uses the existing comma list, name reader, scanner and error positions. Single
  and multiple names work. Empty lists, bare `pack`, dangling commas, duplicate names, two declarations, missing
  `as` and extra steps fail. A final newline is allowed.
- The name list accepts a program named `as`. Both `pack as as fabrika` and `pack tracker, as as fabrika`
  work with that program defined. The comma list fixes where the list ends, so `pack as fabrika` fails for
  a missing separator. No word is reserved inside the list.
- A separate check compares the pack name and each listed name with mock declarations, rejects typos or missing
  definitions and returns only the three listed names. The defined but omitted `ticket_brief` is not published.
- Script, prompt and `exec` results match the original reader exactly for ordinary `pack --name fabrika` and
  `pack as fabrika` starts, rejected `pack foo as fabrika`, pack imports and nested step literals.
- Without a continuation rule, a newline after a comma fails. An optional one-line change to this declaration
  lets the list continue after a comma. All ten [ticket operations](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813)
  fit in one statement across ten lines. Each name keeps its exact position. A dangling comma followed by
  a newline still fails. The wrapping rule remains open.

## What the caller sees

An author selects the public names once. A caller keeps the existing [import rule](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883588667).
For example, the following lines belong in two different files.

```text
// In the main file for the pack
pack read_ticket, build, ci, review, deliver as fabrika
```

```text
// In the caller
from /packs/fabrika use build, ci, review, deliver
```

The trial first checks the [reader and builder](https://github.com/kamp-us/tea-fabrika/tree/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run/calls/ordinary)
with their internal steps. It then gives outside scripts only the declarations picked by the pack statement.
The old `land_with_builder` and `try_once` check with 12 and 5 edges. Neither gets `ticket_history`,
`ticket_brief` or `implement`. Remove `review` from the pack statement. The same landing script now fails at
its import. The single try still checks with the same answers. Restoring `review` restores the original result.

This statement has no effect on importing a script from a room. The trial compares the output of the archived
[explicit import tests](https://github.com/kamp-us/tea-fabrika/blob/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser/imports.mjs)
and [shared reader tests](https://github.com/kamp-us/tea-fabrika/blob/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser/try.mjs)
before and after the patch.

## Rerun

Run from the repo root with Node 26.13.0 on PATH. Fetch both archived commits below if needed.

```sh
set -eu
trial=$(mktemp -d)
git archive c010947b034f817e513d03c63c55c94dc6bab7a3 kalfa/program/prototype/flow-run |
  tar -x -C "$trial"
git archive 4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac kalfa/fabsh/prototype/parser |
  tar -x -C "$trial"
parser="$trial/kalfa/fabsh/prototype/parser"
cp "$parser/reader.mjs" "$trial/original.mjs"
node "$parser/imports.mjs" > "$trial/imports-before"
node "$parser/try.mjs" > "$trial/try-before"
cat > "$trial/trial.mjs" <<'JS'
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { readFab as original } from "./original.mjs";

let source = readFileSync(new URL("./original.mjs", import.meta.url), "utf8");
function patch(before, after) {
  assert.equal(source.split(before).length, 2);
  source = source.replace(before, after);
}
patch('    const first = peek();\n    if (first.kind === "post")', `    const first = peek();
    if (entry === "pack-main") {
      const head = want("pack");
      const names = list(() => {
        if (lineEnd()) fail(peek(), "Expected an exposed name.");
        return name();
      });
      want("as");
      return { kind: "pack", head, names, pack: name() };
    }
    if (first.kind === "post")`);
patch('if (entry !== "script")\n        errors.push', 'if (entry !== "script" && entry !== "pack-main")\n        errors.push');
patch('  for (const n of nodes) {\n    checkNames(n.kind === "summon" ? n.step : n);', `  if (entry === "pack-main") {
    for (const n of nodes.slice(1)) {
      errors.push({
        code: "duplicate", message: "Only one pack declaration.",
        start: n.head.start, end: n.head.end,
      });
    }
    for (const n of nodes) distinct(n.names.map((key) => ({ key })));
    if (!nodes.length && !errors.length)
      errors.push({ code: "syntax", message: "Expected pack.", start: 0, end: 0 });
  }
  for (const n of nodes) {
    checkNames(n.kind === "summon" ? n.step : n);`);
writeFileSync(new URL("./reader.mjs", import.meta.url), source);
const { readFab, fail } = await import("./reader.mjs");
const read = (text) => readFab(text, "pack-main");

function rejected(text, message, token) {
  const result = read(text);
  assert.ok(result.errors.length);
  const error = result.errors[0];
  assert.equal(error.message, message);
  assert.equal(text.slice(error.start, error.end), token);
  assert.ok(result.nodes.every((node) => node.kind === "pack"));
  console.log("Rejected", JSON.stringify(text), error.message, token);
}
function checked(text, packName, definitions) {
  const result = read(text);
  if (result.errors.length) throw result.errors[0];
  const [node] = result.nodes;
  if (node.pack.value !== packName) fail(node.pack, "Pack name mismatch.");
  return node.names.map((name) => {
    if (!definitions.has(name.value)) fail(name, "Unknown pack-local name.");
    return name.value;
  });
}
const definitions = new Set(["read_ticket", "file_ticket", "tracker", "ticket_brief", "as"]);
assert.deepEqual(checked("pack read_ticket as fabrika", "fabrika", definitions), ["read_ticket"]);
const main = "pack read_ticket, file_ticket, tracker as fabrika";
const wrapped = "pack read_ticket, file_ticket,\n     tracker as fabrika";
assert.deepEqual(checked(main, "fabrika", definitions), ["read_ticket", "file_ticket", "tracker"]);
assert.deepEqual(read("pack foo as fabrika").errors, []);
assert.deepEqual(read("pack foo, bar, baz as fabrika").errors, []);
assert.deepEqual(read(main + "\n").errors, []);
rejected("", "Expected pack.", "");
rejected("pack as fabrika", "Expected as.", "fabrika");
rejected("pack read_ticket, as fabrika", "Expected as.", "fabrika");
rejected("pack read_ticket,", "Expected an exposed name.", "");
rejected("pack", "Expected an exposed name.", "");
rejected("pack read_ticket, read_ticket as fabrika", "Already supplied read_ticket.", "read_ticket");
rejected(main + "\n" + main, "Only one pack declaration.", "pack");
rejected("pack read_ticket fabrika", "Expected as.", "fabrika");
assert.deepEqual(checked("pack as as fabrika", "fabrika", definitions), ["as"]);
assert.deepEqual(checked("pack as, tracker as fabrika", "fabrika", definitions), ["as", "tracker"]);
assert.deepEqual(checked("pack tracker, as as fabrika", "fabrika", definitions), ["tracker", "as"]);
rejected(wrapped, "Expected an exposed name.", "\n");
rejected(main + "\nschedule --step (catch_up)", "Expected pack.", "schedule");
rejected("schedule --step (catch_up)", "Expected pack.", "schedule");
rejected(main + " --force yes", "Unexpected text at the end of this line.", "--force");

for (const [text, message, token] of [
  ["pack read_tiket as fabrika", "Unknown pack-local name.", "read_tiket"],
  ["pack read_ticket, absent as fabrika", "Unknown pack-local name.", "absent"],
  ["pack read_ticket as other", "Pack name mismatch.", "other"],
]) {
  assert.throws(() => checked(text, "fabrika", definitions), (error) =>
    error.message === message && text.slice(error.start, error.end) === token);
}

for (const entry of ["script", "prompt", "exec"]) {
  for (const text of [
    "pack --name fabrika", "pack as fabrika", "pack foo as fabrika",
    "from /packs/fabrika use read_ticket", "from . use land", "from ~/bin use land",
    "schedule --step (catch_up)", "as", "unpack --name fabrika",
  ]) {
    const result = readFab(text, entry);
    assert.deepEqual(result, original(text, entry));
    console.log(entry, text, result.nodes.map((node) => node.kind),
      result.errors.map((error) => error.message));
  }
}
// Optional continuation, scoped to this declaration only.
patch('      const head = want("pack");\n      const names = list(() => {', `      const head = want("pack");
      const names = list(() => {
        if (peek().kind === "break" && stream[i - 1]?.value === ",") pop();`);
writeFileSync(new URL("./wrapped.mjs", import.meta.url), source);
const { readFab: readWrapped } = await import("./wrapped.mjs");
const result = readWrapped(wrapped, "pack-main");
assert.deepEqual(result.errors, []);
assert.deepEqual(result.nodes[0].names.map((token) => token.value),
  ["read_ticket", "file_ticket", "tracker"]);
const tracker = result.nodes[0].names[2];
assert.equal(wrapped.slice(tracker.start, tracker.end), "tracker");
assert.equal(tracker.start, wrapped.indexOf("tracker"));
const many = [
  "file_ticket", "import_ticket", "read_ticket", "assign_ticket", "unassign_ticket",
  "show_question", "check_answer", "record_evidence", "drop_criterion", "reopen_criterion"
];
const longLine = "pack " + many.join(",\n     ") + " as fabrika\n";
const several = readWrapped(longLine, "pack-main");
assert.deepEqual(several.errors, []);
assert.equal(several.nodes.length, 1);
assert.deepEqual(several.nodes[0].names.map(t => longLine.slice(t.start, t.end)), many);
assert.ok(readWrapped("pack read_ticket,\n", "pack-main").errors.length);
assert.ok(readWrapped("pack\nread_ticket as fabrika", "pack-main").errors.length);
assert.deepEqual(readWrapped(main + "\n", "pack-main"), read(main + "\n"));
assert.ok(readWrapped(main + "\n" + main, "pack-main").errors.length);
console.log("Passed pack declaration and optional wrapping trial");

// Bind the statement to actual prototype declarations, then check two untouched callers.
const base = new URL("./kalfa/program/prototype/flow-run/", import.meta.url);
const {compileEndings} = await import(new URL("calls/endings/compile.ts", base));
const {landArgs} = await import(new URL("landing/programs.ts", base));
const {buildSteps, folder, leaves} = await import(new URL("calls/ordinary/programs.ts", base));
const compile = (name, programs, args) => compileEndings(name,
  readFileSync(new URL("calls/ordinary/" + name + ".fab", base), "utf8"), programs, args, {github:{}});
const declared = result => {
  assert.deepEqual(result.diagnostics, []);
  return {...result.visible, folder};
};
const readTicket = declared(compile("read_ticket", leaves, {ticket:"7"}));
const build = declared(compile("build", {...leaves, ...buildSteps, read_ticket:readTicket},
  {ticket:"7", by:"@forge"}));
const local = {...leaves, ...buildSteps, read_ticket:readTicket, build};
function published(statement) {
  const names = checked(statement, "fabrika", new Set(Object.keys(local)));
  return Object.fromEntries(names.map(name => [name, local[name]]));
}
const statement = "pack read_ticket, build, ci, review, deliver as fabrika";
const offered = published(statement);
assert.equal(offered.ticket_brief, undefined);
assert.equal(offered.ticket_history, undefined);
assert.equal(offered.implement, undefined);
const once = {ticket:"7", builder:"@forge"};
const checkCaller = (name, args, expected, exports) => {
  const result = compile(name, exports, args);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.data.edges.length, expected);
  return result.visible;
};
const regular = checkCaller("land_with_builder", landArgs, 12, offered);
const fast = checkCaller("try_once", once, 5, offered);
const narrower = published(statement.replace(", review", ""));
assert.deepEqual(checkCaller("try_once", once, 5, narrower), fast);
const failedLand = compile("land_with_builder", narrower, landArgs);
assert.ok(failedLand.diagnostics.some(d => d.code === "unknown-import" && d.message.includes("review")));
assert.deepEqual(checkCaller("land_with_builder", landArgs, 12, published(statement)), regular);
console.log("Two unchanged callers passed. Removing review broke only landing. Restoring it passed.");
JS
node "$trial/trial.mjs"
cp "$trial/wrapped.mjs" "$parser/reader.mjs"
node "$parser/imports.mjs" > "$trial/imports-after"
node "$parser/try.mjs" > "$trial/try-after"
cmp "$trial/imports-before" "$trial/imports-after"
cmp "$trial/try-before" "$trial/try-after"
tail -1 "$trial/imports-after"
grep -E 'Shared line comparisons|prefixes reconstructed' "$trial/try-after"
```

## Limits

The new reader entry exists only in this experiment. The first examples use mock names. The two callers use
the archived checker and its example declarations. Those are test data, not the current public inventory. The
trial assumes a known set of local definitions and a pack name. It does not find files, load a manifest, run
TypeScript handlers, start a process, enforce permissions or choose the main file's name. A caller must stop
on errors even if the reader returns partial declarations.
