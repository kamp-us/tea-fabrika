// Lists every call a subject made to a tool that reaches outside its folder, with its answer. usage: node stray.mjs <transcripts folder>
import { readdirSync, readFileSync } from "node:fs";
const dir = process.argv[2];
for (const f of readdirSync(dir).filter((f) => f.endsWith(".jsonl"))) {
  const text = readFileSync(`${dir}/${f}`, "utf8"),
    id = text.match(/changelab\/ws\/(t\d+)/)?.[1];
  if (!id) continue;
  const calls = new Map();
  for (const l of text
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l)))
    for (const b of Array.isArray(l.message?.content) ? l.message.content : []) {
      if (
        b.type === "tool_use" &&
        !["Bash", "Read", "Edit", "Write", "Glob", "Grep", "SubagentHandback"].includes(b.name)
      )
        calls.set(b.id, `${id} ${b.name} ${JSON.stringify(b.input).slice(0, 160)}`);
      if (b.type === "tool_result" && calls.has(b.tool_use_id))
        console.log(calls.get(b.tool_use_id), "\n   ->", JSON.stringify(b.content).slice(0, 260));
    }
}
