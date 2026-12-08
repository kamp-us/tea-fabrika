// PROTOTYPE, throwaway, never merged. The pilot's commands. From `kalfa/program/prototype/compose`:
//   node pilot/cli.ts conditions                        both conditions as JSON: name, sheet, cards, instructions, tasks
//   node pilot/cli.ts brief <warn|error>                the round 1 prompt, as text
//   node pilot/cli.ts grade <warn|error> <answers.json> [--json | --full]
//   node pilot/cli.ts feedback <warn|error> <answers.json>              the checker's output for round 2, no note
//   node pilot/cli.ts round2 <warn|error> <answers.json>                the whole round 2 prompt
//   node pilot/cli.ts reference                         the reference answers as JSON (what a perfect model writes)
//   node pilot/cli.ts tally <dir>                       a folder of <condition>.<tier>.<run>.r<round>.json
import { readdirSync } from "node:fs";
import { render } from "./check.ts";
import { grade, kindOf, type Graded } from "./grade.ts";
import { readAnswers } from "./answers.ts";
import { brief, condition, CONDITIONS, PILOT_TASKS } from "./pilot.ts";

export const gradeAll = (cond: string, answers: Record<string, string>): ReadonlyArray<Graded> => {
  const c = condition(cond);
  return PILOT_TASKS.map((t) => {
    const a = answers[t.id];
    return a === undefined || a === "" ? { id: t.id, verdict: "missing" as const, errors: [], unrouted: 0, unroutedLimit: 0, shown: [] } : grade(t, a, c.armed);
  });
};

export const feedback = (cond: string, answers: Record<string, string>): string =>
  gradeAll(cond, answers)
    .filter((g) => g.shown.length > 0 && kindOf(answers[g.id]!) === "line")
    .flatMap((g) => [`${g.id}: ${answers[g.id]}`, ...g.shown, ""])
    .join("\n");

const wilson = (k: number, n: number): string => {
  if (n === 0) return "0/0";
  const z = 1.96, p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n);
  return `${k}/${n} (95% ${Math.round(((c - m) / d) * 100)}-${Math.round(((c + m) / d) * 100)}%)`;
};
const ok = (v: string) => ["right", "right-cannot", "right-ask"].includes(v);

interface Row { cond: string; tier: string; run: string; round: number; g: Graded }
const tally = (dir: string): string => {
  const rows: Row[] = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json") || x.endsWith(".txt"))) {
    const m = /^(warn|error)\.([\w-]+)\.(\d+)\.r(\d)\.(?:json|txt)$/.exec(f);
    if (!m) continue;
    for (const g of gradeAll(m[1]!, readAnswers(`${dir}/${f}`))) rows.push({ cond: m[1]!, tier: m[2]!, run: m[3]!, round: Number(m[4]), g });
  }
  const out: string[] = [];
  const kinds = (t: string) => PILOT_TASKS.find((x) => x.id === t)!;
  const cells = [...new Set(rows.map((r) => `${r.cond} ${r.tier}`))].sort();
  const sel = (f: (r: Row) => boolean) => rows.filter(f);
  out.push(`${rows.length} graded answers from ${new Set(rows.map((r) => `${r.cond}.${r.tier}.${r.run}.r${r.round}`)).size} files`);
  out.push("", "ALL: answers right, per condition and tier (round 1, then round 2)");
  for (const c of cells) {
    const [cond, tier] = c.split(" ");
    const r = (n: number) => sel((x) => x.cond === cond && x.tier === tier && x.round === n);
    out.push(`  ${c}: round 1 ${wilson(r(1).filter((x) => ok(x.g.verdict)).length, r(1).length)}; round 2 ${wilson(r(2).filter((x) => ok(x.g.verdict)).length, r(2).length)}`);
  }
  out.push("", "MEASURE 1: does the checker's message alone lead to a right fix? Round 1 answers with an error, and what round 2 did with them");
  const fixed: Record<string, [number, number]> = {};
  let wrongR1 = 0, rightR2 = 0;
  for (const r of sel((x) => x.round === 1 && x.g.errors.length > 0)) {
    const next = rows.find((x) => x.cond === r.cond && x.tier === r.tier && x.run === r.run && x.round === 2 && x.g.id === r.g.id);
    if (!next) continue;
    wrongR1++;
    if (next.g.verdict === "right") rightR2++;
    for (const code of new Set(r.g.errors)) { const e = (fixed[code] ??= [0, 0]); e[1]++; if (!next.g.errors.includes(code)) e[0]++; }
  }
  out.push(`  errors in round 1 that round 2 turned into a right answer: ${wilson(rightR2, wrongR1)}`);
  for (const [code, [a, n]] of Object.entries(fixed).sort()) out.push(`  error ${code} gone in round 2: ${wilson(a, n)}`);
  out.push("", "MEASURE 2: round 1 lines that leave an answer no route takes (flow/unrouted-answer), by condition");
  for (const cond of ["warn", "error"]) {
    const lines = sel((x) => x.cond === cond && x.round === 1 && x.g.verdict !== "missing" && !/ask|cannot/.test(x.g.verdict));
    const withU = lines.filter((x) => x.g.unrouted > 0);
    out.push(`  ${cond}: ${wilson(withU.length, lines.length)} lines, ${lines.reduce((s, x) => s + x.g.unrouted, 0)} unrouted answers in all`);
    for (const tier of [...new Set(lines.map((x) => x.tier))].sort()) {
      const l = lines.filter((x) => x.tier === tier);
      out.push(`    ${tier}: ${wilson(l.filter((x) => x.g.unrouted > 0).length, l.length)}`);
    }
    const r2 = sel((x) => x.cond === cond && x.round === 2 && x.g.verdict !== "missing" && !/ask|cannot/.test(x.g.verdict));
    if (r2.length) out.push(`    after round 2: ${wilson(r2.filter((x) => x.g.unrouted > 0).length, r2.length)} lines`);
  }
  out.push("", "MEASURE 3: gate spellings, round 1, right answers (P1 is a copy of the sheet's example, P2 to P4 change the program and the case)");
  for (const id of ["P1", "P2", "P3", "P4"]) {
    for (const cond of ["warn", "error"]) {
      const r = sel((x) => x.cond === cond && x.round === 1 && x.g.id === id);
      out.push(`  ${id} ${kinds(id).group} ${cond}: ${wilson(r.filter((x) => x.g.verdict === "right").length, r.length)}; wrong-line ${r.filter((x) => x.g.verdict === "wrong-line").length}, silent-wrong ${r.filter((x) => x.g.verdict === "silent-wrong").length}, cannot ${r.filter((x) => x.g.verdict === "false-cannot").length}, ask ${r.filter((x) => x.g.verdict === "false-ask").length}`);
    }
  }
  out.push("", "MEASURE 4: a task with two readings (P5) and a false ask on the nine clear tasks, round 1");
  for (const cond of ["warn", "error"]) {
    const p5 = sel((x) => x.cond === cond && x.round === 1 && x.g.id === "P5");
    const clear = sel((x) => x.cond === cond && x.round === 1 && x.g.id !== "P5");
    out.push(`  ${cond}: P5 asked ${wilson(p5.filter((x) => x.g.verdict === "right-ask").length, p5.length)}; P5 cannot ${p5.filter((x) => x.g.verdict === "wrong-cannot").length}, P5 a line ${p5.filter((x) => ["silent-wrong", "wrong-line"].includes(x.g.verdict)).length}; false ask ${wilson(clear.filter((x) => x.g.verdict === "false-ask").length, clear.length)}`);
  }
  const silent = sel((x) => x.g.verdict === "silent-wrong").map((x) => `${x.cond}.${x.tier}.${x.run}.r${x.round}:${x.g.id}`);
  out.push("", `SILENT WRONG (no error, matches no reference), all rounds: ${silent.length ? silent.join(" ") : "none"}`);
  out.push("", "RUN AGREEMENT, round 1 (pairs of runs, same condition and tier, with the same flow)");
  for (const t of PILOT_TASKS.filter((x) => x.expect === "line")) {
    let pairs = 0, same = 0;
    for (const c of cells) {
      const [cond, tier] = c.split(" ");
      const shapes = sel((x) => x.cond === cond && x.tier === tier && x.round === 1 && x.g.id === t.id && x.g.shape).map((x) => x.g.shape);
      for (let i = 0; i < shapes.length; i++) for (let k = i + 1; k < shapes.length; k++) { pairs++; if (shapes[i] === shapes[k]) same++; }
    }
    if (pairs) out.push(`  ${t.id}: ${same}/${pairs}`);
  }
  return out.join("\n");
};

