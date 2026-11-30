// Q4 to Q11, the SQLite ledger's own laws (ticket 2087): a port past its types, a database that throws (a), a row that does not read back (b), odd text (c), a
// file closed and opened again (e), two databases in one app (f), and one SQLite transaction for each call that writes (g). Q1 and Q2, every suite of `/test`
// on each driver, are `SqliteLedger.node.test.ts` and `SqliteLedger.better.test.ts`, so the three files run side by side. Only Q8 writes to disk, inside a
// temporary folder its scope removes; every other law runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { type Entry, Placed } from "./Entry.ts";
import { EntryId } from "./EntryId.ts";
import {
  answered,
  answerKind,
  asRevision,
  between,
  defectText,
  failedWith,
  needles,
  quoting,
  recording,
  SEED,
  send,
  type Service,
  showsAny,
  spanText,
  take,
  watching,
} from "./Ledger.test-support.ts";
import { Ledger } from "./Ledger.ts";
import * as LedgerTest from "./LedgerTest.ts";
import * as MemoryLedger from "./MemoryLedger.ts";
import { defaults } from "./Settings.ts";
import {
  BAD_ID,
  BAD_STREAM,
  badRows,
  CAUGHT_QUOTA,
  Catching,
  catchingLayer,
  callsTexture,
  CHARGES,
  chargesLayer,
  ChargeOne,
  DRIVERS,
  type Driver,
  driverTexture,
  FAULT_STREAM,
  faultPoints,
  faultTexture,
  type FaultTexture,
  faulty,
  folder,
  FREE_STREAM,
  GOOD_STREAM,
  historyStream,
  historyTexture,
  type Move,
  isFull,
  movesOf,
  NO_PAGE_LIMIT,
  oddTexture,
  opened,
  type Operation,
  OPERATIONS,
  prefixesOf,
  QUOTA_STREAMS,
  recorded,
  ROLLBACK_CASES,
  rollbackTexture,
  rowsIn,
  SHARED_STREAMS,
  subject,
  twisted,
  twoTexture,
  WRITES,
} from "./Sqlite.test-support.ts";
import * as SqliteLedger from "./SqliteLedger.ts";
import { letOthersRun } from "./Wait.test-support.ts";

const run = (runs: number) => ({ arbitrary: { runs, seed: SEED }, timeout: 60_000 });

/** The whole numbers 1 to `count`: what a stream of `count` entries reads as its revisions, and a log of `count` as its positions. */
const upTo = (count: number): ReadonlyArray<number> => Array.from({ length: count }, (_, at) => at + 1);

/** The secret of a drawn texture, whole. */
const secretOf = (texture: FaultTexture["secret"]): string => `${texture.core}${texture.tail.join("")}`;

/** The SQLite ledger on `port` with the first charging admission, which charges every entry but a free stream's. */
const charged = (port: SqliteLedger.Database) =>
  SqliteLedger.layer(port, defaults, [ChargeOne]).pipe(Layer.provide(chargesLayer));

/** The ledger a layer gives, for a body that holds it. */
const on = <A, E, E2>(layer: Layer.Layer<Ledger, E2>, body: (ledger: Service) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    return yield* body(yield* Ledger);
  }).pipe(Effect.provide(layer));

/** The error an exit failed with, when it failed with one. */
const errorOf = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

/** Whether an exit failed with `StorageFailed` whose hidden cause is the very value the port threw. */
const failedWithCause = (exit: Exit.Exit<unknown, unknown>, tag: string, thrown: unknown): boolean => {
  const error = errorOf(exit);

  return (
    Predicate.isTagged(error, tag) &&
    Predicate.hasProperty(error, "cause") &&
    Redacted.isRedacted(error.cause) &&
    Redacted.value(error.cause) === thrown
  );
};

// ---- Q4: a port past its types

/** A port bent past its types in each way (d) names, over a real one. */
const pastTypes = (inner: SqliteLedger.Database): ReadonlyArray<{ readonly id: string; readonly port: unknown }> => [
  {
    id: "run answers a Promise",
    port: {
      run: (query: string, params: ReadonlyArray<SqliteLedger.Value>) => Promise.resolve(inner.run(query, params)),
      transaction: inner.transaction,
    },
  },
  { id: "run answers an object that is no list", port: { run: () => ({ rows: [] }), transaction: inner.transaction } },
  {
    id: "transaction answers a Promise",
    port: { run: inner.run, transaction: <A>(body: () => A) => Promise.resolve(inner.transaction(body)) },
  },
  {
    id: "transaction runs its body twice",
    port: {
      run: inner.run,
      transaction: <A>(body: () => A) => {
        inner.transaction(body);

        return inner.transaction(body);
      },
    },
  },
];

/** The SQLite ledger's layer on a port as written, past the types. */
const layerOn = (port: unknown): Layer.Layer<Ledger, unknown> => Reflect.apply(SqliteLedger.layer, undefined, [port]);

