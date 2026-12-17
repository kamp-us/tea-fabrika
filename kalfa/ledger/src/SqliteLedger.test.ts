// Q4, Q8 to Q11, Q13 to Q17, the SQLite ledger's own laws (tickets 2087, 2832, 2900 and 2901) but its failures: a port past its types, a database in UTF-16, a file closed and opened
// again (e), two databases in one app (f), odd text (c), one SQLite transaction for each call that writes (g), and a read that takes one page at a time (2832), a step's read that takes one page at a time (2900), and a list that takes one page of names at a time (2901). The failures (Q5, Q6, Q7 and Q12) are
// `SqliteLedger.failures.test.ts`; Q1 and Q2, every suite of `LedgerTest.test-support.ts` on each driver, are `SqliteLedger.node.test.ts` and `SqliteLedger.better.test.ts`, so the
// files run side by side. Only Q8 writes to disk, inside a temporary folder its scope removes; every other law runs in memory on every pull request.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Array as Arr,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { draw } from "./Draw.test-support.ts";
import { type Entry, Placed } from "./Entry.ts";
import { EntryId } from "./EntryId.ts";
import { pageSize } from "./internal/pages.ts";
import {
  countClassesOf,
  NAME_PAGE_LIMITS,
  namePageOf,
  namePageTexture,
  writeStreams,
} from "./laws/name-pages.test-support.ts";
import { lengthsOf, limitsOf, pageTexture } from "./laws/pages.test-support.ts";
import {
  answered,
  answerKind,
  asRevision,
  defectText,
  send,
  type Service,
  settingsWithLimit,
  take,
} from "./Ledger.test-support.ts";
import { Ledger } from "./Ledger.ts";
import * as LedgerTest from "./LedgerTest.test-support.ts";
import * as MemoryLedger from "./MemoryLedger.ts";
import { defaults } from "./Settings.ts";
import {
  callsTexture,
  CHARGES,
  chargesLayer,
  DRIVERS,
  type Driver,
  driverTexture,
  folder,
  historyStream,
  historyTexture,
  type Move,
  movesOf,
  oddTexture,
  opened,
  prefixesOf,
  QUOTA_STREAMS,
  recorded,
  rowsIn,
  SHARED_STREAMS,
  subject,
  twoTexture,
  upTo,
  charged,
  on,
  headOf,
} from "./Sqlite.test-support.ts";
import * as SqliteLedger from "./SqliteLedger.ts";
import { letOthersRun } from "./Wait.test-support.ts";
import { walked } from "./Walk.test-support.ts";

// ---- Q4: a port past its types

