// Prints the outcome of every graded trial and the counts. usage: node table.mjs [--list]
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
const rows = [];
for (const p of read("plan.json")) {
  if (!existsSync(at(`graded/${p.id}.last.json`))) continue;
  const last = read(`graded/${p.id}.last.json`);
  const first = existsSync(at(`graded/${p.id}.first.json`))
    ? read(`graded/${p.id}.first.json`)
    : last;
  const outcome = right(last) ? (right(first) ? "A" : "B") : how(last) === "silent" ? "D" : "C";
  rows.push({
    ...p,
    outcome,
    first: how(first),
    last: how(last),
    extra: last.checks.find((c) => c.check.startsWith("extra"))?.ok,
    outside: last.changedOutside,
    failed: failed(outcome === "B" ? first : last).map((c) => `${c.kind}: ${c.check}`),
  });
}
writeFileSync(
  at("outcomes.json"),
  "[\n" + rows.map((r) => " " + JSON.stringify(r)).join(",\n") + "\n]\n",
);
const models = [...new Set(rows.map((r) => r.model))].sort();
const cell = (rs) =>
  rs.length
    ? ["A", "B", "C", "D"].map((o) => rs.filter((r) => r.outcome === o).length).join("/")
    : "";
const table = (title, all) => {
  const tasks = [...new Set(all.map((r) => r.task))].sort();
  console.log(
    `\n**${title}** (${all.length} trials)\n\n| model | ${tasks.join(" | ")} | all A/B/C/D | first attempts wrong: types / raised / silent |\n|${" --- |".repeat(tasks.length + 3)}`,
  );
  for (const m of [...models, "all"]) {
    const rs = all.filter((r) => m === "all" || r.model === m);
    console.log(
      `| ${m} | ${tasks.map((t) => cell(rs.filter((r) => r.task === t))).join(" | ")} | ${cell(rs)} | ${["types", "raised", "silent"].map((h) => rs.filter((r) => r.first === h).length).join(" / ")} |`,
    );
  }
};
table(
  "Open book",
  rows.filter((r) => !r.book && r.task !== "connect"),
);
table(
  "Closed book",
  rows.filter((r) => r.book),
);
table(
  "Not counted: connect, whose words misled",
  rows.filter((r) => r.task === "connect"),
);
console.log("");
if (process.argv[2])
  for (const r of rows.filter((r) => r.outcome !== "A" || r.outside.length))
    console.log(
      r.id,
      r.model,
      r.task,
      r.book ?? "open",
      r.outcome,
      "first",
      r.first,
      "last",
      r.last,
      r.outside.join(),
      "\n   ",
      r.failed.join("\n    "),
    );
