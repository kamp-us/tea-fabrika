// Law 2 for one host call, in three shapes, killed at every second storage call. What does the workflow engine buy?
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const script = join(import.meta.dirname, "ask.ts");
const run = (...args: Array<string>) =>
  new Promise<{ signal: string | null; out: string; err: string }>((resolve) =>
    execFile(process.execPath, ["--no-warnings", script, ...args], { timeout: 25_000 }, (error, out, err) =>
      resolve({ signal: (error as any)?.signal ?? null, out, err })));
const place = () => {
  const dir = mkdtempSync(join(tmpdir(), "redteam-ask-"));
  writeFileSync(join(dir, "log"), "");
  return [join(dir, "db.sqlite"), join(dir, "log")] as const;
};

describe.concurrent("one host call", () => {
  for (const shape of ["inside", "workflow", "entity"] as const) {
    it(shape, async () => {
      const clean = await run(...place(), shape, "send", "0");
      expect(clean.err).toBe("");
      const { calls, answers, rows } = JSON.parse(clean.out);
      expect(answers).toEqual(["answer to q"]);
      const points = Array.from({ length: Math.ceil(calls / 2) }, (_, i) => 2 * i + 1);
      const total = points.length;
      let askedTwice = 0;
      let repeatedAfterAnAnswer = 0;
      const wrong: Array<string> = [];
      const worker = async () => {
        for (let n = points.shift(); n !== undefined; n = points.shift()) {
          const [db, log] = place();
          await run(db, log, shape, "send", String(n));
          const before = readFileSync(log, "utf8");
          const resumed = await run(db, log, shape, "resume");
          const asked = readFileSync(log, "utf8").split("\n").filter((l) => l === "asked").length;
          if (asked > 1) askedTwice++;
          if (asked > 1 && before.includes("answered")) repeatedAfterAnAnswer++;
          const got = resumed.out === "" ? resumed.err.slice(0, 200) : JSON.stringify(JSON.parse(resumed.out).answers);
          if (got !== '["answer to q"]') wrong.push(`kill ${n}: ${got}`);
        }
      };
      await Promise.all([worker(), worker()]);
      console.log(`${shape}: ${calls} storage calls, ${rows.length} kinds of stored message (${rows.join(", ")}). ${total} kills: ` +
        `host asked twice after ${askedTwice}, of those ${repeatedAfterAnAnswer} after it had already answered. Wrong ends: ${wrong.length}`);
      expect(wrong).toEqual([]);
    }, 200_000);
  }
});
