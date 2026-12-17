import { DatabaseSync } from "node:sqlite";

import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Effect, Result, Schema } from "effect";

import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Sql } from "../Sql.ts";
import { BadRow, GatewayError } from "./GatewayError.ts";
import { gatewayStore } from "./GatewayStore.ts";

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

const gatewaySchema = [
  { name: "gateway_bindings", type: "table" },
  { name: "gateway_delivered_trace", type: "index" },
  { name: "gateway_pending", type: "table" },
  { name: "gateway_spent", type: "table" },
  { name: "gateway_spent_until", type: "index" },
  { name: "gateway_starts", type: "table" },
  { name: "gateway_state", type: "table" },
];
const schemaNames = gatewaySchema.map(({ name }) => name);
const inventory = (raw: Sql) =>
  raw.exec("SELECT name, type FROM sqlite_schema WHERE name GLOB 'gateway_*' ORDER BY name");
const createdName = (query: string) =>
  /^CREATE (?:TABLE|INDEX) IF NOT EXISTS (gateway_\w+)/i.exec(query)?.[1];

const observe = (raw: Sql) => {
  const queries: Array<string> = [];
  let transactions = 0;
  const sql: Sql = {
    ...raw,
    exec: (query, ...params) => {
      queries.push(query);
      return raw.exec(query, ...params);
    },
    transaction: (step) => {
      transactions++;
      return raw.transaction(step);
    },
  };
  const checkStep = (phase: string, creates: ReadonlyArray<string>) => {
    const names = queries
      .splice(0)
      .flatMap((query) => createdName(query) ?? [])
      .sort();
    expect(names, `${phase}: gateway creates`).toEqual(creates);
    expect(transactions, `${phase}: transactions`).toBe(1);
    transactions = 0;
  };
  const checkUnused = () => {
    expect(queries, "SQL before the first step executes").toEqual([]);
    expect(transactions, "transactions before the first step executes").toBe(0);
  };

  return { sql, checkStep, checkUnused };
};

it.effect.prop(
  "T2969 L1: each store sends its schema on the first executed step only",
  {
    value: Schema.Int.check(Schema.isBetween({ minimum: -16, maximum: 16 })),
    warmCalls: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 8 })),
  },
  ({ value, warmCalls }) =>
    Effect.gen(function* () {
      const raw = nodeSql(yield* memory);
      const sent = observe(raw);
      const store = gatewayStore(sent.sql);
      const increment = () => {
        const next = (store.get("fixture", Schema.Int) ?? value - 1) + 1;
        store.set("fixture", Schema.Int, next);
        return next;
      };
      const first = store.atomic(increment);
      sent.checkUnused();

      expect(yield* first).toBe(value);
      expect(inventory(raw)).toEqual(gatewaySchema);
      sent.checkStep("first step", schemaNames);
      expect(yield* first).toBe(value + 1);
      sent.checkStep("same effect again", []);

      for (let call = 2; call <= warmCalls; call++) {
        expect(yield* store.atomic(increment)).toBe(value + call);
        sent.checkStep("later step", []);
      }
    }),
  { arbitrary: { seed: 119120, runs: runsFor({ fast: 10, full: 50 }) } },
);

it.effect("scenario: T2969 L2 each new store starts cold, even on the same Sql", () =>
  Effect.gen(function* () {
    const shared = observe(nodeSql(yield* memory));
    const first = gatewayStore(shared.sql);
    yield* first.atomic(() => first.set("fixture", Schema.Int, 17));
    shared.checkStep("first store", schemaNames);

    const second = gatewayStore(shared.sql);
    expect(yield* second.atomic(() => second.get("fixture", Schema.Int))).toBe(17);
    shared.checkStep("second store on the same Sql", schemaNames);

    const independent = observe(nodeSql(yield* memory));
    const third = gatewayStore(independent.sql);
    const before = yield* third.atomic(() => {
      const value = third.get("fixture", Schema.Int);
      third.set("fixture", Schema.Int, 23);
      return value;
    });
    expect(before).toBeNull();
    independent.checkStep("independent store", schemaNames);

    for (const store of [first, second]) {
      expect(yield* store.atomic(() => store.get("fixture", Schema.Int))).toBe(17);
      shared.checkStep("warm shared store", []);
    }
    expect(yield* third.atomic(() => third.get("fixture", Schema.Int))).toBe(23);
    independent.checkStep("warm independent store", []);
  }),
);

const expectStorage = (error: GatewayError, cause: unknown) => {
  expect(error._tag).toBe("GatewayError");
  expect(error.reason._tag).toBe("Storage");
  expect(error.reason.cause).toBe(cause);
};

