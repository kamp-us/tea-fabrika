# How-to guides

Each guide gets one job done, for someone who has used the Ledger before. If you have not, start with the
[tutorial](../tutorials/first-entries.md). For every rule, see the [reference](../reference/index.md).

## The calls a program makes

- [How to append with an expected revision](./append-with-an-expected-revision.md): read, decide, append once, retry on
  a `RevisionConflict`, send again after a lost answer, and write several entries for one act.
- [How to read a stream](./read-a-stream.md): read after a revision, keep some types, and pick up where you left off.
- [How to wait for a stream to grow](./wait-for-a-stream-to-grow.md): wait, read what came, follow a stream, and bound a
  wait.
- [How to follow a stream](./follow-a-stream.md): show a stream's entries and each new one as it is kept, and resume
  after a lost connection.
- [How to bind the Ledger object in a Wrangler app](./bind-the-ledger-object-in-a-wrangler-app.md): bind the class as a
  SQLite Durable Object, make each reading object a `Reader`, and reach the Ledger through `stub`.

## Around the calls

- [How to handle refusals and failures](./handle-refusals-and-failures.md): wrap the Ledger's errors as your package's
  own, and read a hidden cause on purpose.
- [How to run a transaction](./run-a-transaction.md): read and append as one step, where the log is.
- [How to add an admission](./add-an-admission.md): let entries in or refuse them inside the append, such as a quota.
- [How to stamp every entry](./stamp-every-entry.md): fill your package's slot of every entry's metadata.

## Providers

- [How to keep the ledger in SQLite](./keep-the-ledger-in-sqlite.md): a Ledger on a file the app owns.
- [How to test with the memory ledger](./test-with-the-memory-ledger.md): a fresh ledger for each test.
