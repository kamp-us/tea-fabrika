// The same kernel on a real file: effect/sql with SQLite. A restart here is closing and opening the database.
import { it } from "@effect/vitest";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer } from "effect";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { layerSql } from "../journals.ts";
import { read, spawn } from "../kernel.ts";
import { active, Notes } from "../programs/notes.ts";

const open = (filename: string) =>
  layerSql.pipe(Layer.provide(SqliteClient.layer({ filename })));

it.effect("Notes on SQLite survives closing the database, undo included", () =>
  Effect.gen(function* () {
    const file = join(
      mkdtempSync(join(tmpdir(), "eventlog-")),
      "journal.sqlite",
    );
    yield* Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      yield* notes.send("save", { text: "one" });
      yield* notes.send("save", { text: "two" });
      yield* notes.send("undo", {});
    }).pipe(Effect.provide(open(file)));
    yield* Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
        "n1",
      ]);
      yield* notes.send("redo", {});
      yield* notes.send("save", { text: "three" });
      expect((yield* notes.query(read(active))).map((n) => n.id)).toEqual([
        "n1",
        "n2",
        "n3",
      ]);
    }).pipe(Effect.provide(open(file)));
  }),
);

it.effect(
  "two live copies of one process: the second writer is refused as Stale, it does not fork the log",
  () =>
    Effect.gen(function* () {
      const file = join(
        mkdtempSync(join(tmpdir(), "eventlog-")),
        "journal.sqlite",
      );
      yield* Effect.gen(function* () {
        const one = yield* spawn(Notes, "n");
        const two = yield* spawn(Notes, "n"); // a second copy, started by mistake
        yield* one.send("save", { text: "from one" });
        const error = yield* Effect.flip(
          two.send("save", { text: "from two" }),
        );
        expect(error._tag).toBe("Stale");
        expect((yield* one.query(read(active))).length).toBe(1);
      }).pipe(Effect.provide(open(file)));
    }),
);
