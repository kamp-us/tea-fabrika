// Throwaway. Use the old checker and trace exactly which public inputs can answer each question.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { answer, first, handle, open } from "../../data.ts";
import { declare, F } from "../../declare.ts";
import { alternate, compile } from "../outputs/compile.mjs";
const read = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const journal = declare("journal", {
  args: { ticket: F.ticket },
  inputs: { write: { notes: F.text } },
  events: { failed: { why: F.text } },
});
const registry = { ...alternate, journal };
const land = compile("land", read("land"), registry);
const meteor = compile("meteor", read("meteor"), registry, { ticket: "42", judge: "@noor" });
// Treat the offered answer as known for these examples. No guesses from field names.
// For the cap the example offers the builder input. The direct question has no such edge.
function paths(flow, children = {}, direct = {}) {
  const questions = [];
  for (const edge of flow.data.edges) {
    if (edge.target._tag === "hole") {
      const offered = direct[edge.from + "." + edge.event];
      if (!offered) throw Error("Missing answer in the example: " + edge.text);
      questions.push({ site: edge.text, targets: [offered] });
    }
    if (edge.cap?.then._tag === "hole") {
      const { to, input } = edge.target;
      questions.push({ site: edge.text, targets: [to + "." + input] });
    }
  }
  for (const step of flow.data.steps) {
    for (const q of children[step.program] ?? []) {
      questions.push({ site: step.name + " / " + q.site, targets: q.names.map((n) => step.name + "." + n) });
    }
  }
  return questions.map(({ site, targets }) => ({
    site,
    names: flow.data.inputs.filter((i) => targets.includes(i.to + "." + i.input)).map((i) => i.name),
  }));
}
const child = paths(land);
assert.deepEqual(child[0].names, ["fix"]);
assert.deepEqual(land.visible.inputs.fix, journal.inputs.write);
const checked = (label, flow, obligations, valid) => {
  assert.deepEqual(flow.diagnostics, []);
  const ok = obligations.length > 0 && obligations.every((q) => q.names.length);
  console.log(label, "old checker accepted / follow each question:", ok ? "accepted" : "rejected");
  for (const q of obligations) console.log(" ", q.site, "via", q.names.join(", ") || "NO PUBLIC INPUT");
  assert.equal(ok, valid);
};
const desk = read("release");
const arm = "inputs repair work.fix";
const parent = compile("settle", read("settle"), { ...registry, land: land.visible });
const middle = paths(parent, { land: child });
const outer = (text) => compile("release", text, { ...registry, settle: parent.visible });
const through = (label, text, ok) => {
  const root = outer(text);
  checked(label, root, paths(root, { settle: middle }), ok);
  return root;
};
checked("land", land, child, true);
checked("settle", parent, middle, true);
const release = through("Three layers, renamed input", desk, true);
through("Remove repair, keep jot", desk.replace(arm, ""), false);
const wrong = through("Same text field, wrong step", desk.replace(arm, "inputs repair log.write"), false);
const none = compile("settle", read("settle").replace("inputs fix t7.fix", ""), { ...registry, land: land.visible });
checked("Remove the middle input", none, paths(none, { land: child }), false);
const fromSky = { "sky.pair": "sky.pick" };
checked("Two cameras", meteor, paths(meteor, {}, fromSky), true);
const diverted = compile(
  "meteor",
  read("meteor")
    .replace("from /packs/fabrikalfa use close", "from /packs/fabrikalfa use close\nfrom /packs/desk use journal")
    .replace("inputs pick sky.pick", "inputs pick log.write")
    .replace("camera --roof west", "journal --ticket $ticket as log\ncamera --roof west") +
    "\n@log: failed -> stopped!\n",
  registry,
  { ticket: "42", judge: "@noor" },
);
checked("Unrelated input in place of a pick", diverted, paths(diverted, {}, fromSky), false);
let waiting = first;
for (let seq = 1; seq <= 3; seq++)
  waiting = handle(land.data, waiting, {
    from: "reviewer",
    event: "changes",
    fields: { notes: "The Help link is broken.", head: "c" + (8 + seq) },
    seq,
  }).state;
assert.equal(open(waiting).length, 1);
for (const root of [wrong, release]) {
  let m = { name: "repair", fields: { notes: "Use /support." }, by: { kind: "person", name: "noor" }, line: "repair" };
  let current = waiting;
  const hops = [];
  for (const [file, expected] of [
    [root, "work"],
    [parent, "t7"],
    [land, "builder"],
  ]) {
    const result = answer(file.data, file === land ? current : first, m);
    const sent = result.replies.find((r) => r._tag === "send");
    assert.deepEqual(sent.fields, m.fields);
    hops.push(sent.to + "." + sent.input);
    if (sent.to !== expected) break;
    if (file === land) current = result.state;
    m = { ...m, name: sent.input, fields: sent.fields };
  }
  console.log("repair ->", hops.join(" -> "), "open questions left", open(current).length);
  assert.equal(open(current).length, root === wrong ? 1 : 0);
}
console.log(
  "Simulated reviews, known answer targets, manual forwarding. This cannot check live access or who will reply.",
);
