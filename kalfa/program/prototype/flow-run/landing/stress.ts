import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";

import { compile, type Compiled } from "../compile.ts";
import { programs, landArgs } from "./programs.ts";

const read = (name: string) => readFileSync(new URL(name + ".fab", import.meta.url), "utf8");
const original = read("land");
const first = read("ask_first");
const guide = readFileSync(
  new URL("../../../../../.kalfa/guidelines/programs/fabsh.md", import.meta.url),
  "utf8",
);
for (const name of ["land", "check_after_land"]) {
  const fence = [...guide.matchAll(/^```text\n([\s\S]*?)^```$/gm)].find((match) =>
    match[1]?.startsWith("// " + name + ".fab"),
  );
  assert.equal(read(name), fence?.[1], name + " fixture differs from the guide");
  console.log("MATCHES GUIDE", name + ".fab");
}

assert.equal(first, original.replace("-> @builder.fix max 2 then -> ?", "-> ? -> @builder.fix"));
const registry = {
  build: programs.build!,
  ci: programs.ci!,
  review: programs.review!,
  deliver: programs.deliver!,
  journal: programs.journal!,
};
let accepted = 0;
let refused = 0;
const paths = (result: Compiled) =>
  result.questions
    .flatMap((question) =>
      question.routes.map((route) =>
        [route.name, ...route.hops.map((hop) => hop.to + "." + hop.input)].join(" -> "),
      ),
    )
    .sort();

function accept(label: string, result: Compiled, expected: ReadonlyArray<string>) {
  assert.deepEqual(result.diagnostics, [], label);
  assert.deepEqual(paths(result), [...expected].sort(), label);
  const loaded = JSON.parse(JSON.stringify(result)) as Compiled;
  assert.deepEqual(paths(loaded), paths(result));
  assert.equal(loaded.visible.invalid, false);
  accepted++;
  console.log("ACCEPT", label, paths(result).join(" | "));
  return loaded;
}
function refuse(label: string, result: Compiled, code: string, detail: RegExp) {
  assert(
    result.diagnostics.some((one) => one.code === code && detail.test(one.message)),
    label + ": " + JSON.stringify(result.diagnostics),
  );
  assert.equal(result.visible.invalid, true);
  refused++;
  console.log(
    "REFUSE",
    label,
    result.diagnostics.map((one) => one.code + ": " + one.message).join("; "),
  );
}
const land = (source: string) => compile("land", source, registry, landArgs);
const route = ["fix -> builder.fix"];
const before = accept("guide unchanged", land(original), route);
const after = accept("one-line direct question", land(first), route);
const changed = (result: Compiled) =>
  result.data.edges.find((one) => one.from === "reviewer" && one.event === "changes")!;
