import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const child = join(import.meta.dirname, "real/child.ts");
const total = 150;

/** Runs the child until it is done or until it has acknowledged `killAfter` more messages, then SIGKILLs it. */
const life = (file: string, from: number, killAfter: number) =>
  new Promise<{ acked: number; killed: boolean }>((resolve) => {
    const proc = spawn(process.execPath, ["--no-warnings", child, file, "save", String(from), String(total)], { stdio: ["ignore", "pipe", "inherit"] });
    let acked = from - 1;
    let killed = false;
    let seen = 0;
    proc.stdout.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString().split("\n")) {
        if (!line.startsWith("ack ")) continue;
        acked = Number(line.slice(4));
        if (++seen >= killAfter && !killed) {
          killed = true;
          // Not at once: let it get somewhere into the next step first.
          setTimeout(() => proc.kill("SIGKILL"), Math.random() * 3);
        }
      }
    });
    proc.on("exit", () => resolve({ acked, killed }));
  });

it("T2 for real: SIGKILL a Node process on SQLite again and again, every message lands once", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "lab-tx-")), "notes.db");
  let next = 0;
  let kills = 0;
  while (next < total) {
    const { acked, killed } = await life(file, next, 1 + Math.floor(Math.random() * 12));
    if (killed) kills++;
    next = acked + 1; // the sender sends again everything it has no answer for
  }
  const out = spawnSync(process.execPath, ["--no-warnings", child, file, "look"], { encoding: "utf8" });
  const seen = JSON.parse(out.stdout) as { texts: Array<string>; ids: Array<number>; next: number; events: Array<string> };
  const expected = Array.from({ length: total }, (_, i) => `t${i}`);
  expect(seen.texts).toEqual(expected);
  expect(seen.events).toEqual(expected); // each `saved` said once, in order
  expect(seen.ids).toEqual(expected.map((_, i) => i + 1)); // no id reused and, here, none skipped
  expect(seen.next).toBe(total + 1);
  expect(kills).toBeGreaterThan(5);
  console.log(`real kills: ${kills}`);
}, 120_000);
