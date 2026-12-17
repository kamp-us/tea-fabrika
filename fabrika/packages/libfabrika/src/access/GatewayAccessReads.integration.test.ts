import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, vi } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import * as TestDatabase from "@kampus/vitest/TestDatabase";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";

import { Doorbell, Ledger, LedgerError } from "../ledger/Ledger.ts";
import * as LedgerSql from "../ledger/LedgerSql.ts";
import { LedgerTransaction, type LedgerTurn } from "../ledger/LedgerTransaction.ts";
import * as LedgerTransactionSql from "../ledger/LedgerTransactionSql.ts";
import { Appended, type Line, PAGE, lineFor } from "../ledger/Log.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import type { Sql, SqlValue } from "../Sql.ts";
import { eventId, MemberEvent } from "./Access.ts";
import { foldAccess } from "./AccessFold.ts";
import type * as Authorization from "./Authorization.ts";
import { ClientManager } from "./ClientManager.ts";
import * as ClientManagerLedger from "./ClientManagerLedger.ts";
import type { NotGranted } from "./SessionManager.ts";

const MEMBERS = "gateway/access";
const NOTES = "notes";
const SEED = 119120;
const laws = { arbitrary: { seed: SEED, runs: runsFor({ fast: 3, full: 8 }) } };
const boundary = [0, 1, PAGE - 1, PAGE, PAGE + 1, 2 * PAGE + 1];
const suffixSeed = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999_999 }));
const folder = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "gateway-access-reads-"))),
  (path) => Effect.sync(() => rmSync(path, { recursive: true, force: true })),
);
const file = folder.pipe(Effect.map((path) => join(path, "ledger.db")));
const quiet: Doorbell["Service"] = { ring: () => Effect.void };

const founder = (n: number) => ({
  person: `person-${n}`,
  name: `Project ${n}`,
  by: `person-key-${n}`,
  keys: [`person-key-${n}`],
  window: `window-key-${n}`,
  build: "test",
});
const found = (n: number) =>
  MemberEvent.cases.founded.make({ ...founder(n), id: founder(n).person });
const from = (n: number) => ({
  by: founder(n).by,
  for: founder(n).person,
  traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
  sentAt: "2026-11-08T04:00:00.000Z",
  seen: 0,
  parent: null,
  build: "test",
});
const plain = (n: number): Line => ({ ...from(n), _tag: "saved", body: "synthetic" });
const grant = (n: number, id: string, key: string, as: "window" | "agent" = "window") =>
  MemberEvent.cases.granted.make({
    grant: {
      id,
      key,
      for: founder(n).person,
      to: "test",
      as,
      sentAt: from(n).sentAt,
      saw: {
        code: "1234",
        label: "Test client",
        location: "test",
        method: "compare",
        check: "touch",
        has: [],
      },
    },
    signed: { signer: founder(n).by, text: "test", armored: "test" },
  });
const manager = (n: number, ledger: Ledger["Service"]) =>
  Effect.service(ClientManager).pipe(
    Effect.provide(
      ClientManagerLedger.layer(founder(n)).pipe(Layer.provide(Layer.succeed(Ledger, ledger))),
    ),
  );

// The same fixture runs at the pinned base, where the Gateway-local factory does not exist.
type Write = Parameters<typeof Authorization.appendAdmitted>[1];
type Checked = (key: string, write: Write) => Effect.Effect<Appended, LedgerError | NotGranted>;
type AuthorizationModule = typeof Authorization & {
  readonly makeAppendAdmitted?: (transaction: LedgerTransaction["Service"]) => Checked;
};
const authorization = Effect.fnUntraced(function* (transaction: LedgerTransaction["Service"]) {
  const publicModule = yield* Effect.promise(() =>
    vi.importActual<AuthorizationModule>("./Authorization.ts"),
  );
  const { makeAppendAdmitted } = existsSync(
    new URL("./internal/appendAdmitted.ts", import.meta.url),
  )
    ? yield* Effect.promise(() =>
        vi.importActual<Pick<AuthorizationModule, "makeAppendAdmitted">>(
          "./internal/appendAdmitted.ts",
        ),
      )
    : publicModule;

  return {
    factory: makeAppendAdmitted !== undefined,
    check:
      makeAppendAdmitted?.(transaction) ??
      ((key: string, write: Write) =>
        publicModule
          .appendAdmitted(key, write)
          .pipe(Effect.provideService(LedgerTransaction, transaction))),
  };
});

