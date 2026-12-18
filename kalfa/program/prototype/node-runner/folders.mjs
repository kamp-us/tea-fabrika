// Only a disposable repository. Each writer acts in its assigned directory.
// Worktrees share a repository and are not security boundaries.
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.send) {
  const [folder, text] = process.argv.slice(2);
  const file = join(folder, "fix.txt");
  const base = readFileSync(file, "utf8");
  process.send(base);
  process.on("message", () => {
    writeFileSync(file, text);
    process.disconnect();
  });
} else {
  const dir = mkdtempSync(join(tmpdir(), "runner-worktrees-"));
  const workers = new Set();
  const git = (cwd, ...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd, encoding: "utf8" },
    ).trim();
  const launch = async (cwd, text) => {
    const child = fork(new URL(import.meta.url), [cwd, text]);
    workers.add(child);
    const exit = once(child, "exit");
    const [base] = await once(child, "message", { signal: AbortSignal.timeout(5000) });
    assert.equal(base, "last accepted head");
    return async () => {
      child.send("write");
      assert.deepEqual(await exit, [0, null]);
      workers.delete(child);
    };
  };
  try {
    git(dir, "init", "-q", "--initial-branch=prototype");
    writeFileSync(join(dir, "fix.txt"), "last accepted head");
    git(dir, "add", "fix.txt");
    git(dir, "commit", "-qm", "accepted baseline");
    const base = git(dir, "rev-parse", "HEAD");
    for (const separate of [false, true]) {
      const a = join(dir, separate ? "old" : "shared");
      const b = separate ? join(dir, "new") : a;
      for (const folder of new Set([a, b]))
        git(dir, "worktree", "add", "-q", "--detach", folder, base);
      const late = await launch(a, "old turn");
      const fresh = await launch(b, "replacement");
      await fresh();
      await late();
      assert.equal(readFileSync(join(a, "fix.txt"), "utf8"), "old turn");
      git(b, "add", "fix.txt");
      git(b, "commit", "-qm", "result read from replacement folder");
      const committed = git(b, "show", "HEAD:fix.txt");
      assert.equal(committed, separate ? "replacement" : "old turn");
      console.log(
        separate ? "PASS separate worktrees" : "Counterexample in shared folder",
        "=> replacement committed:",
        committed,
      );
    }
  } finally {
    for (const w of workers) w.kill("SIGKILL");
    rmSync(dir, { recursive: true });
  }
}
