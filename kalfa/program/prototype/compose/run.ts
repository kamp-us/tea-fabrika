// PROTOTYPE, throwaway, never merged. Runs every case five ways, finds each line's ground truth by sending small values,
// and writes results.md: the matrix, the diagnostics, evolution, declarations, progress, scripts and flow data.
// Run from kalfa/program: node prototype/compose/run.ts
import { writeFileSync } from "node:fs";
import { CASES, type Case, SCENARIOS, SHIP, BAD_SCRIPTS } from "./cases.ts";
import { check, type Checked, render } from "./check.ts";
import { changes } from "./evolve.ts";
import { STRATEGIES, type Strategy } from "./fits.ts";
import { type AnswerRule, type Loaded, load } from "./published.ts";
import { truthOf } from "./sample.ts";
import { synthesize } from "./script.ts";
import { read, show } from "./ty.ts";
import { install, sources, worlds } from "./worlds.ts";

const out: Array<string> = [];
const p = (s = "") => out.push(s);

// ── the scripts world: the friends, plus A's script as the program `ship` ──

const ship = synthesize("ship", SHIP, worlds.friends, { by: "friend A (ship.fab)", version: "1.0.0" });
const scripts = new Map<string, Loaded>([...worlds.friends, ["ship", ship.loaded]]);
const worldOf = (w: Case["world"]): ReadonlyMap<string, Loaded> => (w === "scripts" ? scripts : worlds[w]);

// ── truth: send small values through the line and see what the receiver does ──

type Truth = "ok" | "refine" | "shape" | "meaning";
let tried = 0;
let disagreements = 0;

const truthOfLine = (line: string, programs: ReadonlyMap<string, Loaded>, wrong: boolean): { truth: Truth; why: string } => {
  const resolved = check(line, programs, { strategy: "S5" });
  let worst: Truth = "ok";
  let why = "every value arrived and was taken";
  for (const r of resolved.routes) {
    if (r.to._tag !== "input") continue;
    const t = truthOf(r);
    tried += t.tried;
    disagreements += t.disagreements;
    if (t.worst === "shape" || (t.worst === "refine" && worst === "ok")) {
      worst = t.worst;
      why = `${r.to.step}.${r.to.input} refused ${JSON.stringify(t.failure?.sent)}: ${t.failure?.why}`;
    }
  }
  if (worst === "shape") return { truth: "shape", why };
  if (wrong) return { truth: "meaning", why: "taken, and means something else" };
  return { truth: worst, why };
};

// ── a cell: what one strategy did with one case, against the truth ──

type Cell = "ok" | "ok, warned" | "late" | "false no" | "blocked" | "caught" | "crash" | "silent" | "warned" | "—";

const errorsOf = (c: Checked) => c.diagnostics.filter((d) => d.severity === "error");
const warns = (c: Checked) => c.diagnostics.filter((d) => ["flow/route-refine", "flow/route-unchecked", "flow/mapping-swap"].includes(d.code));

const cellOf = (strategy: Strategy, k: Case, result: Checked | undefined, truth: Truth | undefined, mappedTruth: Truth | undefined): Cell => {
  if (result === undefined || truth === undefined) return "—";
  const accepted = errorsOf(result).length === 0;
  const warned = warns(result).length > 0;
  if (accepted) {
    if (truth === "ok") return "ok";
    if (truth === "refine") return warned ? "ok, warned" : "late";
    if (truth === "shape") return "crash";
    return warned ? "warned" : "silent";
  }
  if (truth === "ok" || truth === "refine") return "false no";
  const canMap = strategy === "S4" || strategy === "S5";
  if (!canMap && k.mapped !== undefined && (mappedTruth === "ok" || mappedTruth === "refine")) return "blocked";
  return "caught";
};

// ── the matrix ──