assert.equal(before.data.edges.length, after.data.edges.length);
assert.deepEqual(
  before.data.edges.filter((edge) => edge !== changed(before)),
  after.data.edges.filter((edge) => edge !== changed(after)),
);
assert.equal(changed(before).cap?.max, 2);
assert.equal(changed(after).cap, null);
assert.deepEqual(changed(after).target, { _tag: "hole", to: "builder", input: "fix" });
assert.deepEqual(after.questions[0]!.fields, { notes: { kind: "text" } });
const baseline = JSON.parse(
  JSON.stringify(land(first.replace("? -> @builder.fix", "? @builder.fix"))),
) as Compiled;
assert.deepEqual(baseline.diagnostics, []);
const { text: oldSpelling, ...oldEdge } = changed(baseline);
const { text: newSpelling, ...newEdge } = changed(after);
assert.notEqual(oldSpelling, newSpelling);
assert.deepEqual(oldEdge, newEdge);
assert.deepEqual(
  baseline.questions.map(({ site: _site, ...question }) => question),
  after.questions.map(({ site: _site, ...question }) => question),
);
console.log(
  "SAME DATA",
  "prior syntax ? @builder.fix and proposed ? -> @builder.fix (except written text)",
);
const explicit = accept("explicit fallback", land(read("explicit_after")), route);
const twice = accept("ask twice, then keep asking", land(read("ask_twice")), [...route, ...route]);
const stop = accept("ask twice, then stop", land(read("ask_stop")), route);
const hole = { _tag: "hole", to: "builder", input: "fix" };
assert.deepEqual(changed(explicit).target, changed(before).target);
assert.deepEqual(changed(explicit).cap, changed(before).cap);
assert.deepEqual(changed(twice).target, hole);
assert.deepEqual(changed(twice).cap, { max: 2, per: null, exhausted: hole });
assert.deepEqual(changed(stop).cap, {
  max: 2,
  per: null,
  exhausted: { _tag: "end", ending: "stopped" },
});
assert.deepEqual(
  twice.questions.map((q) => q.id),
  [changed(twice).id, changed(twice).id + ":then"],
);
assert.deepEqual(
  explicit.questions.map((q) => q.id),
  [changed(explicit).id + ":then"],
);
assert.deepEqual(
  stop.questions.map((q) => q.id),
  [changed(stop).id],
);
assert.deepEqual(
  twice.questions.map((q) => q.routes.map((r) => r.name)),
  [["fix"], ["fix"]],
);
for (const result of [explicit, twice, stop]) {
  const edge = changed(result);
  console.log(
    "EDGE",
    edge.text,
    JSON.stringify({
      target: edge.target,
      cap: edge.cap,
      questionIds: result.questions.map((q) => q.id),
    }),
  );
}
for (const name of ["explicit_after", "ask_twice", "ask_stop"]) {
  refuse(
    name + " missing input",
    land(read(name).replace("inputs fix builder.fix", "")),
    "question-without-answer",
    /builder.fix/,
  );
}
accept(
  "compact and spaced arrows",
  land(first.replace("-> ? -> @builder.fix", "->?->@builder.fix")),
  route,
);
accept(
  "question before cap and comment before then",
  land(
    read("ask_twice").replace("max 2 then -> ?", "max 2 // wait for next review\n    then  ->  ?"),
  ),
  [...route, ...route],
);
const reset = accept(
  "question cap refilled by real review change",
  land(read("ask_twice").replace("max 2 then -> ?", "max 2 per @reviewer: changes\n    then -> ?")),
  [...route, ...route],
);
assert.deepEqual(changed(reset).cap?.per, { step: "reviewer", event: "changes" });
const questionOnCiFailure = original.replace(
  "@builder.fix { notes: why } max 3 per @reviewer: changes",
  "? -> @builder.fix max 3 per @reviewer: changes",
);
const ciQuestion = accept(
  "CI failure carries why, human supplies notes",
  land(questionOnCiFailure),
  [...route, ...route],
);
const ciEdge = ciQuestion.data.edges.find((e) => e.from === "ci" && e.event === "failed")!;
assert.deepEqual(ciEdge.target, hole);
assert.deepEqual(ciEdge.cap, {
  max: 3,
  per: { step: "reviewer", event: "changes" },
  exhausted: { _tag: "end", ending: "stopped" },
});
assert.deepEqual(ciQuestion.questions.find((q) => q.id === ciEdge.id)?.fields, {
  notes: { kind: "text" },
});
refuse(
  "CI automatic send cannot use why as notes without mapping",
  land(questionOnCiFailure.replace("? -> @builder.fix max 3", "@builder.fix max 3")),
  "edge-does-not-fit",
  /notes.*why|needs notes/,
);
const ciMapped = accept("CI automatic send uses explicit notes: why", land(original), route);
assert.deepEqual(ciMapped.data.edges.find((e) => e.id === ciEdge.id)?.target, {
  _tag: "send",
  to: "builder",
  input: "fix",
  take: { notes: "why" },
});

for (const [label, malformed] of [
  ["cap before destination", "-> max 2 -> ?"],
  ["arrow before max", "-> @builder.fix -> max 2 -> ?"],
  ["question arrow without destination", "-> ? ->"],
  ["arrow after destination", "-> ? -> @builder.fix -> @ci.check"],
  ["malformed then", "-> ? -> @builder.fix max 2 then ?"],
  ["repeated arrow", "-> ? -> -> @builder.fix"],
  ["bad fallback repeated arrow", "-> ? -> @builder.fix max 2 then -> -> ?"],
  ["then without max", "-> ? -> @builder.fix then -> ?"],
  ["bare question before cap", "-> ? max 2 then -> ?"],
  ["bare fallback after ending", "-> stopped! max 2 then -> ?"],
] as const) {
  refuse(label, land(first.replace("-> ? -> @builder.fix", malformed)), "parse-error", /./);
}

