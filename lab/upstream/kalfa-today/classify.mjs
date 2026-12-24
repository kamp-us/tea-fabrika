// Sorts the counted code lines of kalfa/program/src (count.json, from count.mjs) into four classes.
// Usage: node count.mjs && node classify.mjs      (prints a Markdown table and writes classify.json)
//
// a = semantics Kalfa needs that Effect 4.2.2 does not give
// b = Effect 4.2.2 gives it (or most of it), and Kalfa built its own
// c = accidental machinery: glue between today's own parts, a second or third copy of one rule for another host, type erasure
// d = host adapters and fronts (Cloudflare runner, MCP, stdio): needed by the product, but not programming-model semantics
//
// The shares are a judgment per concern, made after reading the code and EFFECT-GIVES.md. They are NOT measured.
// Read each as "about", and the totals as good to within a third. The reason for each split is in `why`.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { rows, total } = JSON.parse(readFileSync(join(here, "count.json"), "utf8"));

const split = {
  "1 declaration and typing": { a: 0.35, b: 0.4, c: 0.25, why: "Schema does the checking. Named inputs with complete, typed handlers is what RpcGroup, Entity and Workflow.make give. Kalfa's own: needs and offers, actions, args, words, inspect." },
  "2 step and state buffer": { a: 0.75, b: 0.05, c: 0.2, why: "Named states with a schema and a first value, read through a step buffer, written all at once with the step. Upstream has no durable form of this. The rest is spans and erased types." },
  "3a journal: service, store wrapper, machine": { a: 0.3, b: 0.3, c: 0.4, why: "Write the message first and the answer after: cluster's saved messages and workflow's activities give that. One fold that holds states, answers, timers and the inbox cursor together is Kalfa's. Wrapping the engine's store and reader is glue." },
  "3b one life: boot, recover, run loop": { a: 0.3, b: 0.3, c: 0.4, why: "An entity runner gives a mailbox loop that resumes. Which outcome ends a process and which goes on is Kalfa's. Driving the engine's run from a stream is glue." },
  "4a inbox, send, admission": { a: 0.4, b: 0.45, c: 0.15, why: "Saved, deduped, ordered messages are cluster MessageStorage. Admission inside the append and the cursor kept in the step's own record are Kalfa's." },
  "4b events out: publications, follow": { a: 0.6, b: 0.15, c: 0.25, why: "Events that commit with the step and are told once, in order, to followers. Upstream has reply streams, not a committed outbox." },
  "5a processes: registry, names, pids, facts": { a: 0.4, b: 0.1, c: 0.5, why: "Names, ids, pids, parents and facts of each life are Kalfa's (the OTP shape). Entity addresses give naming only. The same rules are written for memory, for the Ledger and again for Cloudflare: that repeat is machinery." },
  "5b links, monitors, exit signals": { a: 0.6, b: 0.0, c: 0.4, why: "Durable links, monitors and exit signals: nothing upstream. Split across memory and Ledger copies." },
  "5c supervisors and restart": { a: 0.5, b: 0.1, c: 0.4, why: "A restart limit that survives a restart of the host, on record. Schedule gives the arithmetic only." },
  "6 timers": { a: 0.5, b: 0.5, c: 0.0, why: "DurableClock and DeliverAt give a durable wake. A timer that leaves the state in the same fold that starts its step, and can be canceled by ref, is Kalfa's." },
  "7 tools, quick and deferred": { a: 0.3, b: 0.6, c: 0.1, why: "A recorded answer per use is Activity. An answer that comes later by token is DurableDeferred. Kalfa's: the use number as key, the two-part hand-off record, who may answer." },
  "8a views and pages": { a: 0.5, b: 0.2, c: 0.3, why: "A view as a pure function of saved states, followed live by a page. Upstream gives streams and reactivity keys, not this." },
  "8b MCP and stdio fronts": { a: 0, b: 0, c: 0, d: 1, why: "Fronts." },
  "9 takeover and ownership": { a: 0.8, b: 0.0, c: 0.2, why: "The newest open owns the journal, checked on every write, with no clock. Cluster's shard locks are leases with a time limit and do not fence each write." },
  "10 permission refusals and blame": { a: 0.7, b: 0.0, c: 0.3, why: "A host that refuses a step from inside a request the step made, so nothing of the step is kept. Nothing upstream." },
  "11 versions and service change": { a: 1, b: 0, c: 0, why: "Switch a live process to new code only when its saved states, timers and unread inputs still read. Nothing upstream." },
  "12 cloudflare runner": { a: 0, b: 0, c: 0, d: 1, why: "Host adapter: a Durable Object that hosts processes and sleeps between wakes. Upstream has no such runner." },
};

const sums = { a: 0, b: 0, c: 0, d: 0 };
const out = rows.map((row) => {
  const s = split[row.concern];
  if (!s) throw new Error(`no split for ${row.concern}`);
  const part = Object.fromEntries(["a", "b", "c", "d"].map((k) => [k, Math.round(row.code * (s[k] ?? 0))]));
  for (const k of Object.keys(sums)) sums[k] += part[k];
  return { concern: row.concern, code: row.code, ...part, why: s.why };
});

console.log("| Concern | Code lines | a: Kalfa's | b: Effect gives | c: machinery | d: host or front | Why |");
console.log("| --- | ---: | ---: | ---: | ---: | ---: | --- |");
for (const r of out) console.log(`| ${r.concern} | ${r.code} | ${r.a} | ${r.b} | ${r.c} | ${r.d} | ${r.why} |`);
console.log(`| **Total** | ${total.code} | ${sums.a} | ${sums.b} | ${sums.c} | ${sums.d} | |`);
const pct = (n) => `${Math.round((100 * n) / total.code)}%`;
console.log(`\na ${pct(sums.a)}, b ${pct(sums.b)}, c ${pct(sums.c)}, d ${pct(sums.d)} of ${total.code} code lines`);
writeFileSync(join(here, "classify.json"), JSON.stringify({ rows: out, sums, total: total.code }, null, 2));
