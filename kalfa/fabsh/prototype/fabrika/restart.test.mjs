import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const driver = fileURLToPath(new URL("./restart.mjs", import.meta.url));
const checkpoints = [
  "paid:planner",
  "plan-published",
  "builder-admitted",
  "paid:builder",
  "edited",
  "verified",
  "writer",
  "builder-published",
  "ci",
  "paid:reviewer",
  "review",
  "queued",
  "merged",
  "accepted",
  "reserved",
  "returned:planner",
  "returned:builder",
  "returned:reviewer",
];

function start(file, checkpoint, runId = "restart-run") {
  return JSON.parse(
    execFileSync(process.execPath, [driver, file, runId, ...(checkpoint ? [checkpoint] : [])], {
      encoding: "utf8",
    }),
  );
}

const read = (file) => JSON.parse(readFileSync(file, "utf8"));

test("a fresh OS process recovers every durable landing checkpoint", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "fabrika-restart-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const reference = join(folder, "uninterrupted.json");
  const complete = start(reference);
  const expected = read(reference);
  assert.equal(complete.status, "ended");
  assert.equal(complete.ending.event, "done");
  assert.equal(complete.spent, 190);
  assert.equal(Object.keys(expected.turns).length, 3);
  for (const key of ["plans", "pushes", "builds", "reviews", "merges"]) {
    assert.equal(Object.keys(expected[key]).length, 1, key);
  }
  assert.equal(expected.change.status, "merged");
  assert.equal(expected.claim, null);

  for (const checkpoint of checkpoints) {
    await t.test(checkpoint, () => {
      const file = join(folder, checkpoint.replace(":", "-") + ".json");
      const interrupted = start(file, checkpoint);
      assert.equal(interrupted.checkpoint, checkpoint);
      assert.ok(interrupted.id);
      const before = read(file);
      const resumed = start(file);
      const actual = read(file);
      assert.equal(resumed.status, "ended", resumed.reason);
      assert.deepEqual(resumed.ending, complete.ending);
      assert.equal(resumed.spent, complete.spent);
      for (const key of [
        "edits",
        "verified",
        "plans",
        "turns",
        "turnEnds",
        "pushes",
        "writeRequests",
        "builds",
        "reviews",
        "merges",
        "receipts",
      ]) {
        // Both the ids and the recorded evidence must match one uninterrupted run.
        assert.deepEqual(actual[key], expected[key], key);
        for (const id of Object.keys(before[key] ?? {})) {
          assert.ok(Object.hasOwn(actual[key], id), key + "/" + id);
        }
      }
      assert.deepEqual(actual.change, expected.change);
      assert.equal(actual.claim, null);
      assert.deepEqual(start(file).ending, complete.ending);
      assert.deepEqual(read(file), actual, "opening a finished run changes no records");
    });
  }
});

test("a second process cannot substitute another job, agent or push", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "fabrika-restart-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "writer.json");
  assert.equal(start(file, "writer").checkpoint, "writer");
  const original = read(file);

  const other = start(file, undefined, "different-job");
  assert.equal(other.ending?.event, "stopped");
  assert.equal(other.spent, 160);
  assert.deepEqual(read(file).claim, original.claim);

  const replaced = read(file);
  replaced.agents["@forge"] = "replacement";
  writeFileSync(file, JSON.stringify(replaced));
  const stale = start(file);
  assert.equal(stale.status, "held");
  assert.match(stale.reason, /Agent identity changed/);
  assert.equal(stale.spent, 160);

  const changed = read(file);
  changed.agents["@forge"] = original.agents["@forge"];
  changed.pushes[changed.change.commit].runId = "different-job";
  writeFileSync(file, JSON.stringify(changed));
  const refused = start(file);
  assert.equal(refused.status, "held");
  assert.match(refused.reason, /Push does not match/);
  assert.equal(refused.spent, 160);
  assert.equal(Object.keys(read(file).merges).length, 0);

  writeFileSync(file, JSON.stringify(original));
  const recovered = start(file);
  assert.equal(recovered.ending.event, "done");
  assert.equal(recovered.spent, 190);
});