accept("rename action", land(read("repair")), ["repair -> builder.fix"]);
accept(
  "rename field",
  land(first.replace("inputs fix builder.fix", "inputs fix builder.fix { notes: instructions }")),
  route,
);
accept(
  "two aliases of exact input",
  land(
    first.replace("inputs fix builder.fix", "inputs fix builder.fix\ninputs repair builder.fix"),
  ),
  ["fix -> builder.fix", "repair -> builder.fix"],
);
refuse("no public input", land(read("missing_input")), "question-without-answer", /builder.fix/);
refuse(
  "same-shaped journal instead of builder",
  land(read("wrong_route")),
  "question-without-answer",
  /builder.fix/,
);
refuse(
  "bad field",
  land(first.replace("inputs fix builder.fix", "inputs fix builder.fix { note: instructions }")),
  "unknown-field",
  /note/,
);
refuse(
  "unknown target step",
  land(first.replace("? -> @builder.fix", "? -> @missing.fix")),
  "unknown-step",
  /missing/,
);
refuse(
  "unknown target input",
  land(first.replace("? -> @builder.fix", "? -> @builder.repair")),
  "unknown-input",
  /repair/,
);
refuse(
  "trailing target garbage",
  land(first.replace("? -> @builder.fix", "? -> @builder.fix extra")),
  "parse-error",
  /extra|target|expected/i,
);

accept("CRLF", land(first.replaceAll("\n", "\r\n")), route);
accept("tabs in declarations and arrows", land(first.replaceAll("    ", "\t")), route);
accept(
  "capped then on indented continuation",
  land(original.replace("max 2 then -> ?", "max 2\n    then -> ?")),
  route,
);
accept(
  "explicit capped question",
  land(original.replace("then -> ?", "then -> ? -> @builder.fix")),
  route,
);
accept(
  "explicit capped question on indented continuation",
  land(original.replace("max 2 then -> ?", "max 2\n    then -> ? -> @builder.fix")),
  route,
);
accept(
  "comment tail",
  land(first.replace("? -> @builder.fix", "? -> @builder.fix // @nope.stop")),
  route,
);
for (const [label, text, pattern] of [
  [
    "trailing input garbage",
    first.replace("inputs fix builder.fix", "inputs fix builder.fix rubbish"),
    /rubbish/,
  ],
  [
    "double then",
    original.replace("then -> ?", "then -> ? -> @builder.fix then -> stopped!"),
    /one then/,
  ],
  ["direct missing @", first.replace("? -> @builder.fix", "? -> builder.fix"), /builder.fix/],
  ["direct bare question", first.replace("? -> @builder.fix", "?"), /question|ambiguous|target/],
  ["private nested target", first.replace("? -> @builder.fix", "? -> @t7/builder.fix"), /t7/],
  ["missing addressed name", first.replace(" as builder", ""), /unnamed|name/],
  [
    "duplicate field mapping",
    first.replace("inputs fix builder.fix", "inputs fix builder.fix { notes: one, notes: two }"),
    /notes/,
  ],
  [
    "direct question with field mapping",
    first.replace("? -> @builder.fix", "? -> @builder.fix { notes: why }"),
    /notes/,
  ],
  [
    "direct question with cap",
    first.replace("? -> @builder.fix", "? -> @builder.fix max 2"),
    /cap/,
  ],
] as const)
  refuse(label, land(text), "parse-error", pattern);
refuse(
  "inherited input name",
  land(first.replace("? -> @builder.fix", "? -> @builder.toString")),
  "unknown-input",
  /toString/,
);
refuse(
  "inherited private program",
  land(first.replace("use build,", "use toString,")),
  "unknown-import",
  /toString/,
);
refuse(
  "absent build import",
  land(first.replace("use build, ", "use ")),
  "unknown-program",
  /build/,
);
refuse(
  "wrong import folder",
  land(first.replace("/packs/fabrika", "/packs/desk")),
  "unknown-import",
  /build/,
);
refuse(
  "duplicate public alias",
  land(first.replace("inputs fix builder.fix", "inputs fix builder.fix\ninputs fix builder.fix")),
  "input-taken",
  /fix/,
);
refuse(
  "duplicate step alias",
  land(first.replace("review --by $reviewer as reviewer", "review --by $reviewer as builder")),
  "name-taken",
  /builder/,
);
refuse(
  "reserved public alias",
  land(first.replace("inputs fix builder.fix", "inputs stop builder.fix")),
  "reserved-input",
  /stop/,
);
refuse(
  "capped success missing output",
  land(
    first.replace(
      "@builder: stuck     -> @builder.fix { notes: why } max 1\n                       then -> stopped!",
      "@builder: stuck     -> @builder.fix { notes: why } max 1 then -> done!",
    ),
  ),
  "missing-output",
  /head/,
);
refuse(
  "withdrawn success missing output",
  land(first.replace("withdrawn  -> stopped!", "withdrawn  -> done!")),
  "missing-output",
  /head/,
);
const wrongType = {
  ...registry,
  deliver: {
    ...registry.deliver,
    events: { ...registry.deliver.events, landed: { head: { kind: "text" } } },
  },
};
refuse(
  "capped success has wrong output type",
  compile(
    "land",
    first.replace(
      "@reviewer: approved -> @merger.ready",
      "@reviewer: approved -> @merger.ready max 1 then -> done!",
    ),
    wrongType,
    landArgs,
  ),
  "output-does-not-fit",
  /head/,
);
const journal =
  "from /packs/desk use journal\ninputs write log.write\njournal --ticket $ticket as log\n@log: failed -> stopped!\n";
