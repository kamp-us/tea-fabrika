# @kalfa/ledger

## 0.3.0

### Minor Changes

- cc70bce: A transaction's step gets a second argument, `prefix`, the one an admission already has. It names each stream's committed revision, so a step can keep what it worked out and read only newer rows next time. Steps that take one argument work as before.
- 2caf388: Pass a writer rule to Program's view admissions to check writes and require a live name or an owed restart.
  Ledger admissions can now read the committed stream revision. Program uses it to read only new process facts.

### Patch Changes

- 22bb625: Comments and docs cite decisions by their new numbers: each decision is now named by the pull request that added it. No behavior changes.
- 60c19de: `@kalfa/ledger/cloudflare` loads in plain Node, so a deploy tool such as Alchemy can load a Worker that uses it. A Ledger
  object still runs only in a Worker: making one where `cloudflare:workers` does not load throws, with the load's failure as
  the error's cause.
- 25b97c9: A far read fails with `BadRow` if the app returns an entry from a different stream. It still gives the matching entries that arrived before the mismatch, and later calls can use the same connection.
- 59bb556: Comments only: disable comments that named lint rules which no longer run are gone, and the docs no longer say this repo's lint refuses the memory host outside tests. No behavior changes.
- Updated dependencies [7362cc9]
  - @kalfa/diagnostics@0.1.2

## 0.2.0

### Minor Changes

- 03496d1: A step's read answers one page: `tx.read(stream, after, options?)` gives `{ entries, next }` in place of every entry
  after `after`, so a step that reads a long stream holds one page at a time. `entries` holds at most one page, of the
  types asked for, and `next` is the revision to read after next, or none at the stream's end. A page may hold no entries
  and still have a `next`. `options.limit` asks for fewer rows than a page; it is never more than one. An admission's
  handle reads the same way.

  Before:

  ```ts
  const entries = tx.read("orders", Revision.make(0));
  ```

  After:

  ```ts
  let after = Option.some(Revision.make(0));
  while (Option.isSome(after)) {
    const page = tx.read("orders", after.value);
    for (const entry of page.entries) {
      // ...
    }
    after = page.next;
  }
  ```

### Patch Changes

- @kalfa/transport@0.1.2

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/diagnostics@0.1.1
  - @kalfa/transport@0.1.1

## 0.1.0

### Minor Changes

- 6b9d119: First release: an append-only log of entries in named streams, with Effect. The Ledger and RemoteLedger services, its
  ids, entries, settings and errors, stamps and admissions; a ledger in memory (`/memory`), on a synchronous SQLite the
  app owns (`/sqlite`), in a Durable Object class an app extends on Cloudflare (`/cloudflare`), and the remote ledger
  over a signed-in connection (`/transport`). `@kalfa/transport` is an optional peer that `/transport` and `/cloudflare`
  load: the class serves the remote ledger itself when given a `signIn`, and answers 404 without one.
- 11a404b: `RemoteLedger` gains `follow(stream, after)`: every entry past `after`, oldest first, each once, first the entries already kept, then each new one as it is kept, until the caller interrupts it. A caller that lost its follow follows again from the revision of the last entry it got. Every provider gives it: the memory and SQLite ledgers, the Ledger object's `layer` and `stub` follow by reading and waiting, through the new `followByWaiting`. Over a connection the command sends one `Follow` frame and the Ledger object's class pushes each entry as a `Line`, from one row per follow in a new table, `ledger_follows`, so nothing runs in the object while a page follows. Each delivery is one `ledger.push` span.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3084875]
- Updated dependencies [0a21a82]
- Updated dependencies [ee63b05]
- Updated dependencies [0a7b354]
- Updated dependencies [3c253bd]
- Updated dependencies [f900094]
  - @kalfa/diagnostics@0.1.0
  - @kalfa/transport@0.1.0
