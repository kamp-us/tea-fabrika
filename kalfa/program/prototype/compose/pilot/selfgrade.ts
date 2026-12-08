// PROTOTYPE, throwaway, never merged. Checks the grader before any model is graded with it:
//   1. the 13 reference lines of flow-tryout3.md grade right against themselves, with the unrouted answer a warning and an error;
//   2. the grader ignores what it should: step names, statement order, route order, send order, a plain `-> stopped`;
//   3. it still refuses what it should: a wrong count, a wrong cap, yes and no swapped;
//   4. the pilot's own reference lines grade right in both conditions (pilot.ts has the tasks).
//   node pilot/selfgrade.ts
import { check } from "./check.ts";
import { grade, options, worldFor, type Armed } from "./grade.ts";
import * as M from "./mutate.ts";
import { TASKS, T17, type Task } from "./refs.ts";
import { CONDITIONS, PILOT_TASKS } from "./pilot.ts";
import { shape } from "./shape.ts";
import { world } from "./world.ts";

let bad = 0;
const fail = (msg: string) => { bad++; console.log("FAIL", msg); };

// 1. the 13 lines of tryout 3
const tryout3 = [...TASKS, T17].filter((t) => t.expect === "line");
for (const unrouted of ["warning", "error"] as const) {
  const arm: Armed = { unrouted, keySign: "bare" };
  const right = tryout3.filter((t) => grade(t, t.refs[0]!, arm).verdict === "right");
  console.log(`tryout 3, unrouted ${unrouted}: ${right.length} of ${tryout3.length} reference lines grade right`);
  if (right.length !== 13) fail(`expected 13, got ${right.length}: missing ${tryout3.filter((t) => !right.includes(t)).map((t) => t.id).join(",")}`);
}

// 2. names, order and a plain stopped never matter (the 13 lines, bare key sign)
const arm: Armed = { unrouted: "warning", keySign: "bare" };
const flowOf = (t: Task, line: string) => check(line, worldFor(arm), options(arm, t.script === true));
const variants: Record<string, (l: string) => string> = {
  "rename every step": (l) => M.rename(l, "q9"),
  "rename, same length": (l) => M.rename(l, "x"),
  "reverse routes": M.reverseRoutesOnly,
  "reverse sends": M.reverseSendsOnly,
  "reverse gate members": M.reverseGateOf,
  "reverse join arms": M.reverseJoinLhs,
  "reorder statements after the first": M.reorderTail,
  "comments": M.withComments,
  "drop a plain stopped": M.dropPlainStopped,
  "rename and reorder": (l) => M.reorderTail(M.rename(l, "w")),
};
for (const [name, f] of Object.entries(variants)) {
  let same = 0, n = 0;
  for (const t of tryout3) {
    const base = flowOf(t, t.refs[0]!);
    const v = flowOf(t, f(t.refs[0]!));
    if (v.diagnostics.some((d) => d.severity === "error")) { fail(`${name}: ${t.id} no longer checks: ${v.diagnostics.filter((d) => d.severity === "error").map((d) => d.code).join(",")}`); continue; }
    n++;
    if (shape(base.flow!) === shape(v.flow!)) same++;
    else if (!["drop a plain stopped"].includes(name) || true) fail(`${name}: ${t.id} grades differently`);
  }
  console.log(`  ${name}: ${same} of ${n} same`);
}

