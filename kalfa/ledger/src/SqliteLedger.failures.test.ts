// Q5, Q6, Q7 and Q12, the SQLite ledger's failure laws (ticket 2087): a database that throws (a), a row that does not read back (b), the spans and secrets of
// both, and SQLite rolling a transaction back by itself (h). The rest of its own laws are `SqliteLedger.test.ts`. Every law here runs in memory on every pull
// request.
import { expect, it } from "@effect/vitest";
import {
  Array as Arr,
  Effect,
  Exit,
  Fiber,
  Inspectable,
  Layer,
  Option,
  Predicate,
  Redacted,
  Result,
  Stream,
} from "effect";

import { draw } from "./Draw.test-support.ts";
import { EntryId } from "./EntryId.ts";
import {
  answered,
  answerKind,
  asRevision,
  between,
  failedWith,
  needles,
  quoting,
  recording,
  send,
  type Service,
  showsAny,
  spanText,
  take,
  watching,
} from "./Ledger.test-support.ts";
import { defaults } from "./Settings.ts";
import {
  BAD_ID,
  BAD_STREAM,
  badRows,
  CAUGHT_QUOTA,
  Catching,
  catchingLayer,
  type Driver,
  driverTexture,
  FAULT_STREAM,
  faultPoints,
  faultTexture,
  type FaultTexture,
  faulty,
  FREE_STREAM,
  GOOD_STREAM,
  isFull,
  NO_PAGE_LIMIT,
  opened,
  type Operation,
  OPERATIONS,
  ROLLBACK_CASES,
  rollbackTexture,
  rowsIn,
  twisted,
  WRITES,
  secretOf,
  charged,
  on,
  errorOf,
  failedWithCause,
  headOf,
} from "./Sqlite.test-support.ts";
import * as SqliteLedger from "./SqliteLedger.ts";
import { letOthersRun } from "./Wait.test-support.ts";
import { walked } from "./Walk.test-support.ts";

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
const operate = (
  ledger: Service,
  operation: Operation,
  texture: FaultTexture,
): Effect.Effect<unknown, unknown> => {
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
const grownBy = (operation: Operation): string =>
  operation === "a plain append" ? FREE_STREAM : FAULT_STREAM;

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
      expect(
        fault.counted().runs,
        `${operation}: a clean run reaches the database`,
      ).toBeGreaterThan(0);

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
              const waiter = writes
                ? yield* Effect.forkChild(ledger.wait(stream, asRevision(head)))
                : undefined;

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

              expect(
                fault.counted().runs,
                `${name}: no wait read the head again, so nothing was published`,
              ).toBe(0);
              expect(rowsIn(db.port), `${name}: the table holds what it held before`).toEqual(
                before,
              );

              if (waiter !== undefined) {
                expect(
                  Option.isNone(Option.fromUndefinedOr(waiter.pollUnsafe())),
                  `${name}: the wait is not woken`,
                ).toBe(true);
              }

              const next = yield* Effect.exit(
                send(ledger, stream, `next-${texture.word}`, entryOf("next")),
              );

              // A charged append keeps its charge first, so its own place is one after it.
              const position = lastPosition(before) + (stream === FAULT_STREAM ? 2 : 1);

              expect(answered(next), `${name}: the next append takes the next place`).toBe(
                `placed ${head + 1} ${position}`,
              );

              if (waiter !== undefined) {
                expect(yield* Fiber.join(waiter), `${name}: the wait answers that append`).toBe(
                  head + 1,
                );
              }
            }),
          );
        }
      }
    }),
  draw({ fast: 5, full: 100 }, 60_000),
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
          const waiter = yield* Effect.forkChild(
            ledger.wait(FAULT_STREAM, asRevision(texture.history)),
          );

          yield* letOthersRun;

          const appended = yield* Effect.exit(
            send(ledger, FAULT_STREAM, `new-${texture.word}`, entryOf("new")),
          );

          yield* letOthersRun;

          return { waiter, appended };
        });

      const counted = yield* faultWorld(driver, texture, ({ ledger, fault }) =>
        Effect.gen(function* () {
          fault.reset();

          const { waiter } = yield* grow(ledger);

          yield* Fiber.join(waiter);

          expect(
            fault.counted().transactions,
            "the append that grows the stream is one transaction",
          ).toBe(1);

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
              expect(
                failedWithCause(appended, "StorageFailed", thrown),
                `${name}: the append failed with it`,
              ).toBe(true);
              expect(rowsIn(db.port), `${name}: the table holds what it held before`).toEqual(
                before,
              );
              expect(waited, `${name}: the wait is still open`).toBeUndefined();

              const next = yield* send(
                ledger,
                FAULT_STREAM,
                `next-${texture.word}`,
                entryOf("next"),
              );

              expect(yield* Fiber.join(waiter), `${name}: the wait answers the next append`).toBe(
                next.revision,
              );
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
  draw({ fast: 5, full: 100 }, 60_000),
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
            const layer = SqliteLedger.layer(db.port, defaults, [Catching]).pipe(
              Layer.provide(catchingLayer),
            );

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
                expect(rowsIn(db.port), `${shape}: the table holds what it held before`).toEqual(
                  before,
                );

                const next = yield* Effect.exit(
                  send(ledger, "bot/s", "next", { type: "T", body: { pad: 0 } }),
                );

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
  draw({ fast: 3, full: 30 }, 60_000),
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
            db.port.run(`UPDATE ledger_entries SET ${bad.change.set} = ? WHERE id = ?`, [
              bad.change.value,
              BAD_ID,
            ]);
          }

          return yield* body(ledger);
        }),
      );
    }),
  );