// Q4. Plant: no check of what `run` and `transaction` answer, so the build succeeds; no check that a run after the build answered a list, so a call dies.
it.effect.prop(
  "Q4 a port past its types: building on a run that answers a Promise or no list, or a transaction that answers a Promise or runs its body twice, dies with a defect that says the database is synchronous, and gives no ledger, and a run that answers no list after the build fails each call with StorageFailed, never a defect",
  { driver: driverTexture },
  ({ driver }) =>
    Effect.gen(function* () {
      const db = yield* opened(driver);

      for (const bent of pastTypes(db.port)) {
        const exit = yield* Effect.exit(Effect.scoped(Layer.build(layerOn(bent.port))));

        expect(answerKind(exit), `${bent.id}: the build dies, and no ledger is given`).toBe("defect");
        expect(defectText(exit), `${bent.id}: the defect says the database is synchronous`).toMatch(/synchronous/u);
      }

      // The same database through its own port builds, so a death above is the bend's.
      expect(answerKind(yield* Effect.exit(Effect.scoped(Layer.build(layerOn(db.port))))), "the port builds").toBe(
        "ok",
      );

      // A port that answered lists at the build and then answers no list: every call fails as the storage's failure, and none dies.
      let bent = false;
      const turning = {
        run: (query: string, params: ReadonlyArray<SqliteLedger.Value>) =>
          bent ? { rows: [] } : db.port.run(query, params),
        transaction: <A>(body: () => A) => db.port.transaction(body),
      };

      yield* on(layerOn(turning), (ledger) =>
        Effect.gen(function* () {
          yield* send(ledger, "turn/s", "before", { type: "T", body: 0 });
          bent = true;

          expect(
            answerKind(yield* Effect.exit(send(ledger, "turn/s", "after", { type: "T", body: 1 }))),
            "an append",
          ).toBe("StorageFailed");
          expect(answerKind(yield* Effect.exit(take(ledger, "turn/s", 0))), "a read").toBe("StorageFailed");
          expect(answerKind(yield* Effect.exit(ledger.wait("turn/s", asRevision(0)))), "a wait").toBe("StorageFailed");
          expect(answerKind(yield* Effect.exit(Stream.runCollect(ledger.streams("")))), "a list").toBe("StorageFailed");
        }),
      );
    }),
  run(20),
);

// Q13. Plant: no check of the database's text encoding, so a UTF-16 database builds and lists no stream.
it.effect.prop(
  "Q13 a database in UTF-16: building on a database whose text encoding is UTF-16 dies with a defect that names UTF-8, since a list compares UTF-8 bytes, and a database set to UTF-8 builds",
  { driver: driverTexture, encoding: Arbitrary.schema(Schema.Literals(["UTF-16", "UTF-16le", "UTF-16be"])) },
  ({ driver, encoding }) =>
    Effect.gen(function* () {
      const utf16 = yield* opened(driver);

      utf16.port.run(`PRAGMA encoding = '${encoding}'`, []);

      const exit = yield* Effect.exit(Effect.scoped(Layer.build(SqliteLedger.layer(utf16.port))));

      expect(answerKind(exit), `${encoding}: the build dies`).toBe("defect");
      expect(defectText(exit), `${encoding}: the defect names UTF-8`).toMatch(/UTF-8/u);

      const utf8 = yield* opened(driver);

      utf8.port.run("PRAGMA encoding = 'UTF-8'", []);

      expect(
        answerKind(yield* Effect.exit(Effect.scoped(Layer.build(SqliteLedger.layer(utf8.port))))),
        "UTF-8 builds",
      ).toBe("ok");
    }),
  run(20),
);

// ---- Q5 and Q7 (a): a fault at every call

/** The entry the history and the operations send, by its id. */
const entryOf = (id: string) => ({ type: "T", body: { id } });

/** The history (a) plays before the fault: charged appends to the operations' stream, and one free one. */
const playHistory = (ledger: Service, texture: FaultTexture) =>
  Effect.gen(function* () {
    for (const n of Arr.range(1, texture.history)) {
      yield* send(ledger, FAULT_STREAM, `h-${n}`, entryOf(`h-${n}`));
    }

    yield* send(ledger, FREE_STREAM, "f-1", entryOf("f-1"));
  });

/** A step's appends: half to the charged stream, half to the free one. */
const stepAppends = (texture: FaultTexture) =>
  Arr.range(1, texture.size).map((n) => ({
    stream: n % 2 === 0 ? FREE_STREAM : FAULT_STREAM,
    id: EntryId.make(`t-${n}-${texture.word}`),
    entry: entryOf(`t-${n}`),
  }));

/** One (a) operation on a ledger, run to its end. */
const operate = (ledger: Service, operation: Operation, texture: FaultTexture): Effect.Effect<unknown, unknown> => {
  switch (operation) {
    case "a plain append":
      return send(ledger, FREE_STREAM, `new-${texture.word}`, entryOf("new"));
    case "an append its admission charges":
      return send(ledger, FAULT_STREAM, `new-${texture.word}`, entryOf("new"));
    case "a resend":
      return send(ledger, FAULT_STREAM, "h-1", entryOf("h-1"));
    case "a transaction whose step lets the throw through":
      return ledger.transaction((tx) => {
        for (const each of stepAppends(texture)) {
          const placed = tx.append(each.stream, each.id, each.entry);

          if (Result.isFailure(placed)) {
            throw placed.failure;
          }
        }

        return "returned";
      });
    case "a transaction whose step catches every throw and returns":
      return ledger.transaction((tx) => {
        for (const each of stepAppends(texture)) {
          try {
            tx.append(each.stream, each.id, each.entry);
          } catch {
            // The step swallows what the handle threw and goes on, as a careless step does.
          }
        }

        return "caught";
      });
    case "a read":
      return take(ledger, FAULT_STREAM, 0);
    case "a wait that is past":
      return ledger.wait(FAULT_STREAM, asRevision(0));
    case "streams":
      return Stream.runCollect(ledger.streams(""));
  }
};

/** The stream an operation that writes may grow, where a wait is held open across the fault. */
const grownBy = (operation: Operation): string => (operation === "a plain append" ? FREE_STREAM : FAULT_STREAM);

/** The head of a stream, read through the ledger. */
const headOf = (ledger: Service, stream: string) =>
  Effect.map(take(ledger, stream, 0), (entries) => entries.at(-1)?.revision ?? 0);

