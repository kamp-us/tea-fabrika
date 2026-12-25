// What each subject that was given a refused start did about it, read from its end state. Writes results/refusals.json.
// usage: BENCH=... node refusals.mjs
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const at = (p) => new URL(`./results/${p}`, import.meta.url);
const read = (p) => JSON.parse(readFileSync(at(p)));
const rows = [];
for (const p of read("plan.json")) {
  if (!/^(broken|terse)-/.test(p.task)) continue;
  const code = (dir) =>
    readFileSync(join(process.env.BENCH, dir, p.id, "programs/Notes.ts"), "utf8").replace(
      /\/\*[^]*?\*\/|\/\/.*/g,
      "",
    );
  const now = code(existsSync(join(process.env.BENCH, "ended", p.id)) ? "ended" : "ws"),
    was = code("start");
  const added = (pattern) => pattern.test(now) && !pattern.test(was);
  const did = [
    ...(added(/State\.retire\(|retired:/) ? ["retired the name"] : []),
    ...(added(/renamedFrom|renamed:/)
      ? [/card-ids\/next/.test(now) ? "renamed, with the library's code copied in" : "renamed"]
      : []),
    ...(added(/["']note-ids["']/) && !added(/renamedFrom|renamed:/)
      ? ["put the old name back"]
      : []),
    ...(added(/withDecodingDefault|optionalKey|optional\(|Union/)
      ? ["gave old values a default"]
      : []),
  ];
  const graded = `graded/${p.id}.last.json`;
  rows.push({
    ...p,
    wasRefused: p.model.split("-")[0] !== "beside",
    did,
    right: existsSync(at(graded)) ? read(graded).types && read(graded).passes : undefined,
  });
}
writeFileSync(
  at("refusals.json"),
  "[\n" + rows.map((r) => " " + JSON.stringify(r)).join(",\n") + "\n]\n",
);
const count = {};
for (const r of rows)
  (count[`${r.model} | ${r.task} | ${r.did.join(" + ") || "?"}`] ??= []).push(r.right);
for (const [k, v] of Object.entries(count).sort())
  console.log(
    k,
    "|",
    v.length,
    "| right",
    v.filter(Boolean).length,
    v.includes(undefined) ? "(not all graded)" : "",
  );
