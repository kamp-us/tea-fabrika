# About read, decide, append

A writer often needs to append only when the stream still holds what it read: take over a program only if no one else
did, pick a build only if none was picked. The Ledger gives two ways to do that. Which one a caller has depends on
where it runs.

## A transaction, where the log is

`transaction(step)` runs a plain function on the log. While it runs, nothing else appends, so what the step reads is
still true when it appends, and its appends are kept together or not at all.

That only works because the step runs right next to the log, at once, with no waiting. So a step is synchronous: no
`Promise`, no `Effect`, no call to anything slow. It reads and appends through its handle and returns. A step that
waited would hold every other writer while it waited.

The providers that run where the log is, the memory ledger, SQLite and the Ledger object itself, have a transaction.

## An expected revision, everywhere else

On Cloudflare the Ledger lives in a Durable Object of its own, apart from every program (decision 0076). A program in
its own object cannot hand a function across the call between objects: a step is code, and only data crosses. And the
Ledger object must not run a program's code, or it is no longer apart from them.

So a program there reads, decides in its own object, and then makes one conditional append:
`append(stream, id, entry, { expectedRevision })` (decision 0090). The Ledger keeps the entry only while the stream's
head is still at that revision. If someone else appended in between, the append fails `RevisionConflict`, and the
program reads again, decides again and tries again.

This is the expected-revision append of EventStoreDB. It needs no lock held across a call that can fail, and no named
steps both sides must keep in step. The one part that has to be atomic, "is the head still where I saw it, and if so
keep this", is atomic inside the Ledger.

## Why the RemoteLedger has no transaction

The `RemoteLedger` is the Ledger as a client reaches it over a connection: `append`, `read`, `wait` and `streams`.
Leaving `transaction` out of the type means read code that asks for a `RemoteLedger` runs the same in the app, in a
command on a device, and in a program's object, and a call that cannot cross a wire does not compile.

Every layer that gives the `Ledger` gives the `RemoteLedger` too, as the same ledger. So a package writes its reads
and its conditional appends once, against the `RemoteLedger`, and they run on any provider.

## What it costs

A conflict means another round trip. Under heavy contention on one stream, a writer may retry several times, so a
caller bounds its retries. For the streams the first users write, a takeover or a choice of build, contention is rare
and a retry is cheap.

## Further reading

- The steps: [How to append with an expected revision](../how-to/append-with-an-expected-revision.md) and
  [How to run a transaction](../how-to/run-a-transaction.md).
- The rules: [`Ledger`](../reference/Ledger.md).