/** The last position the table holds. */
const lastPosition = (rows: ReadonlyArray<{ readonly position: unknown }>): number =>
  Number(rows.at(-1)?.position ?? 0);

/** The world one (a) case runs in: a new database, the faulty port over it, the charged ledger on that port, and the history played. */
const faultWorld = <A, E>(
  driver: Driver,
  texture: FaultTexture,
  body: (world: {
    readonly ledger: Service;
    readonly fault: ReturnType<typeof faulty>;
    readonly db: { readonly port: SqliteLedger.Database };
  }) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const db = yield* opened(driver);
      const fault = faulty(db.port);

      return yield* on(charged(fault.port), (ledger) =>
        Effect.gen(function* () {
          yield* playHistory(ledger, texture);

          return yield* body({ ledger, fault, db });
        }),
      );
    }),
  );

/** How many runs and transactions an operation makes on a clean run, from the same history. */
const countOf = (driver: Driver, operation: Operation, texture: FaultTexture) =>
  faultWorld(driver, texture, ({ ledger, fault }) =>
    Effect.gen(function* () {
      fault.reset();

      const exit = yield* Effect.exit(operate(ledger, operation, texture));

      expect(Exit.isSuccess(exit), `${operation}: a clean run answers`).toBe(true);
      expect(fault.counted().runs, `${operation}: a clean run reaches the database`).toBeGreaterThan(0);

      return fault.counted();
    }),
  );

// Q5. Plant: drop the core's rethrow of a recorded fault, so a fault an admission or a step swallowed is lost (a charged append dies as a broken admission);
// map every throw to `BadRow`; catch a Fault inside the port's transaction body, commit, and answer it after, so a charge before the fault is kept; publish the
// grown count before the commit, so a fault at the commit wakes a wait held open.
it.effect.prop(
  "Q5 a database that throws: a fault at each run, at the transaction's begin and at its commit, of each operation of (a), answers StorageFailed holding the thrown value as its hidden cause, never a defect or BadRow; it keeps nothing, a wait held open is never woken, and the next append takes the next place",
  { driver: driverTexture, texture: faultTexture },
  ({ driver, texture }) =>
    Effect.gen(function* () {
      const thrown = quoting(texture.secret);

      for (const operation of OPERATIONS) {
        const counted = yield* countOf(driver, operation, texture);
        const writes = WRITES.includes(operation);

        for (const point of faultPoints(counted)) {
          const name = `${operation}, a fault at ${point.at === "run" ? `run ${point.n}` : point.at}`;

          yield* faultWorld(driver, texture, ({ ledger, fault, db }) =>
            Effect.gen(function* () {
              const before = rowsIn(db.port);
              const stream = grownBy(operation);
              const head = yield* headOf(ledger, stream);
              const waiter = writes ? yield* Effect.forkChild(ledger.wait(stream, asRevision(head))) : undefined;

              yield* letOthersRun;
              fault.arm(point, thrown);

              const exit = yield* Effect.exit(operate(ledger, operation, texture));

              expect(fault.fired(), `${name}: the fault was thrown`).toBe(true);
              expect(answerKind(exit), `${name}: the answer`).toBe("StorageFailed");
              expect(
                failedWithCause(exit, "StorageFailed", thrown),
                `${name}: its hidden cause is what was thrown`,
              ).toBe(true);

              fault.reset();
              yield* letOthersRun;

              expect(fault.counted().runs, `${name}: no wait read the head again, so nothing was published`).toBe(0);
              expect(rowsIn(db.port), `${name}: the table holds what it held before`).toEqual(before);

              if (waiter !== undefined) {
                expect(
                  Option.isNone(Option.fromUndefinedOr(waiter.pollUnsafe())),
                  `${name}: the wait is not woken`,
                ).toBe(true);
              }

              const next = yield* Effect.exit(send(ledger, stream, `next-${texture.word}`, entryOf("next")));

              // A charged append keeps its charge first, so its own place is one after it.
              const position = lastPosition(before) + (stream === FAULT_STREAM ? 2 : 1);

              expect(answered(next), `${name}: the next append takes the next place`).toBe(
                `placed ${head + 1} ${position}`,
              );

              if (waiter !== undefined) {
                expect(yield* Fiber.join(waiter), `${name}: the wait answers that append`).toBe(head + 1);
              }
            }),
          );
        }
      }
    }),
  run(100),
);

