/**
 * Parked waits inside the Ledger object: one table beside `ledger_entries`, one row per reader and stream, and nothing running. A wait reads the head and
 * either answers `Ready` or keeps its row (`park`). After a write that succeeded, the rows whose stream grew past their `after` are taken out in one
 * transaction of their own (`sweep`), and each is handed to the Waker as one wake, in the background: the write answers without waiting on any of them.
 */
import { Cause, Context, Effect, Option, Redacted, Result, Schema } from "effect";
import { Revision } from "../../Entry.ts";
import { BadRow, type Failure, StorageFailed } from "../../Errors.ts";
import * as Checks from "../../internal/checks.ts";
import * as Rows from "../../internal/rows.ts";
import * as Spans from "../../internal/spans.ts";
import type { Ledger } from "../../Ledger.ts";
import type { Database } from "../../SqliteLedger.ts";
import type { ParkedWaits, Waited } from "../Parked.ts";
import type { Wake, Waker } from "../Waker.ts";

/** The one table, made when the layer is built. Two waits of one reader on one stream are one row. */
const TABLE = `CREATE TABLE IF NOT EXISTS ledger_parked (
  reader TEXT NOT NULL,
  stream TEXT NOT NULL,
  after INTEGER NOT NULL,
  PRIMARY KEY (reader, stream)
) STRICT`;

/** The head of one stream: no row's revision is NULL, read as 0. */
const HEAD = "SELECT max(revision) AS revision FROM ledger_entries WHERE stream = ?";

/** A park keeps the lower `after`, so the earlier of two waits is woken first and the later one asks again. */
const PARK = `INSERT INTO ledger_parked (reader, stream, after) VALUES (?, ?, ?)
  ON CONFLICT (reader, stream) DO UPDATE SET after = min(after, excluded.after)`;

/** Every row whose stream's head is past its `after`, with that head and its rowid. It reads `ledger_entries` by its `UNIQUE (stream, revision)` index. */
const DUE = `SELECT p.rowid AS key, p.reader AS reader, p.stream AS stream, h.revision AS revision FROM ledger_parked p
  JOIN (SELECT stream, max(revision) AS revision FROM ledger_entries
        WHERE stream IN (SELECT stream FROM ledger_parked) GROUP BY stream) h
  ON h.stream = p.stream
  WHERE h.revision > p.after`;

/** Takes one row out by its rowid, so a row whose reader or stream does not read back is taken out too. */
const TAKE = "DELETE FROM ledger_parked WHERE rowid = ?";

/** Takes out every row of one reader, by its exact name. */
const LEAVE = "DELETE FROM ledger_parked WHERE reader = ?";

/** What a reader's name must be: what a stream's name may be. */
const NO_READER = "reader must be a name, as a stream's is: text with no lone surrogate, never empty";

const HeadRow = Schema.Struct({ revision: Schema.NullOr(Revision) });

/** A name, as a stream's is: what a reader of a parked row must be. */
const Name = Schema.String.check(Schema.makeFilter((value: string) => Checks.isName(value)));

const DueRow = Schema.Struct({ reader: Name, stream: Name, revision: Revision });

const KeyRow = Schema.Struct({ key: Schema.Int });

const readHead = Schema.decodeUnknownSync(HeadRow);

const readDue = Schema.decodeUnknownSync(DueRow);

const readKey = Schema.decodeUnknownSync(KeyRow);

/** `body` as one transaction: what the database threw is `StorageFailed`, and a row that did not read back `BadRow`, each with its hidden cause. */
const atomically = <A>(database: Database, body: () => A): Effect.Effect<A, Failure> =>
  Effect.suspend(() => {
    const ran = Result.try(() => database.transaction(body));

    return Result.isSuccess(ran) ? Effect.succeed(ran.success) : Effect.fail(Rows.failureOf(ran.failure));
  });

/**
 * The parked waits of one Ledger object: its `wait`, `leave`, which takes a reader's rows out, and `wrap`, which gives the Ledger whose `append` and
 * `transaction` hand out the wakes they caused.
 *
 * @category models
 */
export interface Parking {
  readonly wait: ParkedWaits["Service"]["wait"];
  readonly leave: (reader: string) => Effect.Effect<void, Failure>;
  readonly wrap: (ledger: Ledger["Service"]) => Ledger["Service"];
}

/**
 * How a reader that is gone takes its parked rows out, in the Ledger object only: a connection that closed leaves, so no wake goes to a socket that is gone.
 * No stub has it, since only the object holds the rows.
 *
 * @category services
 */
export class Leaving extends Context.Service<Leaving, Pick<Parking, "leave">>()(
  "@kalfa/ledger/cloudflare/internal/Leaving",
) {}

/**
 * The parked waits over `database`, waking through `waker`, each wake run by `background` (the platform's `waitUntil`). Makes the table when there is none;
 * a database that throws then fails with `StorageFailed`.
 *
 * @category constructors
 */