it.effect("K8: package entry points do not expose internal fold and turn helpers", () =>
  Effect.gen(function* () {
    const publicAuthorization = yield* Effect.promise(() => vi.importActual("./Authorization.ts"));
    const publicFold = yield* Effect.promise(() => vi.importActual("./AccessFold.ts"));
    expect(publicAuthorization).toHaveProperty("appendAdmitted");
    expect.soft(publicAuthorization).not.toHaveProperty("makeAppendAdmitted");
    expect(publicFold).toHaveProperty("foldAccess");
    expect.soft(publicFold).not.toHaveProperty("decodeMemberEntry");
    const require = createRequire(import.meta.url);
    for (const name of ["Authorization", "AccessFold"]) {
      expect(require.resolve(`@kampus/libfabrika/access/${name}`)).toBe(
        require.resolve(`./${name}.ts`),
      );
    }
    for (const name of ["appendAdmitted", "decodeMemberEntry"]) {
      expect(() => require.resolve(`@kampus/libfabrika/access/internal/${name}`)).toThrow(
        expect.objectContaining({ code: "ERR_PACKAGE_PATH_NOT_EXPORTED" }),
      );
    }
  }),
);

const place = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  stream: string,
  id: string,
  line: Line,
) {
  const placement = yield* ledger.append(stream, id, line);
  if (Appended.guards.refused(placement))
    return expect.unreachable(`${stream}/${id}: ${placement.reason}`);
  return placement.rev;
});
const put = (ledger: Ledger["Service"], n: number, event: MemberEvent) =>
  place(ledger, MEMBERS, eventId(event), lineFor(from(n), event));
const entries = (ledger: Ledger["Service"], stream = MEMBERS) =>
  Stream.runCollect(ledger.read(stream, 0));
const note = (n: number, id: string): Write => ({ stream: NOTES, id, line: plain(n) });

type ReadKind = "page" | "turn" | "behind" | "last" | "other";
type Read = {
  readonly kind: ReadKind;
  readonly after: SqlValue | undefined;
  readonly rows: number;
};
const rangeSql = /^SELECT \* FROM entries WHERE stream = \? AND rev > \? ORDER BY rev( LIMIT \?)?$/;
const lastSql = /^SELECT rev, pos FROM entries WHERE stream = \? ORDER BY rev DESC LIMIT 1$/;

const open = Effect.fnUntraced(function* (path: string, bell = quiet) {
  const db = yield* TestDatabase.make(path);
  const actual = nodeSql(db);
  const reads: Read[] = [];
  const plans = new Map<
    ReadKind,
    { query: string; params: ReadonlyArray<SqlValue>; plan: ReturnType<Sql["exec"]> }
  >();
  const turnOps: Array<readonly [string, string, number | string, boolean]> = [];
  let fault: "commit" | "page" | "decode" | undefined;
  let pagesUntilFault = 0;
  const sql: Sql = {
    ...actual,
    transaction: (step) =>
      actual.transaction(() => {
        const result = step();
        if (fault === "commit") {
          fault = undefined;
          throw new Error("test rollback before commit");
        }
        return result;
      }),
    exec: (query, ...params) => {
      const normalized = query.trim().replace(/\s+/g, " ");
      const range = rangeSql.exec(normalized);
      const membership = params[0] === MEMBERS;
      const kind =
        membership && range !== null
          ? range[1] === undefined
            ? "turn"
            : "page"
          : membership && lastSql.test(normalized)
            ? "last"
            : params[1] === MEMBERS && normalized.includes("sum(rev > ?)")
              ? "behind"
              : membership && normalized.startsWith("SELECT * FROM entries WHERE stream = ?")
                ? "other"
                : undefined;
      const after =
        kind === "page" || kind === "turn" ? params[1] : kind === "behind" ? params[0] : undefined;
      if (kind === "page" && fault === "page" && --pagesUntilFault === 0) {
        fault = undefined;
        throw new Error("test later page failure");
      }
      const rows = actual.exec(query, ...params);
      if (kind !== undefined) reads.push({ kind, after, rows: rows.length });
      if (kind !== undefined && kind !== "other" && !plans.has(kind)) {
        plans.set(kind, {
          query: normalized,
          params,
          plan: actual.exec(`EXPLAIN QUERY PLAN ${query}`, ...params),
        });
      }
      if (kind === "page" && fault === "decode" && rows.length > 1) {
        fault = undefined;
        return rows.map((row, index) =>
          index === 1 ? { ...row, _tag: "granted", body: "{}" } : row,
        );
      }
      return rows;
    },
  };
  const doorbell = Layer.succeed(Doorbell, bell);
  const ledger = yield* Effect.service(Ledger).pipe(
    Effect.provide(LedgerSql.layer(sql, { reader: "test" }).pipe(Layer.provide(doorbell))),
  );
  const stored = yield* Effect.service(LedgerTransaction).pipe(
    Effect.provide(LedgerTransactionSql.layer(sql).pipe(Layer.provide(doorbell))),
  );
  const transaction: LedgerTransaction["Service"] = {
    transact: <A>(step: (turn: LedgerTurn) => A) =>
      stored.transact((turn) =>
        step({
          ...turn,
          read: (stream, after) => {
            turnOps.push(["read", stream, after, db.isTransaction]);
            return turn.read(stream, after);
          },
          append: (stream, id, line) => {
            turnOps.push(["append", stream, id, db.isTransaction]);
            return turn.append(stream, id, line);
          },
        }),
      ),
  };
  return {
    ledger,
    transaction,
    reads,
    plans,
    turnOps,
    fault: (next: typeof fault) => {
      fault = next;
      pagesUntilFault = 2;
    },
  };
});

