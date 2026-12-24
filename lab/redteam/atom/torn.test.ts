// T2 with a real process and a real SIGKILL. "One storage write" is all or nothing only if the store makes it so.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const child = join(import.meta.dirname, "torn-child.ts");

/**
 * Starts a process and kills it inside a save. With the file store the kill comes `delay` turns of the event loop after
 * record `at` first shows up on disk. With SQLite, whose write cannot be seen from outside, it comes `delay` milliseconds
 * after save `at - 1` was answered.
 */
const round = async (kind: "file" | "sqlite", at: number, delay: number) => {
  const dir = mkdtempSync(join(tmpdir(), "torn-"));
  try {
    let out = "";
    let over = false;
    const running = spawn("node", [child, kind, dir, "save"], { stdio: ["ignore", "pipe", "ignore"] });
    const exit = new Promise<void>((resolve) => running.on("exit", () => ((over = true), resolve())));
    running.stdout.on("data", (chunk) => {
      out += String(chunk);
      if (kind === "sqlite" && out.includes(`answered ${at - 1}`)) setTimeout(() => running.kill("SIGKILL"), delay);
    });
    const record = join(dir, encodeURIComponent(`notes/a/step/${at}`));
    while (kind === "file" && !over) {
      if (existsSync(record)) {
        for (let n = 0; n < delay; n++) await new Promise((resolve) => setImmediate(resolve));
        running.kill("SIGKILL");
        break;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    await exit;
    const answered = Number(/answered (\d+)\n(?![^]*answered)/.exec(out)?.[1] ?? 0);
    const again = spawnSync("node", [child, kind, dir, "count"], { encoding: "utf8" }).stdout.trim();
    const held = /^held (\d+)/.exec(again);
    return held === null ? `cannot open: ${again}` : Number(held[1]) >= answered ? "whole" : "lost an answered save";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const sweep = async (kind: "file" | "sqlite") => {
  const all: Array<string> = [];
  const points = Array.from({ length: 10 }, (_, n) => [2 + (n % 3), kind === "file" ? n : n * 9] as const);
  await Promise.all([0, 1].map(async (lane) => {
    for (let n = lane; n < points.length; n += 2) all.push(await round(kind, ...points[n]!));
  }));
  return all;
};

it("BREAKS T2 on upstream's file store: a kill during the one write leaves half a record, and the process never opens again", async () => {
  const all = await sweep("file");
  const torn = all.filter((each) => each !== "whole");
  console.log(`file store: ${torn.length} of ${all.length} kills left a process that cannot open. ${torn[0] ?? ""}`);
  if (process.env["SHOW"] !== undefined) return expect(torn).toEqual([]);
  expect(torn.length).toBeGreaterThan(0);
}, 60_000);

it("HOLDS T2 on upstream's SQLite store: the same kills, and every answered save is there", async () => {
  expect((await sweep("sqlite")).filter((each) => each !== "whole")).toEqual([]);
}, 60_000);
