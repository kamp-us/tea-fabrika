/** The same programs over a real SQLite file, and what two copies of one process do to each other. */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { expect } from "vitest";
import { Process } from "../kalfa/index.ts";
import * as JournalSql from "../kalfa/JournalSql.ts";
import { Notes } from "../programs/Notes.ts";

it.effect("Notes over a SQLite file survives closing and opening the database", () =>
  Effect.gen(function* () {
    const filename = join(mkdtempSync(join(tmpdir(), "ideal-")), "journal.db");
    const life = <A, E>(body: (notes: Process.Process<typeof Notes.inputs>) => Effect.Effect<A, E>) =>
      Effect.flatMap(Process.make(Notes, { id: "notes-1" }), body).pipe(
        Effect.provide(JournalSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename })))),
      );
    yield* life((notes) => Effect.andThen(notes.send.save({ text: "tea" }), notes.send.save({ text: "milk" })));
    const found = yield* life((notes) => Effect.andThen(notes.send.archive({ id: 1 }), notes.send.find({ text: "" })));
    expect(found[0]?.notes.map((note) => [note.id, note.text])).toEqual([[2, "milk"]]);
  }),
);

it.effect("two copies of one process on one journal: the one that is behind fails with a conflict, reloads, and goes on", () =>
  Effect.gen(function* () {
    const filename = join(mkdtempSync(join(tmpdir(), "ideal-")), "journal.db");
    yield* Effect.gen(function* () {
      const one = yield* Process.make(Notes, { id: "notes-1" });
      const two = yield* Process.make(Notes, { id: "notes-1" });
      yield* one.send.save({ text: "from one" });
      const error = yield* Effect.flip(two.send.save({ text: "from two" }));
      expect(error).toMatchObject({ _tag: "JournalError", reason: "conflict" });
      const [saved] = yield* two.send.save({ text: "from two" }); // the failed append made it read the journal again
      expect(saved?.note.id).toBe(2);
    }).pipe(Effect.provide(JournalSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename })))));
  }),
);