const fill = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  n: number,
  size: number,
  prefix: string,
) {
  for (let pos = 0; pos < size; pos++) {
    yield* place(ledger, "gaps", `${prefix}-${pos}`, plain(n));
    yield* place(ledger, MEMBERS, `${prefix}-${pos}`, plain(n));
  }
});

const ranges = (reads: Read[], kind: "page" | "turn") => reads.filter((read) => read.kind === kind);
const starts = (reads: Read[], kind: "page" | "turn") =>
  ranges(reads, kind).map((read) => read.after);
const bodies = (reads: Read[], kind: "page" | "turn") =>
  ranges(reads, kind).reduce((sum, read) => sum + read.rows, 0);

it.effect("scenario: direct SQLite receipt for cold, 20 warm, one new member and warm", () =>
  Effect.gen(function* () {
    const n = SEED;
    for (const size of [32, 2 * PAGE + 1]) {
      for (const kind of ["page", "turn"] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, reads, plans, transaction } = yield* open(yield* file);
            const clients = yield* manager(n, ledger);
            const writer = yield* manager(n, ledger);
            const { check, factory } = yield* authorization(transaction);
            const founding = found(n);
            yield* put(ledger, n, founding);
            yield* fill(ledger, n, size - 1, "seed");
            const coldHead = 2 * size - 1;
            let expected = foldAccess([founding]);
            let notes = 0;
            let globalHead = coldHead;
            const measure = Effect.fnUntraced(function* (phase: string, operations: number) {
              const first = reads.length;
              for (let index = 0; index < operations; index++) {
                if (kind === "page") {
                  expect(yield* clients.members).toEqual(expected);
                } else {
                  const write = note(n, `note-${++notes}`);
                  expect(yield* check(founder(n).window, write)).toEqual({
                    _tag: "placed",
                    rev: ++globalHead,
                    pos: notes,
                  });
                }
              }
              const selected = reads.slice(first);
              const counts = Arr.groupBy(selected, (read) => read.kind);
              const byKind = Object.entries(counts).map(([query, rows]) => ({
                query,
                calls: rows.length,
                rows: rows.reduce((sum, read) => sum + read.rows, 0),
                after0: rows.filter(({ after }) => after === 0).length,
                afterPositive: rows.filter(({ after }) => typeof after === "number" && after > 0)
                  .length,
                after: rows.map(({ after }) => after),
                returned: rows.map(({ rows }) => rows),
              }));
              console.log(JSON.stringify({ seed: n, size, kind, phase, counts: byKind }));
              return selected;
            });
            const cold = yield* measure("cold", 1);
            const warm = yield* measure("warm", 20);
            const change = grant(n, "new-member", "second-window");
            expect(yield* writer.write(change, from(n))).toEqual({
              _tag: "applied",
              rev: ++globalHead,
            });
            const changed = globalHead;
            expected = foldAccess([founding, change]);
            const catchUp = yield* measure("catch-up", 1);
            const final = yield* measure("warm-again", 1);
            const stored = yield* entries(ledger, kind === "turn" ? NOTES : MEMBERS);
            expect(stored).toHaveLength(kind === "turn" ? 23 : size + 1);
            if (kind === "turn")
              expect(stored.map(({ id }) => id)).toEqual(
                Array.from({ length: notes }, (_, i) => `note-${i + 1}`),
              );
            console.log(
              JSON.stringify({
                size,
                kind,
                plans: [...plans].filter(([query]) => query === kind || kind === "page"),
              }),
            );
            expect
              .soft(
                [cold, warm, catchUp, final].map((phase) => bodies(phase, kind)),
                `${kind} body budget`,
              )
              .toEqual([size, 0, 1, 0]);
            expect
              .soft([cold, warm, catchUp, final].map((phase) => ranges(phase, kind).length))
              .toEqual([kind === "page" ? Math.floor(size / PAGE) + 1 : 1, 20, 1, 1]);
            expect.soft(starts(warm, kind)).toEqual(Array(20).fill(coldHead));
            expect.soft(starts(catchUp, kind)).toEqual([coldHead]);
            expect.soft(starts(final, kind)).toEqual([changed]);
            expect
              .soft(
                [...cold, ...warm, ...catchUp, ...final].filter(
                  ({ kind: query }) => query === "other",
                ),
              )
              .toEqual([]);
            expect(plans.get(kind)?.plan).toEqual([
              expect.objectContaining({ detail: expect.stringContaining("stream=? AND rev>?") }),
            ]);
            if (kind === "page") {
              expect
                .soft(
                  [cold, warm, catchUp, final].map(
                    (phase) => phase.filter((read) => read.kind === "last").length,
                  ),
                )
                .toEqual([Math.floor(size / PAGE) + 1, 20, 1, 1]);
              expect.soft(plans.has("behind")).toBe(false);
              if (plans.has("last"))
                expect(plans.get("last")?.plan).toEqual([
                  expect.objectContaining({
                    detail: expect.stringContaining("entries_by_stream (stream=?)"),
                  }),
                ]);
            } else if (bodies(warm, kind) === 0) {
              expect(factory).toBe(true);
            }
          }),
        );
      }
    }
  }),
);

