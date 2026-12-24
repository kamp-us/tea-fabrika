// T2 and T4 with real processes, a real file and a real SIGKILL.
import { spawn as start } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

import { random } from "../../../conformance/model.ts";

const child = join(dirname(fileURLToPath(import.meta.url)), "child.ts");
const run = (args: ReadonlyArray<string>, killAfter?: number) =>
  new Promise<{ lines: Array<string>; signal: string | null }>((resolve) => {
    const p = start(process.execPath, ["--no-warnings", child, ...args], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    p.stdout.on("data", (chunk) => {
      const first = out === "";
      out += chunk;
      if (first && killAfter !== undefined) setTimeout(() => p.kill("SIGKILL"), killAfter);
    });
    p.on("close", (_code, signal) => resolve({ lines: out.split("\n").filter(Boolean), signal }));
  });
const log = (file: string) => {
  const db = new DatabaseSync(file);
  const commits = db.prepare("SELECT line FROM journal WHERE process = 'n' ORDER BY seq").all().map((r: any) => JSON.parse(r.line));
  db.close();
  return commits as Array<{ seq: number; input: string; events: Array<{ name: string; payload: any }> }>;
};

it("K1 thirty SIGKILLs while it writes: nothing confirmed is lost, nothing is said twice, no step is torn", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "kill9-")), "j.sqlite");
  const next = random(9);
  const last = 100_000;
  const confirmed = new Set<string>();
  let kills = 0;
  let unconfirmed = 0;
  let from = 0;
  for (let life = 0; life < 30; life++) {
    const { lines, signal } = await run([file, "n", String(from), String(last)], Math.floor(next() * 60));
    if (signal === "SIGKILL") kills++;
    for (const line of lines) confirmed.add(line);
    const commits = log(file);
    unconfirmed += commits.length - confirmed.size; // landed, but the sender never heard
    expect(commits.map((c) => c.seq)).toEqual(commits.map((_, i) => i));
    const inputs = commits.map((c) => c.input);
    expect(new Set(inputs).size).toBe(inputs.length);
    for (const id of confirmed) expect(inputs).toContain(id);
    from = confirmed.size; // the sender goes on after the last answer it got, so it repeats what landed unheard
  }
  const commits = log(file);
  for (const c of commits) {
    const names = c.events.map((e) => e.name);
    if (names.includes("notes/saved")) expect(names).toEqual(["sequence/noteIds/took", "notes/saved"]);
  }
  const ids = commits.flatMap((c) => c.events.filter((e) => e.name === "notes/saved").map((e) => e.payload.id));
  expect(ids).toEqual(ids.map((_, i) => `n${i + 1}`));
  expect(kills).toBe(30);
  process.stderr.write(`K1: ${kills} kills, ${commits.length} commits, ${unconfirmed} landed with no answer and were sent again\n`);
}, 120_000);

it("K2 two live copies in two OS processes on one log: every input once, no id twice, the loser starts again", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "copies-")), "j.sqlite");
  await run([file, "n", "0", "1"]);
  const [a, b] = await Promise.all([run([file, "n", "0", "400", "a"]), run([file, "n", "0", "400", "b"])]);
  const commits = log(file);
  expect(commits.length).toBe(801);
  expect(new Set(commits.map((c) => c.input)).size).toBe(801);
  const ids = commits.flatMap((c) => c.events.filter((e) => e.name === "notes/saved").map((e) => e.payload.id));
  expect(new Set(ids).size).toBe(ids.length);
  const stale = [a, b].map((r) => Number(r.lines.at(-1)!.split(" ")[1]));
  expect(stale[0]! + stale[1]!).toBeGreaterThan(0); // they really met
  process.stderr.write(`K2: stale restarts ${stale.join(" and ")}\n`);
}, 120_000);