/** The calls that decode a bad row, each by what reaches it, and the healthy calls beside them. */
const badCalls = (ledger: Service, secret: string) => ({
  read: Effect.exit(take(ledger, BAD_STREAM, 0)),
  "tx.read": Effect.exit(ledger.transaction((tx) => walked(tx, BAD_STREAM, asRevision(0)).length)),
  "tx.read, caught": Effect.exit(
    ledger.transaction((tx) => {
      try {
        return walked(tx, BAD_STREAM, asRevision(0)).length;
      } catch {
        return -1;
      }
    }),
  ),
  "tx.get": Effect.exit(
    ledger.transaction((tx) => Option.isSome(tx.get(BAD_STREAM, EntryId.make(BAD_ID)))),
  ),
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
const reaching = (
  bad: ReturnType<typeof badRows>[number],
): ReadonlyArray<keyof ReturnType<typeof badCalls>> => [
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
            expect(
              yield* ledger.wait(GOOD_STREAM, asRevision(0)),
              `${bad.id}: a wait on it answers`,
            ).toBe(1);
            expect(
              Array.from(yield* Stream.runCollect(ledger.streams("good"))),
              `${bad.id}: a list of its names answers`,
            ).toEqual([GOOD_STREAM]);
          }),
        );
      }
    }),
  draw({ fast: 5, full: 100 }, 60_000),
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

      const failed = (
        name: string,
        tag: string,
        exit: Exit.Exit<unknown, unknown>,
        spanName: string,
      ) => {
        expect(answerKind(exit), `${name}: the answer`).toBe(tag);
        seen.push(...renderings(errorOf(exit)));

        const span = watch.spans.findLast((each) => each.name === spanName);

        expect(span?.attributes.get("error.type"), `${name}: its span's error.type`).toBe(tag);
        expect(
          Option.map(
            Option.fromUndefinedOr(span).pipe(Option.flatMap(failedWith)),
            (error) => error._tag,
          ),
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
              failed(
                `${bad.id}, a read`,
                "BadRow",
                yield* Effect.exit(take(ledger, BAD_STREAM, 0)),
                "ledger.read",
              );
            }

            if (bad.found) {
              failed(
                `${bad.id}, a resend`,
                "BadRow",
                yield* Effect.exit(
                  send(ledger, BAD_STREAM, BAD_ID, { type: "T", body: { secret } }),
                ),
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
  draw({ fast: 3, full: 50 }, 60_000),
);
