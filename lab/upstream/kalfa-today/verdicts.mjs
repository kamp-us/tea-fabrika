// Gives each guarantee of GUARANTEES.md one verdict against Effect 4.2.2 (as read in EFFECT-GIVES.md), and counts them.
// Usage: node verdicts.mjs      (prints a Markdown table and writes verdicts.tsv)
//
// K = Kalfa only: Effect 4.2.2 does not give it
// P = Effect gives part (usually: only with all state in the message store's SQL transaction, or only inside a workflow)
// E = Effect gives it
// X = not a semantic of the model: a record or API shape, packaging, a span, a settings check
// D = a guarantee of a host adapter or a front (Cloudflare runner, MCP, stdio)
//
// The verdicts are one reader's judgment from the guarantee's sentence, not from a run. `rule` is the default for a
// concern, and `over` lists the ids that differ. Change a letter here and run again to see how far the totals move.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const rule = { 1: "K", 2: "K", 3: "K", 4: "K", "5a": "K", "5b": "K", "5c": "K", 6: "K", 7: "E", 8: "K", 9: "K", 10: "K", 11: "K", 12: "D" };
const ids = (letter, concern, numbers) => Object.fromEntries(numbers.map((n) => [`G${concern}.${n}`, letter]));
const over = {
  // 1: Schema, RpcGroup and Entity give typed, complete handlers and decoded payloads.
  ...ids("P", 1, [1, 2, 3, 26]), ...ids("E", 1, [8, 12, 16, 19]), ...ids("X", 1, [5, 15, 17, 20, 21, 22, 23, 25]),
  // 2: rollback and per-entity values come with WithTransaction on SQL. The buffer, init, finish and defect rules do not.
  ...ids("P", 2, [3, 4, 10, 12, 18, 22]), ...ids("E", 2, [9, 11]), ...ids("X", 2, [25]),
  // 3: stored message before, stored reply after, replay of the unfinished one: cluster gives it at least once.
  ...ids("P", 3, [1, 2, 3, 5, 7, 9, 20, 24]), ...ids("E", 3, [4, 11, 15]), ...ids("X", 3, [12, 13, 22, 26, 27]),
  // 4: MessageStorage gives order, dedupe and one at a time. Whether a send joins the step's transaction is unchecked.
  ...ids("P", 4, [2, 3, 5, 9, 13]), ...ids("E", 4, [1, 7, 14]), ...ids("X", 4, [4, 16, 18]),
  ...ids("P", "5a", [3]), ...ids("E", "5a", [11]), ...ids("X", "5a", [1, 15, 20, 36]),
  ...ids("X", "5b", [25]),
  ...ids("P", "5c", [1, 5]), ...ids("X", "5c", [7, 8]),
  // 6: DurableClock and DeliverAt give the durable wake. Cancel, drop on a failed step, and timers of a name do not exist.
  ...ids("P", 6, [1, 3, 9]), ...ids("E", 6, [2, 7]), ...ids("X", 6, [11, 13]),
  // 7: Activity and DurableDeferred, inside a workflow only.
  ...ids("P", 7, [6, 8, 14, 16, 18]), ...ids("K", 7, [10, 15, 17, 19]), ...ids("X", 7, [9, 12]),
  ...ids("X", 8, [2, 6]), ...ids("D", 8, [8, 9, 10, 11]),
  ...ids("P", 10, [4]),
};

const text = readFileSync(join(here, "GUARANTEES.md"), "utf8");
const rows = [...text.matchAll(/^\| (G(\d+[abc]?)\.\d+) \| (.*?) \|/gm)].map(([, id, concern, sentence]) => ({
  id, concern, verdict: over[id] ?? rule[concern], sentence,
}));
for (const id of Object.keys(over)) if (!rows.some((r) => r.id === id)) throw new Error(`no guarantee ${id}`);

const letters = ["K", "P", "E", "X", "D"];
const count = (list) => Object.fromEntries(letters.map((l) => [l, list.filter((r) => r.verdict === l).length]));
console.log("| Concern | Guarantees | K: Kalfa only | P: Effect gives part | E: Effect gives | X: shape, type, span | D: host or front |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
for (const concern of Object.keys(rule).sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b))) {
  const mine = rows.filter((r) => r.concern === concern);
  const c = count(mine);
  console.log(`| ${concern} | ${mine.length} | ${letters.map((l) => c[l]).join(" | ")} |`);
}
const all = count(rows);
console.log(`| **Total** | ${rows.length} | ${letters.map((l) => all[l]).join(" | ")} |`);
const semantic = all.K + all.P + all.E;
console.log(`\nOf the ${semantic} model semantics (K + P + E): K ${Math.round((100 * all.K) / semantic)}%, P ${Math.round((100 * all.P) / semantic)}%, E ${Math.round((100 * all.E) / semantic)}%`);
writeFileSync(join(here, "verdicts.tsv"), rows.map((r) => `${r.id}\t${r.verdict}\t${r.sentence}`).join("\n") + "\n");
