// From the repository root, with its pinned Node on PATH.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("./worker.mjs", import.meta.url));
using temporary = mkdtempDisposableSync(join(tmpdir(), "room-effects-"));
function start(dir, mode, fault) {
  const child = spawnSync(process.execPath, [worker, dir, mode, fault], { stdio: "inherit" });
  if (child.error) throw child.error;
  const expected = { "exit-after-accept": 71, "exit-after-answer": 72 }[fault] ?? 0;
  assert.equal(child.status, expected, mode + " " + fault);
}
function observe(dir, mode) {
  using db = new DatabaseSync(join(dir, "local.db"), { readOnly: true });
  using target = new DatabaseSync(join(dir, "target.db"), { readOnly: true });
  const frames = db.prepare("SELECT body FROM ledger_entries WHERE stream='journal/announce' ORDER BY revision")
    .all().map(({ body }) => JSON.parse(body).record);
  const count = (tag) => frames.filter((f) => (f.msg?._tag ?? f._tag) === tag).length;
  const restarts = db.prepare("SELECT count(*) AS n FROM ledger_entries WHERE type='restart'").get().n;
  const effects = target.prepare(mode === "keyed"
    ? "SELECT count(*) AS n FROM ledger_entries WHERE stream='posts/process-11'"
    : "SELECT count(*) AS n FROM comments").get().n;
  const trace = readFileSync(join(dir, "trace.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  const find = (tag) => trace.filter((r) => r.event === tag);
  const keys = find("execute").map((r) => r.key);
  assert(keys.every((key) => key === "tool-1:review-7"));
  assert(find("step").every((r) => r.delivery === "review-7"));
  assert.equal(count("input"), 1);
  return {
    steps: find("step").length, executes: keys.length, posts: find("POST").length, effects,
    restarts, mayHaveApplied: find("WriteMayHaveApplied").length,
    answers: count("answered"), confirmed: count("confirmed"), output: find("output").at(-1)?.shown,
  };
}

const results = [];
function trial(mode, fault, expected) {
  const dir = join(temporary.path, mode + "-" + fault);
  mkdirSync(dir);
  start(dir, mode, fault);
  if (fault.startsWith("exit-")) {
    const cut = observe(dir, mode);
    assert.equal(cut.confirmed, 0);
    assert.equal(cut.answers, Number(fault === "exit-after-answer"));
    assert.equal(cut.effects, 1);
    if (mode !== "keyed" && fault === "exit-after-accept") {
      // Alternative history: the same request reached the service, but the service
      // never persisted the comment. Copy the trace for counting, never for recovery.
      assert(readFileSync(join(dir, "local.db")).equals(readFileSync(join(dir, "before.db"))));
      const sibling = dir + "-not-accepted";
      mkdirSync(sibling);
      copyFileSync(join(dir, "before.db"), join(sibling, "local.db"));
      copyFileSync(join(dir, "trace.jsonl"), join(sibling, "trace.jsonl"));
      start(sibling, mode, "recover");
      check(sibling, mode, "branch-before-accept", mode === "guard"
        ? [2, 2, 1, 0, 0, 0, "unknown"]
        : [2, 2, 2, 1, 0, 0, "posted-1"]);
    }
    start(dir, mode, "recover");
  }
  check(dir, mode, fault, expected);
}
function check(dir, mode, fault, expected) {
  const seen = observe(dir, mode);
  const [steps, executes, posts, effects, restarts, mayHaveApplied, answer] = expected;
  assert.deepEqual(seen, {
    steps, executes, posts, effects, restarts, mayHaveApplied,
    answers: 1, confirmed: 1, output: [answer],
  }, mode + " " + fault + " " + JSON.stringify(seen));
  results.push({ mode, fault, ...seen, output: answer });
}

// Steps, executes, fake GitHub POST attempts, target effects, automatic restarts,
// WriteMayHaveApplied results, final output. Every trial receives one input.
trial("plain", "defect-after-accept", [2, 2, 2, 2, 1, 0, "posted-2"]);
trial("plain", "exit-after-accept", [2, 2, 2, 2, 0, 0, "posted-2"]);
trial("plain", "exit-after-answer", [2, 1, 1, 1, 0, 0, "posted-1"]);
trial("plain", "malformed-reply", [1, 1, 1, 1, 0, 1, "unknown"]);
trial("keyed", "exit-after-accept", [2, 2, 0, 1, 0, 0, "posted-1"]);
trial("guard", "exit-after-accept", [2, 2, 1, 1, 0, 0, "unknown"]);
trial("guard", "defect-after-accept", [2, 2, 1, 1, 1, 0, "unknown"]);
console.log(JSON.stringify(results, null, 2));
