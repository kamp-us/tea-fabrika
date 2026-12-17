# How to keep the ledger in SQLite

Use this for a Ledger that outlives the process, in a SQLite file your app owns. The SQLite ledger runs on any
synchronous SQLite: Node's own `node:sqlite` (Node 22.16 or newer) needs nothing more, and `better-sqlite3` works too.

## Open the database and give it to the layer

Your app opens the file, hands the ledger the database, and closes it when done. The ledger never opens or closes it:

```ts
import { DatabaseSync } from "node:sqlite";

import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as SqliteLedger from "@kalfa/ledger/sqlite";
import { Console, Effect, Stream } from "effect";

const db = new DatabaseSync("ledger.db");

const program = Effect.gen(function* () {
  const ledger = yield* Ledger;

  const placed = yield* ledger.append("ci/requests", EntryId.make("req-1"), {
    type: "Requested",
    body: { commit: "abc" },
  });
  yield* Console.log("placed", placed);

  yield* ledger
    .read("ci/requests", Revision.make(0))
    .pipe(Stream.runForEach((entry) => Console.log("read", entry.id)));
}).pipe(Effect.provide(SqliteLedger.layer(SqliteLedger.fromNodeSqlite(db))));

Effect.runPromise(program).finally(() => db.close());
```

Run it twice. Both runs print the same:

```text
placed Placed { _tag: 'Placed', revision: 1, position: 1 }
read req-1
```

The first run kept the entry in `ledger.db`. The second found it there: the resend answered the first `Placed`, and the
read gave the one entry. Building the layer makes the table `ledger_entries` when there is none, and keeps what the file
holds.

## Use better-sqlite3

Install `better-sqlite3` in your app, and use its adapter:

```ts
import Database from "better-sqlite3";

const spans = SqliteLedger.layer(SqliteLedger.fromBetterSqlite3(new Database("spans.db")));
```

## Set a limit and admissions

The layer takes the settings and the admissions after the database:

```ts
import { defaults } from "@kalfa/ledger";

const small = SqliteLedger.layer(SqliteLedger.fromNodeSqlite(new DatabaseSync(":memory:")), {
  limits: { bytes: 64_000 },
});
const usual = SqliteLedger.layer(
  SqliteLedger.fromNodeSqlite(new DatabaseSync(":memory:")),
  defaults,
  [],
);
```

See [How to add an admission](./add-an-admission.md) for a list that is not empty.

## Keep to one layer per database

- Two ledgers in one app each get their own database: a step of one may append to the other.
- Never build two layers over the same database. Each would hear only its own appends in `wait`, and nothing catches it.
- An async SQLite, such as D1, does not fit. On Cloudflare, use the Ledger object instead.

## Handle what SQLite adds

The SQLite ledger has two failures the memory ledger never has: `StorageFailed`, a throw from the database, and
`BadRow`, a row that does not read back. A failure keeps nothing. See
[How to handle refusals and failures](./handle-refusals-and-failures.md).

## See also

- [The SQLite ledger](../reference/sqlite.md): the `Database` shape, both adapters, and every rule.
