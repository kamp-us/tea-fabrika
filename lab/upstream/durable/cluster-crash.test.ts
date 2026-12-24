// Probe: a real kill in the middle of an entity handler, then a new process on the same SQLite file.
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const script = join(import.meta.dirname, "crash/cluster-crash.ts");
const run = (file: string, tx: "tx" | "notx", mode: "send" | "resume") =>
  spawnSync(process.execPath, ["--no-warnings", script, file, tx, mode], { encoding: "utf8", timeout: 15_000 });

it("cluster crash, WithTransaction: the killed step leaves nothing, the runner replays the stored message once", () => {
  const file = join(mkdtempSync(join(tmpdir(), "durable-crash-")), "db.sqlite");
  const first = run(file, "tx", "send");
  expect(first.status).toBe(9);
  const second = run(file, "tx", "resume");
  expect(second.stderr).toBe("");
  const out = JSON.parse(second.stdout.trim());
  expect(out.total).toBe(5); // applied exactly once
  expect(out.runs).toBe(1); // replayed with no new send
});

it("cluster crash, no WithTransaction: the state write is kept and the replay adds it again (at least once)", () => {
  const file = join(mkdtempSync(join(tmpdir(), "durable-crash-")), "db.sqlite");
  const first = run(file, "notx", "send");
  expect(first.status).toBe(9);
  const second = run(file, "notx", "resume");
  expect(second.stderr).toBe("");
  const out = JSON.parse(second.stdout.trim());
  expect(out.total).toBe(10); // 5 from the killed run, 5 from the replay
  expect(out.runs).toBe(1);
});
