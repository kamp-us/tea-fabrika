// What a one-laptop user pays to start: time to the first reply on a new file and on an old one, and what is on disk.
import { it } from "@effect/vitest";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import { Notes } from "../programs/notes.ts";
import { app } from "./app.ts";
import { tmpFile } from "./util.ts";

it.live("startup cost", () => {
  const file = tmpFile();
  const once = (key: string) =>
    Effect.gen(function* () {
      const started = performance.now();
      yield* (yield* Notes.client)("mine").save({ key, text: "x" });
      const first = performance.now() - started;
      const again = performance.now();
      yield* (yield* Notes.client)("mine").save({ key: `${key}b`, text: "x" });
      const sql = yield* SqlClient.SqlClient;
      const tables = yield* sql<{ name: string }>`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`;
      return { first: Math.round(first), next: Math.round(performance.now() - again), tables: tables.map((t) => t.name) };
    }).pipe(Effect.provide(app(file)));
  return Effect.gen(function* () {
    const t0 = performance.now();
    const fresh = yield* once("a");
    const freshTotal = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const warm = yield* once("b");
    const warmTotal = Math.round(performance.now() - t1);
    console.log(`startup: new file: layer + first save ${fresh.first} ms inside, ${freshTotal} ms with build and close. ` +
      `Old file: ${warm.first} ms, ${warmTotal} ms. A later save: ${warm.next} ms. Tables: ${fresh.tables.join(", ")}`);
    expect(fresh.tables).toContain("kalfa_state");
  });
});
