// The host supplies its own view. The agent cannot pass a caller in the draft.
import { readFileSync } from "node:fs";

import { readFab } from "./reader.mjs";

const running = readFileSync(new URL("flows/ready_for_me.fab", import.meta.url), "utf8");
const other = "args --ticket build.ticket --branch checkout.branch";
function declarations(source) {
  const { nodes, errors } = readFab(source, "script");
  if (errors.length) throw new Error(errors[0].message);
  return new Map(nodes.filter((n) => n.items).map((n) => [n.kind, n.items]));
}
const original = declarations(running);
const alternateImport = declarations(other);
const inputFields = new Map([
  ["builder.fix", { notes: "Text" }],
  ["merger.ready", { head: "Commit" }],
]);
const outputTypes = new Map([["head", "Commit"]]);

export function sample({ alternate = false, limited = false, offline = false } = {}) {
  if (offline) return null;
  // The types stand in for the pack. The public names come from the file.
  const known = new Map([
    ["build.ticket", { hint: "a ticket number" }],
    ["checkout.branch", { hint: "a branch name" }],
    ["build.by", { actors: limited ? ["@forge"] : ["@scout", "@forge"] }],
    ["review.by", { actors: ["@forge"] }],
  ]);
  const chosen = alternate ? alternateImport : original;
  const land = new Map(
    chosen.get("args").map(({ key, type }) => [key.value, known.get(type.value)]),
  );
  const emits = new Map();
  const inputs = new Map();
  // Changing the next start does not change the interface of the running step.
  if (!limited) {
    emits.set(
      "@t7",
      new Map(
        original
          .get("outputs")
          .map(({ key, fields }) => [
            key.value,
            Object.fromEntries(fields.map((f) => [f.value, outputTypes.get(f.value)])),
          ]),
      ),
    );
    inputs.set(
      "@t7",
      new Map(
        original.get("inputs").map(({ key, input }) => [key.value, inputFields.get(input.value)]),
      ),
    );
  }
  inputs.set("@after", new Map([["check", { head: "Commit" }]]));
  inputs.set("@reviewer", new Map([["check", { head: "Commit" }]]));
  inputs.set("@preview", new Map([["check", { head: "Branch" }]]));
  return {
    programs: new Map([
      ["land", land],
      [
        "schedule",
        new Map([
          ["--fixed", { hint: "a duration" }],
          ["--step", { hint: "a step in parentheses" }],
        ]),
      ],
      ["write", new Map([["--notes", { hint: "text" }]])],
    ]),
    emits,
    inputs,
    events: new Map([...emits].map(([actor, declared]) => [actor, [...declared.keys()]])),
    connectable: ["@after", "@reviewer", "@preview"],
    targets: new Map([["stop", limited ? ["@t8"] : ["@t7", "@t8"]]]),
    imports: new Map([
      [".", limited ? ["land", "try_once"] : ["land", "landing_notes", "try_once"]],
    ]),
    rooms: [".", "/bin"],
  };
}
