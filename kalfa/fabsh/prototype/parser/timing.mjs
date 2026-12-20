// Throwaway latency check. No display work, network, process lookup or live declarations.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hrtime } from "node:process";

import { position } from "./draft.mjs";
import { readFab } from "./reader.mjs";

const script = readFileSync(new URL("flows/ready_for_me.fab", import.meta.url), "utf8");
const calls = [
  "from . use land, try_once",
  "use github",
  "@t7: changes -> @builder.fix { notes: why } max 2 then -> ? -> @builder.fix",
  'schedule --step (land --notes "nope 🌿" --ticket 7) as nightly',
  "schedule --step (tracker --provider (github_issues --repo kamp-us/tea-fabrika)) as nightly",
  '# @t7 fix --answer q42 --notes "rename the flag"',
];
const prefixes = calls.flatMap((line) =>
  Array.from({ length: line.length + 1 }, (_, i) => line.slice(0, i)),
);
const lines = script.trimEnd().split("\n").length;
const typo = script.replace(
  "from /packs/fabrika use build, ci, review, deliver",
  "use build, ci, review, deliver",
);
assert.equal(readFab(script).errors.length, 0);
assert.equal(readFab(typo).errors[0].code, "missing-room");
const many = Array.from({ length: 64 }, (_, i) =>
  script.replaceAll("builder", "builder" + i).replaceAll("merger", "merger" + i),
).join("");
assert.equal(readFab(many).errors.length, 0);
let count = 0;
function measure(label, entry, texts, n, withCursor = false) {
  const run = (i) => {
    const text = texts[i % texts.length];
    const doc = readFab(text, entry);
    if (withCursor && position(text, entry)) count++;
    count += doc.nodes.length + doc.errors.length;
  };
  for (let i = 0; i < Math.min(1500, Math.floor(n / 5)); i++) run(i);
  const times = [];
  for (let i = 0; i < n; i++) {
    const t = hrtime.bigint();
    run(i);
    times.push(Number(hrtime.bigint() - t) / 1e6);
  }
  times.sort((a, b) => a - b);
  const quantile = (q) => times[Math.ceil(q * n) - 1].toFixed(4);
  console.log(
    label,
    n,
    "reads, ms p50",
    quantile(0.5),
    "p95",
    quantile(0.95),
    "p99",
    quantile(0.99),
  );
}
console.log(
  "Node",
  process.version,
  process.platform,
  process.arch,
  "prompt prefixes",
  prefixes.length,
);
measure("typing", "prompt", prefixes, 60 * prefixes.length);
measure("typing and cursor", "prompt", prefixes, 60 * prefixes.length, true);
measure(lines + " lines", "script", [script], 5000);
measure(lines + " lines, rejected first line", "script", [typo], 5000);
measure(lines * 64 + " lines, synthetic", "script", [many], 400);
assert.ok(count > 0);
