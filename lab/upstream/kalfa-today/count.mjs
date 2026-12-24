// Counts the non-test lines of today's Kalfa programming model, per concern.
// Usage: node count.mjs            (prints a Markdown table and writes count.json)
// "code" = lines left after blank lines and comments are taken out. "raw" = every line.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const program = join(root, "kalfa/program/src");

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const isTest = (file) => /\.(test|test-support|test-d|integration\.test)\.tsx?$/.test(file);
const isSource = (file) => /\.tsx?$/.test(file) && !isTest(file);

const measure = (file) => {
  const text = readFileSync(file, "utf8");
  const raw = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  const bare = text
    .replace(/\/\*[\s\S]*?\*\//g, "") // block comments
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.trim().startsWith("//"));
  return { raw, code: bare.length };
};

// Each concern: the files of kalfa/program/src that carry it. A file sits in one concern, the one most of it serves.
const concerns = {
  "1 declaration and typing": [
    "Program.ts", "index.ts", "ledger.ts",
    "internal/declaration.ts", "internal/implementation.ts", "internal/parts.ts", "internal/arguments.ts",
    "internal/schemas.ts", "internal/words.ts", "internal/given.ts",
  ],
  "2 step and state buffer": [
    "State.ts", "Step.ts", "internal/step.ts", "internal/delivery.ts", "internal/unread.ts",
  ],
  "3a journal: service, store wrapper, machine": [
    "Journal.ts", "JournalLedger.ts", "internal/journal.ts", "internal/machine.ts", "internal/ledger.ts",
  ],
  "3b one life: boot, recover, run loop": ["internal/process.ts", "internal/feed.ts"],
  "4a inbox, send, admission": [
    "InboxLedger.ts", "internal/ledgerInbox.ts", "internal/admission.ts", "internal/addressed.ts", "internal/walk.ts",
  ],
  "4b events out: publications, follow": ["internal/ledgerPublications.ts", "internal/observation.ts"],
  "5a processes: registry, names, pids, facts": [
    "Process.ts", "ProcessLedger.ts", "internal/registry.ts", "internal/facts.ts", "internal/ledgerFacts.ts",
    "internal/ledgerRegistration.ts", "internal/ledgerRegistrationFacts.ts", "internal/ledgerRecovery.ts",
    "internal/streams.ts", "internal/self.ts",
  ],
  "5b links, monitors, exit signals": [
    "internal/monitors.ts", "internal/exit.ts", "internal/signal.ts", "internal/signalEntry.ts",
    "internal/ledgerSignals.ts", "internal/ledgerSignalReader.ts", "internal/ledgerSignalHistory.ts",
    "ProcessLedger.exitAdmission.ts",
  ],
  "5c supervisors and restart": [
    "Supervisor.ts", "SupervisorLedger.ts", "SupervisorMemory.ts", "internal/supervise.ts",
    "internal/localRestart.ts", "internal/ledgerLocalRestart.ts",
  ],
  "6 timers": ["internal/timers.ts"],
  "7 tools, quick and deferred": ["Tool.ts", "internal/tool.ts", "internal/deferred.ts"],
  "8a views and pages": [
    "view.ts", "ViewAdmission.ts", "ViewDefine.ts", "ViewEntry.ts", "ViewPage.ts", "internal/view.ts",
  ],
  "8b MCP and stdio fronts": [
    "mcp/document.ts", "mcp/index.ts", "mcp/schemas.ts",
    "stdio/inbox.ts", "stdio/index.ts", "stdio/pipe.ts", "stdio/relay.ts", "stdio/serve.ts",
  ],
  "9 takeover and ownership": ["internal/owned.ts"],
  "10 permission refusals and blame": ["internal/guard.ts", "internal/refused.ts", "internal/hostWork.ts"],
  "11 versions and service change": ["internal/serviceChange.ts"],
  "12 cloudflare runner": [
    "cloudflare/RunnerObject.ts", "cloudflare/index.ts", "cloudflare/internal/children.ts",
    "cloudflare/internal/hosted.ts", "cloudflare/internal/object.ts", "cloudflare/internal/outputs.ts",
    "cloudflare/internal/process.ts", "cloudflare/internal/registered.ts", "cloudflare/internal/runner.ts",
    "cloudflare/internal/settings.ts", "cloudflare/internal/signals.ts", "cloudflare/internal/supervision.ts",
  ],
};

const all = walk(program).filter(isSource).map((file) => relative(program, file));
const placed = new Set(Object.values(concerns).flat());
const stray = all.filter((file) => !placed.has(file));
const missing = [...placed].filter((file) => !all.includes(file));
if (stray.length || missing.length) {
  console.error("unplaced files:", stray, "listed but absent:", missing);
  process.exit(1);
}

const rows = Object.entries(concerns).map(([concern, files]) => {
  const sum = files.map((file) => measure(join(program, file)));
  return {
    concern,
    files: files.length,
    raw: sum.reduce((n, m) => n + m.raw, 0),
    code: sum.reduce((n, m) => n + m.code, 0),
  };
});
const total = rows.reduce((t, r) => ({ files: t.files + r.files, raw: t.raw + r.raw, code: t.code + r.code }), {
  files: 0, raw: 0, code: 0,
});

const tests = walk(program).filter((file) => /\.tsx?$/.test(file) && isTest(file));
const testLines = tests.reduce((n, file) => n + measure(file).raw, 0);

// Other packages, whole, for scale.
const whole = (dir) => {
  const files = walk(join(root, dir)).filter(isSource);
  const sum = files.map(measure);
  return { dir, files: files.length, raw: sum.reduce((n, m) => n + m.raw, 0), code: sum.reduce((n, m) => n + m.code, 0) };
};
const others = ["kalfa/ledger/src", "kalfa/kernel/src", "kalfa/os/src", "kalfa/fabsh/src", "kalfa/permissions/src", "kalfa/identity/src", "kalfa/transport/src"]
  .map(whole);

console.log("| Concern | Files | Raw lines | Code lines |");
console.log("| --- | ---: | ---: | ---: |");
for (const r of rows) console.log(`| ${r.concern} | ${r.files} | ${r.raw} | ${r.code} |`);
console.log(`| **kalfa/program/src, no tests** | ${total.files} | ${total.raw} | ${total.code} |`);
console.log(`| kalfa/program/src tests and test support | ${tests.length} | ${testLines} | |`);
console.log("");
console.log("| Other package (no tests) | Files | Raw lines | Code lines |");
console.log("| --- | ---: | ---: | ---: |");
for (const o of others) console.log(`| ${o.dir} | ${o.files} | ${o.raw} | ${o.code} |`);

writeFileSync(join(here, "count.json"), JSON.stringify({ rows, total, tests: { files: tests.length, raw: testLines }, others }, null, 2));