const rows: Array<{ k: Case; cells: Record<Strategy, Cell>; truths: string; results: Record<Strategy, Checked | undefined> }> = [];
for (const k of CASES) {
  const programs = worldOf(k.world);
  const plainTruth = k.plain ? truthOfLine(k.plain, programs, k.meaning?.plain === "wrong") : undefined;
  const mappedLine = k.mapped ?? k.plain;
  const mappedTruth = mappedLine ? truthOfLine(mappedLine, programs, (k.mapped ? k.meaning?.mapped : k.meaning?.plain) === "wrong") : undefined;
  const cells = {} as Record<Strategy, Cell>;
  const results = {} as Record<Strategy, Checked | undefined>;
  for (const s of STRATEGIES) {
    const canMap = s === "S4" || s === "S5";
    const line = canMap ? mappedLine : k.plain;
    // a script is written with mappings, so S1 to S3 cannot have it
    const result = line && !(k.world === "scripts" && !canMap) ? check(line, programs, { strategy: s }) : undefined;
    results[s] = result;
    cells[s] = cellOf(s, k, result, canMap ? mappedTruth?.truth : plainTruth?.truth, mappedTruth?.truth);
  }
  const truths = [plainTruth ? `plain: ${plainTruth.truth}` : "", k.mapped && mappedTruth ? `mapped: ${mappedTruth.truth}` : ""].filter(Boolean).join("; ");
  rows.push({ k, cells, truths, results });
}

p("# Composition test: results");
p();
p("Written by `node prototype/compose/run.ts`. Do not edit by hand.");
p();
p("## The matrix");
p();
p("Each row is one route idea. Each column is a way to decide whether a value fits an input. The truth column is what");
p("happened when small values were sent through the line: `ok`, `refine` (some values fail a pattern or range, and the");
p("receiver's decoder catches them on arrival), `shape` (the receiver refuses some value), or `meaning` (taken, and");
p("means something else; stated by hand).");
p();
p("| Case | Idea | Truth | S1 names | S2 nominal | S3 structural | S4 + mapping | S5 + meanings |");
p("| --- | --- | --- | --- | --- | --- | --- | --- |");
let scenario = 0;
for (const { k, cells, truths } of rows) {
  if (k.scenario !== scenario) {
    scenario = k.scenario;
    p(`| **${scenario}** | **${SCENARIOS[scenario]}** | | | | | | |`);
  }
  p(`| ${k.id} | ${k.title} | ${truths} | ${STRATEGIES.map((s) => cells[s]).join(" | ")} |`);
}
p();
p("What a cell means:");
p();
p("- `ok`: accepted, and it works. `ok, warned`: accepted with a warning that the receiver checks a pattern or range on arrival.");
p("- `caught`: refused, and it would have failed. `blocked`: refused rightly, and this strategy has no way to write the working version (it needs a program in between).");
p("- `false no`: refused, and it would have worked.");
p("- `late`: accepted with no word, and some values fail on arrival. `crash`: accepted, and the receiver refuses some value.");
p("- `silent`: accepted, and the value means something else. The worst: nothing ever fails. `warned`: the same, with a warning that points at it.");
p("- `—`: this strategy cannot write the line at all.");
p();
p("### Totals");
p();
const ORDER: ReadonlyArray<Cell> = ["ok", "ok, warned", "caught", "warned", "blocked", "false no", "late", "crash", "silent", "—"];
p(`| Strategy | ${ORDER.join(" | ")} |`);
p(`| --- | ${ORDER.map(() => "---").join(" | ")} |`);
for (const s of STRATEGIES) {
  const counts = ORDER.map((c) => rows.filter((r) => r.cells[s] === c).length);
  p(`| ${s} | ${counts.join(" | ")} |`);
}
p();
p(`Ground truth sent ${tried} small values. For TypeScript receivers, Effect's own decoder and the checker's reading of`);
p(`the JSON Schema disagreed on ${disagreements} of them.`);
p();

// ── diagnostics, as S5 says them ──