/** A port bent past its types in each way (d) names, over a real one. */
const pastTypes = (
  inner: SqliteLedger.Database,
): ReadonlyArray<{ readonly id: string; readonly port: unknown }> => [
  {
    id: "run answers a Promise",
    port: {
      run: (query: string, params: ReadonlyArray<SqliteLedger.Value>) =>
        Promise.resolve(inner.run(query, params)),
      transaction: inner.transaction,
    },
  },
  {
    id: "run answers an object that is no list",
    port: { run: () => ({ rows: [] }), transaction: inner.transaction },
  },
  {
    id: "transaction answers a Promise",
    port: {
      run: inner.run,
      transaction: <A>(body: () => A) => Promise.resolve(inner.transaction(body)),
    },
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
const layerOn = (port: unknown): Layer.Layer<Ledger, unknown> =>
  Reflect.apply(SqliteLedger.layer, undefined, [port]);

// Q4. Plant: no check of what `run` and `transaction` answer, so the build succeeds; no check that a run after the build answered a list, so a call dies.
it.effect.prop(
  "Q4 a port past its types: building on a run that answers a Promise or no list, or a transaction that answers a Promise or runs its body twice, dies with a defect that says the database is synchronous, and gives no ledger, and a run that answers no list after the build fails each call with StorageFailed, never a defect",
  { driver: driverTexture },
  ({ driver }) =>
    Effect.gen(function* () {
      const db = yield* opened(driver);

      for (const bent of pastTypes(db.port)) {
        const exit = yield* Effect.exit(Effect.scoped(Layer.build(layerOn(bent.port))));

        expect(answerKind(exit), `${bent.id}: the build dies, and no ledger is given`).toBe(
          "defect",
        );
        expect(defectText(exit), `${bent.id}: the defect says the database is synchronous`).toMatch(
          /synchronous/u,
        );
      }

      // The same database through its own port builds, so a death above is the bend's.
      expect(
        answerKind(yield* Effect.exit(Effect.scoped(Layer.build(layerOn(db.port))))),
        "the port builds",
      ).toBe("ok");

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
          expect(answerKind(yield* Effect.exit(take(ledger, "turn/s", 0))), "a read").toBe(
            "StorageFailed",
          );
          expect(
            answerKind(yield* Effect.exit(ledger.wait("turn/s", asRevision(0)))),
            "a wait",
          ).toBe("StorageFailed");
          expect(
            answerKind(yield* Effect.exit(Stream.runCollect(ledger.streams("")))),
            "a list",
          ).toBe("StorageFailed");
        }),
      );
    }),
  draw({ fast: 3, full: 20 }, 60_000),
);

// Q13. Plant: no check of the database's text encoding, so a UTF-16 database builds and lists no stream.
it.effect.prop(
  "Q13 a database in UTF-16: building on a database whose text encoding is UTF-16 dies with a defect that names UTF-8, since a list compares UTF-8 bytes, and a database set to UTF-8 builds",
  {
    driver: driverTexture,
    encoding: Arbitrary.schema(Schema.Literals(["UTF-16", "UTF-16le", "UTF-16be"])),
  },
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
  draw({ fast: 3, full: 20 }, 60_000),
);

// ---- Q8: a file closed and opened again

/** What a history leaves, read through the ledger: every entry of every stream it wrote to, and the first answer of each id it kept. */
const everythingIn = (ledger: Service, streams: ReadonlyArray<string>) =>
  Effect.map(
    Effect.forEach(streams, (stream) => take(ledger, stream, 0), { concurrency: 1 }),
    (entries): ReadonlyArray<Entry> => entries.flat(),
  );

/** One move of a history, played: what it answered is not looked at here, only what it leaves. */
const playMove = (
  ledger: Service,
  move: Move,
  streams: number,
): Effect.Effect<Exit.Exit<unknown, unknown>, unknown> =>
  Effect.gen(function* () {
    const stream = historyStream(move.stream % streams);

    switch (move.kind) {
      case "append":
        return yield* Effect.exit(
          send(ledger, stream, `e-${move.id}`, { type: "T", body: move.body }),
        );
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
            move.ids.map((id) =>
              tx.append(stream, EntryId.make(`t-${id}`), { type: "T", body: id }),
            ),
          ),
        );
    }
  });

/** A move's answer, when it is a placement. */
const isPlaced = (value: unknown): Placed | undefined => (isPlacement(value) ? value : undefined);

const isPlacement = Schema.is(Placed);

