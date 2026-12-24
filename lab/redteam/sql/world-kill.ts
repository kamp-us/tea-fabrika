/**
 * T2 by a route the builder did not take. The builder killed one `save` at 12 calls. This kills a whole world (first
 * open and its migrations, undo, the host's answer, a tick, both deliveries) before or after a call, starts it again to
 * the end, and compares every table of every file with a run that was never killed.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";

const child = new URL("./child/world.ts", import.meta.url).pathname;
const run = (dir: string, nth: number, when: string) =>
  new Promise<{ readonly signal: string | null; readonly code: number | null; readonly out: string }>((resolve) => {
    const spawned = spawn(process.execPath, ["--no-warnings", child, dir, String(nth), when]);
    let out = "";
    spawned.stdout.on("data", (data) => (out += data));
    spawned.stderr.on("data", (data) => (out += data));
    spawned.on("close", (code, signal) => resolve({ signal, code, out }));
  });

/**
 * Every row that a program, a library or the kernel wrote. Two things are masked: the timer's due time, which is a clock
 * reading, and step numbers, which are compared by rank. A message that comes twice uses up a number, so the raw numbers
 * of a killed run do differ (`step.test.ts` shows that Undo's event says such a number out loud).
 */
const dump = (dir: string): string =>
  ["notes", "watch", "brief"].map((name) => {
    const db = new DatabaseSync(join(dir, `${name}.db`));
    const rank = new Map(db.prepare("SELECT seq FROM kalfa_inbox ORDER BY seq").all().map((row, i) => [Number(row["seq"]), i + 1]));
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'kalfa_migrations%' ORDER BY name").all();
    const text = tables.map(({ name: table }) => {
      const rows = db.prepare(`SELECT * FROM "${table}" ORDER BY rowid`).all().map((row) => {
        const step = row["step"] === undefined ? {} : { step: rank.get(Number(row["step"])) };
        const seq = table === "kalfa_inbox" ? { seq: rank.get(Number(row["seq"])) } : {};
        const payload = row["event"] === "undone" ? { payload: { step: rank.get(JSON.parse(String(row["payload"])).step) } } : {};
        return { ...row, ...step, ...seq, ...payload };
      });
      return `${name}.${table}: ${JSON.stringify(rows)}`;
    });
    db.close();
    return text.join("\n");
  }).join("\n").replace(/\b1\d{12}\b/g, "<time>");

/** Kills at every `step`th point from `from` on, so that several files share the work. */
export const worldKill = (from: number, step: number): void => {
  it(`SIGKILL in a whole world, points ${from}, ${from + step}, ${from + 2 * step}, ...: restarted, it ends as if never killed`, async () => {
    const root = mkdtempSync(join(tmpdir(), "redteam-world-"));
    const { mkdirSync } = await import("node:fs");
    const fresh = (name: string) => { const dir = join(root, name); mkdirSync(dir); return dir; };
    const straight = fresh("straight");
    const calls = Number((await run(straight, 0, "never")).out);
    const want = dump(straight);
    const wrong: Array<string> = [];
    let kills = 0;
    let askedAgain = 0;
    for (let point = from; point < calls * 2; point += step) {
      const [nth, when] = [Math.floor(point / 2) + 1, point % 2 === 0 ? "before" : "after"];
      const dir = fresh(`${nth}-${when}`);
      const died = await run(dir, nth, when);
      if (died.signal !== "SIGKILL") { wrong.push(`${nth} ${when}: not killed (${died.code}) ${died.out}`); continue; }
      kills++;
      const again = await run(dir, 0, "never");
      if (again.code !== 0) wrong.push(`${nth} ${when}: does not start again: ${again.out.split("\n")[0]}`);
      else if (dump(dir) !== want) {
        const [is, was] = [dump(dir).split("\n"), want.split("\n")];
        wrong.push(`${nth} ${when}: ${is.filter((line, i) => line !== was[i]).join(" | ")}`);
      }
      if (existsSync(join(dir, "asked")) && readFileSync(join(dir, "asked"), "utf8").length > 2) askedAgain++;
      rmSync(dir, { recursive: true, force: true });
    }
    if (process.env["SHOW"] !== undefined) process.stderr.write(`${calls} storage calls, ${kills} kills here, ${wrong.length} wrong, host asked again in ${askedAgain}\n`);
    rmSync(root, { recursive: true, force: true });
    expect(wrong).toEqual([]);
  }, 300_000);
};
