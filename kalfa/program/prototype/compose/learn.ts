// PROTOTYPE, throwaway, never merged. Learnability tryout: checks each `Tn: <line>` an agent wrote against the cards of
// the tryout (friends A, B, C), with the S5 rule, and prints the checker's messages verbatim.
//   node prototype/compose/learn.ts prototype/compose/agent-runs/learn-round-1-haiku.txt
import { readFileSync } from "node:fs";
import { check, render } from "./check.ts";
import * as A from "./friends/a-learn.ts";
import * as B from "./friends/b.ts";
import * as A0 from "./friends/a.ts";
import { type Source, install, sources } from "./worlds.ts";
import { publish, type Loaded } from "./published.ts";
import { synthesize } from "./script.ts";

const c = JSON.parse(readFileSync(new URL("./friends/c.json", import.meta.url), "utf8")) as { programs: Array<any> };
const fromC = (n: string): Source => ({ pub: c.programs.find((p) => p.program === n) });
const ts = (d: any, by: string): Source => publish(d, { by, version: "1.0.0" });

const programs = install([
  ts(A.Build, "friend A"),
  ts(A0.Merge, "friend A"),
  ts(A.Ask, "friend A"),
  ts(B.Review, "friend B"),
  fromC("ci"),
  fromC("budget"),
]).programs as Map<string, Loaded>;

const [file] = process.argv.slice(2);
const answers = readFileSync(file!, "utf8")
  .split("\n")
  .map((l) => /^(T\d+[A-Za-z0-9-]*):\s*(.*)$/.exec(l))
  .filter((m): m is RegExpExecArray => m !== null);

const world = new Map(programs);
for (const [, id, text] of answers) {
  if (/^(cannot|ask):/i.test(text!)) {
    console.log(`## ${id}\n${text}\n`);
    continue;
  }
  console.log(`## ${id}\n${text}`);
  if (id.startsWith("T5a")) {
    const r = synthesize("land", text!, programs, { by: "agent", version: "0" });
    for (const d of r.checked.diagnostics) console.log(render(text!, d));
    if (r.checked.diagnostics.every((d) => d.severity !== "error")) {
      world.set("land", r.loaded);
      console.log("land declared: args", JSON.stringify(r.pub.args.schema), "done", JSON.stringify(r.pub.outputs.end!.cases.done!.schema));
    }
    console.log();
    continue;
  }
  const r = check(text!, world, { strategy: "S5", script: false, ...(id === "T12" ? { strictAnswers: true } : {}) });
  for (const d of r.diagnostics) console.log(render(text!, d));
  console.log(`errors: ${r.diagnostics.filter((d) => d.severity === "error").length}\n`);
}