// Q5, the wait that must grow. Plant: map every throw to `BadRow`, so a failed wait holds no StorageFailed; publish the grown count before the commit, so a
// fault at the commit wakes the wait.
it.effect.prop(
  "Q5 a database that throws while a wait must grow: a fault at each run of a wait and the append that grows its stream fails exactly the call it hit with StorageFailed holding the thrown value, a failed wait leaves the append placed, and a failed append leaves the wait open until the next append",
  { driver: driverTexture, texture: faultTexture },
  ({ driver, texture }) =>
    Effect.gen(function* () {
      const thrown = quoting(texture.secret);

      const grow = (ledger: Service) =>
        Effect.gen(function* () {
          const waiter = yield* Effect.forkChild(ledger.wait(FAULT_STREAM, asRevision(texture.history)));

          yield* letOthersRun;

          const appended = yield* Effect.exit(send(ledger, FAULT_STREAM, `new-${texture.word}`, entryOf("new")));

          yield* letOthersRun;

          return { waiter, appended };
        });

      const counted = yield* faultWorld(driver, texture, ({ ledger, fault }) =>
        Effect.gen(function* () {
          fault.reset();

          const { waiter } = yield* grow(ledger);

          yield* Fiber.join(waiter);

          expect(fault.counted().transactions, "the append that grows the stream is one transaction").toBe(1);

          return fault.counted();
        }),
      );

      for (const point of faultPoints(counted)) {
        const name = `a fault at ${point.at === "run" ? `run ${point.n}` : point.at}`;

        yield* faultWorld(driver, texture, ({ ledger, fault, db }) =>
          Effect.gen(function* () {
            const before = rowsIn(db.port);

            fault.arm(point, thrown);

            const { waiter, appended } = yield* grow(ledger);
            const waited = waiter.pollUnsafe();

            expect(fault.fired(), `${name}: the fault was thrown`).toBe(true);

            if (Exit.isFailure(appended)) {
              expect(failedWithCause(appended, "StorageFailed", thrown), `${name}: the append failed with it`).toBe(
                true,
              );
              expect(rowsIn(db.port), `${name}: the table holds what it held before`).toEqual(before);
              expect(waited, `${name}: the wait is still open`).toBeUndefined();

              const next = yield* send(ledger, FAULT_STREAM, `next-${texture.word}`, entryOf("next"));

              expect(yield* Fiber.join(waiter), `${name}: the wait answers the next append`).toBe(next.revision);
            } else {
              expect(answered(appended), `${name}: the append is placed`).toBe(
                `placed ${texture.history + 1} ${lastPosition(before) + 2}`,
              );
              expect(
                waited !== undefined && failedWithCause(waited, "StorageFailed", thrown),
                `${name}: the wait failed with it`,
              ).toBe(true);
            }
          }),
        );
      }
    }),
  run(100),
);

// ---- Q12 (h): SQLite rolls back by itself

/** The one page count of a database, as SQLite reports it. */
const pagesOf = (port: SqliteLedger.Database): number =>
  Number(port.run("PRAGMA page_count", [])[0]?.["page_count"] ?? 0);

// Q12. Plant: let a Draft call reach the database after a fault was recorded, so the entry is kept in autocommit without its charge; roll back with no look
// at whether a transaction is still open (node:sqlite), so ROLLBACK's own error replaces the full database's as the hidden cause.
it.effect.prop(
  "Q12 SQLite rolls back by itself: when a charge fills the database and its admission swallows the throw, in a plain append and in a step that lets the throw through or catches it, the call fails with StorageFailed holding the full database's own error, the table holds what it held before, and the next append takes the next place",
  { driver: driverTexture, texture: rollbackTexture },
  ({ driver, texture }) =>
    Effect.gen(function* () {
      for (const shape of ROLLBACK_CASES) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const db = yield* opened(driver);
            const layer = SqliteLedger.layer(db.port, defaults, [Catching]).pipe(Layer.provide(catchingLayer));

            yield* on(layer, (ledger) =>
              Effect.gen(function* () {
                for (const n of Arr.range(1, texture.history + 1)) {
                  yield* send(ledger, "bot/s", `h-${n}`, { type: "T", body: { pad: 0 } });
                }

                const before = rowsIn(db.port);
                const head = before.filter((row) => row.stream === "bot/s").length;

                db.port.run(`PRAGMA max_page_count = ${pagesOf(db.port) + 1}`, []);

                const big = { type: "T", body: { pad: texture.pad } };

                const call: Effect.Effect<unknown, unknown> =
                  shape === "a plain append"
                    ? send(ledger, "bot/s", "big", big)
                    : ledger.transaction((tx) => {
                        for (const n of Arr.range(1, texture.size)) {
                          if (shape === "a step that catches") {
                            try {
                              tx.append("bot/s", EntryId.make(`big-${n}`), big);
                            } catch {
                              // The step swallows what its handle threw, as the admission did.
                            }
                          } else {
                            tx.append("bot/s", EntryId.make(`big-${n}`), big);
                          }
                        }

                        return "returned";
                      });

                const exit = yield* Effect.exit(call);

                db.port.run(`PRAGMA max_page_count = ${NO_PAGE_LIMIT}`, []);

                const error = errorOf(exit);

                expect(answerKind(exit), `${shape}: the answer`).toBe("StorageFailed");
                expect(
                  Predicate.hasProperty(error, "cause") &&
                    Redacted.isRedacted(error.cause) &&
                    isFull(Redacted.value(error.cause)),
                  `${shape}: its hidden cause is the full database's own error`,
                ).toBe(true);
                expect(rowsIn(db.port), `${shape}: the table holds what it held before`).toEqual(before);

                const next = yield* Effect.exit(send(ledger, "bot/s", "next", { type: "T", body: { pad: 0 } }));

                // The catching admission charges first, so the entry's place is one after its charge.
                expect(answered(next), `${shape}: the next append takes the next place`).toBe(
                  `placed ${head + 1} ${before.length + 2}`,
                );
                expect(
                  rowsIn(db.port).filter((row) => row.stream === CAUGHT_QUOTA).length,
                  `${shape}: every entry kept has its charge`,
                ).toBe(rowsIn(db.port).filter((row) => row.stream === "bot/s").length);
              }),
            );
          }),
        );
      }
    }),
  run(30),
);

// ---- Q6 and Q7 (b): a bad row

