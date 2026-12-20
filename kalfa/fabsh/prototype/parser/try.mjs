import { readFileSync } from "node:fs";

// Throwaway declaration fixtures. Nothing here loads or invokes a program.
import { readFab, fail } from "./reader.mjs";
const flow = (name) => readFileSync(new URL("flows/" + name + ".fab", import.meta.url), "utf8");
const waiting = flow("ready_for_me"),
  automatic = flow("hands_off");
const broken = waiting.replace("       release merger.ready\n", "");
const pure = (text, entry) => {
  const result = readFab(text, entry);
  if (result.errors.length) throw result.errors[0];
  return result.nodes;
};
function location(text, error) {
  const before = text.slice(0, error.start);
  return [before.split("\n").length, error.start - before.lastIndexOf("\n")].join(":");
}
const bench = new Map([
  ["schedule", { step: "Step", fixed: "Duration", note: "Text" }],
  ["land", { ticket: "Ticket", notes: "Text" }],
  ["write", { notes: "Text", branch: "Text" }],
  ["help", { program: "Program", process: "Process" }],
  ["deps", { program: "Program" }],
  ["watch_request", { request: "Ticket" }],
]);
const chooseProgram = (token, registry) => {
  const value = registry.get(token.value);
  if (!value || token.kind !== "word") fail(token, "Choose an imported program.", "program");
  return value;
};
function checkCall(n, registry) {
  const signature = bench.get(n.program.value);
  if (!signature) fail(n.program, "No declaration in this demo.");
  const args = {};
  for (const { key, value: t } of n.fields) {
    const name = key.value.slice(2),
      value = t.value;
    const type = Object.hasOwn(signature, name) && signature[name];
    if (type !== "Step" && t.kind === "step") fail(t, "This argument cannot take a step.");
    switch (type) {
      case "Step": {
        if (t.kind !== "step") fail(t, "Put the step in parentheses.");
        args[name] = checkCall(t.child, registry);
        break;
      }
      case "Duration": {
        const factor = value.endsWith("min") ? 60 : value.endsWith("sec") ? 1 : 0;
        const count = value.slice(0, -3);
        if (!factor || !count || ![...count].every((c) => "0123456789".includes(c)))
          fail(t, "Use a duration like 5min.", "duration");
        args[name] = { seconds: Number(count) * factor };
        break;
      }
      case "Ticket":
        if (!value || ![...value].every((c) => "0123456789".includes(c)))
          fail(t, "Expected a ticket number.", "ticket");
        args[name] = Number(value);
        break;
      case "Text":
        args[name] = value;
        break;
      case "Program":
        args[name] = chooseProgram(t, registry);
        break;
      case "Process":
        if (t.kind !== "word" || !value.startsWith("@")) fail(t, "Expected a process.");
        args[name] = { actor: value };
        break;
      default:
        fail(key, "Unknown argument.", "unknown");
    }
  }
  return {
    program: n.program.value,
    name: n.alias?.value,
    args,
    bindings: Object.fromEntries(n.bindings.map((p) => [p.key.value, p.value.value])),
  };
}
function inspect(source, entry) {
  try {
    const [n] = pure(source, entry);
    if (!n) return "quiet";
    if (n.kind !== "start") return n;
    return checkCall(n, new Map([["land", { path: "/users/ada/bin/land.fab", version: "v7" }]]));
  } catch (e) {
    if (!e.code) throw e;
    return [e.code, location(source, e), source.slice(e.start, e.end), e.message];
  }
}
const lines = [
  "schedule --step (land --ticket 7) as nightly",
  'schedule --step "land --ticket 7" as nightly',
  "schedule --note (land --ticket 7) as nightly",
  "schedule --step (land --ticket 7",
  'schedule --note "land --ticket 7" as nightly',
  "schedule --step (land --ticket nope) as nightly",
  'schedule --step (land --notes "nope 🌿" --ticket nope) as nightly',
  'schedule --step "land --ticket 7',
  'schedule --step"land"',
  'write --notes "https://example.org  as -> //  two spaces"',
  'write --notes "~/bin"',
  "write --notes https://example.org",
  "write --notes a//b",
  '   // a quiet "comment',
  "ci as ci // trailing",
  "write --branch 5min",
  ...["5min", "300sec", "10sec", "5mni"].map(
    (d) => "schedule --fixed " + d + " --step (land --ticket 7) as nightly",
  ),
  "from",
  "from ~/bin use",
  "from . use land, try_once",
  "from . use land,",
  "# use land",
  'write --notes "use land"',
  "from . use land",
  "@t7: done -> @after.check",
  "@nightly pause",
  "pause @nightly",
  '@t7 fix --answer q42 --notes "rename the flag"',
  '# @t7 fix --answer q42 --notes "rename the flag" // keep',
  "@reviewer: changes -> @builder.fix max 2 then -> ? -> @builder.fix then -> stopped!",
  "help --process @land",
  "help --program missing",
  "help --program land as h",
  "deps --program land as d",
  "land --ticket 7 --ticket 8",
  "land --help",
];
for (const source of lines) {
  const runs = ["prompt", "exec", "script"].map((entry) => inspect(source, entry));
  const trees = ["prompt", "exec", "script"].map((entry) => readFab(source, entry));
  if (new Set(trees.map((r) => JSON.stringify(r.nodes))).size !== 1)
    throw Error("Normalized nodes disagree: " + source);
  for (const result of trees)
    if (result.tree.tokens.map((t) => source.slice(t.start, t.end)).join("") !== source)
      throw Error("Lost source: " + source);
  if (new Set(runs.map((r) => JSON.stringify(r))).size !== 1)
    throw Error("Entry disagreement: " + source);
  console.log(source, "\n ", JSON.stringify(runs[0]?.kind ?? runs[0]));
}
console.log("Shared line comparisons", lines.length);
for (const source of ["from . use land", "use @changes", "from ~/bin use land"]) {
  const [n] = pure(source, "script");
  console.log(source, "=>", n.kind, n.room ?? "", n.name?.value ?? n.actor?.value);
}
const [direct, trial, normal] = pure(
  `local_listener as sandbox
watch_request --request 41 with { changes: @sandbox } as trial
watch_request --request 42 as normal`,
  "script",
);
for (const n of [trial, normal]) {
  const call = checkCall(n, new Map());
  // Nested watch borrows only the enclosing call's explicit binding.
  const child = call.bindings.changes ?? "project @changes";
  console.log(direct.alias.value, call.name, "→ watch →", child);
}
for (const mapping of ["", " { request: request }"]) {
  const [edge] = pure("@builder: pushed -> @changes.watch" + mapping, "prompt");
  for (const input of [[], ["request"]]) {
    const unknown = edge.to.map?.find(({ key }) => !input.includes(key.value));
    console.log(
      mapping || "short arrow",
      input,
      unknown ? "unknown-field " + unknown.key.value : "compatible",
    );
  }
}
const [outer] = pure("inputs repair t7.fix", "script");
const [answer] = pure('@outer repair --answer q42 --notes "rename the flag"', "prompt");
const route = outer.items.find((i) => i.key.value === answer.input.value);
console.log(
  answer.input.value,
  "→",
  route.input.value,
  answer.fields.map((f) => [f.key.value, f.value.value]),
);
for (const name of ["ready_for_me", "hands_off", "profile", "finish_review", "prototype"]) {
  const nodes = pure(flow(name), "script");
  console.log(name, nodes.filter((n) => n.kind === "edge").length, "edges");
}
for (const entry of ["prompt", "exec", "script"]) {
  const [start] = pure("land --ticket 7 --builder @forge --reviewer @scout as t7", entry);
  for (const [owner, text] of [
    ["Ada", waiting],
    ["Ada", broken],
    ["Noor", waiting],
    ["Ada", broken],
    ["Ada", automatic],
  ]) {
    const [choice] = pure("from ~/bin use land", "script");
    if (choice.name.value !== start.program.value) throw Error("No explicit choice");
    const file =
      choice.room.replace("~", "/users/" + owner.toLowerCase()) + "/" + choice.name.value + ".fab";
    const { nodes, errors } = readFab(text, "script");
    const first = errors[0];
    const approval = nodes.find((n) => n.event?.value === "approved");
    const changes = nodes.find(
      (n) => n.event?.value === "changes" && n.actor?.value === "@reviewer",
    );
    console.log(
      entry,
      file,
      first
        ? [
            first.code,
            location(text, first),
            text.slice(first.start, first.end),
            "private refusal, no fallback",
          ]
        : [changes.cap.count.value, changes.cap.otherwise.kind, approval.to.kind],
    );
  }
}

