import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import peggy from "peggy";

const grammar = readFileSync(new URL("fabsh.peggy", import.meta.url), "utf8");
const options = { allowedStartRules: ["Line", "Step", "Script"] };
const parser = peggy.generate(grammar, options);
const generated = peggy.generate(grammar, { ...options, output: "source", format: "es" });
const generatedParser = await import(
  `data:text/javascript;base64,${Buffer.from(generated).toString("base64")}`
);
const parse = (text, startRule = "Line") =>
  parser.parse(text, { startRule, grammarSource: "demo.fab" });

function throwsAt(source, offset, startRule = "Line") {
  let caught;
  try {
    parse(source, startRule);
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof parser.SyntaxError);
  assert.equal(caught.location.start.offset, offset);
  console.log(`${offset}: ${caught.message}`);
  console.log(caught.format([{ source: "demo.fab", text: source }]));
  return caught;
}

const schedule = 'schedule --step "land --ticket 7" as nightly';
const call = parse(schedule);
assert.deepEqual(generatedParser.parse(schedule, { startRule: "Line" }), call);
assert.deepEqual(parse(schedule + "\n", "Script"), [call]);
assert.deepEqual(parse(schedule, "Step"), call);
assert.equal(call.arguments.length, 1);
assert.equal(call.actor.raw, "nightly");
const step = call.arguments[0].value;
assert.equal(step.kind, "quoted");
const child = parse(step.value, "Step");
const number = child.arguments[0].value;
const ticketSpan = [step.origins[number.span[0]][0], step.origins[number.span[1] - 1][1]];
assert.equal(schedule.slice(...ticketSpan), "7");
console.log("quoted schedule and three start rules agree; inner original UTF-16 span", ticketSpan);
assert.equal(parse('write --notes "land --ticket 7"').arguments[0].value.value, step.value);

const words = 'write --notes "https://example.org  as -> //  two spaces" as out';
assert.equal(parse(words).arguments[0].value.value, "https://example.org  as -> //  two spaces");
assert.equal(parse("// quiet").kind, "comment");
assert.equal(parse('# @t7 fix --answer q42 --notes "rename the flag"').kind, "post");
throwsAt(words + " // quiet", words.length + 1);
for (const entry of options.allowedStartRules) {
  for (const source of ["use", "from", "use land", "use land, try_once", "from . use @changes"]) {
    assert.throws(() => parse(source, entry), parser.SyntaxError);
    assert.throws(
      () => generatedParser.parse(source, { startRule: entry }),
      generatedParser.SyntaxError,
    );
  }
  if (entry !== "Script") assert.throws(() => parse("use @changes", entry), parser.SyntaxError);
}
assert.equal(parse("useful").program.raw, "useful");
assert.deepEqual(
  parse("from . use land, try_once").names.map((n) => n.raw),
  ["land", "try_once"],
);
assert.equal(parse("from . use land").room.raw, ".");
assert.equal(parse("from ~/bin use land").room.raw, "~/bin");
assert.equal(parse("use @changes", "Script")[0].kind, "requirement");
assert.equal(
  parse("write --notes https://example.org").arguments[0].value.raw,
  "https://example.org",
);
assert.equal(parse("write --notes a//b").arguments[0].value.raw, "a//b");
console.log("unquoted URL and a//b are values, not comments");
console.log("use and from cannot fall through to a generic call");
const eventDraft = throwsAt("@t7:", 4);
const importDraft = throwsAt("from . use land, ", 17);
assert.equal(importDraft.message, eventDraft.message);
assert.equal(parse("from . use la").names[0].raw, "la");
console.log(
  "An event and another import give the same default expectation. A partial name can be valid.",
);

const [trial, normal] = parse(
  "watch_request --request 41 with { changes: @sandbox } as trial\n\nwatch_request --request 42 as normal\n",
  "Script",
);
assert.equal(trial.bindings[0].actor.raw, "sandbox");
assert.equal(normal.bindings, null);
console.log("only the first call has the binding; whole-line comments and posts distinct");

const edge = "@reviewer: changes -> @builder.fix { notes: why } max 2\n  then -> ? -> @builder.fix";
const parsed = parse(edge);
assert.equal(parsed.cap.fallback.kind, "question");
assert.equal(parsed.mappings[0].source.raw, "why");
console.log("multiline cap, mapping and question accepted");
throwsAt(edge + " then -> stopped!", edge.length + 1);
throwsAt('schedule --step "land --ticket 7', 'schedule --step "land --ticket 7'.length);
throwsAt('schedule --step"land"', "schedule --step".length);

const outer = String.raw`schedule --step "land --notes \"two 😀 words\" --ticket 7 then" as nightly`;
const inner = parse(outer).arguments[0].value;
const error = throwsAt(inner.value, inner.value.indexOf("then"), "Step");
const original = inner.origins[error.location.start.offset];
assert.equal(original[0], outer.indexOf("then"));
assert.equal(outer.slice(...original), "t");
console.log("inner failure after escapes and emoji at original UTF-16 span", original);
console.log("generated ES parser bytes", Buffer.byteLength(generated));
console.log("all assertions held");