/** The ledger on a database file, with the charging admission, for the body. */
const onFile = <A, E>(
  driver: Driver,
  path: string,
  body: (ledger: Service) => Effect.Effect<A, E>,
) => Effect.scoped(Effect.flatMap(opened(driver, path), (db) => on(charged(db.port), body)));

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
          expect(
            yield* everythingIn(ledger, watched),
            "every read gives what it gave before the close",
          ).toEqual(first);

          for (const entry of first) {
            expect(
              answered(
                yield* Effect.exit(
                  send(ledger, entry.stream, entry.id, { type: entry.type, body: entry.body }),
                ),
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

            expect(answerKind(exit), "no move after the reopen fails for want of storage").not.toBe(
              "StorageFailed",
            );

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
              expect(
                placed.revision,
                `a new entry in ${stream} takes the revision after its head`,
              ).toBe(head + 1);
            }
          }
        }),
      );
    }),
  draw({ fast: 3, full: 50 }, 60_000),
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

        const kept: Array<{ readonly side: 0 | 1; readonly stream: string; readonly id: string }> =
          [];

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
                  Effect.runSync(
                    Effect.exit(send(services[other], stream, `${id}-x`, { type: "T", body: at })),
                  ),
                );
              }),
            );

            expect(
              Exit.isSuccess(crossed),
              `move ${at}: the step's call to the other ledger runs`,
            ).toBe(true);
            expect(
              Exit.isSuccess(crossed) && crossed.value,
              `move ${at}: and its append is placed`,
            ).toBe(true);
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
  draw({ fast: 5, full: 100 }, 60_000),
);

// ---- Q10: odd text, on the memory ledger and both drivers

