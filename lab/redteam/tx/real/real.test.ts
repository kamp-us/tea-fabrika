/** Real Node processes, real files, a real SIGKILL. */
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const child = join(import.meta.dirname, "child.ts");
const start = (...args: Array<string>) => spawn(process.execPath, ["--no-warnings", child, ...args], { stdio: ["ignore", "pipe", "pipe"] });
const look = (kind: string, path: string) => spawnSync(process.execPath, ["--no-warnings", child, kind, path, "look"], { encoding: "utf8" });

it("BREAKS: two processes with one id on one SQLite file both confirm their saves, and confirmed saves are gone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tx-two-"));
  const file = join(dir, "notes.db");
  spawnSync(process.execPath, ["--no-warnings", child, "sqlite", file, "save", "first", "0", "1"]);
  const acks: Array<string> = [];
  const errors: Array<string> = [];
  const run = (prefix: string) =>
    new Promise<void>((resolve) => {
      const proc = start("sqlite", file, "save", prefix, "0", "40");
      proc.stdout.on("data", (chunk: Buffer) => acks.push(...chunk.toString().split("\n").filter((line) => line.startsWith("ack")).map((line) => line.slice(4))));
      proc.stderr.on("data", (chunk: Buffer) => errors.push(chunk.toString()));
      proc.on("exit", () => resolve());
    });
  await Promise.all([run("a"), run("b")]);
  const kept: Array<string> = JSON.parse(look("sqlite", file).stdout);
  const lost = acks.filter((text) => !kept.includes(text));
  console.log(`two copies on SQLite: ${acks.length} confirmed, ${lost.length} of them gone, errors: ${errors.join().slice(0, 200) || "none"}`);
  rmSync(dir, { recursive: true });
  expect(lost.length).toBeGreaterThan(0);
}, 60_000);

it("BREAKS: on upstream's file store, a SIGKILL during the write leaves a torn record, and the process never opens again", async () => {
  let torn: string | undefined;
  let tries = 0;
  // A write is short, so it takes a few kills. Four at a time, each in its own folder.
  const one = async (attempt: number) => {
    const dir = mkdtempSync(join(tmpdir(), "tx-torn-"));
    const proc = start("files", dir, "save", "note ", "0", "400");
    await new Promise<void>((resolve) => {
      proc.stdout.on("data", (chunk: Buffer) => {
        if (chunk.toString().includes(`note ${60 + (attempt % 40)}\n`)) setTimeout(() => proc.kill("SIGKILL"), Math.random() * 6);
      });
      proc.on("exit", () => resolve());
    });
    tries++;
    const last = readdirSync(dir).map((name) => ({ name, n: Number(name.split("%2F").at(-1)) })).sort((x, y) => y.n - x.n)[0]!;
    const bytes = statSync(join(dir, last.name)).size;
    let whole = true;
    try {
      JSON.parse(readFileSync(join(dir, last.name), "utf8"));
    } catch {
      whole = false;
    }
    if (!whole && torn === undefined) {
      const after = look("files", dir);
      torn = `record ${last.n} holds ${bytes} bytes, exit ${after.status}: ${after.stderr.split("\n")[0]}`;
    }
    rmSync(dir, { recursive: true });
  };
  for (let round = 0; round < 15 && torn === undefined; round++) await Promise.all([0, 1, 2, 3].map((k) => one(round * 4 + k)));
  console.log(`torn after ${tries} kills: ${torn}`);
  expect(torn).toMatch(/exit 1/);
}, 90_000);
