// T2: kill the process just before each SQLite call of one `save` step (and of the connected Sink's step).
import { execFile } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";
import { tmpFile } from "./util.ts";

const script = join(import.meta.dirname, "crash/run.ts");
const run = (file: string, ...args: Array<string>) =>
  new Promise<{ code: number; out: string; err: string }>((resolve) =>
    execFile(process.execPath, ["--no-warnings", script, file, ...args], { timeout: 30_000 }, (error, out, err) =>
      resolve({ code: error ? Number((error as any).code ?? 1) : 0, out, err }),
    ),
  );

const first = [{ id: 1, text: "first", archived: false }];
const both = [...first, { id: 2, text: "second", archived: false }];

it("T2: a kill before every storage call leaves the step whole or absent, and the event is said exactly once", async () => {
  const clean = await run(tmpFile(), "send", "0");
  const { calls, log } = JSON.parse(clean.out) as { calls: number; log: Array<string> };
  expect(calls).toBeGreaterThan(30);

  const points = Array.from({ length: calls }, (_, i) => i + 1);
  const results: Array<{ n: number; alone: any; after: any; note: any }> = [];
  const worker = async () => {
    for (let n = points.shift(); n !== undefined; n = points.shift()) {
      const file = tmpFile();
      const killed = await run(file, "send", String(n));
      expect(killed.code, `kill ${n}`).toBe(9);
      const resumed = await run(file, "resume");
      expect(resumed.err, `resume ${n}`).toBe("");
      results.push({ n, ...JSON.parse(resumed.out) });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  results.sort((a, b) => a.n - b.n);

  const lost: Array<number> = [];
  for (const r of results) {
    // With no new send: the step is absent (the input was never accepted) or whole. Never half.
    if (r.alone.notes.length === 1) {
      lost.push(r.n);
      expect(r.alone, `alone ${r.n}`).toEqual({ notes: first, lastId: 1, heard: ["first"] });
    } else {
      expect(r.alone, `alone ${r.n}`).toEqual({ notes: both, lastId: 2, heard: ["first", "second"] });
    }
    // After the client sends the same key again: exactly once, whatever the kill point was.
    expect(r.note, `note ${r.n}`).toEqual(both[1]);
    expect(r.after, `after ${r.n}`).toEqual({ notes: both, lastId: 2, heard: ["first", "second"] });
  }
  // The input is lost only when the kill came before the commit that stores the message: the client was never
  // told it was accepted. After that commit the runner replays it by itself.
  const commit = log.indexOf("COMMIT") + 1;
  expect(lost).toEqual(Array.from({ length: commit }, (_, i) => i + 1));
  console.log(`T2: ${calls} kill points, input not yet accepted at points 1..${commit}, replayed by the runner at the rest`);
}, 240_000);