it.effect.prop(
  "K1: paged catch-up matches full replay at every boundary",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const seen: number[] = [];
      for (const [caseIndex, size] of boundary.entries()) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, reads } = yield* open(yield* file);
            const clients = yield* manager(n, ledger);
            const founding = found(n);
            if (size > 0) {
              yield* put(ledger, n, founding);
              yield* fill(ledger, n, size - 1, "history");
            }
            expect(yield* clients.members).toEqual(foldAccess([founding]));
            expect.soft(bodies(reads.splice(0), "page")).toBe(Math.max(size, 1));
            const head = Math.max(2 * size - 1, 1);
            expect(yield* clients.members).toEqual(foldAccess([founding]));
            expect.soft(starts(reads, "page")).toEqual([head]);
            expect.soft(bodies(reads.splice(0), "page")).toBe(0);

            const count = boundary[(n + caseIndex) % boundary.length] ?? expect.unreachable();
            seen.push(count);
            const change = grant(n, `grant-${n}`, `client-${n}`);
            if (count > 0) {
              const cut = n % count;
              yield* fill(ledger, n, cut, "before");
              yield* put(ledger, n, change);
              yield* fill(ledger, n, count - cut - 1, "after");
            }
            const expected = foldAccess(count === 0 ? [founding] : [founding, change]);
            expect(yield* clients.members).toEqual(expected);
            expect.soft(starts(reads, "page")[0]).toBe(head);
            expect.soft(ranges(reads, "page").length).toBe(Math.floor(count / PAGE) + 1);
            expect.soft(bodies(reads.splice(0), "page")).toBe(count);
            expect(yield* clients.members).toEqual(expected);
            expect.soft(starts(reads, "page")).toEqual([head + (count === 0 ? 0 : 2 * count - 1)]);
            expect.soft(bodies(reads, "page")).toBe(0);
          }),
        );
      }
      expect(seen.sort((a, b) => a - b)).toEqual(boundary);
    }),
  laws,
);

it.effect.prop(
  "K2: founding race, ledger ids and old receipt reasons survive catch-up",
  [suffixSeed],
  ([n]) => {
    const spans: Tracer.NativeSpan[] = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        if (options.name === "access.read") spans.push(span);
        return span;
      },
    });
    return Effect.gen(function* () {
      const { ledger, reads } = yield* open(yield* file);
      const other = yield* manager(n + 1, ledger);
      const winnerId = `winner-${n}`;
      const loserId = `loser-${n}`;
      const unknownId = `unknown-${n}`;
      const key = `client-${n}`;
      const winner = grant(n + 1, winnerId, key);
      const loser = grant(n + 1, loserId, key, "agent");
      const writes: Array<{ id: string; seen: number; result: Appended }> = [];
      let beforeFounding = true;
      let beforeLoser = true;
      const appendPaused = yield* Deferred.make<void>();
      const appendResume = yield* Deferred.make<void>();
      const observed: Ledger["Service"] = {
        ...ledger,
        append: (stream, id, line) =>
          Effect.gen(function* () {
            if (id === "founded" && beforeFounding) {
              beforeFounding = false;
              expect(yield* other.members).toEqual(foldAccess([found(n + 1)]));
            }
            if (id === loserId && beforeLoser) {
              beforeLoser = false;
              yield* Deferred.succeed(appendPaused, undefined);
              yield* Deferred.await(appendResume);
            }
            const result = yield* ledger.append(stream, id, line);
            writes.push({ id, seen: line.seen, result });
            return result;
          }),
      };
      const clients = yield* manager(n, observed);
      expect(writes).toEqual([]);
      const view = (events: number, keys: number, ignored: number) => {
        const attributes = spans.at(-1)?.attributes;
        expect(
          ["events", "keys", "live", "ignored"].map((key) => attributes?.get(`fab.access.${key}`)),
        ).toEqual([events, keys, keys, ignored]);
      };
      expect(yield* clients.members).toEqual(foldAccess([found(n + 1)]));
      expect(writes[0]).toEqual({
        id: "founded",
        seen: 0,
        result: { _tag: "refused", reason: "id_reused" },
      });
      view(1, 2, 0);
      reads.length = 0;
      const writing = yield* Effect.forkChild(clients.write(loser, from(n + 1)), {
        startImmediately: true,
      });
      yield* Deferred.await(appendPaused);
      expect(yield* other.write(winner, from(n + 1))).toEqual({ _tag: "applied", rev: 2 });
      const beforePeer = reads.length;
      const peer = yield* Effect.forkChild(clients.members, { startImmediately: true });
      expect
        .soft(starts(reads.slice(beforePeer), "page"), "same-layer read starts while append waits")
        .toEqual([1]);
      yield* Deferred.succeed(appendResume, undefined);
      expect(yield* Fiber.join(peer)).toEqual(foldAccess([found(n + 1), winner]));
      view(2, 3, 0);
      expect
        .soft(yield* Fiber.join(writing))
        .toEqual({ _tag: "ignored", rev: 3, reason: "not_allowed" });
      expect.soft(starts(reads.splice(0), "page")).toEqual([1, 1, 1, 1, 2]);
      expect(yield* clients.members).toEqual(foldAccess([found(n + 1), winner, loser]));
      view(3, 3, 1);
      yield* place(ledger, MEMBERS, unknownId, plain(n));
      expect
        .soft(yield* clients.write(grant(n + 1, unknownId, key, "agent"), from(n + 1)))
        .toEqual({ _tag: "refused", reason: "id_reused" });
      expect(yield* clients.write(winner, from(n + 1))).toEqual({ _tag: "applied", rev: 2 });
      expect
        .soft(yield* clients.write(loser, from(n + 1)))
        .toEqual({ _tag: "ignored", rev: 3, reason: "not_allowed" });
      expect(writes.slice(1).map(({ id, seen }) => [id, seen])).toEqual([
        [loserId, 1],
        [unknownId, 4],
        [winnerId, 4],
        [loserId, 4],
      ]);
      yield* clients.members;
      view(4, 3, 1);
      expect((yield* entries(ledger)).map(({ id, seen }) => [id, seen])).toEqual([
        ["founded", 0],
        [winnerId, 1],
        [loserId, 1],
        [unknownId, 0],
      ]);
    }).pipe(Effect.withTracer(tracer));
  },
  laws,
);

