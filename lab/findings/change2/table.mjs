// Prints every graded trial that was not right first time, and the counts. Writes results/outcomes.json. usage: node table.mjs [round...]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const at = (p) => new URL(`./results/${p}`, import.meta.url);
const read = (p) => JSON.parse(readFileSync(at(p)));
const failed = (g) => g.checks.filter((c) => c.ok === false && !c.check.startsWith("extra"));
const right = (g) => g.types && failed(g).length === 0;
const how = (g) =>
  right(g)
    ? "right"
    : !g.types
      ? "types"
      : failed(g).every((c) => c.kind === "error")
        ? "raised"
        : "silent";
const letter = (last, first) =>
  right(last) ? (right(first) ? "A" : "B") : how(last) === "silent" ? "D" : "C";
const rows = [];
for (const p of read("plan.json")) {
  // A handler of `record` cannot read the host's settings in my harness (DESIGN.md, change 4).
  if (p.model === "record" && p.task === "setting") continue;
  if (!existsSync(at(`graded/${p.id}.last.json`)) || !existsSync(at(`graded/${p.id}.first.json`)))
    continue;
  const last = read(`graded/${p.id}.last.json`),
    first = read(`graded/${p.id}.first.json`),
    raw = read(`raw/${p.id}.json`);
  const after = existsSync(at(`graded/${p.id}.after.json`))
    ? read(`graded/${p.id}.after.json`)
    : undefined;
  const outcome = letter(last, first);
  rows.push({
    ...p,
    outcome,
    first: how(first),
    last: how(last),
    ...(after ? { afterSentBack: how(after) } : {}),
    refused: last.checks.some(
      (c) =>
        c.ok === false &&
        /not opened|Refused|does not list it|does not fit its schema/.test(c.message),
    ),
    extra: last.checks.filter((c) => c.check.startsWith("extra")).map((c) => c.ok),
    sawRefusal: raw.refusals.length,
    checks: raw.checks,
    outside: last.changedOutside,
    failed: failed(outcome === "B" ? first : last).map((c) => `${c.kind}: ${c.check}`),
  });
}
writeFileSync(
  at("outcomes.json"),
  "[\n" + rows.map((r) => " " + JSON.stringify(r)).join(",\n") + "\n]\n",
);
const only = process.argv.slice(2).map(Number);
const shown = rows.filter((r) => only.length === 0 || only.includes(r.round));
for (const r of shown.filter(
  (r) => r.outcome !== "A" || r.outside.length || r.extra.includes(false),
))
  console.log(
    r.id,
    r.model,
    r.task,
    r.book ?? "open",
    r.outcome,
    `first ${r.first}, last ${r.last}`,
    r.afterSentBack ?? "",
    r.extra.includes(false) ? "extra: no" : "",
    r.outside.join(),
    "\n   ",
    r.failed.join("\n    "),
  );
const arms = [...new Set(rows.map((r) => r.model))].sort();
const label = (r) => r.task + (r.book ? " (closed)" : "");
const cell = (rs) =>
  rs.length
    ? ["A", "B", "C", "D"].map((o) => rs.filter((r) => r.outcome === o).length).join("/")
    : "";
console.log(`\n| task | ${arms.join(" | ")} |\n|${" --- |".repeat(arms.length + 1)}`);
for (const t of [...new Set(rows.map(label))].sort())
  console.log(
    `| ${t} | ${arms.map((m) => cell(rows.filter((r) => r.model === m && label(r) === t))).join(" | ")} |`,
  );
console.log(`| all | ${arms.map((m) => cell(rows.filter((r) => r.model === m))).join(" | ")} |`);
