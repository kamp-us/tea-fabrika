# @kalfa/ledger

The Ledger: an append-only log of entries kept in named streams, with Effect. A writer appends each entry under an id
it makes, so a lost answer is always safe to send again, and may name the revision it read, so the entry is kept only
while the stream is still there. A reader reads a stream back after a revision, or waits for it to grow. The same calls
run on a ledger in memory, on SQLite, and on Cloudflare in a Durable Object of its own.

```ts
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { Effect, Stream } from "effect";

const program = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;

  const placed = yield* ledger.append(
    "ci/requests",
    EntryId.make("req-7f3a"), // the writer makes the id, always
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) }, // kept only while the stream is empty
  );

  const requests = yield* Stream.runCollect(
    ledger.read("ci/requests", Revision.make(0), { types: ["Requested"] }),
  );

  return { placed, requests };
});
```

## Install

```sh
npm install @kalfa/ledger effect
```

The package needs `effect` as a peer, 4.2 or newer. Its one runtime dependency of its own repository is
`@kalfa/diagnostics`. It imports no Node module, and its build checks that.

- `@kalfa/ledger/sqlite` runs on a synchronous SQLite your app owns: it loads no driver. Its adapters are typed by the
  calls they make, so Node's own `node:sqlite` (Node 22.16 or newer) and `better-sqlite3` both fit. Your app installs
  the driver it uses.
- `@kalfa/ledger/cloudflare` runs in a Worker and imports the platform's own `cloudflare:workers`. It also loads outside
  a Worker, as a deploy tool does in Node, but a Ledger object can be made only in one. Its types read
  `@cloudflare/workers-types`, an optional peer, any 5.x from 5.20260703.1: install it beside the package to use this entry
  point.
- `@kalfa/transport` is an optional peer that `/transport` and `/cloudflare` load: install it beside the package to use
  either entry point.

The archive holds the built JavaScript, its types, and the source its maps point into.

## Entry points meant for outside use

| Import                     | What it gives                                                                                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/ledger`            | `Ledger` and `RemoteLedger`; the ids, entries and settings; the errors; `followByWaiting`; the `LedgerMiddleware` (stamps) and `LedgerAdmission` modules. |
| `@kalfa/ledger/memory`     | `layer`: a new, empty ledger kept in the process, for tests and small tools.                                                                              |
| `@kalfa/ledger/sqlite`     | `layer` on a synchronous SQLite the app owns, and adapters for `node:sqlite` and `better-sqlite3`.                                                        |
| `@kalfa/ledger/cloudflare` | `LedgerObject`, the class a Worker binds as a SQLite Durable Object, and `stub`, how every other object reaches it.                                       |
| `@kalfa/ledger/transport`  | The remote ledger over a connection: `layer`, the command's half, `serve`, the app's half, and `SignIn`.                                                  |

`@kalfa/ledger/package.json` is exported for tools that read the manifest. `internal/` and the test files are private.

## Documentation

- [Tutorial](./docs/tutorials/index.md): keep your first entries in a ledger in memory, send one again, see a stale
  revision refused, and read the stream back.
- [How-to guides](./docs/how-to/index.md): append with an expected revision, read a stream, wait for it to grow,
  follow it, bind the Ledger object in a Wrangler app, handle errors, run a transaction, add an admission, stamp every
  entry, keep the ledger in SQLite, and test with the memory ledger.
- [Reference](./docs/reference/index.md): every export of the five entry points, the order of an append's checks, and
  the spans.
- [Explanation](./docs/explanation/index.md): the log and its ids, read-decide-append, parked waits, stamps against
  admissions, and the one core every provider shares.

The words the package uses are in [the glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/GLOSSARY.md).