/** The world one (b) case runs in: a new database, the port the ledger reads through, two good appends, and the row made bad. */
const badWorld = <A, E>(
  driver: Driver,
  bad: ReturnType<typeof badRows>[number],
  secret: string,
  body: (ledger: Service) => Effect.Effect<A, E>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const db = yield* opened(driver);
      const port = bad.twist === undefined ? db.port : twisted(db.port, BAD_ID, bad.twist);

      return yield* on(SqliteLedger.layer(port), (ledger) =>
        Effect.gen(function* () {
          yield* send(ledger, BAD_STREAM, BAD_ID, { type: "T", body: { secret } });
          yield* send(ledger, GOOD_STREAM, "good-1", { type: "T", body: { secret } });

          if (bad.change !== undefined) {
            db.port.run(`UPDATE ledger_entries SET ${bad.change.set} = ? WHERE id = ?`, [bad.change.value, BAD_ID]);
          }

          return yield* body(ledger);
        }),
      );
    }),
  );

/** The calls that decode a bad row, each by what reaches it, and the healthy calls beside them. */
const badCalls = (ledger: Service, secret: string) => ({
  read: Effect.exit(take(ledger, BAD_STREAM, 0)),
  "tx.read": Effect.exit(ledger.transaction((tx) => tx.read(BAD_STREAM, asRevision(0)).length)),
  "tx.read, caught": Effect.exit(
    ledger.transaction((tx) => {
      try {
        return tx.read(BAD_STREAM, asRevision(0)).length;
      } catch {
        return -1;
      }
    }),
  ),
  "tx.get": Effect.exit(ledger.transaction((tx) => Option.isSome(tx.get(BAD_STREAM, EntryId.make(BAD_ID))))),
  "tx.get, caught": Effect.exit(
    ledger.transaction((tx) => {
      try {
        return Option.isSome(tx.get(BAD_STREAM, EntryId.make(BAD_ID)));
      } catch {
        return false;
      }
    }),
  ),
  resend: Effect.exit(send(ledger, BAD_STREAM, BAD_ID, { type: "T", body: { secret } })),
});

/** Which calls reach a bad row. */
const reaching = (bad: ReturnType<typeof badRows>[number]): ReadonlyArray<keyof ReturnType<typeof badCalls>> => [
  ...(bad.read ? (["read", "tx.read", "tx.read, caught"] as const) : []),
  ...(bad.found ? (["tx.get", "tx.get, caught", "resend"] as const) : []),
];

// Q6. Plant: parse a body with `JSON.parse` and no schema, so `[1]` metadata reaches the caller; map a `SchemaError` to `StorageFailed`; decode every row of the
// table on a read, so the healthy stream fails too.
it.effect.prop(
  "Q6 a bad row: each row of (b) fails every call that decodes it with BadRow, never a defect, a step that reads it failing its transaction even when it catches, while a read of the healthy stream, a wait on it and a list of its names still answer",
  { driver: driverTexture, texture: faultTexture },
  ({ driver, texture }) =>
    Effect.gen(function* () {
      const secret = secretOf(texture.secret);

      for (const bad of badRows(secret)) {
        yield* badWorld(driver, bad, secret, (ledger) =>
          Effect.gen(function* () {
            const calls = badCalls(ledger, secret);

            for (const call of reaching(bad)) {
              expect(answerKind(yield* calls[call]), `${bad.id}: ${call} fails`).toBe("BadRow");
            }

            const healthy = yield* take(ledger, GOOD_STREAM, 0);

            expect(
              healthy.map((entry) => entry.id),
              `${bad.id}: the healthy stream reads`,
            ).toEqual(["good-1"]);
            expect(yield* ledger.wait(GOOD_STREAM, asRevision(0)), `${bad.id}: a wait on it answers`).toBe(1);
            expect(
              Array.from(yield* Stream.runCollect(ledger.streams("good"))),
              `${bad.id}: a list of its names answers`,
            ).toEqual([GOOD_STREAM]);
          }),
        );
      }
    }),
  run(100),
);

// ---- Q7: spans and secrets

/** Every text a failure is written as: by `String`, by `JSON.stringify`, by Effect's own printer, and every text its properties reach. */
const renderings = (error: unknown): ReadonlyArray<string> => [
  String(error),
  JSON.stringify(error) ?? "",
  Inspectable.toStringUnknown(error),
];

// Q7. Plant: put the hidden cause, shown, in a span attribute; record it as a span event. (A raw cause is no plant: the failure's schema refuses one.)
it.effect.prop(
  "Q7 a failed call's span and the secret: each operation of (a) with a fault and each call that reaches a bad row of (b) ends its span failed with error.type StorageFailed or BadRow, and no span, log line or rendering of the failure holds the secret the port's error or the row quoted",
  { driver: driverTexture, texture: faultTexture, at: between(0, 1_000) },
  ({ driver, texture, at }) =>
    Effect.gen(function* () {
      const thrown = quoting(texture.secret);
      const found = needles(texture.secret);
      const secret = secretOf(texture.secret);
      const watch = yield* watching;
      const log = recording();
      const seen: Array<string> = [];

      const failed = (name: string, tag: string, exit: Exit.Exit<unknown, unknown>, spanName: string) => {
        expect(answerKind(exit), `${name}: the answer`).toBe(tag);
        seen.push(...renderings(errorOf(exit)));

        const span = watch.spans.findLast((each) => each.name === spanName);

        expect(span?.attributes.get("error.type"), `${name}: its span's error.type`).toBe(tag);
        expect(
          Option.map(Option.fromUndefinedOr(span).pipe(Option.flatMap(failedWith)), (error) => error._tag),
          `${name}: its span ended failed with it`,
        ).toEqual(Option.some(tag));
      };

      const spanOf: Readonly<Record<Operation, string>> = {
        "a plain append": "ledger.append",
        "an append its admission charges": "ledger.append",
        "a resend": "ledger.append",
        "a transaction whose step lets the throw through": "ledger.transaction",
        "a transaction whose step catches every throw and returns": "ledger.transaction",
        "a read": "ledger.read",
        "a wait that is past": "ledger.wait",
        streams: "ledger.streams",
      };

      for (const operation of OPERATIONS) {
        const points = faultPoints(yield* countOf(driver, operation, texture));
        const point = Arr.getUnsafe(points, at % points.length);

        yield* faultWorld(driver, texture, ({ ledger, fault }) =>
          Effect.gen(function* () {
            fault.arm(point, thrown);

            const exit = yield* Effect.exit(operate(ledger, operation, texture));

            failed(operation, "StorageFailed", exit, spanOf[operation]);
          }),
        ).pipe(Effect.withTracer(watch.tracer), Effect.provide(log.layer));
      }

      for (const bad of badRows(secret)) {
        yield* badWorld(driver, bad, secret, (ledger) =>
          Effect.gen(function* () {
            if (bad.read) {
              failed(`${bad.id}, a read`, "BadRow", yield* Effect.exit(take(ledger, BAD_STREAM, 0)), "ledger.read");
            }

            if (bad.found) {
              failed(
                `${bad.id}, a resend`,
                "BadRow",
                yield* Effect.exit(send(ledger, BAD_STREAM, BAD_ID, { type: "T", body: { secret } })),
                "ledger.append",
              );
            }
          }),
        ).pipe(Effect.withTracer(watch.tracer), Effect.provide(log.layer));
      }

      expect(
        showsAny([...watch.spans.map(spanText), ...log.lines, ...seen], found),
        "no span, log line or rendering holds the secret",
      ).toEqual([]);
    }),
  run(50),
);