// the awkward twins: same program and args, different wiring; then the same graph with the names swapped
const La = "build --ticket 12 as b { pushed -> r1.check { commit: head } & r2.check { commit: head }, stuck -> stopped } ; review --by @kit as r1 { changes -> b.fix { head: commit, notes: comments[].text } } ; review --by @kit as r2 { approved -> m.go { head: commit } } ; merge as m { merged -> done }";
const Lb = "build --ticket 12 as b { pushed -> r2.check { commit: head } & r1.check { commit: head }, stuck -> stopped } ; review --by @kit as r1 { approved -> m.go { head: commit } } ; review --by @kit as r2 { changes -> b.fix { head: commit, notes: comments[].text } } ; merge as m { merged -> done }";
const Lc = "build --ticket 12 as b { pushed -> r1.check { commit: head } & r2.check { commit: head }, stuck -> stopped } ; review --by @kit as r1 { changes -> b.fix { head: commit, notes: comments[].text }, approved -> m.go { head: commit } } ; review --by @kit as r2 { changes -> b.fix { head: commit, notes: comments[].text }, approved -> m.go { head: commit } } ; merge as m { merged -> done }";
const dummy = TASKS[0]!;
const fa = flowOf(dummy, La), fb = flowOf(dummy, Lb), fc = flowOf(dummy, Lc);
const errsOf = (c: ReturnType<typeof flowOf>) => c.diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
console.log("  twins La vs Lb (same graph, names swapped): same =", fa.flow && fb.flow ? shape(fa.flow) === shape(fb.flow) : `no flow (${errsOf(fa)} | ${errsOf(fb)})`);
if (!(fa.flow && fb.flow && shape(fa.flow) === shape(fb.flow))) fail("twins La and Lb should be the same flow");
if (fa.flow && fc.flow && shape(fa.flow) === shape(fc.flow)) fail("La and Lc are different flows");

// 3. what must stay different
const g = (id: string, line: string) => grade(tryout3.find((t) => t.id === id)!, line, arm).verdict;
const expectNot = (label: string, v: string) => { console.log(`  ${label}: ${v}`); if (v === "right") fail(`${label} graded right`); };
expectNot("3 of 3 for 2 of 3", g("T13", tryout3.find((t) => t.id === "T13")!.refs[0]!.replace("2 of (", "3 of (")));
expectNot("cap 3 for cap 2", g("T9", tryout3.find((t) => t.id === "T9")!.refs[0]!.replace("max 2", "max 3")));
expectNot("yes and no swapped", g("T4", tryout3.find((t) => t.id === "T4")!.refs[0]!.replace("yes -> m.go", "TMP -> m.go").replace("no -> stopped", "yes -> stopped").replace("TMP -> m.go", "no -> m.go")));
expectNot("a different reviewer", g("T9", tryout3.find((t) => t.id === "T9")!.refs[0]!.replace("--by @kit", "--by @scout")));

// 4. the pilot's own reference lines, in both conditions
for (const c of CONDITIONS) {
  const lines = PILOT_TASKS.filter((t) => t.expect === "line");
  const right = lines.filter((t) => t.refs.every((r) => grade(t, r, c.armed).verdict === "right"));
  console.log(`pilot, condition ${c.name}: ${right.length} of ${lines.length} line tasks have all reference lines graded right`);
  for (const t of lines) if (!right.includes(t)) { fail(`${c.name} ${t.id}`); for (const r of t.refs) console.log(grade(t, r, c.armed).shown.join("\n")); }
}
// 4b. the same variants on the pilot's lines, in both conditions (dropping a plain `-> stopped` is right only where an unrouted answer is a warning)
for (const c of CONDITIONS) {
  let n = 0, right = 0;
  for (const [name, f] of Object.entries(variants)) {
    if (name === "drop a plain stopped" && c.name === "error") continue;
    for (const t of PILOT_TASKS.filter((x) => x.expect === "line")) {
      n++;
      const g = grade(t, f(t.refs[0]!), c.armed);
      if (g.verdict === "right") right++;
      else fail(`pilot ${c.name} ${t.id} under "${name}": ${g.verdict} ${g.errors.join(",")}`);
    }
  }
  console.log(`pilot, condition ${c.name}: ${right} of ${n} renamed or reordered reference lines grade right`);
}