/** Every ledger Q10 runs on: the memory ledger and the SQLite ledger on each driver. */
const ODD_SUBJECTS: ReadonlyArray<{
  readonly id: string;
  readonly subject: LedgerTest.Subject<unknown>;
}> = [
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
      const prefixes = Arr.dedupe([
        ...names.flatMap(prefixesOf),
        ...texture.extra.map((pieces) => pieces.join("")),
      ]);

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

            const wanted = Arr.dedupe(
              texture.kept.map((at) => Arr.getUnsafe(types, at % types.length)),
            );
            const [head, ...rest] = wanted;

            if (head !== undefined) {
              expect(
                (yield* take(ledger, name, 0, { types: [head, ...rest] })).map(
                  (entry) => entry.type,
                ),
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
  draw({ fast: 10, full: 200 }, 60_000),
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
        const layer = SqliteLedger.layer(
          watch.port,
          defaults,
          CHARGES.slice(0, texture.admissions),
        ).pipe(Layer.provide(chargesLayer));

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
                        tx.append(
                          n % 2 === 0 ? stream : `g/${(call.stream + 1) % 3}`,
                          EntryId.make(`t-${at}-${n}`),
                          {
                            type: "T",
                            body: n,
                          },
                        ),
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
              } else if (
                call.kind === "read" ||
                call.kind === "wait that is past" ||
                call.kind === "streams"
              ) {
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
  draw({ fast: 5, full: 100 }, 60_000),
);

// ---- Q14 and Q15: a read takes one page at a time

/** The limits Q14 and Q15 run under, as the page laws do (d). */
const PAGE_LIMITS = [2_000_000, 500_000] as const;

/** Writes `length` entries to `stream`, revisions 1 to `length`. */
const writeAll = (ledger: Service, stream: string, length: number) =>
  Effect.forEach(
    upTo(length),
    (revision) => send(ledger, stream, `e${revision}`, { type: "T", body: { revision } }),
    {
      concurrency: 1,
      discard: true,
    },
  );

// Q14. Plant: ENTRIES with no LIMIT, sliced to `count` in the draft. No law that reads answers can see this: only the port sees the rows.
it.effect.prop(
  "Q14 a read takes one page from the database: on either driver, under either page size, no run of the database during a read of a stream of any length by pages answers more rows than one page, and the read gives the whole stream",
  { driver: driverTexture, texture: pageTexture },
  ({ driver, texture }) =>
    Effect.forEach(
      PAGE_LIMITS,
      (bytes) =>
        Effect.scoped(
          Effect.gen(function* () {
            const db = yield* opened(driver);
            const p = pageSize(settingsWithLimit(bytes));
            const counting = { reading: false, most: 0 };
            const port: SqliteLedger.Database = {
              run: (query, params) => {
                const rows = db.port.run(query, params);

                if (counting.reading) {
                  counting.most = Math.max(counting.most, rows.length);
                }

                return rows;
              },
              transaction: (body) => db.port.transaction(body),
            };

            yield* on(SqliteLedger.layer(port, settingsWithLimit(bytes)), (ledger) =>
              Effect.gen(function* () {
                for (const [at, each] of lengthsOf(texture, p).entries()) {
                  const stream = `q14/${at}`;

                  yield* writeAll(ledger, stream, each.length);

                  counting.most = 0;
                  counting.reading = true;
                  const given = yield* take(ledger, stream, 0);
                  counting.reading = false;

                  expect(given.length, `a page of ${p}, ${each.id}: the whole stream`).toBe(
                    each.length,
                  );
                  expect(
                    counting.most,
                    `a page of ${p}, ${each.id}: at most one page from the database`,
                  ).toBeLessThanOrEqual(p);
                }
              }),
            );
          }),
        ),
      { concurrency: 1, discard: true },
    ),
  draw({ fast: 3, full: 50 }, 60_000),
);

// Q15. Plant: end only when the cursor reaches the head (the tail case pulls empty pages forever, and the law times out); move the cursor by `at + count`
// (the gap case gives a row twice).
it.effect.prop(
  "Q15 rows removed between pages: on either driver, under either page size, a read whose rows past its first page are removed outside the ledger before the rest is pulled, every one of them (the tail) or one (a gap), ends, and gives the entries still there, each once, oldest first",
  { driver: driverTexture, texture: pageTexture },
  ({ driver, texture }) =>
    Effect.forEach(
      PAGE_LIMITS,
      (bytes) =>
        Effect.scoped(
          Effect.gen(function* () {
            const db = yield* opened(driver);
            const p = pageSize(settingsWithLimit(bytes));
            const lengths = lengthsOf(texture, p).filter((each) => each.length > p);
            const gap = p + 1 + (texture.inside % p);

            yield* on(SqliteLedger.layer(db.port, settingsWithLimit(bytes)), (ledger) =>
              Effect.gen(function* () {
                const cases = [
                  ...lengths.map((each) => ({
                    ...each,
                    removed: "the tail",
                    gone: (revision: number) => revision > p,
                  })),
                  ...lengths
                    .filter((each) => each.length > 2 * p)
                    .map((each) => ({
                      ...each,
                      removed: `revision ${gap}`,
                      gone: (revision: number) => revision === gap,
                    })),
                ];

                for (const [at, each] of cases.entries()) {
                  const stream = `q15/${at}`;

                  yield* writeAll(ledger, stream, each.length);

                  const remove = Effect.sync(() => {
                    for (const revision of upTo(each.length).filter(each.gone)) {
                      db.port.run("DELETE FROM ledger_entries WHERE stream = ? AND revision = ?", [
                        stream,
                        revision,
                      ]);
                    }
                  });

                  // The first page has been taken once its last entry is given: then the rows go, and the rest is pulled.
                  const given = yield* Stream.runCollect(
                    ledger
                      .read(stream, asRevision(0))
                      .pipe(Stream.tap((entry) => (entry.revision === p ? remove : Effect.void))),
                  );

                  expect(
                    given.map((entry) => entry.revision),
                    `a page of ${p}, ${each.id}, ${each.removed} removed`,
                  ).toEqual(
                    upTo(each.length).filter((revision) => revision <= p || !each.gone(revision)),
                  );
                }
              }),
            );
          }),
        ),
      { concurrency: 1, discard: true },
    ),
  draw({ fast: 3, full: 50 }, 60_000),
);

// ---- Q17: a step's read takes one page at a time

// Q17. Plant: the core asks the draft for `head - after` rows and slices the page itself. L6 stays green under it: only the port sees the rows.
it.effect.prop(
  "Q17 a step's read takes one page from the database: on either driver, under either page size, no run of the database during a step's walk of a stream of any length by pages, asking for any limit, answers more rows than one page, and the walk gives the whole stream",
  { driver: driverTexture, texture: pageTexture },
  ({ driver, texture }) =>
    Effect.forEach(
      PAGE_LIMITS,
      (bytes) =>
        Effect.scoped(
          Effect.gen(function* () {
            const db = yield* opened(driver);
            const p = pageSize(settingsWithLimit(bytes));
            const counting = { reading: false, most: 0 };
            const port: SqliteLedger.Database = {
              run: (query, params) => {
                const rows = db.port.run(query, params);

                if (counting.reading) {
                  counting.most = Math.max(counting.most, rows.length);
                }

                return rows;
              },
              transaction: (body) => db.port.transaction(body),
            };

            yield* on(SqliteLedger.layer(port, settingsWithLimit(bytes)), (ledger) =>
              Effect.gen(function* () {
                for (const [at, each] of lengthsOf(texture, p).entries()) {
                  const stream = `q17/${at}`;

                  yield* writeAll(ledger, stream, each.length);

                  for (const limit of limitsOf(texture, p)) {
                    counting.most = 0;

                    // Only the step's own runs are counted: the walk is all the step does.
                    const given = yield* ledger.transaction((tx) => {
                      counting.reading = true;

                      try {
                        return walked(
                          tx,
                          stream,
                          asRevision(0),
                          limit === undefined ? undefined : { limit },
                        );
                      } finally {
                        counting.reading = false;
                      }
                    });

                    expect(
                      given.map((entry) => entry.revision),
                      `a page of ${p}, ${each.id}, limit ${String(limit)}: the whole stream`,
                    ).toEqual(upTo(each.length));
                    expect(
                      counting.most,
                      `a page of ${p}, ${each.id}, limit ${String(limit)}: at most one page from the database`,
                    ).toBeLessThanOrEqual(p);
                  }
                }
              }),
            );
          }),
        ),
      { concurrency: 1, discard: true },
    ),
  draw({ fast: 3, full: 50 }, 60_000),
);

// ---- Q16: a list takes one page of names at a time

// Q16. Plant: NAMES with no LIMIT, sliced to `count` in the draft. No law that reads answers can see this: only the port sees the rows.
it.effect.prop(
  "Q16 a list takes one page of names from the database: on either driver, under either page size, no run of the database during a list of a prefix whose names fill any number of pages, the first of them holding more entries than a page, answers more rows than one page, and the list gives every name",
  { driver: driverTexture, texture: namePageTexture },
  ({ driver, texture }) =>
    Effect.forEach(
      NAME_PAGE_LIMITS,
      (bytes) =>
        Effect.scoped(
          Effect.gen(function* () {
            const db = yield* opened(driver);
            const p = namePageOf(bytes);
            const classes = countClassesOf(texture, p);
            const counting = { listing: false, most: 0 };
            const port: SqliteLedger.Database = {
              run: (query, params) => {
                const rows = db.port.run(query, params);

                if (counting.listing) {
                  counting.most = Math.max(counting.most, rows.length);
                }

                return rows;
              },
              transaction: (body) => db.port.transaction(body),
            };

            yield* on(SqliteLedger.layer(port, settingsWithLimit(bytes)), (ledger) =>
              Effect.gen(function* () {
                yield* writeStreams(
                  ledger,
                  texture,
                  classes.flatMap((each) => each.names),
                );

                for (const each of classes) {
                  counting.most = 0;
                  counting.listing = true;
                  const given = yield* Stream.runCollect(ledger.streams(each.prefix));
                  counting.listing = false;

                  expect(
                    Array.from(given).toSorted(),
                    `a page of ${p}, ${each.id}: every name`,
                  ).toEqual(each.names.map((named) => named.name).toSorted());
                  expect(
                    counting.most,
                    `a page of ${p}, ${each.id}: at most one page from the database`,
                  ).toBeLessThanOrEqual(p);
                }
              }),
            );
          }),
        ),
      { concurrency: 1, discard: true },
    ),
  draw({ fast: 3, full: 50 }, 60_000),
);
