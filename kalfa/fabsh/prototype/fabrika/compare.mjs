// Replay the same observed native answers against the unsplit source.
// Compare every requested operation and its data, decisions, questions and endings.
// Step paths and delivery IDs change when code moves. Neither run inherits the other's IDs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { declarations } from "./catalog.mjs";
import { compile } from "./compile.mjs";
import { run } from "./flow.mjs";
import { createProject, execute, landArgs, stop } from "./lab.mjs";
import { sources } from "./sources.mjs";

const ref = "5b9af0af85d6233e464ad79fa23ae12ef87f5214";
const cwd = fileURLToPath(new URL("../../../../", import.meta.url));
const earlier = {};
const files = execFileSync(
  "git",
  ["ls-tree", "-r", "--name-only", ref, "--", ".kalfa/etc", ".kalfa/packs/fabrika"],
  { cwd, encoding: "utf8" },
);
for (const file of files
  .trim()
  .split("\n")
  .filter((f) => f.endsWith(".fab"))) {
  earlier[file.slice(".kalfa".length, -4)] = execFileSync("git", ["show", ref + ":" + file], {
    cwd,
    encoding: "utf8",
  });
}

function compare(db, runId, options = {}) {
  const result = execute(db, runId, options);
  assert.ok(["ended", "waiting"].includes(result.status), result.reason);
  const job = db.jobs[runId];
  const baseline = compile(job.name, earlier, declarations);
  const current = compile(job.name, sources, declarations);
  for (const field of ["args", "defaults", "roles", "inputs", "events", "outputs"]) {
    assert.deepEqual(current[field], baseline[field], field);
  }
  const receipts = Object.values(db.receipts).filter((entry) =>
    entry.call.id.startsWith(runId + ":"),
  );
  const request = ({ name, args, input, data }) => ({ name, args, input, data });
  let count = 0;
  const previous = run(
    baseline,
    job.args,
    (call) => {
      const saved = receipts[count++];
      assert.ok(saved, "Earlier source asked for extra work");
      assert.deepEqual(request(call), request(saved.call));
      return structuredClone(saved.result);
    },
    { runId: "previous", declarations, settings: job.settings, messages: job.messages },
  );
  assert.equal(count, receipts.length);
  for (const field of ["ending", "waiting", "events"])
    assert.deepEqual(previous[field], result[field]);
  return result;
}

let cases = 0;
for (const options of [
  {},
  { askPlan: true },
  { ci: ["canceled"] },
  { ci: ["failed", "failed", "passed"] },
  { ci: ["failed", "failed", "failed", "failed"] },
  { stuckOnce: true },
  { verifyFailed: true },
  { reviews: ["changes", "changes", "changes"] },
  { reviews: ["stuck"] },
  { withdrawn: true },
  { deliveryFailed: true },
  { args: { ...landArgs, ticket: 9 } },
  { name: "/packs/fabrika/plan", args: { ticket: 7, by: "@scribe" } },
  { name: "/etc/check_after_land", reviews: ["changes", "changes", "changes"] },
]) {
  const db = createProject();
  const first = compare(db, "case", options);
  cases++;
  if (first.question) {
    const { question } = first;
    const data = question.input === "answer" ? { choice: "/support" } : { notes: "Use a link" };
    compare(db, "case", { answer: { ...question, data } });
    cases++;
  }
}
for (const checkpoint of ["writer", "ci", "review", "queued", "merged"]) {
  const db = createProject();
  assert.equal(execute(db, "old", { crashAt: checkpoint }).status, "interrupted");
  stop(db, "old");
  compare(db, "next");
  cases++;
}
console.log(cases, "comparisons passed · same public contracts, native calls, answers and endings");