it.effect.prop(
  "K3: concurrent and failed paged catch-up never publish a partial prefix",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const { ledger, reads, fault } = yield* open(yield* file);
      const paused = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      let pauseNext = false;
      const clients = yield* manager(n, {
        ...ledger,
        read: (stream, after) =>
          ledger.read(stream, after).pipe(
            Stream.tap(() =>
              Effect.gen(function* () {
                if (pauseNext) {
                  pauseNext = false;
                  yield* Deferred.succeed(paused, undefined);
                  yield* Deferred.await(resume);
                }
              }),
            ),
          ),
      });
      const founding = found(n);
      const head = yield* put(ledger, n, founding);
      yield* clients.members;
      yield* fill(ledger, n, PAGE, "overlap");
      reads.length = 0;
      pauseNext = true;
      const first = yield* Effect.forkChild(clients.members, { startImmediately: true });
      yield* Deferred.await(paused);
      const second = yield* Effect.forkChild(clients.members, { startImmediately: true });
      expect.soft(starts(reads, "page")).toEqual([head]);
      const change = grant(n, `change-${n}`, "client");
      const changed = yield* put(ledger, n, change);
      yield* Deferred.succeed(resume, undefined);
      expect(yield* Fiber.join(first)).toEqual(foldAccess([founding, change]));
      const secondView = yield* Fiber.join(second);
      // Before the permit existed the second call could end before the independent writer.
      expect.soft(secondView).toEqual(foldAccess([founding, change]));
      expect.soft(starts(reads.splice(0), "page")).toEqual([head, changed - 1, changed]);
      expect(yield* clients.members).toEqual(foldAccess([founding, change]));
      expect.soft(starts(reads.splice(0), "page")).toEqual([changed]);

      yield* fill(ledger, n, PAGE + 1, "failed-pages");
      fault("page");
      expect((yield* Effect.flip(clients.members)).reason).toBe("storage");
      const newHead = changed + 2 * (PAGE + 1);
      reads.length = 0;
      expect(yield* clients.members).toEqual(foldAccess([founding, change]));
      expect.soft(starts(reads.splice(0), "page")).toEqual([changed, newHead - 2]);

      const last = grant(n, `last-${n}`, "last-client");
      yield* put(ledger, n, last);
      yield* fill(ledger, n, 1, "decode");
      fault("decode");
      const error = yield* Effect.flip(clients.members);
      expect(error.reason).toBe("bad_row");
      expect(error.cause).toBeDefined();
      reads.length = 0;
      expect(yield* clients.members).toEqual(foldAccess([founding, change, last]));
      expect.soft(starts(reads, "page")).toEqual([newHead]);
    }),
  laws,
);

// Rotate the suffix depths so every run exercises both sets of boundaries with a generated pairing.
const depths = (n: number) =>
  boundary.map((size, index) => ({
    size,
    count: boundary[(n + index) % boundary.length] ?? expect.unreachable(),
  }));

const seedDepth = Effect.fnUntraced(function* (ledger: Ledger["Service"], n: number, size: number) {
  if (size > 0) {
    yield* put(ledger, n, found(n));
    yield* fill(ledger, n, size - 1, "depth-history");
  }
});