// ---- Q8: a file closed and opened again

/** What a history leaves, read through the ledger: every entry of every stream it wrote to, and the first answer of each id it kept. */
const everythingIn = (ledger: Service, streams: ReadonlyArray<string>) =>
  Effect.map(
    Effect.forEach(streams, (stream) => take(ledger, stream, 0), { concurrency: 1 }),
    (entries): ReadonlyArray<Entry> => entries.flat(),
  );

/** One move of a history, played: what it answered is not looked at here, only what it leaves. */
const playMove = (ledger: Service, move: Move, streams: number): Effect.Effect<Exit.Exit<unknown, unknown>, unknown> =>
  Effect.gen(function* () {
    const stream = historyStream(move.stream % streams);

    switch (move.kind) {
      case "append":
        return yield* Effect.exit(send(ledger, stream, `e-${move.id}`, { type: "T", body: move.body }));
      case "refused":
        return yield* Effect.exit(send(ledger, stream, `e-${move.id}`, { type: "", body: 0 }));
      case "expected": {
        const head = yield* headOf(ledger, stream);

        return yield* Effect.exit(
          send(
            ledger,
            stream,
            `x-${move.id}`,
            { type: "T", body: 1 },
            { expectedRevision: move.stale ? head + 1 : head },
          ),
        );
      }
      case "transaction":
        return yield* Effect.exit(
          ledger.transaction((tx) =>
            move.ids.map((id) => tx.append(stream, EntryId.make(`t-${id}`), { type: "T", body: id })),
          ),
        );
    }
  });

/** A move's answer, when it is a placement. */
const isPlaced = (value: unknown): Placed | undefined => (isPlacement(value) ? value : undefined);

const isPlacement = Schema.is(Placed);

/** The ledger on a database file, with the charging admission, for the body. */
const onFile = <A, E>(driver: Driver, path: string, body: (ledger: Service) => Effect.Effect<A, E>) =>
  Effect.scoped(Effect.flatMap(opened(driver, path), (db) => on(charged(db.port), body)));

// Q8. Plant: `CREATE TABLE` without `IF NOT EXISTS`, so the reopen fails; keep the log's last position and arrival beside the database object and not in the
// table, so each open starts at 0 and a position is reused (`StorageFailed` on the primary key).
it.effect.prop(
  "Q8 a file closed and opened again: after a history of (e) the file is closed and opened again, every read gives what it gave before, a resend gets its first answer, the next append takes the revision after its stream's head and the position after the log's, and arrivedAt never falls, the clock set back included",
  { driver: driverTexture, texture: historyTexture },
  ({ driver, texture }) =>
    Effect.gen(function* () {
      const path = `${yield* folder}/ledger.db`;
      const streams = Arr.range(0, texture.streams - 1).map(historyStream);
      const watched = [...streams, ...QUOTA_STREAMS];
      const moves: ReadonlyArray<Move> = [
        ...movesOf(texture.before, texture.streams),
        ...texture.transactions.map((ids, at): Move => ({ kind: "transaction", stream: at, ids })),
      ];

      yield* TestClock.setTime(texture.start);

      const first = yield* onFile(driver, path, (ledger) =>
        Effect.gen(function* () {
          for (const move of moves) {
            yield* playMove(ledger, move, texture.streams);
          }

          return yield* everythingIn(ledger, watched);
        }),
      );

      const lastArrival = Math.max(0, ...first.map((entry) => entry.arrivedAt));

      yield* TestClock.setTime(texture.start + texture.back);

      yield* onFile(driver, path, (ledger) =>
        Effect.gen(function* () {
          expect(yield* everythingIn(ledger, watched), "every read gives what it gave before the close").toEqual(first);

          for (const entry of first) {
            expect(
              answered(
                yield* Effect.exit(send(ledger, entry.stream, entry.id, { type: entry.type, body: entry.body })),
              ),
              `a resend of ${entry.id} in ${entry.stream} gets its first answer`,
            ).toBe(`placed ${entry.revision} ${entry.position}`);
          }

          let position = Math.max(0, ...first.map((entry) => entry.position));
          let arrival = lastArrival;

          for (const move of movesOf(texture.after, texture.streams)) {
            const stream = historyStream(move.stream % texture.streams);
            const head = yield* headOf(ledger, stream);
            const reached = position;
            const exit = yield* playMove(ledger, move, texture.streams);

            expect(answerKind(exit), "no move after the reopen fails for want of storage").not.toBe("StorageFailed");

            const now = yield* everythingIn(ledger, watched);
            const newest = now.filter((entry) => entry.position > position);

            for (const entry of newest.toSorted((left, right) => left.position - right.position)) {
              position += 1;

              expect(entry.position, "the next place in the log").toBe(position);
              expect(entry.arrivedAt, "arrivedAt never falls").toBeGreaterThanOrEqual(arrival);

              arrival = entry.arrivedAt;
            }

            const grown = now.filter((entry) => entry.stream === stream);

            expect(
              grown.map((entry) => entry.revision),
              `${stream} counts its revisions on from its head`,
            ).toEqual(upTo(grown.length));

            const placed = Exit.isSuccess(exit) ? isPlaced(exit.value) : undefined;

            if (placed !== undefined && placed.position > reached) {
              expect(placed.revision, `a new entry in ${stream} takes the revision after its head`).toBe(head + 1);
            }
          }
        }),
      );
    }),
  run(50),
);

