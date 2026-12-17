// Throwaway. Can an answer get from the room to a waiting child through the outer flow?
// Run node nested.mjs here. No agents, live tickets, providers or payments.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { answer, first, handle, open } from "../../data.ts";
import { alternate, compile } from "../outputs/compile.mjs";

const read = (name) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const land = compile("land", read("land"), alternate);
assert.deepEqual(land.diagnostics, []);
let waiting = first;
for (let seq = 1; seq <= 3; seq++) {
  const fields = { head: "c" + (8 + seq), notes: "Help leads to a missing page." };
  waiting = handle(land.data, waiting, { from: "reviewer", event: "changes", fields, seq }).state;
  console.log(fields.head, "open questions", open(waiting).length);
}
assert.equal(open(waiting).length, 1);
console.log("Child events", Object.keys(land.visible.events));
const reply = (flow, state, name, fields = { notes: "Use /support." }) =>
  answer(flow.data, state, { name, fields, by: { kind: "person", name: "ada" }, line: name });
const line = "inputs fix t7.fix";
for (const replacement of [line, "", "inputs repair t7.fix"]) {
  const parent = compile("settle", read("settle").replace(line, replacement), { ...alternate, land: land.visible });
  console.log(
    "\nsettle.fab",
    replacement || "(line removed)",
    "checker",
    parent.diagnostics.length ? "rejected" : "accepted",
  );
  assert.deepEqual(parent.diagnostics, []);
  // Only the capped reviewer edge is modelled. The draft checker is not doing this search.
  // Work backwards from the answer that fixes this particular question.
  const route = parent.data.inputs.find((input) => input.to === "t7" && input.input === "fix");
  console.log("Look for a public path to t7.fix", route?.name || "missing");
  for (const name of new Set(["fix", route?.name].filter(Boolean))) {
    const result = reply(parent, first, name).replies[0];
    if (result._tag === "refused") {
      console.log(name, "refused", result.why, "child questions left", open(waiting).length);
      assert.notEqual(name, route?.name);
      continue;
    }
    assert.equal(result.to, "t7");
    assert.equal(result.input, "fix");
    const child = reply(land, waiting, result.input, result.fields);
    const send = child.replies.find((r) => r._tag === "send");
    assert.deepEqual(send.fields, { notes: "Use /support." });
    console.log(
      name,
      "->",
      result.to + "." + result.input,
      "->",
      send.to + "." + send.input,
      "child questions left",
      open(child.state).length,
    );
    assert.equal(open(child.state).length, 0);
  }
}
console.log(
  "\nEach variation starts from the same saved question. The parent cannot send to a private grandchild directly.",
);
console.log(
  "This checks one capped edge and one input. No routing to GitHub, question id, permission check or real nested runner.",
);
