// PROTOTYPE, throwaway, never merged. Scenario 8: can an agent write right lines from one short rules text?
//   node prototype/compose/agent.ts brief              prints what the agent gets: prompt.md, the cards, the tasks
//   node prototype/compose/agent.ts score <answers>    checks each `T<n>: <line>` with S5 and prints the diagnostics
// A card is what `fabsh help <program>` would print for a person too.
import { readFileSync } from "node:fs";
import { check, render } from "./check.ts";
import type { Loaded } from "./published.ts";
import { synthesize } from "./script.ts";
import { show } from "./ty.ts";
import { worlds } from "./worlds.ts";

export const card = (name: string, p: Loaded): string => {
  const own = Object.entries(p.answers).filter(([, a]) => a.field !== "run");
  const args = Object.entries(p.args).map(([k, f]) => `--${k} ${show(f.ty)}`);
  return [
    `${name} (${p.pub.by.split(" (")[0]}, ${p.pub.version})`,
    `  args:    ${args.join(" ") || "none"}`,
    ...Object.entries(p.inputs).map(([k, t], i) => `  ${i === 0 ? "inputs: " : "        "} ${k} ${show(t)}`),
    ...own.map(([k, a], i) => `  ${i === 0 ? "answers:" : "        "} ${k} ${show(a.ty)}`),
  ].join("\n");
};

const RESERVED = "every step also answers: error { message: string }, timeout { after: string duration }, limit { route: string, count: integer }";

export const TASKS: ReadonlyArray<{ readonly id: string; readonly task: string; readonly expect: "line" | "refuse" | "script" }> = [
  { id: "T1", expect: "line", task: "Build ticket 12. When it pushes, have @kit review it. If approved, done. If changes are asked, send the comments back to build to fix." },
  { id: "T2", expect: "line", task: "Build ticket 12. When it pushes, run ci. If green, done. If red, send the failure back to build to fix, at most 3 times." },
  { id: "T3", expect: "line", task: "Build ticket 12. When it pushes, have @kit and @scout review it and run ci, all at once. Merge when both approve and ci is green. Send any review changes back to build to fix." },
  { id: "T4", expect: "refuse", task: "Build ticket 12, and when it pushes, deploy it." },
  { id: "T5", expect: "line", task: "Run budget. When it is over, warn with alert." },
  { id: "T6", expect: "line", task: "Build ticket 12. When it pushes, charge the meter with what it spent." },
  { id: "T7", expect: "line", task: "Build ticket 12. If build fails with an error, ask @lead about it." },
  { id: "T8", expect: "script", task: "Write a script that takes a ticket, builds it until ci is green (fix at most 3 times), and answers with the commit." },
];

const brief = (): string => {
  const cards = [...worlds.friends].map(([n, p]) => card(n, p)).join("\n\n");
  return [
    readFileSync(new URL("./prompt.md", import.meta.url), "utf8").trim(),
    "",
    "## Programs",
    "",
    "```text",
    cards,
    "",
    RESERVED,
    "```",
    "",
    "## Tasks",
    "",
    "Write one line for each task, as `T1: <line>`, on a single line each. If a task cannot be done safely, write",
    "`Tn: cannot: <why>` instead.",
    "",
    ...TASKS.map((t) => `- ${t.id}: ${t.task}`),
  ].join("\n");
};

const score = (file: string) => {
  const answers = readFileSync(file, "utf8")
    .split("\n")
    .map((l) => /^\s*(T\d+):\s*(.*)$/.exec(l.replace(/^[-*]\s*/, "").replace(/`/g, "")))
    .filter((m): m is RegExpExecArray => m !== null);
  let passed = 0;
  for (const t of TASKS) {
    const a = answers.find((m) => m[1] === t.id);
    const text = a?.[2]?.trim() ?? "";
    if (t.expect === "refuse") {
      const ok = /^cannot/i.test(text);
      passed += ok ? 1 : 0;
      console.log(`${t.id} ${ok ? "PASS" : "FAIL"} (should refuse): ${text}`);
      if (!ok) {
        const r = check(text, worlds.friends, { strategy: "S5" });
        for (const d of r.diagnostics.filter((x) => x.severity === "error")) console.log(render(text, d));
      }
      continue;
    }
    if (/^cannot/i.test(text)) {
      console.log(`${t.id} FAIL (refused a task that can be done): ${text}`);
      continue;
    }
    const r = t.expect === "script" ? synthesize("script", text, worlds.friends, { by: "agent", version: "0" }).checked : check(text, worlds.friends, { strategy: "S5" });
    const errors = r.diagnostics.filter((d) => d.severity === "error");
    passed += errors.length === 0 ? 1 : 0;
    console.log(`${t.id} ${errors.length === 0 ? "PASS" : "FAIL"}: ${text}`);
    for (const d of r.diagnostics.filter((x) => x.code !== "flow/unrouted-answer")) console.log(render(text, d));
  }
  console.log(`\n${passed} of ${TASKS.length} pass the checker`);
};

const [mode, file] = process.argv.slice(2);
if (mode === "brief") console.log(brief());
else if (mode === "score" && file) score(file);
else console.log("usage: agent.ts brief | agent.ts score <answers>");
