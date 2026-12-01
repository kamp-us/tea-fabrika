import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import { Effect, Layer, Tracer } from "effect";
import * as Schema from "effect/Schema";
import { TestClock } from "effect/testing";

import type { Sql } from "../Sql.ts";
import { Doorbell } from "./Ledger.ts";
import { PAGE, type Line } from "./Log.ts";
import { nodeSql } from "./NodeSqlite.ts";
import { Referee } from "./Referee.ts";
import * as RefereeSql from "./RefereeSql.ts";

const folder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "ledger-read-lag-"))),
  (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
);

const line: Line = {
  by: "test-writer",
  for: "test-person",
  sentAt: "2026-11-07T21:10:01.204Z",
  seen: 0,
  parent: null,
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  build: "test",
  _tag: "saved",
  body: "test-body",
};

it.effect.prop(
  "K7: paged span lag counts past the page across global rev gaps",
  [Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 12 }))],
  ([extra]) => {
    const reads: Tracer.NativeSpan[] = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        if (options.name === "ledger.read") reads.push(span);
        return span;
      },
    });
    return Effect.gen(function* () {
      const actual = nodeSql(yield* TestDatabase.make(join(yield* folder, "ledger.db")));
      const metadata: string[] = [];
      const sql: Sql = {
        ...actual,
        exec: (query, ...params) => {
          if (query.includes("sum(rev > ?)") || query.includes("SELECT rev, pos FROM entries")) metadata.push(query);
          return actual.exec(query, ...params);
        },
      };
      const doorbell = Layer.succeed(Doorbell, { ring: () => Effect.void });
      const ledger = yield* Effect.service(Referee).pipe(
        Effect.provide(RefereeSql.layer(sql).pipe(Layer.provide(doorbell))),
      );
      const count = PAGE + extra;
      yield* TestClock.setTime(1_000);
      for (let index = 0; index < count; index++) {
        yield* ledger.append("gap", `id-${index}`, line);
        yield* ledger.append("test", `id-${index}`, line);
      }
      yield* TestClock.setTime(1_037);
      const head = 2 * count;
      for (const { stream, after, top, lag } of [
        { stream: "empty", after: 0, top: 0, lag: 0 },
        { stream: "test", after: 0, top: head, lag: count },
        { stream: "test", after: 3, top: head, lag: count - 1 },
        { stream: "test", after: 2 * extra, top: head, lag: PAGE },
        { stream: "test", after: 2 * PAGE, top: head, lag: extra },
        { stream: "test", after: head, top: head, lag: 0 },
        { stream: "test", after: head + 3, top: head, lag: 0 },
      ]) {
        const rows = yield* ledger.read(stream, after, "test-reader");
        const span = reads.at(-1)?.attributes;
        expect(rows.map(({ rev }) => rev)).toEqual(
          Array.from({ length: Math.min(lag, PAGE) }, (_, i) => 2 * (Math.floor(after / 2) + i + 1)),
        );
        expect(["after", "head", "lag", "rows", "visible_ms"].map((key) => span?.get(`fab.ledger.${key}`))).toEqual([
          after,
          top,
          lag,
          Math.min(lag, PAGE),
          lag === 0 ? undefined : 37,
        ]);
      }
      expect(metadata).toEqual(
        Array(7).fill("SELECT rev, pos FROM entries WHERE stream = ? ORDER BY rev DESC LIMIT 1"),
      );
    }).pipe(Effect.withTracer(tracer));
  },
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 8 }) } },
);
