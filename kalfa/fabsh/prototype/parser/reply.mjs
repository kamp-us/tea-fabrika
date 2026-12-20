// Throwaway private terminal output. All source and history are local fixtures.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { readFab } from "./reader.mjs";
const before = readFileSync(new URL("flows/ready_for_me.fab", import.meta.url), "utf8");
const broken = before.replace("       release merger.ready\n", "");
function describe(
  source,
  { title = "land", previous, read = true, action = "launch", revision = 7, current = 7 } = {},
) {
  if (revision !== current) return [];
  const status = action === "save" ? "Saved " + title + ".fab." : title + " didn’t start.";
  if (!read) return ["to you · " + status + " You can’t read the file your profile chose."];
  const { nodes, errors } = readFab(source);
  const problem = errors[0];
  if (!problem) return [];
  const point = source.slice(0, problem.start).split("\n");
  const line = point.length,
    col = point.at(-1).length + 1;
  const row = source.split("\n")[line - 1];
  const place = [
    "         ~/bin/" + title + ".fab:" + line + ":" + col,
    String(line).padStart(7) + "  " + row,
    " ".repeat(9 + col - 1) + "^".repeat(Math.max(1, problem.end - problem.start)),
  ];
  if (problem.code !== "question-without-answer")
    return ["to you · " + status + " " + problem.message, ...place];
  const inputs = nodes.find((n) => n.kind === "inputs");
  const edge = nodes.find((n) =>
    [n.to, n.cap?.otherwise].some((t) => t?.question?.start === problem.start),
  );
  const target = [edge.to, edge.cap?.otherwise].find((t) => t?.question?.start === problem.start);
  const dest = target.input.value.slice(1);
  const when =
    edge.to === target
      ? "When " + edge.actor.value + " sends “" + edge.event.value + "”, "
      : "After the last retry, ";
  const lead = [
    "to you · " + status + " The script asks a question but leaves out how to answer it.",
    "         " + when + title + " would wait here.",
    ...place,
  ];
  const manual = [
    ...lead,
    "         Under inputs, give " + dest + " a name people can use to answer.",
  ];
  if (!inputs || !previous) return manual;
  const known = readFab(previous)
    .nodes.find((n) => n.kind === "inputs")
    ?.items.find((i) => i.input.value === dest);
  if (!known) return manual;
  const priorLine = previous.slice(
    previous.lastIndexOf("\n", known.key.start) + 1,
    known.input.end,
  );
  const at = inputs.end;
  const proposed = source.slice(0, at) + "\n" + priorLine + source.slice(at);
  if (proposed !== previous || readFab(proposed).errors.length) return manual;
  const position = source.slice(0, at).split("\n").length;
  return [
    ...lead,
    "         Restore " + known.key.value + " so you can answer. The wait stays in place.",
    String(position).padStart(7) + "  " + source.split("\n")[position - 1],
    "      +  " + priorLine,
    action === "save"
      ? "         Save the change to check it again."
      : "         Save, then run " + title + " again.",
  ];
}
for (const [label, options] of [
  ["Comparing an edit", { previous: before }],
  ["No earlier copy", {}],
  ["Save", { previous: before, action: "save" }],
  ["Access lost", { read: false, previous: before }],
  ["Slow result", { current: 8, previous: before }],
]) {
  console.log("\n" + label);
  console.log(describe(broken, options).join("\n") || "(discarded)");
}
const renamed = describe(broken.replaceAll("merger", "gate"), { previous: before }).join("\n");
console.log("\nRenamed step\n" + renamed);
assert.match(renamed, /gate.ready/);
assert.doesNotMatch(renamed, /merger|release/);
assert.doesNotMatch(
  describe(broken, { read: false, previous: before }).join("\n"),
  /merger|release|~|@reviewer/,
);
assert.match(
  describe(broken, { previous: before }).join("\n"),
  /land.fab:24:24[\s\S]*release merger.ready/,
);
const typo = "ci as ci // explain";
const saved = describe(typo, { title: "check", action: "save" }).join("\n");
assert.match(saved, /Move the comment to its own line.[\s\S]*check.fab:1:10/);
console.log("\nSaved revision 7\n" + saved);
assert.deepEqual(describe("// explain\nci as ci", { revision: 8, current: 8 }), []);
for (const current of [8, 9]) assert.deepEqual(describe(typo, { revision: 7, current }), []);
assert.equal(describe(typo, { revision: 9, current: 9 }).length, 4);
console.log("Revision 8 fixed it. Revision 9 restored the typo. Neither accepts a result for 7.");
