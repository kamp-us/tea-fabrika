/**
 * The SQLite ledger, the `@kalfa/ledger/sqlite` entry point: a Ledger kept in one table of a synchronous SQLite the app owns.
 *
 * **Details**
 *
 * The ledger reaches the database through a small interface, `Database`: one call that runs a statement and answers its rows at once, and one that runs a body as
 * one SQLite transaction. Two adapters make one from a `node:sqlite` `DatabaseSync` and from a `better-sqlite3` `Database`; each is typed by the few calls it
 * makes, so this file imports no driver and no Node module, and a driver loads only where the app made one. It is the shared core (`internal/provider.ts`)
 * on that database: an append, its admissions and their charges are one SQLite transaction, and so is a whole transaction's step. A database that throws answers
 * `StorageFailed`, and a row that does not read back answers `BadRow`, each with the thrown value as its hidden cause. A wait hears the appends of its own
 * build only, so two builds over one database are not supported. The ledger never opens or closes the database: the app owns it, its file and its life.
 */
import { Effect, Layer, Redacted, Result, Schema, SubscriptionRef } from "effect";
import { type Entry, Metadata, Position, Revision } from "./Entry.ts";
import { EntryId } from "./EntryId.ts";
import { BadRow, StorageFailed } from "./Errors.ts";
import * as Provider from "./internal/provider.ts";
import type { Ledger, RemoteLedger } from "./Ledger.ts";
import type { AnyAdmission } from "./LedgerAdmission.ts";
import { defaults, type Settings } from "./Settings.ts";

/**
 * A value the ledger binds or reads: it writes text and whole numbers only.
 *
 * @category models
 */
export type Value = string | number | null;

/**
 * A synchronous SQLite, as the SQLite ledger reaches it. `run` runs one statement and answers its rows, at once; `transaction` runs `body` as one SQLite
 * transaction, committing when it returns and rolling back when it throws, then throwing again. Anything may throw: the ledger answers `StorageFailed`. An
 * async SQLite (D1) does not fit: its `run` answers a Promise.
 *
 * @category models
 */
export interface Database {
  readonly run: (query: string, params: ReadonlyArray<Value>) => ReadonlyArray<Readonly<Record<string, unknown>>>;
  readonly transaction: <A>(body: () => A) => A;
}

/**
 * What the node:sqlite adapter calls, so this file imports no Node module: a `DatabaseSync` fits it.
 *
 * @category models
 */
export interface NodeSqlite {
  readonly prepare: (query: string) => {
    readonly all: (...params: Array<Value>) => ReadonlyArray<Readonly<Record<string, unknown>>>;
  };
  readonly exec: (query: string) => void;
  readonly isTransaction: boolean;
}

/**
 * What the better-sqlite3 adapter calls: a `better-sqlite3` `Database` fits it.
 *
 * @category models
 */
export interface BetterSqlite3 {
  // Generic in its parameters, as better-sqlite3's own `prepare` is: the adapter names the list it binds.
  readonly prepare: <Params extends Array<unknown>>(
    query: string,
  ) => {
    readonly reader: boolean;
    readonly all: (...params: Params) => ReadonlyArray<Readonly<Record<string, unknown>>>;
    readonly run: (...params: Params) => unknown;
  };
  readonly transaction: <A>(body: () => A) => { readonly immediate: () => A };
}

/** Each statement prepared once per query text, for one database: the cache belongs to the adapter made for it. */
const cached = <S>(prepare: (query: string) => S): ((query: string) => S) => {
  const statements = new Map<string, S>();

  return (query) => {
    const found = statements.get(query);

    if (found !== undefined) {
      return found;
    }

    const made = prepare(query);

    statements.set(query, made);

    return made;
  };
};

/**
 * The database over a node:sqlite `DatabaseSync`. A transaction begins with `BEGIN IMMEDIATE`, and rolls back on a throw only while one is open, since SQLite undoes
 * some failures itself.
 *
 * @category adapters
 */
export const fromNodeSqlite = (db: NodeSqlite): Database => {
  const prepared = cached((query) => db.prepare(query));

  return {
    run: (query, params) => prepared(query).all(...params),
    transaction: (body) => {
      db.exec("BEGIN IMMEDIATE");

      try {
        const answer = body();

        db.exec("COMMIT");

        return answer;
      } catch (thrown) {
        if (db.isTransaction) {
          db.exec("ROLLBACK");
        }

        throw thrown;
      }
    },
  };
};

