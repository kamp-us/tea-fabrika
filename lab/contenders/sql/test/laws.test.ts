// The two laws Kalfa already holds (.kalfa/guidelines/practice/saved-state.md), asked of this model.
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { DatabaseSync } from "node:sqlite";
import { expect } from "vitest";
import { Process } from "../kernel.ts";
import { Notes } from "../programs/notes.ts";
import { tempFile } from "./support.ts";

const script = [
  { id: "1", input: "save", payload: { text: "buy tea" } },
  { id: "2", input: "save", payload: { text: "fix src/a.ts" } },
  { id: "3", input: "archive", payload: { id: 1 } },
  { id: "4", input: "undo", payload: {} },
  { id: "5", input: "find", payload: { text: "tea" } },
  { id: "6", input: "redo", payload: {} },
  { id: "7", input: "save", payload: { text: "last" } },
  { id: "8", input: "find", payload: { text: "" } },
] as const;

// Everything durable, as text. The same dump that would carry a process to another machine.
const dump = (filename: string) => {
  const db = new DatabaseSync(filename);
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{ name: string }>)
    .map((row) => row.name)
    .filter((name) => !name.startsWith("kalfa_migrations") && !name.startsWith("sqlite_"));
  const text = tables.map((name) => `${name}: ${JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all())}`);
  db.close();
  return text.join("\n");
};

it.effect("Law 1: a stop at every message is the same run as no stop", () =>
  Effect.gen(function* () {
    const straight = tempFile("law-straight");
    yield* Effect.scoped(
      Effect.gen(function* () {
        const notes = yield* Process.open(Notes, { filename: straight });
        for (const message of script) yield* notes.send(message as any);
      }),
    );
    const stopped = tempFile("law-stopped");
    for (const message of script) {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const notes = yield* Process.open(Notes, { filename: stopped }); // a new process for each message
          yield* notes.send(message as any);
        }),
      );
    }
    expect(dump(stopped)).toBe(dump(straight));
    expect(dump(straight)).toContain("found");
  }),
);
// Law 2 (a replay never repeats work that only the outside world can do) is the T5 test in host.test.ts:
// the host's answer is one handled input, and a third start does not ask again. There is no replay in this model.