it.effect("scenario: T2969 L3 cold DDL, step and commit faults all roll back and allow retry", () =>
  Effect.gen(function* () {
    for (const fault of ["ddl", "step", "commit"] as const) {
      const db = yield* memory;
      const raw = nodeSql(db);
      const ddlError = new Error("fault before the last index");
      const stepError = new GatewayError({ reason: new BadRow({ cause: "fixture" }) });
      let beforeLastIndex: ReturnType<typeof inventory> = [];
      let stepReached = false;
      let writeFinished = false;
      let insertFinished = false;
      let commitError: unknown;
      let armed = true;

      if (fault === "commit") {
        raw.exec("PRAGMA foreign_keys = ON");
        raw.exec("CREATE TABLE parent (id INTEGER PRIMARY KEY)");
        raw.exec(
          "CREATE TABLE child (parent INTEGER REFERENCES parent(id) DEFERRABLE INITIALLY DEFERRED)",
        );
      }

      const sent = observe({
        ...raw,
        exec: (query, ...params) => {
          if (armed && fault === "ddl" && createdName(query) === "gateway_delivered_trace") {
            beforeLastIndex = inventory(raw);
            throw ddlError;
          }
          return raw.exec(query, ...params);
        },
        transaction: (step) => {
          if (!armed || fault !== "commit") return raw.transaction(step);

          const result = Result.try(() =>
            raw.transaction(() => {
              const answer = step();
              raw.exec("INSERT INTO child (parent) VALUES (1)");
              insertFinished = true;
              return answer;
            }),
          );
          if (Result.isSuccess(result)) return result.success;

          commitError = result.failure;
          throw commitError;
        },
      });
      const store = gatewayStore(sent.sql);
      const error = yield* Effect.flip(
        store.atomic(() => {
          stepReached = true;
          store.set("fixture", Schema.Int, 17);
          writeFinished = true;
          if (fault === "step") throw stepError;
        }),
      );
      armed = false;

      if (fault === "ddl") {
        expectStorage(error, ddlError);
        expect(beforeLastIndex).toEqual(
          gatewaySchema.filter(({ name }) => name !== "gateway_delivered_trace"),
        );
        expect(stepReached).toBe(false);
      } else if (fault === "step") {
        expect(writeFinished).toBe(true);
        expect(error).toBe(stepError);
      } else {
        expect(writeFinished).toBe(true);
        expect(insertFinished).toBe(true);
        // SQLITE_CONSTRAINT_FOREIGNKEY: the insert returned and SQLite rejected COMMIT.
        expect(commitError).toMatchObject({ errcode: 787 });
        expectStorage(error, commitError);
        expect(raw.exec("SELECT parent FROM child")).toEqual([]);
      }
      expect(inventory(raw), `${fault}: schema after rollback`).toEqual([]);
      expect(db.isTransaction, `${fault}: transaction after rollback`).toBe(false);
      sent.checkStep(fault, schemaNames);

      const before = yield* store.atomic(() => {
        const value = store.get("fixture", Schema.Int);
        store.set("fixture", Schema.Int, 23);
        return value;
      });
      expect(before, `${fault}: value at retry`).toBeNull();
      sent.checkStep(`${fault} retry`, schemaNames);
      expect(inventory(raw)).toEqual(gatewaySchema);
      expect(store.get("fixture", Schema.Int)).toBe(23);

      expect(
        yield* store.atomic(() => store.get("fixture", Schema.Int)),
        `${fault}: value after retry`,
      ).toBe(23);
      sent.checkStep(`${fault}: warm step after retry`, []);
    }
  }),
);

it.effect(
  "scenario: T2969 L4 a warm fault rolls back all its writes and leaves the store ready",
  () =>
    Effect.gen(function* () {
      const sent = observe(nodeSql(yield* memory));
      const store = gatewayStore(sent.sql);
      yield* store.atomic(() => store.set("fixture", Schema.Int, 17));
      sent.checkStep("committed first step", schemaNames);

      const failure = new Error("fault after both writes");
      const error = yield* Effect.flip(
        store.atomic(() => {
          store.set("fixture", Schema.Int, 23);
          store.set("second", Schema.Int, 29);
          throw failure;
        }),
      );
      expectStorage(error, failure);

      expect(store.get("fixture", Schema.Int)).toBe(17);
      expect(store.get("second", Schema.Int)).toBeNull();
      sent.checkStep("warm fault", []);

      expect(yield* store.atomic(() => store.get("fixture", Schema.Int))).toBe(17);
      sent.checkStep("step after warm fault", []);
    }),
);