const changeDepth = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  n: number,
  count: number,
) {
  if (count === 0) return [];
  const cut = n % count;
  const change = grant(n, `depth-grant-${n}`, `depth-client-${n}`);
  yield* fill(ledger, n, cut, "depth-before");
  yield* put(ledger, n, change);
  yield* fill(ledger, n, count - cut - 1, "depth-after");
  return [change];
});

it.effect.prop(
  "K3: interruption preserves the catch-up cursor at every depth",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const cases = depths(n);
      expect(cases.map(({ size }) => size)).toEqual(boundary);
      expect(cases.map(({ count }) => count).sort((a, b) => a - b)).toEqual(boundary);
      for (const { size, count } of cases) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, reads } = yield* open(yield* file);
            const paused = yield* Deferred.make<void>();
            let pause = false;
            const clients = yield* manager(n, {
              ...ledger,
              read: (stream, after) =>
                ledger.read(stream, after).pipe(
                  Stream.concat(
                    Stream.fromEffectDrain(
                      Effect.suspend(() => {
                        if (!pause) return Effect.void;
                        pause = false;
                        return Deferred.succeed(paused, undefined).pipe(
                          Effect.andThen(Effect.never),
                        );
                      }),
                    ),
                  ),
                ),
            });
            yield* seedDepth(ledger, n, size);
            expect(yield* clients.members).toEqual(foldAccess([found(n)]));
            expect(bodies(reads, "page")).toBe(Math.max(size, 1));
            const head = Math.max(2 * size - 1, 1);
            const changes = yield* changeDepth(ledger, n, count);
            const suffix = (yield* entries(ledger)).filter(({ rev }) => rev > head);
            const froms = [
              head,
              ...suffix.filter((_, index) => (index + 1) % PAGE === 0).map(({ rev }) => rev),
            ];
            expect(suffix).toHaveLength(count);
            reads.length = 0;
            pause = true;
            const reader = yield* Effect.forkChild(clients.members, { startImmediately: true });
            yield* Deferred.await(paused);
            const attempted = reads.splice(0);
            yield* Fiber.interrupt(reader);
            expect(Exit.hasInterrupts(yield* Fiber.await(reader))).toBe(true);
            expect(starts(attempted, "page")).toEqual(froms);
            expect(bodies(attempted, "page")).toBe(count);
            const expected = foldAccess([found(n), ...changes]);
            const retried = yield* clients.members;
            expect(
              starts(reads, "page"),
              "interrupted catch-up must retry at the confirmed rev",
            ).toEqual(froms);
            expect(bodies(reads.splice(0), "page")).toBe(count);
            expect(retried).toEqual(expected);
            expect(yield* clients.members).toEqual(expected);
            expect(starts(reads, "page")).toEqual([suffix.at(-1)?.rev ?? head]);
            expect(bodies(reads, "page")).toBe(0);
          }),
        );
      }
    }),
  laws,
);

it.effect.prop(
  "K4: the transactional suffix has no page limit at any depth",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const cases = depths(n);
      expect(cases.map(({ size }) => size)).toEqual(boundary);
      expect(cases.map(({ count }) => count).sort((a, b) => a - b)).toEqual(boundary);
      for (const { size, count } of cases) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { ledger, transaction, reads } = yield* open(yield* file);
            const { check } = yield* authorization(transaction);
            const key = founder(n).window;
            const write = note(n, "depth-note");
            yield* seedDepth(ledger, n, size);
            if (size === 0) {
              expect(yield* Effect.flip(check(key, write))).toMatchObject({ _tag: "NotGranted" });
            } else {
              expect(yield* check(key, write)).toEqual({ _tag: "placed", rev: 2 * size, pos: 1 });
            }
            expect(starts(reads, "turn")).toEqual([0]);
            expect(bodies(reads.splice(0), "turn")).toBe(size);
            if (size === 0) {
              yield* put(ledger, n, found(n));
              expect(yield* check(key, write)).toEqual({ _tag: "placed", rev: 2, pos: 1 });
              expect(starts(reads, "turn")).toEqual([0]);
              expect(bodies(reads.splice(0), "turn")).toBe(1);
            }
            const head = Math.max(2 * size - 1, 1);
            yield* changeDepth(ledger, n, count);
            const suffix = (yield* entries(ledger)).filter(({ rev }) => rev > head);
            expect(suffix).toHaveLength(count);
            const receipt = { _tag: "placed", rev: head + 1, pos: 1 };
            expect(yield* check(key, write)).toEqual(receipt);
            expect(starts(reads, "turn")).toEqual([head]);
            expect(bodies(reads.splice(0), "turn")).toBe(count);
            expect(yield* check(key, write)).toEqual(receipt);
            expect(starts(reads, "turn")).toEqual([suffix.at(-1)?.rev ?? head]);
            expect(bodies(reads, "turn")).toBe(0);
          }),
        );
      }
    }),
  laws,
);

