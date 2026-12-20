import assert from "node:assert/strict";

import { position, suggestions } from "./draft.mjs";
import { readFab } from "./reader.mjs";

const visible = {
  imports: new Map([
    [".", ["land", "landing_notes", "try_once"]],
    ["~/bin", ["land_private"]],
  ]),
  events: new Map([["@t7", ["done", "stopped"]]]),
  rooms: [".", "~/bin"],
  actors: ["@github", "@tracker"],
};
function tab(source, mode = "prompt", at = source.length, choices = visible) {
  return suggestions(position(source, mode, at), choices);
}
const line = "from . use la";
assert.deepEqual(readFab(line, "prompt").errors, []);
assert.equal(readFab(line, "prompt").nodes[0].name.value, "la");
assert.deepEqual(tab(line), ["land", "landing_notes"]);
assert.deepEqual(tab("from . use LA"), tab(line));
assert.deepEqual(tab("from ~/bin use la"), ["land_private"]);
assert.deepEqual(tab(line, "prompt", line.length, { ...visible, imports: new Map() }), []);
for (const entry of ["prompt", "exec", "script"]) {
  assert.deepEqual(tab("from ", entry), visible.rooms);
  assert.deepEqual(tab("from . use ", entry), visible.imports.get("."));
  assert.deepEqual(tab("from . use land, t", entry), ["try_once"]);
  assert.deepEqual(tab("@t7: d", entry), ["done"]);
  assert.deepEqual(tab("use @g", entry), entry === "script" ? ["@github"] : []);
  assert.deepEqual(tab("use github", entry), []);
  assert.deepEqual(tab("# from . use la", entry), []);
  assert.deepEqual(tab("// from . use la", entry), []);
  assert.deepEqual(tab('write --notes "from . use la"', entry, 28), []);
  assert.deepEqual(tab("from . use land ", entry), []);
  assert.deepEqual(tab("", entry), []);
}
const mid = "from . use land, try_once";
const at = position(mid, "prompt", line.length);
assert.deepEqual(at, { kind: "import", room: ".", prefix: "la", start: 11, end: 15 });
assert.equal(
  mid.slice(0, at.start) + "landing_notes" + mid.slice(at.end),
  "from . use landing_notes, try_once",
);
const badThenGood = "use wrong\r\nfrom . use la";
assert.deepEqual(tab(badThenGood, "script"), tab(line));
for (const source of ["from . use land, ", "@t7:", "from . use la", "# @t7:"]) {
  console.log(
    JSON.stringify(source),
    "accepted syntax",
    readFab(source, "prompt").errors.length === 0,
    "position",
    position(source, "prompt"),
    "names",
    tab(source),
  );
}
console.log("Partial and complete names, cursor edits, declarations and posts passed.");