const withJournal = accept("second same-shaped public input", land(first + "\n" + journal), route);
assert.deepEqual(withJournal.visible.inputs.fix, withJournal.visible.inputs.write);
accept(
  "explicitly ask journal",
  land((first + "\n" + journal).replace("? -> @builder.fix", "? -> @log.write")),
  ["write -> log.write"],
);
// Counterexample: the step and argument shape agree, but the actions have different effects.
const alternateBuilder = {
  ...registry,
  build: {
    ...registry.build,
    inputs: { ...registry.build.inputs, memo: registry.build.inputs.fix! },
  },
};
const landWithMemo = (source: string) => compile("land", source, alternateBuilder, landArgs);
const differentBranches = read("ask_twice").replace(
  "max 2 then -> ?",
  "max 2 then -> ? -> @builder.memo",
);
refuse(
  "fallback alone missing public answer",
  landWithMemo(differentBranches),
  "question-without-answer",
  /builder.memo/,
);
refuse(
  "primary alone missing public answer",
  landWithMemo(differentBranches.replace("inputs fix builder.fix", "inputs note builder.memo")),
  "question-without-answer",
  /builder.fix/,
);
const dual = accept(
  "separate public answers for primary and fallback",
  landWithMemo(
    differentBranches.replace(
      "inputs fix builder.fix",
      "inputs fix builder.fix\ninputs note builder.memo",
    ),
  ),
  ["fix -> builder.fix", "note -> builder.memo"],
);
assert.deepEqual(
  dual.questions.map((q) => q.target.input),
  ["fix", "memo"],
);
const nested =
  "from . use land\ninputs repair child.fix { notes: instructions }\ninputs memo child.note { notes: message }\nland --ticket 7 --builder @forge --reviewer @scout as child\n@child: done -> done!\n@child: stopped -> stopped!\n";
const nestedDual = accept(
  "nested primary and fallback renamed independently",
  compile("parent", nested, { ...registry, land: dual.visible }),
  ["repair -> child.fix -> builder.fix", "memo -> child.note -> builder.memo"],
);
assert.deepEqual(
  nestedDual.questions.map((q) => q.id),
  dual.questions.map((q) => "child/" + q.id),
);
assert.deepEqual(
  nestedDual.questions.map((q) => Object.keys(q.routes[0]!.fields)),
  [["instructions"], ["message"]],
);
refuse(
  "nested fallback route missing",
  compile("parent", nested.replace("inputs memo child.note { notes: message }", ""), {
    ...registry,
    land: dual.visible,
  }),
  "question-without-answer",
  /builder.memo/,
);
const aliases = first.replace(
  "inputs fix builder.fix",
  "inputs fix builder.fix\ninputs note builder.memo",
);
const exact = accept("same-step separate inputs", landWithMemo(aliases), route);
assert.deepEqual(exact.visible.inputs.fix, exact.visible.inputs.note);
assert.deepEqual(
  exact.questions[0]!.routes.map((one) => one.name),
  ["fix"],
);
for (const [label, source] of [
  ["direct", first],
  ["capped", original],
] as const) {
  refuse(
    label + " public fix routed to same-step memo",
    landWithMemo(source.replace("inputs fix builder.fix", "inputs fix builder.memo")),
    "question-without-answer",
    /builder.fix/,
  );
}
const twoQuestions = accept(
  "two explicit questions on one event",
  landWithMemo(aliases + "\n@reviewer: changes -> ? -> @builder.memo\n"),
  ["fix -> builder.fix", "note -> builder.memo"],
);
const questionEdges = twoQuestions.data.edges.filter(
  (edge) => edge.from === "reviewer" && edge.event === "changes",
);
assert.equal(questionEdges.length, 2);
assert.notEqual(twoQuestions.questions[0]!.id, twoQuestions.questions[1]!.id);
assert.deepEqual(
  twoQuestions.questions.map((question) => ({
    id: question.id,
    target: question.target,
    names: question.routes.map((one) => one.name),
  })),
  [
    { id: questionEdges[0]!.id, target: { to: "builder", input: "fix" }, names: ["fix"] },
    { id: questionEdges[1]!.id, target: { to: "builder", input: "memo" }, names: ["note"] },
  ],
);
const two =
  "from . use land\ninputs first left.fix\ninputs second right.fix\nland --ticket 7 --builder @forge --reviewer @scout as left\nland --ticket 8 --builder @forge --reviewer @scout as right\n@left: done -> done!\n@left: stopped -> stopped!\n@right: done -> done!\n@right: stopped -> stopped!\n";
