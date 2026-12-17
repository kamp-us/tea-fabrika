import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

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

const depths = [0, 1, PAGE - 1, PAGE, PAGE + 1, 2 * PAGE + 1];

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
          if (query.includes("sum(rev > ?)") || query.includes("SELECT rev, pos FROM entries"))
            metadata.push(query);
          return actual.exec(query, ...params);
        },
      };
      const doorbell = Layer.succeed(Doorbell, { ring: () => Effect.void });
      const ledger = yield* Effect.service(Referee).pipe(
        Effect.provide(RefereeSql.layer(sql).pipe(Layer.provide(doorbell))),
      );
      const count = PAGE + extra;
      const readAt = Effect.fnUntraced(function* (
        stream: string,
        after: number,
        top: number,
        lag: number,
      ) {
        const rows = yield* ledger.read(stream, after, "test-reader");
        const span = reads.at(-1)?.attributes;
        expect(rows.map(({ rev }) => rev)).toEqual(
          Array.from(
            { length: Math.min(lag, PAGE) },
            (_, i) => 2 * (Math.floor(after / 2) + i + 1),
          ),
        );
        expect(
          ["after", "head", "lag", "rows", "visible_ms"].map((key) =>
            span?.get(`fab.ledger.${key}`),
          ),
        ).toEqual([after, top, lag, Math.min(lag, PAGE), lag === 0 ? undefined : 37]);
      });
      let size = 0;
      const grow = Effect.fnUntraced(function* (target: number) {
        yield* TestClock.setTime(1_000);
        for (; size < target; size++) {
          yield* ledger.append("gap", `id-${size}`, line);
          yield* ledger.append("test", `id-${size}`, line);
        }
        yield* TestClock.setTime(1_037);
      });
      const cold: number[] = [];
      for (const depth of depths) {
        if (depth > count && size < count) {
          yield* grow(count);
          const head = 2 * count;
          yield* readAt("empty", 0, 0, 0);
          yield* readAt("test", 0, head, count);
          yield* readAt("test", 3, head, count - 1);
          yield* readAt("test", 2 * extra, head, PAGE);
          yield* readAt("test", 2 * PAGE, head, extra);
          yield* readAt("test", head, head, 0);
          yield* readAt("test", head + 3, head, 0);
        }
        yield* grow(depth);
        yield* readAt("test", 0, 2 * depth, depth);
        cold.push(depth);
      }
      expect(cold).toEqual(depths);
      const suffixes: number[] = [];
      for (const depth of depths) {
        const after = 2 * (size - depth) + (extra % 2);
        yield* readAt("test", after, 2 * size, depth);
        suffixes.push(depth);
      }
      expect(suffixes).toEqual(depths);
      expect(metadata.splice(0)).toEqual(
        Array(2 * depths.length + 7).fill(
          "SELECT rev, pos FROM entries WHERE stream = ? ORDER BY rev DESC LIMIT 1",
        ),
      );
    }).pipe(Effect.withTracer(tracer));
  },
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 3, full: 8 }) } },
);
