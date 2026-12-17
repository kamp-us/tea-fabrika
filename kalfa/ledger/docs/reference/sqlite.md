# The SQLite ledger

`@kalfa/ledger/sqlite` gives a Ledger on a synchronous SQLite the app owns. It imports no driver.

```ts
import * as SqliteLedger from "@kalfa/ledger/sqlite";
```

## `layer(database, settings?, admissions?)`

`Layer<Ledger | RemoteLedger, StorageFailed, admissions>`: a Ledger on `database`, one service under both keys, with the
app's [admissions](./LedgerAdmission.md) in their order.

- Building it makes its one table, `ledger_entries`, when there is none, and keeps what the database holds, so a file
  closed and opened again reads as it did.
- A bad setting or a tag given twice dies as the memory ledger's does.
- A database that throws while the table is made fails the build with `StorageFailed`.
- A database that answers a Promise or no list, or runs a body more than once, dies when the layer is built, saying the
  database is synchronous.
- A database whose text is not UTF-8 dies when the layer is built, naming UTF-8, since a list compares UTF-8 bytes. The
  check reads the byte length of the text `a`, with no pragma, since a Durable Object's SQLite refuses
  `PRAGMA encoding`.

## `Database`

What the ledger reaches:

| Member               | Type                                                                       | Does                                                                                                          |
| -------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `run(query, params)` | `(string, ReadonlyArray<Value>) => ReadonlyArray<Record<string, unknown>>` | Runs one statement and answers its rows, at once.                                                             |
| `transaction(body)`  | `<A>(body: () => A) => A`                                                  | Runs `body` as one SQLite transaction: commits when it returns, rolls back when it throws, then throws again. |

An async SQLite such as D1 does not fit: its `run` answers a Promise. Any other synchronous SQLite fits in a few lines
of the caller's.

## `Value`

`string | number | null`: a value the ledger binds or reads. It writes text and whole numbers only.

## `fromNodeSqlite(db)`

`(db: NodeSqlite) => Database`, over a `node:sqlite` `DatabaseSync`. It reads `isTransaction`, so it needs Node 22.16
or newer. A transaction begins with `BEGIN IMMEDIATE`, and
rolls back on a throw only while one is open, since SQLite undoes some failures itself.

## `NodeSqlite`

The few calls `fromNodeSqlite` makes: `prepare(query).all(...params)`, `exec(query)` and `isTransaction`. A
`DatabaseSync` fits it.

## `fromBetterSqlite3(db)`

`(db: BetterSqlite3) => Database`, over a `better-sqlite3` `Database`. A statement that answers rows runs with `all`,
any other with `run`. A transaction is its own `transaction(body).immediate()`.

## `BetterSqlite3`

The few calls `fromBetterSqlite3` makes: `prepare(query)` with `reader`, `all` and `run`, and `transaction(body)` with
`immediate`. A `better-sqlite3` `Database` fits it. The package does not depend on `better-sqlite3`: your app installs the driver it uses.

Each adapter prepares a statement once per query text, for one database.

## What it does

- **One SQLite transaction per write.** An append, its admissions and their charges are one `transaction` of the
  database, and so is a whole transaction's step, every append and admission inside it. A refusal of steps 1 to 8
  reaches no database at all. A read, a wait and a list run with no transaction.
- **The ledger never opens or closes the database.** The app owns it, its file and its life.
- **Two failures the memory ledger never has.** A throw from the database is `StorageFailed`. A row that does not read
  back (a body that is no JSON, metadata that is no record, an id that is no `EntryId`, an empty type, a revision of 0)
  is `BadRow`. Each holds the thrown value as its hidden cause.
- **A failure keeps nothing.** The transaction rolls back, also when the step or an admission caught what the handle
  threw, and no wait is woken.
- **A bad row fails only the call that decodes it:** a read of its stream, a resend of its id, a step that reads it,
  also when it catches.
- **Odd text is plain text.** `streams(prefix)` compares UTF-8 bytes, so `%`, `_`, `*`, `?`, `[` and a NUL in a name are
  plain characters.
- **A wait hears its own build.** Each build has its own gate, statement cache and count of kept changes, so two layers
  on two databases share nothing, and a step of one may append to the other. Two builds over the same database are not
  supported: each would hear only its own appends in `wait`, and nothing catches it.
- **Reads and lists are paged.** A read takes one page of its stream's entries in each `SELECT`, and a list one page of
  names, walked in UTF-8 byte order after the last name it gave.
