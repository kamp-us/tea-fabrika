// Two copies of the app over one file, as real processes. See copy.ts for what each copy does.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { stored } from "../lab.ts";

const script = join(import.meta.dirname, "copy.ts");
const place = () => {
  const dir = mkdtempSync(join(tmpdir(), "redteam-copies-"));
  writeFileSync(join(dir, "log"), "");
  return { db: join(dir, "db.sqlite"), log: join(dir, "log") };
};
const copy = (env: Record<string, string>, args: Array<string | number>): { child: ChildProcess; done: Promise<string> } => {
  const child = spawn(process.execPath, ["--no-warnings", script, ...args.map(String)], { env: { ...process.env, ...env } });
  let out = "";
  child.stdout!.on("data", (d) => (out += d));
  return { child, done: new Promise((resolve) => child.on("exit", () => resolve(out.trim()))) };
};
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

const paced = async (envA: Record<string, string>, envB: Record<string, string>) => {
  const { db } = place();
  const at = Date.now() + 5000;
  const outs = await Promise.all([copy(envA, [db, "A", at, "paced", 250, 12]).done, copy(envB, [db, "B", at, "paced", 250, 12]).done]);
  const replies = outs.flatMap((o) => JSON.parse(o) as Array<{ sent: string; got: string }>);
  const kept = new Set((stored(db, "Notes/mine/notes") as Array<{ text: string }>).map((n) => n.text));
  return {
    sent: replies.length,
    right: replies.filter((r) => r.got === r.sent).length,
    neverStored: replies.filter((r) => !kept.has(r.sent)).length,
    anotherCallersNote: replies.filter((r) => /^[AB]-/.test(r.got) && r.got !== r.sent).length,
    noReply: replies.filter((r) => r.got === "NO REPLY").length,
  };
};

describe.concurrent("two copies on one file", () => {
  it("as the kernel ships it: accepted saves vanish and callers get each other's notes (message ids collide)", async () => {
    const r = await paced({}, {});
    console.log("two copies, kernel as shipped:", JSON.stringify(r));
    expect(r.neverStored + r.anotherCallersNote).toBeGreaterThan(0);
  }, 60_000);

  it("control: an address of its own for each copy, and SQL locks. Nothing is lost", async () => {
    await later(100);
    const r = await paced({ RUNNERS: "sql", ADDRESS: "1" }, { RUNNERS: "sql", ADDRESS: "2" });
    console.log("two copies, own addresses and SQL locks:", JSON.stringify(r));
    expect(r).toEqual({ sent: 500, right: 500, neverStored: 0, anotherCallersNote: 0, noReply: 0 });
  }, 60_000);

  it("the price of that control: after a SIGKILL the next start waits for the dead copy's lock", async () => {
    const { db, log } = place();
    const a = copy({ RUNNERS: "sql", ADDRESS: "1" }, [db, "A", 0, "watch", 60_000]);
    await later(3000);
    a.child.kill("SIGKILL");
    await a.done;
    const t = Date.now();
    await copy({ RUNNERS: "sql", ADDRESS: "2" }, [db, "B", 0, "job", "k", 0, log]).done;
    console.log("first reply after a kill, with own addresses:", Date.now() - t, "ms");
    expect(Date.now() - t).toBeGreaterThan(20_000);
  }, 90_000);

  it("a second copy that starts while steps wait: a transactional body runs twice, its state lands once", async () => {
    const { db, log } = place();
    const a = copy({}, [db, "A", 0, "mixed", 100, log]);
    await later(2000);
    await Promise.all([a.done, copy({}, [db, "B", 0, "watch", 4500]).done]);
    const bodies = readFileSync(log, "utf8").trim().split("\n").length;
    console.log(`50 transactional steps: ${bodies} bodies ran, the state says ${stored(db, "Job/j/count")}`);
    expect(bodies).toBeGreaterThan(50);
    expect(stored(db, "Job/j/count")).toBe(50);
  }, 60_000);
});
