/** Real processes, a real file and a real SIGKILL at random moments. */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const world = new URL("./world.ts", import.meta.url).pathname;
const life = (dir: string, total: number, name: string, killAfter?: number, waitFor?: string) =>
  new Promise<{ readonly out: string; readonly killed: boolean }>((resolve) => {
    const child = spawn(process.execPath, ["--no-warnings", world, dir, String(total), name], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...(waitFor === undefined ? {} : { WAIT_FOR: waitFor }) },
    });
    let out = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    child.stdout.on("data", (data) => {
      out += data;
      if (killAfter !== undefined && timer === undefined && out.includes("up")) timer = setTimeout(() => child.kill("SIGKILL"), killAfter);
    });
    child.stderr.on("data", (data) => (out += data));
    child.on("close", (_code, signal) => resolve({ out, killed: signal === "SIGKILL" }));
  });
const result = (out: string) => JSON.parse(out.trim().split("\n").at(-1)!) as { notes: Array<{ id: number; text: string }>; heard: Array<string> };

it("SIGKILL at a random moment, again and again: every save once, every event heard once, in order", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sigkill-"));
  const total = 1500;
  let kills = 0;
  let last = { out: "", killed: true };
  while (last.killed) {
    last = await life(dir, total, "a", kills < 25 ? 1 + Math.floor(Math.random() * 60) : undefined);
    if (last.killed) kills++;
  }
  const { notes, heard } = result(last.out);
  const want = Array.from({ length: total }, (_, n) => `a${n}`);
  if (process.env["RATE"] === "1") console.log(`killed ${kills} times`);
  expect(kills).toBeGreaterThan(10);
  expect(notes.map((note) => note.text)).toEqual(want);
  expect(notes.map((note) => note.id)).toEqual(want.map((_, n) => n + 1));
  expect(heard).toEqual(want);
}, 90_000);

const two = async () => {
  const dir = mkdtempSync(join(tmpdir(), "two-"));
  await life(dir, 0, "warm"); // makes the table
  const lives = await Promise.all([life(dir, 60, "a", undefined, "a,b"), life(dir, 60, "b", undefined, "a,b")]);
  const final = result((await life(dir, 0, "last")).out);
  return { lives, ...final };
};
const each = (name: string) => Array.from({ length: 60 }, (_, n) => `${name}${n}`);

it("two live copies of one process on one file: every save lands once", async () => {
  const { notes } = await two();
  expect(notes.map((note) => note.text).sort()).toEqual([...each("a"), ...each("b")].sort());
  expect(new Set(notes.map((note) => note.id)).size).toBe(120);
}, 60_000);

// `KERNEL=fixed` passes this one.
(process.env["KERNEL"] === "fixed" || process.env["SHOW"] === "1" ? it : it.fails)("two live copies of a connected pair: every event is heard once", async () => {
  // The loss is a race, so four worlds run. REPORT.md says how often one world shows it.
  const worlds = await Promise.all([two(), two(), two(), two()]);
  const want = [...each("a"), ...each("b")];
  if (process.env["RATE"] === "1") console.log(`worlds that lost an event: ${worlds.filter(({ heard }) => want.some((text) => !heard.includes(text))).length} of 4`);
  expect(worlds.map(({ heard }) => want.filter((text) => !heard.includes(text)))).toEqual([[], [], [], []]);
  for (const { heard } of worlds) expect(heard.length).toBe(120);
}, 60_000);
