// The prototype's report says that on "a store that cannot commit several rows at once, such as today's Ledger, the whole
// model is gone". Here is its step on that Ledger. First: `cd lab/redteam/sql/ledger && npm install`.
import * as MemoryLedger from "@kalfa/ledger/memory";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Effect } from "effect";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

import { conflicts, local, remote } from "./kernel.ts";
import { handlers, last, notes } from "./notes.ts";

const dir = mkdtempSync(join(tmpdir(), "redteam-ledger-"));

for (const [how, make] of [["local", local], ["remote", remote]] as const) {
  describe(`${how}: ${how === "local" ? "Ledger.transaction" : "one entry per step, with an expected revision"}`, () => {
    it("T1, T4, T6, T9: all or nothing, 100 at once, twice is once, undo by what each cell's owner said", () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const p = yield* make("p", handlers);
          expect(yield* Effect.flip(p.send("bad", "boom", {}))).toBe("boom");
          expect([yield* p.get(last), yield* p.said]).toEqual([0, []]);
          conflicts.count = 0;
          const twin = yield* make("p", handlers); // a second live copy of the same process
          yield* Effect.all(Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? p : twin).send(`m${i}`, "save", { text: `n${i}` })), { concurrency: "unbounded" });
          yield* Effect.all([p, twin, p].map((each) => each.send("same", "save", { text: "once" })), { concurrency: "unbounded" });
          expect((yield* p.get(notes)).map((note) => note.id).sort((x, y) => x - y)).toEqual(Array.from({ length: 101 }, (_, i) => i + 1));
          expect(conflicts.count).toBeGreaterThan(0); // the copies did meet
          if (process.env["SHOW"] !== undefined) process.stderr.write(`${how}: ${conflicts.count} conflicts\n`);
          yield* p.send("u1", "undo", {});
          yield* p.send("u2", "undo", {});
          expect((yield* p.get(notes)).length).toBe(99);
          expect(yield* p.get(last)).toBe(101); // the sequence is bookkeeping: it did not go back
          expect((yield* p.send("next", "save", { text: "new" }))[0]!.payload.id).toBe(102);
        }).pipe(Effect.provide(MemoryLedger.layer())) as Effect.Effect<void, unknown>,
      ), 30_000);

    it("T2: SIGKILL before and after every storage call: the step is whole or absent, and sending again completes it", async () => {
      const child = new URL("./child.ts", import.meta.url).pathname;
      const run = (file: string, nth: number, when: string) =>
        new Promise<{ signal: string | null; out: string }>((resolve) => {
          const spawned = spawn(process.execPath, ["--no-warnings", child, file, how, String(nth), when]);
          let out = "";
          spawned.stdout.on("data", (data) => (out += data));
          spawned.stderr.on("data", (data) => (out += data));
          spawned.on("close", (_code, signal) => resolve({ signal, out }));
        });
      const calls = Number((await run(join(dir, `${how}-0.db`), 0, "never")).out);
      expect(calls).toBeGreaterThan(3);
      const seen: Array<number> = [];
      const one = async (nth: number, when: string) => {
        const file = join(dir, `${how}-${when}-${nth}.db`);
        expect((await run(file, nth, when)).signal).toBe("SIGKILL");
        const db = new DatabaseSync(file);
        await Effect.runPromise(
          Effect.gen(function* () {
            const p = yield* make("p", handlers);
            const state = Effect.gen(function* () { return [(yield* p.get(notes)).length, yield* p.get(last), (yield* p.said).length]; });
            const before = yield* state;
            expect([[1, 1, 1], [2, 2, 2]]).toContainEqual(before);
            seen.push(before[0]!);
            yield* p.send("crash-me", "save", { text: "second" });
            expect(yield* state).toEqual([2, 2, 2]);
          }).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db)))) as Effect.Effect<void, unknown>,
        );
        db.close();
      };
      const points = Array.from({ length: calls }, (_, i) => [[i + 1, "before"], [i + 1, "after"]] as const).flat();
      for (let from = 0; from < points.length; from += 4) await Promise.all(points.slice(from, from + 4).map(([nth, when]) => one(nth, when)));
      expect(new Set(seen).size).toBe(2); // both outcomes were really seen
      if (process.env["SHOW"] !== undefined) process.stderr.write(`${how}: ${calls} storage calls, ${seen.length} kills, ${seen.filter((n) => n === 1).length} absent, ${seen.filter((n) => n === 2).length} whole\n`);
    }, 60_000);
  });
}
