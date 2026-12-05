# About parked waits

`wait(stream, after)` answers once the stream has grown past `after`. In the memory ledger and SQLite, a wait is a fiber
that sleeps until an append wakes it. In the Ledger object on Cloudflare, that would be wrong, and the package does it
another way.

## Nothing running in the object

A Durable Object that holds nothing running can sleep: the platform drops it from memory and wakes it on the next call.
A wait that held a fiber, or a promise, inside the Ledger object would keep it awake for as long as anyone waits, and a
program may wait for hours.

So a wait in the Ledger object answers at once. If the stream is already past `after`, it answers `Ready` with the
head. If not, it writes one row, the reader's name, the stream and `after`, and answers `Parked`. Nothing is left
running. The row is kept across the object's sleep, since it is in the object's own SQLite.

## A wake is a hint

After an append or a transaction succeeds, the object takes out the rows whose stream grew past their `after`, and
hands each to the app's `Waker`, which calls the reader's object by name. The write does not wait on any of it: the
wakes go through the platform's `waitUntil`, after the write has answered. An append never waits on a reader.

A wake can be lost. The reader's object may be busy, the call may fail or time out, the take-out itself may fail. Each
of these is dropped, leaving only a span. That is safe because a wake promises nothing: it says "look again". The
reader's stub, woken, asks the Ledger object again, and the answer is always the object's own.

A lost wake is caught by the **recheck**. A parked wait that hears nothing for `recheck` (20 seconds when left out)
asks again anyway. So the worst a lost wake costs is one recheck's delay. The stub listens for its wake before its call
goes, so a wake that comes before the `Parked` answer is not lost either.

## A reader is an object

The wake goes to an object, not to a fiber, since the fiber that parked may be gone. So each object that waits is a
**reader**: it builds `Reader.layer(name)` once, under its own name, and its class has a `woken` method that hands what
crossed to that reader. The reader lives in memory. A wake that comes while nothing waits is gone, which is fine: the
next wait asks the Ledger object first.

The app owns the routing. Only it knows which classes read and how its env binds them, so the `Waker` is made from the
Worker's env by the app. An app with no reader passes a Waker that reaches no one, and the class still makes it say so.

## A follow over a connection is pushed, not woken

A page follows a stream: it wants each entry as it is kept, not a hint to come and read. A follow built from parked
waits would recheck every followed stream of every page each 20 seconds, and each recheck wakes the object, so a page
with ten panes would keep it awake. So over a connection the object holds a follow as it holds a parked wait, as one
row and nothing running, but answers it with the entries themselves.

A follow's row stays, one per follow, and keeps the revision of the last entry pushed. After a write, the object reads
each row the write made due, in the background, and pushes the entries past that revision to the row's connection. It
moves the row's revision only after the push, so a lost push costs a duplicate, never a hole: the next delivery pushes
again from the same place, and the command's half drops what it already gave. A page that loses its connection follows
again from the last entry it got.

A program's follow through `stub` is still a read, then a wait, then a read: a program is a reader and its wait parks.

## What only a real deploy shows

Local workerd runs every object of a Worker on one thread. An append to the Ledger object waits while another object of
the Worker spins, and answers once the spin ends (probe R4, law C7). Whether production keeps a spinning object off
the Ledger's thread is not measured here.

Whether the Ledger object really sleeps with a parked wait is not seen by any law: the local runtime does not show
eviction. So the laws show the two things sleep needs: no call held, and nothing lost with the object's memory.

## Further reading

- The steps: [How to wait for a stream to grow](../how-to/wait-for-a-stream-to-grow.md),
  [How to follow a stream](../how-to/follow-a-stream.md) and
  [How to bind the Ledger object in a Wrangler app](../how-to/bind-the-ledger-object-in-a-wrangler-app.md).
- The rules: [The Ledger on Cloudflare](../reference/cloudflare.md#parked-waits).
