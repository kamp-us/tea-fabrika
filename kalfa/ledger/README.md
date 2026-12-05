# @kalfa/ledger

The Ledger: an append-only log of entries kept in named streams, with Effect. A writer appends each entry under an id
it makes, so a lost answer is always safe to send again, and may name the revision it read, so the entry is kept only
while the stream is still there. A reader reads a stream back after a revision, or waits for it to grow. The same calls
run on a ledger in memory, on SQLite, and on Cloudflare in a Durable Object of its own.

```ts
import { Effect, Stream } from "effect";
import { EntryId, RemoteLedger, Revision } from "@kalfa/ledger";

const program = Effect.gen(function* () {
  const ledger = yield* RemoteLedger;

  const placed = yield* ledger.append(
    "ci/requests",
    EntryId.make("req-7f3a"), // the writer makes the id, always
    { type: "Requested", body: { commit: "abc123" } },
    { expectedRevision: Revision.make(0) }, // kept only while the stream is empty
  );

  const requests = yield* Stream.runCollect(ledger.read("ci/requests", Revision.make(0), { types: ["Requested"] }));

  return { placed, requests };
});
```

## Install

Use Node 26 or newer. The package needs `effect` as a peer, at the version it is built with, 4.1.3 today. Its one
runtime dependency of its own repository is `@kalfa/diagnostics`. `better-sqlite3` is an optional peer, needed only for
`fromBetterSqlite3`: the SQLite ledger also runs on Node's own `node:sqlite`. The `/cloudflare` half runs in a Worker,
and reads the platform's types from `@cloudflare/workers-types`. `@kalfa/transport` is an optional peer that
`/transport` and `/cloudflare` load, so an app on either installs it.

```sh
npm install @kalfa/ledger effect@4.1.3
```

It is not on npm yet. Until its first release, pack it with `@kalfa/diagnostics` from a checkout of its source
repository, and install both archives:

```sh
pnpm install
pnpm --filter @kalfa/ledger pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
npm install ~/kalfa-packs/kalfa-ledger-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
```

The ledger archive holds the package's TypeScript source today. Node does not run TypeScript inside `node_modules`, so
run your program through a tool that compiles it, such as `tsx`, or a bundler such as Wrangler's.

## Entry points meant for outside use

| Import | What it gives |
| --- | --- |
| `@kalfa/ledger` | `Ledger` and `RemoteLedger`; the ids, entries and settings; the errors; the `LedgerMiddleware` (stamps) and `LedgerAdmission` modules. |
| `@kalfa/ledger/memory` | `layer`: a new, empty ledger kept in the process, for tests and small tools. |
| `@kalfa/ledger/sqlite` | `layer` on a synchronous SQLite the app owns, and adapters for `node:sqlite` and `better-sqlite3`. |
| `@kalfa/ledger/cloudflare` | `LedgerObject`, the class a Worker binds as a SQLite Durable Object, and `stub`, how every other object reaches it. |
| `@kalfa/ledger/transport` | The remote ledger over a connection: `layer`, the command's half, `serve`, the app's half, and `SignIn`. |

`@kalfa/ledger/test` holds the laws every provider passes, and is not meant for outside use: it leaves the published
entry points with [#3205](https://github.com/kamp-us/tea-fabrika/issues/3205). `@kalfa/ledger/package.json` is exported
for tools that read the manifest. `internal/` and the test files are private.

## Documentation

- [Tutorial](./docs/tutorials/index.md): keep your first entries in a ledger in memory, send one again, see a stale
  revision refused, and read the stream back.
- [How-to guides](./docs/how-to/index.md): append with an expected revision, read a stream, wait for it to grow, bind
  the Ledger object in a Wrangler app, handle errors, run a transaction, add an admission, stamp every entry, keep the
  ledger in SQLite, and test with the memory ledger.
- [Reference](./docs/reference/index.md): every export of the five entry points, the order of an append's checks, and
  the spans.
- [Explanation](./docs/explanation/index.md): the log and its ids, read-decide-append, parked waits, stamps against
  admissions, and the one core every provider shares.

The words the package uses are in [GLOSSARY.md](./GLOSSARY.md).
