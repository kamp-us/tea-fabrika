import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { it } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import { expect } from "vitest";
import { Store } from "../state/index.ts";
import { laws } from "../state/laws.ts";
import * as StoreSql from "../store-sql/StoreSql.ts";

const sqlite = (filename: string) =>
  Effect.map(Layer.build(Layer.fresh(StoreSql.layer.pipe(Layer.provide(SqliteClient.layer({ filename }))))), Context.get(Store.Store));

it.effect("the store laws hold in memory", () => {
  const disk = new Store.Disk();
  return laws(Store.makeMemory(disk), Store.makeMemory(disk));
});
it.effect("the store laws hold on a SQLite file, with two connections to it", () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(Effect.sync(() => mkdtempSync(join(tmpdir(), "kalfa-"))), (dir) => Effect.sync(() => rmSync(dir, { recursive: true })));
    yield* laws(yield* sqlite(join(dir, "a.db")), yield* sqlite(join(dir, "a.db")));
  }));
it.effect("the laws can fail: a store that overwrites, one that forgets ids, one that keeps an old snapshot", () =>
  Effect.gen(function* () {
    const real = () => Store.makeMemory();
    const broken = [
      (() => { const s = real(); const held = new Map<string, Array<string>>(); return { ...s, append: (j: string, e: Store.Entry) => Effect.andThen(s.append(j, e), Effect.sync(() => { const all = held.get(j) ?? []; all[e.seq - 1] = e.text; held.set(j, all); return true; })), read: (j: string, a: number, n: number) => Effect.sync(() => (held.get(j) ?? []).slice(a, a + n)) }; })(),
      (() => { const s = real(); return { ...s, append: (j: string, e: Store.Entry) => s.append(j, { ...e, id: undefined }) }; })(),
      (() => { const s = real(); let last: string | undefined; return { ...s, saveSnapshot: (_: string, __: number, text: string) => Effect.sync(() => void (last = text)), loadSnapshot: (j: string) => Effect.sync(() => (j === "a" ? last : undefined)) }; })(),
    ];
    const names = yield* Effect.forEach(broken, (store) => Effect.map(Effect.flip(laws(store, store)), (error) => (error as { law?: string }).law));
    expect(names).toEqual([
      "a place that is taken is refused, and what stands there stays",
      "an id that was used is refused, at any place",
      "a later snapshot stands, and an earlier one never takes its place",
    ]);
  }));