// 5. the sheet and the cards say what the checker believes
for (const c of CONDITIONS) {
  const n = c.sheet.split("\n").length;
  console.log(`sheet, condition ${c.name}: ${n} lines`);
  if (n >= 45) fail(`sheet has ${n} lines, must be under 45`);
  if (c.sheet.includes("{SEVERITY}")) fail("sheet still has its placeholder");
}
const [w, e] = CONDITIONS.map((c) => c.sheet);
const diffLines = w!.split("\n").map((l, i) => [l, e!.split("\n")[i]] as const).filter(([a, b]) => a !== b);
console.log(`sheets differ in ${diffLines.length} line(s); cards, tasks and instructions are the same text: ${CONDITIONS[0]!.cards === CONDITIONS[1]!.cards && CONDITIONS[0]!.instructions === CONDITIONS[1]!.instructions}`);
if (diffLines.length !== 1) fail("the sheets must differ in exactly one line");
// cards against the declarations in the world: same program names, input names and answer names
const cardsText = CONDITIONS[0]!.cards;
const cardBlocks = cardsText.split("\n\n").filter((b) => /^\w+ \(friend/.test(b));
console.log(`cards: ${cardBlocks.length} programs by ${new Set(cardBlocks.map((b) => /friend (\w)/.exec(b)![1])).size} authors`);
const reserved = new Set(["error", "timeout", "limit"]);
for (const b of cardBlocks) {
  const name = b.split(" ")[0]!;
  const prog = world.get(name);
  if (!prog) { fail(`card ${name} has no program in the world`); continue; }
  const section = (label: string) => { const m = new RegExp(`${label}:\\s+([\\s\\S]*?)(?=\\n  \\w+:|$)`).exec(b); return m ? m[1]!.split("\n").map((l) => /^\s*(\w+) \{/.exec(l)?.[1]).filter((x): x is string => x !== undefined) : []; };
  const inputs = section("inputs").sort().join(","), answers = section("answers").sort().join(",");
  const realInputs = Object.keys(prog.inputs).sort().join(","), realAnswers = Object.keys(prog.answers).filter((a) => !reserved.has(a)).sort().join(",");
  if (inputs !== realInputs) fail(`card ${name} inputs ${inputs} vs ${realInputs}`);
  if (answers !== realAnswers) fail(`card ${name} answers ${answers} vs ${realAnswers}`);
}
if (cardBlocks.length < 4 || cardBlocks.length > 6) fail("4 to 6 programs");
// each sheet example, written out as a whole line, checks with no error in both conditions
const examples: Record<string, string> = {
  "steps": "review --by @kit as r { approved -> m.go { head: commit }, changes -> stopped } ; merge as m { merged -> done }",
  "count gate": "build --ticket 7 as b { pushed -> r1.check { commit: head } & r2.check { commit: head } & r3.check { commit: head }, stuck -> stopped } ; review --by @kit as r1 ; review --by @scout as r2 ; review --by @lead as r3 ; 2 of (r1, r2, r3).approved as q { met -> m.go { head: commit }, unmet -> stopped } ; merge as m { merged -> done }",
  "family": "build --ticket 7 as b { pushed -> r[owners].check { commit: head }, stuck -> stopped } ; review --by $owner as r[owner] ; all of (r[*]).approved as q { met -> m.go { head: commit }, unmet -> stopped, empty -> stopped, limit -> stopped } ; merge as m { merged -> done }",
  "race": "build --ticket 7 as b { pushed -> r1.check { commit: head } & r2.check { commit: head }, stuck -> stopped } ; review --by @kit as r1 ; review --by @scout as r2 ; first of (r1, r2) as w stop open { approved -> m.go { head: commit }, changes -> stopped } ; merge as m { merged -> done }",
  "join": "build --ticket 7 as b { pushed -> r1.check { commit: head } & c.run { sha: head }, stuck -> stopped } ; review --by @kit as r1 { changes -> stopped } ; ci as c { red -> stopped } ; merge as m { merged -> done } ; { r1.approved & c.green -> m.go { head: c.sha } }",
  "cap": "build --ticket 7 as b { pushed -> c.run { sha: head }, stuck -> stopped } ; ci as c { green -> done, red max 3 -> b.fix { head: sha, notes: [log] }, limit -> stopped }",
};
for (const c of CONDITIONS) for (const [name, line] of Object.entries(examples)) {
  const r = check(line, worldFor(c.armed), options(c.armed));
  const errs = r.diagnostics.filter((d) => d.severity === "error");
  if (errs.length) fail(`sheet example "${name}" has errors in ${c.name}: ${errs.map((d) => d.code + " " + d.message).join(" | ")}`);
}
console.log("sheet examples (steps, count gate, family, race, join, cap) check with no error in both conditions");
console.log(bad === 0 ? "OK: the grader passes its own checks" : `${bad} FAILED`);
process.exitCode = bad === 0 ? 0 : 1;
