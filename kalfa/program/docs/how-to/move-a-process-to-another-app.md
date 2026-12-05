# How to move a process to another app

Use this to carry on a process in a new app, on the same ledger, while the old app may still run it. The new app opens
the process's journal, and from then on it owns it: the old app's copy stops at its next save.

## Open the journal in the new app

Run the same program on the journal on the Ledger, over the same ledger. A raw run call's journal key is its program's
name, so the new run opens the old one's journal, `journal/counter`. It reads what the old copy kept, runs again only a
step that had no end, and goes on from there:

```ts
import { Cause, Effect, Exit, Fiber, Queue, Schema, Stream } from "effect";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Journal, Program, State } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";

const Add = Schema.TaggedStruct("add", { n: Schema.Finite });
const Total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter").pipe(
  Program.inputs(Add, function* ({ n }) {
    yield* Total.update((total) => total + n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Total;
  }),
);

const moved = Effect.gen(function* () {
  // The old app: its input stays open, so its process is still live.
  const input = yield* Queue.unbounded<typeof Add.Type>();
  const shown = yield* Queue.unbounded<number>();
  const old = yield* Stream.fromQueue(input).pipe(
    counter(),
    Stream.runForEach((total) => Queue.offer(shown, total)),
    Effect.provide(JournalLedger.layer()),
    Effect.forkChild,
  );

  yield* Queue.offer(input, Add.make({ n: 1 }));
  yield* Queue.take(shown); // 1

  // The new app opens the same journal and owns it from here.
  const totals = yield* Stream.make(Add.make({ n: 2 })).pipe(
    counter(),
    Stream.runCollect,
    Effect.provide(JournalLedger.layer()),
  );
  // totals: [3], from the old copy's 1

  // The old copy's next save is refused, and its process ends.
  yield* Queue.offer(input, Add.make({ n: 5 }));

  return yield* Fiber.await(old);
}).pipe(Effect.provide(MemoryLedger.layer())); // in real apps, one Ledger both apps reach
```

The two `JournalLedger.layer()` calls stand for two apps. Any `RemoteLedger` both reach works the same.

## Let the old copy go

The old copy's process ends with the defect `Journal.TakenOver`, holding its open's count and the newest one's. Nothing
of the refused save is written. Check for it, and do not start the old copy again: a new open would take the process
back, and the new app's copy would stop in turn.

```ts
const isTakenOver = Schema.is(Journal.TakenOver);

const takenOver = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) &&
  exit.cause.reasons.some((reason) => Cause.isDieReason(reason) && isTakenOver(reason.defect));
```

- A supervised program is never restarted on it. Its Supervisor writes one `taken_over` record.
- A started child ends its pid with the exit reason `taken_over`. Its watchers get no down message and its linked pids
  no exit signal, since the process did not end. On the ledger its place writes a `taken_over` fact, so no place reads
  the name as live: `whereis` answers none and a send fails `NoProcess`.

## Know what does not move yet

- A started child's journal key is its process name, `#` and its start, so a new start of the name opens a new journal,
  not the old one. Carrying a started child to a new place with its pid is
  [#3305](https://github.com/kamp-us/tea-fabrika/issues/3305).
- Messages the old copy's inbox held unread, and the one whose save was refused, are not read by the new place yet.

## See also

- [Takeover](../reference/ledger.md#takeover): every rule of the open count.
- [About processes](../explanation/about-processes.md#takeover): why the newest open owns the journal.
