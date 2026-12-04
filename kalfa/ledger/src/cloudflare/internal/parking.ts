/**
 * Parked waits inside the Ledger object: one table beside `ledger_entries`, one row per reader and stream, and nothing running. A wait reads the head and
 * either answers `Ready` or keeps its row (`park`). After a write that succeeded, the rows whose stream grew past their `after` are taken out in one
 * transaction of their own (`sweep`), and each is handed to the Waker as one wake, in the background: the write answers without waiting on any of them.
 */
import { Effect, Option, Redacted, Result, Schema } from "effect";
import { Revision } from "../../Entry.ts";
import { BadRow, StorageFailed } from "../../Errors.ts";
import * as Checks from "../../internal/checks.ts";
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

/** Every row whose stream's head is past its `after`, with that head. It reads `ledger_entries` by its `UNIQUE (stream, revision)` index. */
const DUE = `SELECT p.reader AS reader, p.stream AS stream, h.revision AS revision FROM ledger_parked p
  JOIN (SELECT stream, max(revision) AS revision FROM ledger_entries
        WHERE stream IN (SELECT stream FROM ledger_parked) GROUP BY stream) h
  ON h.stream = p.stream
  WHERE h.revision > p.after`;

const TAKE = "DELETE FROM ledger_parked WHERE reader = ? AND stream = ?";

/** What a reader's name must be: what a stream's name may be. */
const NO_READER = "reader must be a name, as a stream's is: text with no lone surrogate, never empty";

const HeadRow = Schema.Struct({ revision: Schema.NullOr(Revision) });

const DueRow = Schema.Struct({ reader: Schema.NonEmptyString, stream: Schema.NonEmptyString, revision: Revision });

const readHead = Schema.decodeUnknownSync(HeadRow);

const readDue = Schema.decodeUnknownSync(DueRow);

/** A row that did not read back, thrown out of a transaction's body so the transaction rolls back and the caller answers `BadRow`. */
class NotRead {
  readonly cause: unknown;

  constructor(cause: unknown) {
    this.cause = cause;
  }
}

/** One row read back inside a body, or a throw that rolls the body back. */
const read = <A>(decode: (row: unknown) => A, row: unknown): A => {
  const answer = Result.try(() => decode(row));

  if (Result.isFailure(answer)) {
    throw new NotRead(answer.failure);
  }

  return answer.success;
};

/** `body` as one transaction: what the database threw is `StorageFailed`, and a row that did not read back `BadRow`, each with its hidden cause. */
const atomically = <A>(database: Database, body: () => A): Effect.Effect<A, StorageFailed | BadRow> =>
  Effect.suspend(() => {
    const ran = Result.try(() => database.transaction(body));

    if (Result.isSuccess(ran)) {
      return Effect.succeed(ran.success);
    }

    const thrown = ran.failure;

    return Effect.fail(
      thrown instanceof NotRead
        ? new BadRow({ cause: Redacted.make(thrown.cause) })
        : new StorageFailed({ cause: Redacted.make(thrown) }),
    );
  });

/**
 * The parked waits of one Ledger object: its `wait`, and `wrap`, which gives the Ledger whose `append` and `transaction` hand out the wakes they caused.
 *
 * @category models
 */
export interface Parking {
  readonly wait: ParkedWaits["Service"]["wait"];
  readonly wrap: (ledger: Ledger["Service"]) => Ledger["Service"];
}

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
        const [row] = database.run(HEAD, [stream]);
        const head = read(readHead, row ?? { revision: null }).revision ?? Revision.make(0);

        if (head > after) {
          return { _tag: "Ready", revision: head };
        }

        database.run(PARK, [reader, stream, after]);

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

    /** Every due row, taken out in one transaction, as the wakes they are. */
    const sweep = atomically(database, (): ReadonlyArray<Wake> => {
      const due = database.run(DUE, []).map((row) => read(readDue, row));

      for (const each of due) {
        database.run(TAKE, [each.reader, each.stream]);
      }

      return due;
    });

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
     * reader whose wake is lost asks again at its recheck.
     */
    const woke: Effect.Effect<void> = sweep.pipe(
      Effect.matchCauseEffect({
        onFailure: (cause) =>
          Spans.markFailed(cause).pipe(Effect.withSpan("ledger.wake", { attributes: Spans.wakeStart })),
        onSuccess: (wakes) =>
          Effect.forEach(wakes, (wake) => background(Effect.yieldNow.pipe(Effect.andThen(one(wake)))), {
            discard: true,
          }),
      }),
    );

    const wrap = (ledger: Ledger["Service"]): Ledger["Service"] => ({
      ...ledger,
      append: (stream, id, entry, options) => Effect.tap(ledger.append(stream, id, entry, options), () => woke),
      transaction: (step) => Effect.tap(ledger.transaction(step), () => woke),
    });

    return { wait, wrap };
  });