/**
 * The database over a better-sqlite3 `Database`. A statement that answers rows runs with `all`, any other with `run`, since better-sqlite3 refuses `all` on a
 * write; a transaction is its own `transaction(body).immediate()`.
 *
 * @category adapters
 */
export const fromBetterSqlite3 = (db: BetterSqlite3): Database => {
  const prepared = cached((query) => db.prepare<Array<Value>>(query));

  return {
    run: (query, params) => {
      const statement = prepared(query);

      if (statement.reader) {
        return statement.all(...params);
      }

      statement.run(...params);

      return [];
    },
    transaction: (body) => db.transaction(body).immediate(),
  };
};

/** The one table, made in the build when there is none. `STRICT` keeps a value of the wrong storage type out of every column. */
const TABLE = `CREATE TABLE IF NOT EXISTS ledger_entries (
  position INTEGER PRIMARY KEY,
  stream TEXT NOT NULL,
  revision INTEGER NOT NULL,
  id TEXT NOT NULL,
  arrived_at INTEGER NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  metadata TEXT NOT NULL,
  UNIQUE (stream, revision),
  UNIQUE (stream, id)
) STRICT`;

const COLUMNS = "position, stream, revision, id, arrived_at, type, body, metadata";

const GET = `SELECT ${COLUMNS} FROM ledger_entries WHERE stream = ? AND id = ?`;

const HEAD = "SELECT revision, position FROM ledger_entries WHERE stream = ? ORDER BY revision DESC LIMIT 1";

const ENTRIES = `SELECT ${COLUMNS} FROM ledger_entries WHERE stream = ? AND revision > ? ORDER BY revision LIMIT ?`;

const LAST = "SELECT position, arrived_at FROM ledger_entries ORDER BY position DESC LIMIT 1";