p("## What S5 says, case by case");
p();
p("Errors and the warnings about fit; the warning for an answer no route takes is left out here.");
p();
for (const { k, results } of rows) {
  const r = results.S5;
  const line = k.mapped ?? k.plain;
  if (!r || !line) continue;
  const shown = r.diagnostics.filter((d) => d.code !== "flow/unrouted-answer");
  p(`**${k.id}** ${k.title}${shown.length === 0 ? ": clean." : ""}`);
  p();
  if (shown.length) {
    p("```text");
    for (const d of shown) p(render(line, d));
    p("```");
    p();
  }
}

// ── the same mistakes, as S1 and S3 say them ──

p("## The same lines under S1 and S3");
p();
for (const id of ["3b", "1b", "6a", "2c"]) {
  const row = rows.find((r) => r.k.id === id)!;
  for (const s of ["S1", "S3"] as const) {
    const r = row.results[s];
    if (!r || !row.k.plain) continue;
    const shown = r.diagnostics.filter((d) => d.code !== "flow/unrouted-answer");
    p(`**${id} under ${s}** (${row.cells[s]})${shown.length === 0 ? ": clean." : ""}`);
    p();
    if (shown.length) {
      p("```text");
      for (const d of shown) p(render(row.k.plain, d));
      p("```");
      p();
    }
  }
}

// ── evolution ──

p("## Evolution: what changed in version 2, and what the saved lines said");
p();
const v1 = new Map(sources.friends.map((s) => [s.pub.program, s.pub]));
const all = sources.friendsV2.flatMap((s) => {
  const old = v1.get(s.pub.program);
  return old && old.version !== s.pub.version ? changes(old, s.pub) : [];
});
p("| Program | Where | What changed | The masters' rule | Source |");
p("| --- | --- | --- | --- | --- |");
for (const c of all) p(`| ${c.program} | ${c.where} | ${c.what} | ${c.rule} | ${c.source} |`);
p();
p("Each line was clean under version 1 (S5). Re-checked against version 2, with a rename found by the diff added to");
p("the message:");
p();
const renames = all.filter((c) => c.rename);
for (const id of ["5a", "5b", "5c", "5d", "5e"]) {
  const row = rows.find((r) => r.k.id === id)!;
  const line = row.k.mapped!;
  const r = row.results.S5!;
  const strict = check(line, worlds.friendsV2, { strategy: "S5", strictAnswers: true });
  const unrouted = strict.diagnostics.filter((d) => d.code === "flow/unrouted-answer");
  p(`**${id}** ${row.k.title}: ${row.cells.S5}`);
  p();
  p("```text");
  for (const d of r.diagnostics.filter((x) => x.code !== "flow/unrouted-answer")) {
    // a rename the diff found, matched to the place the diagnostic is about
    const missingPath = /has no field `([^`]+)`/.exec(d.message)?.[1];
    const kase = /^(\w+)\.(\w+) has no field/.exec(d.message)?.[2];
    const needed = [...d.message.matchAll(/the input needs (\w+), and the value has no/g)].map((m) => m[1]);
    const hit = renames.find(
      (c) =>
        (missingPath !== undefined && c.rename!.from === missingPath && c.where === `answer ${kase}`) ||
        (c.where.startsWith("input") && needed.includes(c.rename!.to)),
    );
    const [prog, , , version] = hit?.program.split(" ") ?? [];
    const place = hit?.where.split(" ")[1];
    p(render(line, hit ? { ...d, hint: `${prog} ${version} renamed ${place}.${hit.rename!.from} to ${place}.${hit.rename!.to}${d.hint ? `; ${d.hint}` : ""}` } : d));
  }
  for (const d of unrouted.filter((u) => u.message.includes("blocked"))) p(render(line, d));
  p("```");
  p();
}

// ── declarations ──

