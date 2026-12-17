// Throwaway design comparison. A small translation for this one proposed arrow, not a fabsh parser.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { F } from "../../declare.ts";
import { alternate, compile } from "../outputs/compile.mjs";
const file = readFileSync(new URL("direct.fab", import.meta.url), "utf8");
const match = alternate.match;
const pair = { ...match.events.pair, price: F.count, expires: F.text, judge: F.text };
const programs = {
  ...alternate,
  match: { ...match, events: { ...match.events, pair }, inputs: { ...match.inputs, discard: match.inputs.pick } },
};
const attempt = (title, source, expected) => {
  const pattern = /-> \? @([a-z]+)\.([a-z]+)$/m;
  const [, step, input] = source.match(pattern);
  const { data, diagnostics } = compile("direct", source.replace(pattern, "-> ?"), programs, {
    ticket: "42",
    judge: "@noor",
  });
  assert.deepEqual(diagnostics, []);
  const names = (list) => list.map((i) => i.name);
  const sameStep = data.inputs.filter((i) => i.to === step);
  const targets = names(sameStep.filter((i) => i.input === input));
  console.log(
    title,
    "on the step",
    names(sameStep),
    "matching",
    step + "." + input,
    targets.length ? targets : "none, reject",
  );
  assert.deepEqual(targets, expected);
};
const line = "inputs pick sky.pick";
attempt("Both actions", file, ["pick"]);
attempt("Only the unrelated action", file.replace(line, ""), []);
attempt("Rename the offered input", file.replace(line, "inputs choose sky.pick"), ["choose"]);
attempt("Public name and side kept, wrong destination", file.replace(line, "inputs pick sky.discard"), []);
console.log("Both actions take a side. Guessing from the only remaining input would offer discard.");
console.log("This tests the declaration and possible replies only. No send, deletion or print ran.");