export const make = (
  database: Database,
  waker: Waker["Service"],
  background: (work: Effect.Effect<void>) => Effect.Effect<void>,
): Effect.Effect<Parking, StorageFailed> =>
  Effect.gen(function* () {
    yield* Effect.try({
      try: () => database.transaction(() => database.run(TABLE, [])),
      catch: (thrown) => new StorageFailed({ cause: Redacted.make(thrown) }),
    });

    const wait = Effect.fn("ledger.wait")(function* (reader: string, stream: string, after: Revision) {
      yield* Effect.annotateCurrentSpan({ ...Spans.waitStart, [Spans.Attribute.after]: after });

      const wrongAfter = Checks.badAfter(after);

      if (Option.isSome(wrongAfter)) {
        return yield* Effect.die(new Error(wrongAfter.value));
      }

      if (!Checks.isName(reader)) {
        return yield* Effect.die(new Error(NO_READER));
      }

      yield* Effect.annotateCurrentSpan(Spans.Attribute.reader, reader);

      // A stream no append would take never grows: its wait is parked and keeps nothing, so nothing will wake it.
      if (!Checks.isName(stream)) {
        yield* Effect.annotateCurrentSpan(Spans.Attribute.answer, "parked");

        return { _tag: "Parked" } as const;
      }

      yield* Effect.annotateCurrentSpan(Spans.Attribute.destination, stream);

      const answer = yield* atomically(database, (): Waited => {
        const [row] = Rows.rowsOf(database, HEAD, [stream]);
        const head = Rows.decoded(() => readHead(row ?? { revision: null })).revision ?? Revision.make(0);

        if (head > after) {
          return { _tag: "Ready", revision: head };
        }

        Rows.rowsOf(database, PARK, [reader, stream, after]);

        return { _tag: "Parked" };
      }).pipe(Effect.tapError((failure) => Effect.annotateCurrentSpan(Spans.Attribute.errorType, failure._tag)));

      if (answer._tag === "Ready") {
        yield* Effect.annotateCurrentSpan({
          [Spans.Attribute.answer]: "ready",
          [Spans.Attribute.revision]: answer.revision,
        });
      } else {
        yield* Effect.annotateCurrentSpan(Spans.Attribute.answer, "parked");
      }

      return answer;
    });

    /**
     * Every due row, taken out in one transaction, each read as its wake on its own: a row that does not read back is taken out too, and stops no other
     * row's wake.
     */
    const sweep = atomically(database, (): ReadonlyArray<Result.Result<Wake, BadRow>> =>
      Rows.rowsOf(database, DUE, []).map((row) => {
        Rows.rowsOf(database, TAKE, [Rows.decoded(() => readKey(row).key)]);

        return Result.mapError(
          Result.try(() => readDue(row)),
          (cause) => new BadRow({ cause: Redacted.make(cause) }),
        );
      }),
    );

    /** A row that did not read back, marked on its own `ledger.wake` span with no reader and dropped there. */
    const notRead = (failure: BadRow): Effect.Effect<void> =>
      Spans.markFailed(Cause.fail(failure)).pipe(Effect.withSpan("ledger.wake", { attributes: Spans.wakeStart }));

    /** One wake in its own span. A failure, a defect or a timeout is marked on the span and dropped there: a wake is a hint. */
    const one = (wake: Wake): Effect.Effect<void> =>
      Effect.suspend(() => waker.wake(wake)).pipe(
        Effect.tapCause(Spans.markFailed),
        Effect.withSpan("ledger.wake", {
          attributes: {
            ...Spans.wakeStart,
            [Spans.Attribute.reader]: wake.reader,
            [Spans.Attribute.destination]: wake.stream,
            [Spans.Attribute.revision]: wake.revision,
          },
        }),
        Effect.catchCause(() => Effect.void),
      );

    /**
     * What runs after a write succeeded: the sweep, then each wake handed to `background`, behind one turn of the scheduler, so a Waker that throws or spins
     * at once runs off the write's own stack. A sweep that fails is marked on one `ledger.wake` span with no reader and dropped: the write was kept, and a
     * reader whose wake is lost asks again at its recheck. A row that did not read back is dropped on its own span, and the other rows are woken.
     */
    const woke: Effect.Effect<void> = sweep.pipe(
      Effect.matchCauseEffect({
        onFailure: (cause) =>
          Spans.markFailed(cause).pipe(Effect.withSpan("ledger.wake", { attributes: Spans.wakeStart })),
        onSuccess: (taken) =>
          Effect.forEach(
            taken,
            (each) =>
              Result.isSuccess(each)
                ? background(Effect.yieldNow.pipe(Effect.andThen(one(each.success))))
                : notRead(each.failure),
            { discard: true },
          ),
      }),
    );

    const wrap = (ledger: Ledger["Service"]): Ledger["Service"] => ({
      ...ledger,
      append: (stream, id, entry, options) => Effect.tap(ledger.append(stream, id, entry, options), () => woke),
      transaction: (step) => Effect.tap(ledger.transaction(step), () => woke),
    });

    const leave = (reader: string) => Effect.asVoid(atomically(database, () => Rows.rowsOf(database, LEAVE, [reader])));

    return { wait, leave, wrap };
  });