const withLand = { ...registry, land: after.visible };
const both = accept("two landing instances", compile("both", two, withLand), [
  "first -> left.fix -> builder.fix",
  "second -> right.fix -> builder.fix",
]);
assert.notEqual(both.questions[0]!.id, both.questions[1]!.id);
refuse(
  "right public input routed to left",
  compile("both", two.replace("second right.fix", "second left.fix"), withLand),
  "question-without-answer",
  /right/,
);
accept(
  "guide caller of original",
  compile("caller", read("check_after_land"), { ...registry, land: before.visible }),
  ["fix -> t7.fix -> builder.fix"],
);
accept("guide caller of immediate", compile("caller", read("check_after_land"), withLand), [
  "fix -> t7.fix -> builder.fix",
]);

refuse(
  "caller missing exposed fix",
  compile("caller", read("check_after_land").replace("inputs fix t7.fix", ""), withLand),
  "question-without-answer",
  /t7|builder.fix/,
);
accept(
  "caller renamed exposed fix",
  compile(
    "caller",
    read("check_after_land").replace("inputs fix t7.fix", "inputs repair t7.fix"),
    withLand,
  ),
  ["repair -> t7.fix -> builder.fix"],
);
const noHead = accept("land without promised head", land(first.replace("outputs head", "")), route);
refuse(
  "caller cannot check missing head",
  compile("caller", read("check_after_land"), { ...registry, land: noHead.visible }),
  "edge-does-not-fit",
  /head/,
);
const depth = 12;
function layerSource(index: number, mutation = "") {
  const previous = index === 1 ? "land" : "layer" + (index - 1);
  const innerFix = index === 1 ? "fix" : "repair";
  const argumentsText = index === 1 ? " --ticket 7 --builder @forge --reviewer @scout" : "";
  const repair =
    mutation === "missing"
      ? ""
      : "inputs repair child." + (mutation === "miswire" ? "write" : innerFix);
  return (
    "from . use " +
    previous +
    "\n" +
    repair +
    "\ninputs write child.write\n" +
    previous +
    argumentsText +
    " as child\n@child: done -> done!\n@child: stopped -> stopped!\n"
  );
}
for (const mutation of ["", "missing", "miswire"]) {
  const failures = mutation ? Array.from({ length: depth }, (_, index) => index + 1) : [0];
  for (const broken of failures) {
    let declarations: Parameters<typeof compile>[2] = { ...registry, land: withJournal.visible };
    const expected = ["builder.fix"];
    for (let index = 1; index <= depth; index++) {
      const name = "layer" + index;
      expected.unshift("child." + (index === 1 ? "fix" : "repair"));
      const result = compile(
        name,
        layerSource(index, index === broken ? mutation : ""),
        declarations,
      );
      assert.equal(
        result.visible.invalid,
        broken > 0 && index >= broken,
        mutation + " at " + broken + " / " + index,
      );
      if (index === depth) {
        if (broken)
          refuse(
            "12 layers " + mutation + " at " + broken,
            result,
            broken === depth ? "question-without-answer" : "invalid-child",
            /child|layer/,
          );
        else accept("12 layers complete", result, [["repair", ...expected].join(" -> ")]);
      }
      declarations = { ...declarations, [name]: result.visible };
    }
  }
}
console.log("TOTAL", accepted, "accepted,", refused, "refused, 0 unexpected");