// ---- Q9: two databases in one app

// Q9. Plant: keep the gate in the module and not in the build, so the step's call to the second ledger dies; keep the statement cache in the module, so one
// database's statement runs on the other. (A grown count in the module only makes waits read their own head again, which no answer shows.)
it.effect.prop(
  "Q9 two ledgers on two databases: drawn moves of (f) split over two layers keep apart, each database holding only its own entries read through its own port and counting from 1, a wait on one never answering an append to the other, and a step of the first appending to the second",
  { driver: driverTexture, texture: twoTexture },
  ({ driver, texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const dbs = [yield* opened(driver), yield* opened(driver)] as const;

        const services = [
          Context.get(yield* Layer.build(SqliteLedger.layer(dbs[0].port)), Ledger),
          Context.get(yield* Layer.build(SqliteLedger.layer(dbs[1].port)), Ledger),
        ] as const;

        // Every wait, one per side and stream, opened before any move.
        const waits = yield* Effect.forEach(
          [0, 1] as const,
          (side) =>
            Effect.forEach(SHARED_STREAMS, (stream) =>
              Effect.map(Effect.forkChild(services[side].wait(stream, asRevision(0))), (fiber) => ({
                side,
                stream,
                fiber,
              })),
            ),
          { concurrency: 1 },
        );

        yield* letOthersRun;

        const kept: Array<{ readonly side: 0 | 1; readonly stream: string; readonly id: string }> = [];

        for (const [at, move] of texture.moves.entries()) {
          const side: 0 | 1 = move.side === 0 ? 0 : 1;
          const other: 0 | 1 = side === 0 ? 1 : 0;
          const stream = Arr.getUnsafe(SHARED_STREAMS, move.stream);
          const id = `m-${at}`;

          if (move.cross) {
            // A step of one ledger appends to the other through `Effect.runSync`: each build has its own gate, so the call runs.
            const crossed = yield* Effect.exit(
              services[side].transaction((tx) => {
                tx.append(stream, EntryId.make(id), { type: "T", body: at });

                // An Exit is an Effect, which no step may answer: the step answers whether the other ledger placed it.
                return Exit.isSuccess(
                  Effect.runSync(Effect.exit(send(services[other], stream, `${id}-x`, { type: "T", body: at }))),
                );
              }),
            );

            expect(Exit.isSuccess(crossed), `move ${at}: the step's call to the other ledger runs`).toBe(true);
            expect(Exit.isSuccess(crossed) && crossed.value, `move ${at}: and its append is placed`).toBe(true);
            kept.push({ side, stream, id }, { side: other, stream, id: `${id}-x` });
          } else {
            yield* send(services[side], stream, id, { type: "T", body: at });
            kept.push({ side, stream, id });
          }
        }

        yield* letOthersRun;

        for (const side of [0, 1] as const) {
          const mine = kept.filter((each) => each.side === side);
          const rows = rowsIn(dbs[side].port);

          expect(
            rows.map((row) => row.id),
            `database ${side} holds only its own entries, in its order`,
          ).toEqual(mine.map((each) => each.id));
          expect(
            rows.map((row) => row.position),
            `database ${side} counts its log from 1`,
          ).toEqual(upTo(mine.length));

          for (const stream of SHARED_STREAMS) {
            expect(
              rows.filter((row) => row.stream === stream).map((row) => row.revision),
              `database ${side} counts ${stream} from 1`,
            ).toEqual(upTo(mine.filter((each) => each.stream === stream).length));
          }
        }

        for (const wait of waits.flat()) {
          const grew = kept.some((each) => each.side === wait.side && each.stream === wait.stream);

          expect(
            wait.fiber.pollUnsafe() !== undefined,
            `a wait on ${wait.stream} of ledger ${wait.side} answers only when its own ledger grew it`,
          ).toBe(grew);

          yield* Fiber.interrupt(wait.fiber);
        }
      }),
    ),
  run(100),
);

// ---- Q10: odd text, on the memory ledger and both drivers

/** Every ledger Q10 runs on: the memory ledger and the SQLite ledger on each driver. */
const ODD_SUBJECTS: ReadonlyArray<{ readonly id: string; readonly subject: LedgerTest.Subject<unknown> }> = [
  { id: "memory", subject: { ledger: (settings) => MemoryLedger.layer(settings) } },
  ...DRIVERS.map((driver) => ({ id: driver, subject: subject(driver) })),
];