it.effect.prop(
  "K4: a Gateway turn reads its suffix and checks each attempt before append",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const { ledger, transaction, turnOps, reads } = yield* open(yield* file);
      const writer = yield* manager(n, ledger);
      const { check } = yield* authorization(transaction);
      const founding = yield* put(ledger, n, found(n));
      const ignored = yield* put(ledger, n, grant(n, `ignored-${n}`, founder(n).window, "agent"));
      const filler = yield* place(ledger, MEMBERS, `unknown-${n}`, plain(n));
      const key = founder(n).window;
      const write = note(n, `note-${n}`);
      const receipt = { _tag: "placed", rev: filler + 1, pos: 1 };
      const observed = (after: number, written?: Write) => {
        expect
          .soft(turnOps.splice(0))
          .toEqual([
            ["read", MEMBERS, after, true],
            ...(written === undefined ? [] : [["append", written.stream, written.id, true]]),
          ]);
      };
      expect(yield* check(key, write)).toEqual(receipt);
      observed(0, write);
      expect(yield* check(key, write)).toEqual(receipt);
      observed(filler, write);
      const second = `client-${n}`;
      const change = grant(n, `grant-${n}`, second);
      expect(yield* writer.write(change, from(n))).toEqual({ _tag: "applied", rev: filler + 2 });
      reads.length = 0;
      const memberWrite = { stream: MEMBERS, id: `forward-${n}`, line: plain(n) };
      expect(yield* check(second, memberWrite)).toEqual({
        _tag: "placed",
        rev: filler + 3,
        pos: 5,
      });
      observed(filler, memberWrite);
      expect.soft(bodies(reads.splice(0), "turn")).toBe(1);
      expect(yield* Effect.flip(check(`unlisted-${n}`, write))).toMatchObject({
        _tag: "NotGranted",
      });
      observed(filler + 2);
      expect.soft(bodies(reads.splice(0), "turn")).toBe(1);
      expect(yield* check(key, write)).toEqual(receipt);
      observed(filler + 3, write);
      expect.soft(bodies(reads, "turn")).toBe(0);
      expect((yield* entries(ledger, NOTES)).map(({ id, body }) => [id, body])).toEqual([
        [write.id, write.line.body],
      ]);
      expect((yield* entries(ledger)).map(({ rev }) => rev)).toEqual([
        founding,
        ignored,
        filler,
        filler + 2,
        filler + 3,
      ]);

      yield* place(ledger, MEMBERS, `bad-${n}`, { ...plain(n), _tag: "granted", body: {} });
      const bad = yield* Effect.flip(check(key, note(n, "bad-row")));
      expect(bad).toMatchObject({
        _tag: "LedgerError",
        reason: "bad_row",
        cause: expect.anything(),
      });
      observed(filler + 3);
      expect(yield* Effect.flip(check(key, note(n, "bad-row-again")))).toMatchObject({
        reason: "bad_row",
      });
      observed(filler + 3);
    }),
  laws,
);

