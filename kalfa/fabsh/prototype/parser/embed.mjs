import assert from "node:assert/strict";

import { checkCall } from "./check.mjs";
import { readFab } from "./reader.mjs";
import { fab } from "./tag.mjs";

function checked(source) {
  const { errors, nodes } = readFab(source, "prompt");
  assert.deepEqual(errors, []);
  assert.equal(nodes.length, 1);
  return checkCall(nodes[0], new Map());
}
const note = 'review" --branch "main';
const naive = checked(`write --notes "${note}"`);
assert.deepEqual(naive.args, { notes: "review", branch: "main" });
const text = fab.step`write --notes ${note}`;
assert.deepEqual(text.args, { notes: note });
console.log("ordinary interpolation", naive.args, "tagged", text.args);

const land = (ticket, notes) => fab.step`land --ticket ${ticket} --notes ${notes}`;
const nightly = (child) => fab.step`schedule --fixed 5min --step ${child}`;
const first = land(7, ") as nightly");
const next = land(8, "check CI");
const again = land(7, ") as nightly");
assert.deepEqual(first, again);
assert.notEqual(first, again);
assert.equal(next.args.ticket, 8);
assert.deepEqual(
  nightly(first),
  checked('schedule --fixed 5min --step (land --ticket 7 --notes ") as nightly")'),
);
assert.deepEqual(
  nightly(first),
  fab.step`schedule --fixed 5min --step (land --ticket ${7} --notes ${") as nightly"})`,
);
assert.deepEqual(nightly(next).args.step, next);
assert.equal(first.name, undefined);
assert.throws(() => {
  first.args.ticket = 70;
}, TypeError);
assert.equal(nightly(first).args.step.args.ticket, 7);

for (const words of [
  "land --ticket 9",
  '" // # (as) 🌿',
  "a\\b",
  "$arg1",
  "\nfrom . use land",
  "",
]) {
  assert.deepEqual(land(7, words).args, { ticket: 7, notes: words });
}
assert.equal(fab.step`write --notes "$arg1" --branch ${"wip"}`.args.notes, "$arg1");
assert.throws(() => fab.step`write --notes "${note}"`, SyntaxError);
assert.throws(() => fab.step`land --ticket ${7}0`, SyntaxError);
assert.throws(() => fab.step`${"land"} --ticket 7`, SyntaxError);
assert.throws(() => fab.step`land --${"ticket"} 7`, SyntaxError);
assert.throws(() => fab.step`use land`, SyntaxError);
assert.throws(() => fab.step`from . use land`, SyntaxError);
assert.throws(() => fab.step`land as t7`, SyntaxError);
assert.throws(() => fab.step`land --ticket 4 --ticket ${7}`, SyntaxError);
assert.throws(
  () => fab.step`land --ticket ${"nope"}`,
  (e) => e.code === "ticket",
);
assert.throws(
  () => fab.step`schedule --step ${"land --ticket 7"}`,
  (e) => e.message === "Pass a step made with fab.step.",
);
assert.throws(
  () => fab.step`write --notes ${first}`,
  (e) => e.message === "Pass text in this slot.",
);
const provider = fab.step`github_issues --repo ${"kamp-us/tea-fabrika"}`;
assert.deepEqual(
  fab.step`tracker --provider ${provider}`,
  checked("tracker --provider (github_issues --repo kamp-us/tea-fabrika)"),
);
assert.deepEqual(fab.step`tracker --provider @board`.args.provider, { actor: "@board" });
assert.throws(
  () => fab.step`tracker --provider ${"@board"}`,
  (e) => e.message.includes("actor"),
);
assert.throws(() => nightly({ ...first }), TypeError);
assert.throws(() => land(-1, "test"), TypeError);
assert.throws(
  () =>
    land(7, {
      toString() {
        throw Error("unexpected conversion");
      },
    }),
  TypeError,
);
console.log(
  "Two tickets and a repeat, slot boundaries, step composition, text and refusals passed.",
);

// Each template on its own is shallow. The assembled value must obey the
// same bound as the equal sequence of literal parentheses.
let deep = first;
for (let i = 0; i < 64; i++) deep = nightly(deep);
const literal = (depth) =>
  "schedule --step (".repeat(depth) + "land --ticket 7" + ")".repeat(depth);
assert.deepEqual(readFab(literal(64)).errors, []);
const [tooDeep] = readFab(literal(65)).errors;
assert.equal(tooDeep.code, "depth");
assert.throws(
  () => nightly(deep),
  (e) => e.code === tooDeep.code && e.message === tooDeep.message,
);
assert.throws(
  () => fab.step`land --notes ${"nope 🌿"} --ticket ${"nope"}`,
  (e) => e instanceof TypeError && e.code === "ticket" && e.slot === 2,
);
console.log("JS and literal nesting limits agree. A type error identifies the second value.");

// Serialize only for the comparison. The tag never inserts data into source.
// A .fab single-line literal can spell all of these. A newline needs a value.
const pieces = [
  "",
  " ",
  "q",
  "🌿",
  "\t",
  "  // ",
  "$arg1",
  "$ticket",
  " --ticket 42 ",
  '") as nightly',
  "# @t7:",
  "foo->?",
  "@t7",
  "café",
  "e\u0301",
  "(",
  ")",
  '"',
  "\\",
  "🌿#🌿",
];
const quote = (s) => '"' + s.replaceAll("\\", "\\\\").replaceAll('"', '\\"') + '"';
let comparisons = 0;
for (const left of pieces)
  for (const right of pieces) {
    const notes = left + right;
    const ticket = 7 + (comparisons % 7);
    const expected = nightly(land(ticket, notes));
    const source =
      "schedule --fixed 5min --step (land --ticket " + ticket + " --notes " + quote(notes) + ")";
    for (const entry of ["prompt", "exec", "script"]) {
      const { nodes, errors } = readFab(source, entry);
      assert.deepEqual(errors, []);
      assert.equal(nodes.length, 1);
      assert.deepEqual(checkCall(nodes[0]), expected);
      comparisons++;
    }
  }
assert.equal(comparisons, 1200);
console.log(comparisons, "comparisons across JS, prompt, exec and file agree.");