const round2 = (cond: string, answers: Record<string, string>): string =>
  [
    brief(condition(cond)), "",
    "Your answers were:", JSON.stringify(answers, null, 2), "",
    "The checker's output for them (answers with nothing to show are left out):", feedback(cond, answers) || "(nothing)", "",
    "Answer all ten tasks again as one JSON object and nothing else. Change only what the checker's output asks you to change.",
  ].join("\n");

if (process.argv[1]?.endsWith("cli.ts")) {
  const [cmd, a, b, flag] = process.argv.slice(2);
  switch (cmd) {
    case "conditions":
      console.log(JSON.stringify(CONDITIONS.map((c) => ({ name: c.name, sheet: c.sheet, cards: c.cards, instructions: c.instructions, tasks: PILOT_TASKS.map((t) => ({ id: t.id, task: t.text })) })), null, 2));
      break;
    case "brief": console.log(brief(condition(a!))); break;
    case "grade": {
      const answers = readAnswers(b!);
      const graded = gradeAll(a!, answers);
      if (flag === "--json") console.log(JSON.stringify(graded.map(({ checked: _c, ...g }) => g), null, 2));
      else {
        for (const g of graded) {
          console.log(`${g.id.padEnd(4)} ${g.verdict.padEnd(13)} errors=[${g.errors.join(",")}] unrouted=${g.unrouted}${g.unroutedLimit ? ` unrouted-limit=${g.unroutedLimit}` : ""}`);
          for (const s of g.shown) console.log(flag === "--full" ? s.split("\n").map((l) => `       ${l}`).join("\n") : `       ${s.split("\n")[0]}`);
        }
        console.log(`\n${graded.filter((g) => ok(g.verdict)).length} of ${graded.length} right; lines with an unrouted answer: ${graded.filter((g) => g.unrouted > 0).length}; silent wrong: ${graded.filter((g) => g.verdict === "silent-wrong").length}`);
      }
      break;
    }
    case "feedback": console.log(feedback(a!, readAnswers(b!))); break;
    case "round2": console.log(round2(a!, readAnswers(b!))); break;
    case "reference": console.log(JSON.stringify(Object.fromEntries(PILOT_TASKS.map((t) => [t.id, t.expect === "ask" ? "ask: Which people do you mean: the code owners of the files it touched, or named reviewers? If named, who?" : t.refs[0]!])), null, 2)); break;
    case "tally": console.log(tally(a!)); break;
    default: console.log("commands: conditions | reference | brief <cond> | grade <cond> <answers.json> [--json] | feedback <cond> <answers.json> | round2 <cond> <answers.json> | tally <dir>");
  }
}
void render;