it.effect.prop(
  "K5: rollback and out-of-order bell completion cannot publish the wrong prefix",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const ringing = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      const bell = {
        ring: () =>
          Deferred.succeed(ringing, undefined).pipe(Effect.andThen(Deferred.await(finish))),
      };
      const { ledger, transaction, fault, reads } = yield* open(yield* file, bell);
      const queueEntered = yield* Deferred.make<void>();
      const queueRelease = yield* Deferred.make<void>();
      const beforePublish = yield* Deferred.make<void>();
      let pause: "before-turn" | "before-publish" | undefined;
      const { check } = yield* authorization({
        transact: <A>(step: (turn: LedgerTurn) => A) =>
          Effect.suspend(() => {
            const cut = pause;
            pause = undefined;
            const turn = transaction.transact(step);
            if (cut === "before-turn") {
              return Deferred.succeed(queueEntered, undefined).pipe(
                Effect.andThen(Deferred.await(queueRelease)),
                Effect.andThen(turn),
              );
            }
            return cut === "before-publish"
              ? turn.pipe(
                  Effect.tap(() =>
                    Deferred.succeed(beforePublish, undefined).pipe(Effect.andThen(Effect.never)),
                  ),
                )
              : turn;
          }),
      });
      const writer = yield* manager(n, ledger);
      const key = founder(n).window;
      const head = yield* put(ledger, n, found(n));
      const cold = yield* check(key, note(n, "cold"));
      if (!Appended.guards.placed(cold)) return expect.unreachable();
      const middle = yield* place(ledger, MEMBERS, "suffix", plain(n));
      const rejected = note(n, `rollback-${n}`);
      fault("commit");
      expect(yield* Effect.flip(check(key, rejected))).toMatchObject({ reason: "storage" });
      expect((yield* entries(ledger, NOTES)).map(({ id }) => id)).toEqual(["cold"]);
      reads.length = 0;
      expect(yield* ledger.wait(NOTES, cold.rev)).toEqual({ _tag: "parked" });
      const earlier = yield* Effect.forkChild(check(key, note(n, `earlier-${n}`)), {
        startImmediately: true,
      });
      yield* Deferred.await(ringing);
      expect.soft(starts(reads, "turn")).toEqual([head]);
      const newer = grant(n, `later-${n}`, "later-client");
      expect(yield* writer.write(newer, from(n))).toEqual({ _tag: "applied", rev: middle + 2 });
      expect(yield* check(key, note(n, "later"))).toEqual({
        _tag: "placed",
        rev: middle + 3,
        pos: 3,
      });
      expect.soft(starts(reads, "turn")).toEqual([head, head]);
      yield* Deferred.succeed(finish, undefined);
      expect(yield* Fiber.join(earlier)).toEqual({ _tag: "placed", rev: middle + 1, pos: 2 });
      expect(yield* check(key, note(n, "final"))).toEqual({
        _tag: "placed",
        rev: middle + 4,
        pos: 4,
      });
      expect.soft(starts(reads, "turn")).toEqual([head, head, middle + 2]);
      expect((yield* entries(ledger, NOTES)).map(({ id }) => id)).toEqual([
        "cold",
        `earlier-${n}`,
        "later",
        "final",
      ]);

      const queuedHead = yield* place(ledger, MEMBERS, "queued-membership", plain(n));
      reads.length = 0;
      pause = "before-turn";
      const queued = yield* Effect.forkChild(check(key, note(n, `queued-${n}`)), {
        startImmediately: true,
      });
      yield* Deferred.await(queueEntered);
      expect(starts(reads, "turn")).toEqual([]);
      expect(yield* check(key, note(n, "ahead-of-queue"))).toEqual({
        _tag: "placed",
        rev: queuedHead + 1,
        pos: 5,
      });
      yield* Deferred.succeed(queueRelease, undefined);
      expect(yield* Fiber.join(queued)).toEqual({ _tag: "placed", rev: queuedHead + 2, pos: 6 });
      expect.soft(starts(reads.splice(0), "turn")).toEqual([middle + 2, queuedHead]);

      const interruptedHead = yield* place(ledger, MEMBERS, "interrupted-membership", plain(n));
      pause = "before-publish";
      const interrupted = yield* Effect.forkChild(check(key, note(n, `interrupted-${n}`)), {
        startImmediately: true,
      });
      yield* Deferred.await(beforePublish);
      yield* Fiber.interrupt(interrupted);
      expect(Exit.hasInterrupts(yield* Fiber.await(interrupted))).toBe(true);
      expect(yield* check(key, note(n, "after-interrupt"))).toEqual({
        _tag: "placed",
        rev: interruptedHead + 2,
        pos: 8,
      });
      expect(starts(reads, "turn")).toEqual([queuedHead, queuedHead]);
      expect((yield* entries(ledger, NOTES)).slice(-2).map(({ id }) => id)).toEqual([
        `interrupted-${n}`,
        "after-interrupt",
      ]);
    }),
  laws,
);

it.effect.prop(
  "K6: rebuilt readers start cold, and equal heads on separate stores stay separate",
  [suffixSeed],
  ([n]) =>
    Effect.gen(function* () {
      const path = yield* file;
      const operate = Effect.fnUntraced(function* (
        world: Effect.Success<ReturnType<typeof open>>,
        who: number,
      ) {
        const clients = yield* manager(who, world.ledger);
        const { check } = yield* authorization(world.transaction);
        const answer = yield* clients.members;
        const write = note(who, "same-id");
        const receipt = yield* check(founder(who).window, write);
        expect(answer).toEqual(foldAccess([found(who)]));
        expect(receipt).toEqual({ _tag: "placed", rev: 3, pos: 1 });
        expect.soft(starts(world.reads, "page")).toEqual([0]);
        expect.soft(starts(world.reads, "turn")).toEqual([0]);
        world.reads.length = 0;
        expect(yield* clients.members).toEqual(answer);
        expect(yield* check(founder(who).window, write)).toEqual(receipt);
        expect.soft(starts(world.reads, "page")).toEqual([2]);
        expect.soft(starts(world.reads, "turn")).toEqual([2]);
        return { answer, receipt };
      });
      const seed = Effect.fnUntraced(function* (
        world: Effect.Success<ReturnType<typeof open>>,
        who: number,
      ) {
        yield* put(world.ledger, who, found(who));
        expect(yield* place(world.ledger, MEMBERS, "unknown", plain(who))).toBe(2);
      });
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const world = yield* open(path);
          yield* seed(world, n);
          const original = yield* operate(world, n);
          world.reads.length = 0;
          expect(yield* operate(world, n)).toEqual(original);
          const distinct = yield* open(yield* file);
          yield* seed(distinct, n + 1);
          const second = yield* operate(distinct, n + 1);
          expect(second.answer).not.toEqual(original.answer);
          return original;
        }),
      );
      const reopened = yield* Effect.scoped(
        Effect.gen(function* () {
          return yield* operate(yield* open(path), n);
        }),
      );
      expect(reopened).toEqual(first);
    }),
  laws,
);