// The incomplete editor line and a submitted error consult the same expectation.
function suggest(source, declarations) {
  const error = readFab(source, "prompt").errors[0];
  if (error?.expected?.kind !== "event") return [];
  return declarations.get(error.expected.actor) ?? [];
}
for (const source of ["@t7:", "# @t7:", '@t7 fix --notes "@t7:"']) {
  const first = readFab(source, "prompt").errors[0];
  console.log(
    "Draft",
    source,
    first?.expected,
    "| submit",
    first?.message ?? "no syntax error",
    "| Tab",
    suggest(source, new Map([["@t7", ["done", "stopped"]]])),
    "| other declaration",
    suggest(source, new Map([["@t7", ["found", "missing"]]])),
  );
}

// Prefixes include EOF in an escape, right before a second fallback and between surrogate halves.
let prefixes = 0;
for (const source of [...lines, waiting, automatic, broken]) {
  for (let i = 0; i <= source.length; i++) {
    const prefix = source.slice(0, i);
    const result = readFab(prefix, "script");
    if (result.tree.tokens.map((t) => prefix.slice(t.start, t.end)).join("") !== prefix)
      throw Error("Lost text");
    if (
      result.errors.some(
        (e) => !Number.isInteger(e.start) || e.start < 0 || e.end < e.start || e.end > i,
      )
    )
      throw Error("Outside source");
    prefixes++;
  }
}
console.log(prefixes, "prefixes reconstructed and diagnostic ranges within the source");
