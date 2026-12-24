/**
 * Real Node processes on one SQLite file. It sends SIGKILL to its own children, so it runs only when asked:
 * REAL=1 npx vitest run contenders/today/real
 */
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { folder, rows } from "../test/support.ts";

const script = fileURLToPath(new URL("./child.ts", import.meta.url));
const copy = (file: string, who: string, first: number, count: number) => {
  const child = spawn(process.execPath, [script, file, who, String(first), String(count)], { stdio: ["ignore", "pipe", "pipe"] });
  const lines: Array<string> = [];
  let errors = "";
  child.stdout.on("data", (text) => lines.push(...String(text).split("\n").filter(Boolean)));
  child.stderr.on("data", (text) => (errors += text));
  const ended = new Promise<void>((resolve) => child.on("exit", () => resolve()));
  const until = async (n: number) => {
    while (lines.length < n && child.exitCode === null && child.signalCode === null) await new Promise((r) => setTimeout(r, 2));
  };
  return { child, lines, ended, until, errors: () => errors, done: () => lines.filter((l) => l.startsWith("done ")).map((l) => l.slice(5)) };
};
/** The notes as the last saved step has them, and every `saved` event ever said. */
const texts = (dir: string) => {
  const steps = rows(dir, "journal/p").filter((row: any) => row.body?.record?.msg?._tag === "step_ok") as ReadonlyArray<any>;
  const said = steps.flatMap((row) => row.body.record.msg.value.events ?? []).filter((e: any) => e.name === "saved");
  return { said: said.map((e: any) => e.data.text as string), ids: said.map((e: any) => e.data.id as number) };
};

describe.skipIf(!process.env["REAL"])("real processes", () => {
  it("two live copies on one file: no confirmed save is lost or done twice", async () => {
    const dir = folder();
    const file = join(dir, "ledger.db");
    const a = copy(file, "a", 0, 300);
    await a.until(11);
    const b = copy(file, "b", 0, 40);
    await b.ended;
    // The first copy lost the journal when the second one opened. Once the second is gone, nobody does its inputs.
    const stop = setTimeout(() => a.child.kill("SIGKILL"), 5_000);
    await a.ended;
    clearTimeout(stop);
    expect(rows(dir, "supervisor/p").some((row) => row.type === "taken_over")).toBe(true);
    const { said, ids } = texts(dir);
    // Both were at work at once: the first copy was told of saves that landed among the second one's.
    const firstB = said.findIndex((text) => text.startsWith("b-"));
    const amid = said.slice(firstB, said.findLastIndex((text) => text.startsWith("b-"))).filter((text) => a.done().includes(text)).length;
    const report = { amid,  a: a.lines.slice(-2), b: b.lines.slice(-2), aDone: a.done().length, bDone: b.done().length, said: said.length, errors: (a.errors() + b.errors()).slice(0, 600) };
    process.stderr.write(JSON.stringify(report, null, 1) + "\n");
    expect(b.done().length, JSON.stringify(report)).toBe(40);
    expect(amid).toBeGreaterThan(0);
    expect([...a.done(), ...b.done()].filter((text) => !said.includes(text))).toEqual([]);
    expect(new Set(said).size).toBe(said.length);
    expect(new Set(ids).size).toBe(ids.length);
  }, 60_000);

  it("SIGKILL at a random moment, 30 times over: every confirmed save is there once, and none has another's id", async () => {
    const dir = folder();
    const file = join(dir, "ledger.db");
    const confirmed: Array<string> = [];
    let next = 0;
    let sent = 0;
    for (let life = 0; life < 30; life++) {
      const one = copy(file, "s", next, 1000);
      await one.until(1);
      await new Promise((r) => setTimeout(r, 60 + ((life * 37) % 150)));
      one.child.kill("SIGKILL");
      await one.ended;
      confirmed.push(...one.done());
      next += one.done().length; // The one that was not confirmed is sent again under its id.
      sent++;
    }
    const last = copy(file, "s", next, 1);
    await last.ended;
    confirmed.push(...last.done());
    const { said, ids } = texts(dir);
    process.stderr.write(JSON.stringify({ sent, confirmed: confirmed.length, said: said.length }) + "\n");
    expect(confirmed.length).toBeGreaterThan(60);
    expect(said).toEqual(confirmed); // the same notes, in the same order, each once
    expect(ids).toEqual(ids.map((_, i) => i + 1));
  }, 90_000);
});
