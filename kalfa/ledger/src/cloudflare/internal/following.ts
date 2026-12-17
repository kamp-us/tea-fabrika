/**
 * Follows inside the Ledger object: one table beside `ledger_entries`, one row per follow, keyed by its reader and `ref`, and nothing running. A follow
 * saves its row, then delivers what is already past its `after`. After a write that succeeded, the rows whose stream grew past their `after` are read in
 * one transaction of their own, and each is delivered in the background: the write answers without waiting on any of them. A delivery reads its row's
 * stream past the row's `after`, pushes each entry as a `Line` to the row's connection by its id, then moves the row's `after` to the last revision pushed.
 * Moving it after the push makes a lost delivery a duplicate at worst, never a hole: the next delivery reads from the old `after` again, and the command's
 * half drops what it already gave.
 */
import { Cause, Context, Effect, Option, Redacted, Result, Schema, Stream } from "effect";

import { Revision } from "../../Entry.ts";
import { BadRow, type Failure, StorageFailed } from "../../Errors.ts";
import * as Checks from "../../internal/checks.ts";
import * as Rows from "../../internal/rows.ts";
import * as Spans from "../../internal/spans.ts";
import type { Ledger, RemoteLedger } from "../../Ledger.ts";
import type { Database } from "../../SqliteLedger.ts";
import type { Answer } from "../../transport/internal/wire.ts";
import { connectionOf } from "./readers.ts";

/** The one table, made when the layer is built, and its index by stream, which the rows due are found by. */
const TABLE = `CREATE TABLE IF NOT EXISTS ledger_follows (
  reader TEXT NOT NULL,
  ref INTEGER NOT NULL,
  stream TEXT NOT NULL,
  after INTEGER NOT NULL,
  PRIMARY KEY (reader, ref)
) STRICT`;

const INDEX = "CREATE INDEX IF NOT EXISTS ledger_follows_stream ON ledger_follows (stream)";

/** A follow saved, or asked again under its `ref`: the stream and `after` it names now. */
const FOLLOW = `INSERT INTO ledger_follows (reader, ref, stream, after) VALUES (?, ?, ?, ?)
  ON CONFLICT (reader, ref) DO UPDATE SET stream = excluded.stream, after = excluded.after`;

/** Every row whose stream's head is past its `after`. It reads `ledger_entries` by its `UNIQUE (stream, revision)` index. */
const DUE = `SELECT f.reader AS reader, f.ref AS ref FROM ledger_follows f
  JOIN (SELECT stream, max(revision) AS revision FROM ledger_entries
        WHERE stream IN (SELECT stream FROM ledger_follows) GROUP BY stream) h
  ON h.stream = f.stream
  WHERE h.revision > f.after`;

/** Whether any follow is saved: read once when the layer is built. */
const ANY = "SELECT EXISTS (SELECT 1 FROM ledger_follows) AS any";

/** One row, as a delivery reads it when it starts. */
const ROW = "SELECT stream, after FROM ledger_follows WHERE reader = ? AND ref = ?";

/** A row's `after` moved up to the last revision a delivery pushed, never down: a delivery that ends after a later one keeps the later one's. */
const ADVANCE = "UPDATE ledger_follows SET after = max(after, ?) WHERE reader = ? AND ref = ?";

const STOP = "DELETE FROM ledger_follows WHERE reader = ? AND ref = ?";

/** Takes out every row of one reader, by its exact name. */
const LEAVE = "DELETE FROM ledger_follows WHERE reader = ?";

/** A name, as a stream's is: what a reader and a stream of a row must be. */
const Name = Schema.String.check(Schema.makeFilter((value: string) => Checks.isName(value)));

const DueRow = Schema.Struct({ reader: Name, ref: Schema.Int });

const FollowRow = Schema.Struct({ stream: Name, after: Revision });

const readDue = Schema.decodeUnknownSync(DueRow);

const readRow = Schema.decodeUnknownSync(FollowRow);

/**
 * How a connection's follows are saved and stopped, in the Ledger object only: the class's gateway saves one for a `Follow` and stops one for an
 * `Interrupt`. No stub has it, since only the object holds the rows.
 *
 * @category services
 */
export class Follows extends Context.Service<
  Follows,
  {
    /** Saves the row, then delivers what is already past `after`. An `after` past the types dies with the Ledger's text; a stream name no append would take saves nothing. */
    readonly follow: (
      reader: string,
      ref: number,
      stream: string,
      after: Revision,
    ) => Effect.Effect<void, Failure>;
    /** Takes the row of this `ref` out; a `ref` with no row changes nothing. */
    readonly stop: (reader: string, ref: number) => Effect.Effect<void, Failure>;
  }
>()("@kalfa/ledger/cloudflare/internal/Follows") {}

/**
 * The follows of one Ledger object: `follow` and `stop`, `leave`, which takes a reader's rows out, and `wrap`, which gives the Ledger whose `append` and
 * `transaction` hand each row they made due to a delivery.
 *
 * @category models
 */
export interface Following {
  readonly follow: Follows["Service"]["follow"];
  readonly stop: Follows["Service"]["stop"];
  readonly leave: (reader: string) => Effect.Effect<void, Failure>;
  readonly wrap: (ledger: Ledger["Service"]) => Ledger["Service"];
}

/**
 * The follows over `database`, reading entries through `ledger`, pushing each `Line` through `push`, each delivery after a write run by `background` (the
 * platform's `waitUntil`). Makes the table when there is none; a database that throws then fails with `StorageFailed`.
 *
 * @category constructors
 */
