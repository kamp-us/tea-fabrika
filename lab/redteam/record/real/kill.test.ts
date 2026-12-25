/** Thirty real SIGKILLs while a snapshot is saved every third step. Nothing confirmed is lost, and the snapshot agrees with the records. */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, Stream } from "effect";
import { SqlClient } from "effect/sql";
import { expect, it } from "vitest";
import { Process } from "../../../candidates/record/program/index.ts";
import { NotesImpl, notes } from "../../../candidates/record/programs/Notes.ts";
import { State } from "../../../candidates/record/state/index.ts";
import * as StoreSql from "../../../candidates/record/store-sql/StoreSql.ts";

it("30 kills, a snapshot every 3 steps", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "record-kill-")), "n.db");
  const confirmed: Array<string> = [];
  for (let life = 0; life < 30; life++)
    await new Promise<void>((done) => {
      const child = spawn(process.execPath, ["--no-warnings", join(import.meta.dirname, "child.ts"), file, String(life)], { stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.on("data", (chunk) => {
        if (text === "") setTimeout(() => child.kill("SIGKILL"), 3 + ((life * 13) % 40));
        text += chunk;
      });
      child.on("close", () => (confirmed.push(...text.split("\n").slice(1, -1)), done()));
    });
  const look = Effect.scoped(
    Effect.gen(function* () {
      const p = yield* Process.make(NotesImpl, { id: "notes" });
      const records = yield* Stream.runCollect(p.journal.records());
      return { all: yield* p.query(State.entries(notes)), ids: records.map((record) => record.id), undo: yield* p.send("undo", {}) };
    }),
  );
  const layer = StoreSql.layer.pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })));
  const { ids, replayed, snapped } = await Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const snapped = yield* look;
      yield* sql`DELETE FROM kalfa_record WHERE seq = (SELECT max(seq) FROM kalfa_record)`; // the undo of the look itself
      yield* sql`DELETE FROM kalfa_snapshot`;
      return { snapped, replayed: yield* look, ids: snapped.ids };
    }).pipe(Effect.provide(layer), Effect.scoped),
  );
  console.log(`${confirmed.length} confirmed steps, ${ids.length} records`);
  expect(confirmed.filter((id) => !ids.includes(id))).toEqual([]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.length - confirmed.length).toBeLessThanOrEqual(30); // at most the one whose answer each kill cut off
  expect(replayed.all).toEqual(snapped.all);
  expect(replayed.undo).toEqual(snapped.undo);
}, 60_000);