const KEEP = `INSERT INTO ledger_entries (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

/**
 * One page of the names that start with a prefix, compared as UTF-8 bytes: `LIKE` and `GLOB` read `%`, `_`, `*` and `?` as wildcards, and `length()` stops at
 * a NUL, so the prefix's byte count is bound. For text with no lone surrogate, which is all a name can be, a byte prefix is a character prefix. The page walks
 * the names in byte order (the `BINARY` collation of a UTF-8 database) from the prefix itself, after the last name given, among rows at or under the log's last
 * position at the list's first page. A name is never empty, so `stream > ''` holds for every one and the first page needs no statement of its own.
 * `stream >= ?` changes no answer: it is there only so SQLite starts the index at the prefix, not at the first name of the log.
 */
const NAMES = `SELECT DISTINCT stream FROM ledger_entries
  WHERE stream >= ? AND stream > ? AND position <= ? AND substr(CAST(stream AS BLOB), 1, ?) = CAST(? AS BLOB)
  ORDER BY stream LIMIT ?`;

const encoder = new TextEncoder();

/** One row, read back as an entry's parts: every column checked, the body and metadata parsed from their JSON text. */
const Row = Schema.Struct({
  position: Position.check(Schema.isGreaterThanOrEqualTo(1)),
  stream: Schema.NonEmptyString,
  revision: Revision.check(Schema.isGreaterThanOrEqualTo(1)),
  id: EntryId,
  arrived_at: Schema.Int,
  type: Schema.NonEmptyString,
  body: Schema.fromJsonString(Schema.Json),
  metadata: Schema.fromJsonString(Metadata),
});

const HeadRow = Schema.Struct({ revision: Revision, position: Position });

const LastRow = Schema.Struct({ position: Position, arrived_at: Schema.Int });

const NameRow = Schema.Struct({ stream: Schema.NonEmptyString });

const readRow = Schema.decodeUnknownSync(Row);

const readHead = Schema.decodeUnknownSync(HeadRow);

const readLast = Schema.decodeUnknownSync(LastRow);

const readName = Schema.decodeUnknownSync(NameRow);

/** What a database past its types dies with: one that answers a Promise, a value that is no list, or runs a body more than once. */
const NOT_SYNCHRONOUS =
  "a database is synchronous: its run answers a list of rows at once, and its transaction runs its body once and answers what the body returned";

const storageFailed = (cause: unknown) =>
  new Provider.Failed({ failure: new StorageFailed({ cause: Redacted.make(cause) }) });

/** One call of the database, inside a Draft call: what it threw is the storage's failure, and so is an answer that is no list. */
const rowsOf = (
  database: Database,
  query: string,
  params: ReadonlyArray<Value>,
): ReadonlyArray<Readonly<Record<string, unknown>>> => {
  const answer = Result.try(() => database.run(query, params));

  if (Result.isFailure(answer)) {
    throw storageFailed(answer.failure);
  }

  if (!Array.isArray(answer.success)) {
    throw storageFailed(new Error(NOT_SYNCHRONOUS));
  }

  return answer.success;
};

/** One row read back, inside a Draft call: a row that does not decode is a bad row. */
const decoded = <A>(read: () => A): A => {
  const answer = Result.try(read);

  if (Result.isFailure(answer)) {
    throw new Provider.Failed({ failure: new BadRow({ cause: Redacted.make(answer.failure) }) });
  }

  return answer.success;
};

const toEntry = (row: unknown): Entry => {
  const read = readRow(row);

  return {
    id: read.id,
    stream: read.stream,
    revision: read.revision,
    position: read.position,
    arrivedAt: read.arrived_at,
    type: read.type,
    body: read.body,
    metadata: read.metadata,
  };
};

/** The database seen through its statements, inside one transaction or one look. Each keep is told to `kept`. */
const drafted = (database: Database, kept: () => void): Provider.Draft => ({
  get: (stream, id) => {
    const [row] = rowsOf(database, GET, [stream, id]);

    return row === undefined ? undefined : decoded(() => toEntry(row));
  },
  head: (stream) => {
    const [row] = rowsOf(database, HEAD, [stream]);

    return row === undefined
      ? { revision: Revision.make(0), position: Position.make(0) }
      : decoded(() => readHead(row));
  },
  entries: (stream, after, count) =>
    rowsOf(database, ENTRIES, [stream, after, count]).map((row) => decoded(() => toEntry(row))),
  last: () => {
    const [row] = rowsOf(database, LAST, []);

    if (row === undefined) {
      return { position: Position.make(0), arrivedAt: 0 };
    }

    const read = decoded(() => readLast(row));

    return { position: read.position, arrivedAt: read.arrived_at };
  },
  keep: (entry) => {
    rowsOf(database, KEEP, [
      entry.position,
      entry.stream,
      entry.revision,
      entry.id,
      entry.arrivedAt,
      entry.type,
      entry.body,
      entry.metadata,
    ]);
    kept();
  },
  names: ({ prefix, after, upTo, count }) =>
    rowsOf(database, NAMES, [prefix, after ?? "", upTo, encoder.encode(prefix).length, prefix, count]).map((row) =>
      decoded(() => readName(row).stream),
    ),
});

const isFailed = Schema.is(Provider.Failed);

/** What a body threw that is no failure of the storage: the core's own defect, kept apart from what the database threw. */
interface Escaped {
  readonly thrown: unknown;
}

/** The book on the database: an atomic change is one `transaction`, a look runs with none, and a change that kept an entry moves `grown` once it committed. */
const book = (database: Database, grown: SubscriptionRef.SubscriptionRef<number>): Provider.Book => ({
  atomically: <A, B>(body: (draft: Provider.Draft) => Result.Result<A, B>) =>
    Effect.suspend(() => {
      let kept = 0;
      // What the body left behind, read once the database's transaction has thrown: a failure it answered, or what it threw that is no fault.
      const left: { dropped: Result.Result<A, B> | undefined; escaped: Escaped | undefined } = {
        dropped: undefined,
        escaped: undefined,
      };
      const rollback = new Error("the step answered a failure: nothing it did is kept");

      const outcome = Result.try(() =>
        database.transaction(() => {
          const answer = Result.try(() =>
            body(
              drafted(database, () => {
                kept += 1;
              }),
            ),
          );

          if (Result.isFailure(answer)) {
            if (!isFailed(answer.failure)) {
              left.escaped = { thrown: answer.failure };
            }

            throw answer.failure;
          }

          if (Result.isFailure(answer.success)) {
            left.dropped = answer.success;

            throw rollback;
          }

          return answer.success;
        }),
      );

      if (Result.isSuccess(outcome)) {
        return kept > 0
          ? Effect.as(
              SubscriptionRef.update(grown, (count) => count + 1),
              outcome.success,
            )
          : Effect.succeed(outcome.success);
      }

      const thrown = outcome.failure;

      if (left.escaped !== undefined) {
        return Effect.die(left.escaped.thrown);
      }

      if (left.dropped !== undefined && thrown === rollback) {
        return Effect.succeed(left.dropped);
      }

      return Effect.fail(isFailed(thrown) ? thrown.failure : new StorageFailed({ cause: Redacted.make(thrown) }));
    }),
  look: <A>(body: (draft: Provider.Draft) => A) =>
    Effect.suspend(() => {
      const answer = Result.try(() => body(drafted(database, () => undefined)));

      if (Result.isSuccess(answer)) {
        return Effect.succeed(answer.success);
      }

      return isFailed(answer.failure) ? Effect.fail(answer.failure.failure) : Effect.die(answer.failure);
    }),
  grown: SubscriptionRef.changes(grown),
});

/** What a database whose text is not UTF-8 dies with: a list of streams compares a prefix by its UTF-8 bytes. */
const NOT_UTF8 =
  "a database keeps its text as UTF-8, since streams(prefix) compares UTF-8 bytes: set PRAGMA encoding = 'UTF-8' before its first table";

/**
 * The byte length of the text `a` as the database keeps it: 1 in UTF-8 and 2 in UTF-16. It is the very compare a list makes, and it needs no pragma, which a
 * Durable Object's SQLite refuses (`PRAGMA encoding` is not authorized there).
 */
const BYTES_OF_A = "SELECT length(CAST('a' AS BLOB)) AS bytes";

/** Checks that the database keeps its text as UTF-8. A database that throws fails with `StorageFailed`; one past its types dies. */
const encoded = (database: Database): Effect.Effect<void, StorageFailed> =>
  Effect.suspend(() => {
    const answer = Result.try(() => database.run(BYTES_OF_A, []));

    if (Result.isFailure(answer)) {
      return Effect.fail(new StorageFailed({ cause: Redacted.make(answer.failure) }));
    }

    Provider.letGo(answer.success);

    if (!Array.isArray(answer.success)) {
      return Effect.die(new Error(NOT_SYNCHRONOUS));
    }

    return answer.success[0]?.["bytes"] === 1 ? Effect.void : Effect.die(new Error(NOT_UTF8));
  });

/**
 * Makes the table when there is none, in one transaction, and checks that the database is synchronous: its `run` answered a list, and its `transaction` ran the
 * body once and answered what it returned. A database that throws fails with `StorageFailed`; one past its types dies.
 */
const made = (database: Database): Effect.Effect<void, StorageFailed> =>
  Effect.suspend(() => {
    const token = { made: true };
    let runs = 0;
    let rows: unknown = undefined;

    const answer = Result.try(() =>
      database.transaction(() => {
        runs += 1;
        rows = database.run(TABLE, []);

        return token;
      }),
    );

    Provider.letGo(rows);

    if (Result.isFailure(answer)) {
      return Effect.fail(new StorageFailed({ cause: Redacted.make(answer.failure) }));
    }

    Provider.letGo(answer.success);

    return answer.success === token && runs === 1 && Array.isArray(rows)
      ? Effect.void
      : Effect.die(new Error(NOT_SYNCHRONOUS));
  });

/**
 * A Ledger on `database`, given as the Ledger and the RemoteLedger, one service under both keys, with the app's admissions in their order. Building it makes the
 * table when there is none and keeps what the database holds. A bad setting or a tag given twice dies naming it, as the memory ledger's does; a database that
 * throws while the table is made fails the build with `StorageFailed`; one that answers no list, or a Promise, dies saying the database is synchronous; one
 * whose text is not UTF-8 dies saying so.
 *
 * @category layers
 */
export const layer = <const Admissions extends ReadonlyArray<AnyAdmission> = readonly []>(
  database: Database,
  settings: Settings = defaults,
  admissions?: Admissions,
): Layer.Layer<Ledger | RemoteLedger, StorageFailed, Admissions[number]["Identifier"]> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const rules = yield* Provider.ready(settings, admissions ?? []);

      yield* encoded(database);
      yield* made(database);

      const grown = yield* SubscriptionRef.make(0);

      return Provider.make(book(database, grown), settings, rules);
    }),
  );