export const make = (
  database: Database,
  ledger: Pick<RemoteLedger["Service"], "read">,
  push: (id: string, answer: Answer) => Effect.Effect<void, unknown>,
  background: (work: Effect.Effect<void>) => Effect.Effect<void>,
): Effect.Effect<Following, StorageFailed> =>
  Effect.gen(function* () {
    /**
     * Whether a follow may be saved: read from the table when the layer is built, so it lives through a sleep, and set before a follow saves its row. While
     * it is false, a write reads no rows due, so an object nobody follows runs nothing more after a write than it did before follows.
     */
    let followed = yield* Effect.try({
      try: () =>
        database.transaction(() => {
          database.run(TABLE, []);
          database.run(INDEX, []);

          return database.run(ANY, []).some((row) => Number(row["any"]) === 1);
        }),
      catch: (thrown) => new StorageFailed({ cause: Redacted.make(thrown) }),
    });

    /**
     * One delivery of one row, in its own `ledger.push` span: what the row's stream holds past its `after`, pushed in order to its connection, then its
     * `after` moved to the last revision pushed. A row gone by then pushes nothing. A failure is marked on the span and dropped there: the row keeps the
     * `after` of what was pushed, so the next delivery pushes the rest.
     */
    const deliver = (reader: string, ref: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* Effect.annotateCurrentSpan(Spans.Attribute.reader, reader);

        const row = yield* Rows.atomically(database, () =>
          Option.map(Option.fromNullishOr(Rows.rowsOf(database, ROW, [reader, ref])[0]), (found) =>
            Rows.decoded(() => readRow(found)),
          ),
        );
        const id = connectionOf(reader);

        if (Option.isNone(row) || Option.isNone(id)) {
          return;
        }

        const { stream, after } = row.value;
        let last = after;
        let count = 0;

        yield* Effect.annotateCurrentSpan({
          [Spans.Attribute.destination]: stream,
          [Spans.Attribute.after]: after,
          [Spans.Attribute.batchCount]: count,
        });

        const pushed = yield* Effect.exit(
          Stream.runForEach(ledger.read(stream, after), (entry) =>
            Effect.andThen(
              push(id.value, { _tag: "Line", ref, entry }),
              Effect.sync(() => {
                last = entry.revision;
                count += 1;
              }),
            ),
          ),
        );

        yield* Effect.annotateCurrentSpan(Spans.Attribute.batchCount, count);

        if (last > after) {
          yield* Rows.atomically(database, () =>
            Rows.rowsOf(database, ADVANCE, [last, reader, ref]),
          );
        }

        return yield* pushed;
      }).pipe(
        Effect.tapCause(Spans.markFailed),
        Effect.withSpan("ledger.push", { attributes: Spans.pushStart }),
        Effect.catchCause(() => Effect.void),
      );

    const follow = (
      reader: string,
      ref: number,
      stream: string,
      after: Revision,
    ): Effect.Effect<void, Failure> =>
      Effect.gen(function* () {
        const wrongAfter = Checks.badAfter(after);

        if (Option.isSome(wrongAfter)) {
          return yield* Effect.die(new Error(wrongAfter.value));
        }

        // A stream no append would take never grows: its follow keeps nothing, so nothing will ever be pushed for it.
        if (!Checks.isName(stream)) {
          return;
        }

        followed = true;
        yield* Rows.atomically(database, () =>
          Rows.rowsOf(database, FOLLOW, [reader, ref, stream, after]),
        );
        yield* deliver(reader, ref);
      });

    /** Every row due, read in one transaction, each read on its own: a row that does not read back stops no other row's delivery. */
    const due = Rows.atomically(
      database,
      (): ReadonlyArray<Result.Result<typeof DueRow.Type, BadRow>> =>
        Rows.rowsOf(database, DUE, []).map((row) =>
          Result.mapError(
            Result.try(() => readDue(row)),
            (cause) => new BadRow({ cause: Redacted.make(cause) }),
          ),
        ),
    );

    /** A failure of the rows due, or a row that did not read back, marked on its own `ledger.push` span with no reader and dropped there. */
    const dropped = (cause: Cause.Cause<Failure>): Effect.Effect<void> =>
      Spans.markFailed(cause).pipe(Effect.withSpan("ledger.push", { attributes: Spans.pushStart }));

    /**
     * What runs after a write succeeded, handed to `background` behind one turn of the scheduler, so the write answers first and its own transactions are
     * all it ran: the rows due, then each delivery, one after another. The write was kept whatever happens here: a row whose delivery is lost is still
     * behind, and the next write delivers it from its saved `after`.
     */
    const sweep: Effect.Effect<void> = background(
      Effect.yieldNow.pipe(
        Effect.andThen(due),
        Effect.matchCauseEffect({
          onFailure: dropped,
          onSuccess: (rows) =>
            Effect.forEach(
              rows,
              (each) =>
                Result.isSuccess(each)
                  ? deliver(each.success.reader, each.success.ref)
                  : dropped(Cause.fail(each.failure)),
              { discard: true },
            ),
        }),
      ),
    );

    /** What runs after a write succeeded: nothing while no follow was ever saved, the sweep otherwise. */
    const delivered: Effect.Effect<void> = Effect.suspend(() => (followed ? sweep : Effect.void));

    const wrap = (inner: Ledger["Service"]): Ledger["Service"] => ({
      ...inner,
      append: (stream, id, entry, options) =>
        Effect.tap(inner.append(stream, id, entry, options), () => delivered),
      transaction: (step) => Effect.tap(inner.transaction(step), () => delivered),
    });

    const stop = (reader: string, ref: number) =>
      Effect.asVoid(Rows.atomically(database, () => Rows.rowsOf(database, STOP, [reader, ref])));

    const leave = (reader: string) =>
      Effect.asVoid(Rows.atomically(database, () => Rows.rowsOf(database, LEAVE, [reader])));

    return { follow, stop, leave, wrap };
  });
