// T2. The strongest evidence we can give: a real child process, killed with SIGKILL at every storage call of a step.
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { expect } from "vitest";
import { Process } from "../kernel.ts";
import { Notes } from "../programs/notes.ts";
import { tempFile } from "./support.ts";

const child = new URL("./crash-child.ts", import.meta.url).pathname;
const run = (filename: string, nth: number, when: string) =>
  spawnSync(process.execPath, ["--no-warnings", child, filename, String(nth), when], { encoding: "utf8" });

// What a fresh reader sees in the bytes on disk, before any recovery code runs.
const raw = (filename: string) => {
  const db = new DatabaseSync(filename);
  const one = (sql: string) => Number(Object.values(db.prepare(sql).get() ?? { n: 0 })[0]);
  const state = db.prepare("SELECT state FROM kalfa_inbox WHERE id = 'crash-me'").get() as { state: string } | undefined;
  const seen = {
    inbox: state?.state ?? "absent",
    notes: one("SELECT count(*) FROM note WHERE text = 'second'"),
    saved: one("SELECT count(*) FROM kalfa_outbox WHERE payload LIKE '%second%'"),
    sequence: one("SELECT last FROM sequence WHERE name = 'notes/ids'"),
    undo: one("SELECT count(*) FROM undo_log"),
  };
  db.close();
  return seen;
};

it.effect(
  "T2: SIGKILL at every storage call of a step: the step is whole or absent, the input is not lost, the event is said once",
  () =>
    Effect.gen(function* () {
      const clean = run(tempFile("crash-clean"), 0, "never");
      expect(clean.status).toBe(0);
      const { calls, log } = JSON.parse(clean.stdout) as { calls: number; log: Array<string> };
      expect(calls).toBeGreaterThan(8);
      const outcomes: Array<string> = [];
      for (const when of ["before", "after"]) {
        for (let nth = 1; nth <= calls; nth++) {
          const filename = tempFile(`crash-${when}-${nth}`);
          const died = run(filename, nth, when);
          expect(died.signal).toBe("SIGKILL");

          // 1. The bytes on disk: all of the step or none of it.
          const seen = raw(filename);
          const whole = { inbox: "handled", notes: 1, saved: 1, sequence: 2, undo: 2 };
          const none = { notes: 0, saved: 0, sequence: 1, undo: 1 };
          if (seen.inbox === "handled") expect(seen).toEqual(whole);
          else expect(seen).toEqual({ inbox: seen.inbox, ...none });
          expect(["absent", "pending", "handled"]).toContain(seen.inbox);
          outcomes.push(`${when} ${nth} [${log[nth - 1]}]: ${seen.inbox}`);

          // 2. After a restart, and after the sender sends the same message again (it never got an answer):
          //    one note, one event, the next id.
          yield* Effect.scoped(
            Effect.gen(function* () {
              const notes = yield* Process.open(Notes, { filename });
              const said = yield* notes.send({ id: "crash-me", input: "save", payload: { text: "second" } });
              expect(said).toEqual([{ event: "saved", payload: { note: { id: 2, text: "second" } } }]);
            }),
          );
          expect(raw(filename)).toEqual(whole);
        }
      }
      // All three outcomes were really seen, so the loop did cover before, inside and after the step.
      expect(outcomes.some((line) => line.endsWith("absent"))).toBe(true);
      expect(outcomes.some((line) => line.endsWith("pending"))).toBe(true);
      expect(outcomes.some((line) => line.endsWith("handled"))).toBe(true);
      console.log(outcomes.join("\n"));
    }),
  120_000,
);