p("## Declarations the checker cannot read, or must refuse");
p();
const flaky = load(sources.flaky.pub);
p("C's `flaky` (Python): its JSON Schema uses `patternProperties`, a pydantic `oneOf` with a discriminator, and an answer named `error`.");
p();
p("```text");
for (const pr of flaky.problems) p(`${pr.code}: ${pr.message}`);
p(`input report reads as: ${show(flaky.inputs.report!)}`);
p("```");
p();
const branded = load(sources.deployBranded.pub);
const plainDeploy = worlds.friends.get("deploy")!;
p("B's `deploy`, with the branch as an Effect brand (`Schema.brand(\"Branch\")`) instead of a `format`:");
p();
p("```text");
p(`with format: ship takes ${show(plainDeploy.inputs.ship!)}`);
p(`with brand:  ship takes ${show(branded.inputs.ship!)}   (JSON Schema keeps no brand, so case 4a would be silent again)`);
p("```");
p();
const clash = install([...sources.friends, sources.vocab[2]!]);
p("Installing B's `review` and the vocab `review` side by side:");
p();
p("```text");
for (const pr of clash.problems) p(pr);
p("```");
p();

// ── progress ──

p("## Which cases are answers: three rules");
p();
p("Truth: the progress cases are the ones each program starts in. `listed` reads the declaration's `answers`; `start`");
p("treats the start case as progress, and needs a `start`; `every` calls every case an answer.");
p();
const truthProgress: Record<string, Array<string>> = {
  build: ["writing"], merge: ["waiting"], ask: ["waiting"], review: ["reviewing"], deploy: ["deploying"],
  ci: ["running"], budget: ["counting"], meter: ["counting"], alert: ["sending"],
};
p("| Rule | Programs right | Progress cases taken for answers |");
p("| --- | --- | --- |");
for (const rule of ["listed", "start", "every"] as const satisfies ReadonlyArray<AnswerRule>) {
  const loaded = install(sources.friends.map((s) => ({ ...s, pub: rule === "start" ? { ...s.pub, outputs: Object.fromEntries(Object.entries(s.pub.outputs).map(([f, o]) => { const { answers: _, ...rest } = o; return [f, rest]; })) } : s.pub })), rule).programs;
  let right = 0;
  const wrong: Array<string> = [];
  for (const [name, prog] of loaded) {
    const bad = truthProgress[name]!.filter((c) => c in prog.answers);
    if (bad.length === 0) right++;
    else wrong.push(...bad.map((b) => `${name}.${b}`));
  }
  p(`| ${rule} | ${right} of ${loaded.size} | ${wrong.join(", ") || "none"} |`);
}
p();

// ── scripts ──

p("## A script is a program");
p();
p("Friend A's `ship.fab`:");
p();
p("```text");
p(SHIP);
p("```");
p();
p("Its declaration, made from the line (S5), which friend C installs like any program:");
p();
p("```text");
p(`args:    ${show(read(ship.pub.args))}`);
for (const [k, a] of Object.entries(ship.loaded.answers)) p(`answers ${k}: ${show(a.ty)}`);
for (const d of ship.checked.diagnostics.filter((x) => x.code !== "flow/unrouted-answer")) p(render(SHIP, d));
p("```");
p();
p("Script mistakes:");
p();
for (const bad of BAD_SCRIPTS) {
  const r = check(bad.text, scripts, { strategy: "S5", script: true });
  p(`**${bad.title}**`);
  p();
  p("```text");
  for (const d of r.diagnostics.filter((x) => x.code !== "flow/unrouted-answer" && x.code !== "flow/route-refine")) p(render(bad.text, d));
  p("```");
  p();
}

// ── flow data ──

const e = rows.find((r) => r.k.id === "3e")!.results.S5!;
p("## Flow data for 3e (S5)");
p();
p("`uses` pins each program's version, so a changed program sends the saved line back to the checker. The join's key is");
p("found by meaning: the one field in each arm that is a `git.commit`.");
p();
p("```json");
p(JSON.stringify(e.flow, null, 2));
p("```");

writeFileSync(new URL("./results.md", import.meta.url), `${out.join("\n")}\n`);

// a short summary on the terminal
console.log(`cases: ${rows.length}; values sent: ${tried}; Effect disagreements: ${disagreements}`);
for (const s of STRATEGIES) {
  const counts = ORDER.map((c) => `${c}: ${rows.filter((r) => r.cells[s] === c).length}`).filter((x) => !x.endsWith(": 0"));
  console.log(`${s}  ${counts.join(", ")}`);
}