// Q10. Plant: list with `substr(stream, 1, length(?)) = ?`, so a NUL cuts `length`; list with `LIKE`.
it.effect.prop(
  "Q10 odd text: names and types of (c) with NULs, wildcards, letters that differ in case and multi-byte characters read back exactly as sent, streams(prefix) gives exactly the names that start with the prefix compared as text, and a read by types keeps exactly the entries of those types, on the memory ledger and on both drivers",
  { texture: oddTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const names = Arr.dedupe(texture.names.map((pieces) => pieces.join("")));
      const types = Arr.dedupe(texture.types.map((pieces) => pieces.join("")));
      const prefixes = Arr.dedupe([...names.flatMap(prefixesOf), ...texture.extra.map((pieces) => pieces.join(""))]);

      for (const odd of ODD_SUBJECTS) {
        yield* Effect.gen(function* () {
          const ledger = yield* Ledger;

          for (const [at, name] of names.entries()) {
            for (const [n, type] of types.entries()) {
              yield* send(ledger, name, `e-${at}-${n}`, { type, body: n });
            }
          }

          for (const name of names) {
            const entries = yield* take(ledger, name, 0);

            expect(
              entries.map((entry) => [entry.stream, entry.type]),
              `${odd.id}: ${JSON.stringify(name)} reads back as sent`,
            ).toEqual(types.map((type) => [name, type]));

            const wanted = Arr.dedupe(texture.kept.map((at) => Arr.getUnsafe(types, at % types.length)));
            const [head, ...rest] = wanted;

            if (head !== undefined) {
              expect(
                (yield* take(ledger, name, 0, { types: [head, ...rest] })).map((entry) => entry.type),
                `${odd.id}: a read of ${JSON.stringify(name)} by types keeps exactly those`,
              ).toEqual(types.filter((type) => wanted.includes(type)));
            }
          }

          for (const prefix of prefixes) {
            expect(
              Array.from(yield* Stream.runCollect(ledger.streams(prefix))).toSorted(),
              `${odd.id}: streams(${JSON.stringify(prefix)})`,
            ).toEqual(names.filter((name) => name.startsWith(prefix)).toSorted());
          }
        }).pipe(Effect.provide(odd.subject.ledger(defaults)));
      }
    }),
  run(200),
);

// ---- Q11: one transaction for each call that writes

// Q11. Plant: read the log's last place before `BEGIN`, so a run of an append is outside its transaction; open a `transaction` for a read.
it.effect.prop(
  "Q11 one SQLite transaction each: every call of (g) that writes, a plain append with its admissions' charges, a resend, a reused id and a whole transaction, makes exactly one port transaction and every run it makes is inside it, while a refusal of the checks makes no call at all and a read, a wait and a list make no transaction",
  { driver: driverTexture, texture: callsTexture },
  ({ driver, texture }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const db = yield* opened(driver);
        const watch = recorded(db.port);
        const layer = SqliteLedger.layer(watch.port, defaults, CHARGES.slice(0, texture.admissions)).pipe(
          Layer.provide(chargesLayer),
        );

        yield* on(layer, (ledger) =>
          Effect.gen(function* () {
            for (const [at, call] of texture.calls.entries()) {
              const stream = `g/${call.stream}`;
              const name = `call ${at}, ${call.kind}`;

              watch.seen.length = 0;

              switch (call.kind) {
                case "append":
                  yield* Effect.exit(send(ledger, stream, `a-${at}`, { type: "T", body: at }));
                  break;
                case "resend":
                  yield* Effect.exit(send(ledger, stream, "same", { type: "T", body: 0 }));
                  break;
                case "id reused":
                  yield* Effect.exit(send(ledger, stream, "same", { type: "T", body: at + 1 }));
                  break;
                case "refused by the checks":
                  yield* Effect.exit(send(ledger, stream, `r-${at}`, { type: "", body: at }));
                  break;
                case "transaction":
                  yield* Effect.exit(
                    ledger.transaction((tx) =>
                      Arr.range(1, call.size).map((n) =>
                        tx.append(n % 2 === 0 ? stream : `g/${(call.stream + 1) % 3}`, EntryId.make(`t-${at}-${n}`), {
                          type: "T",
                          body: n,
                        }),
                      ),
                    ),
                  );
                  break;
                case "read":
                  yield* take(ledger, stream, 0);
                  break;
                case "wait that is past":
                  yield* send(ledger, stream, `w-${at}`, { type: "T", body: at });
                  watch.seen.length = 0;
                  yield* ledger.wait(stream, asRevision(0));
                  break;
                case "streams":
                  yield* Stream.runCollect(ledger.streams("g/"));
                  break;
              }

              const transactions = watch.seen.filter((each) => each === "transaction").length;
              const outside = watch.seen.filter((each) => each === "run outside").length;
              const inside = watch.seen.filter((each) => each === "run inside").length;

              if (call.kind === "refused by the checks") {
                expect(watch.seen, `${name}: no call of the database at all`).toEqual([]);
              } else if (call.kind === "read" || call.kind === "wait that is past" || call.kind === "streams") {
                expect(transactions, `${name}: no transaction`).toBe(0);
                expect(inside, `${name}: no run inside one`).toBe(0);
                expect(outside, `${name}: it runs`).toBeGreaterThan(0);
              } else {
                expect(transactions, `${name}: exactly one transaction`).toBe(1);
                expect(outside, `${name}: every run inside it`).toBe(0);
                expect(inside, `${name}: it runs`).toBeGreaterThan(0);
              }
            }
          }),
        );
      }),
    ),
  run(100),
);
