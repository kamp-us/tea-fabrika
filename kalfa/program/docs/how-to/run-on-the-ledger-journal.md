# How to run a program on the ledger journal

Use this to keep a process's steps on the Ledger, so a process started again, after the app stopped, gets its states
back and runs only the step that was cut off.

## Swap the journal

Provide `JournalLedger.layer()` where you provided `Journal.layerMemory`, and give it a `RemoteLedger`. The program does
not change:

```ts
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Program, State } from "@kalfa/program";
import { JournalLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Effect, Layer, Schedule, Schema, Stream } from "effect";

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

const once = Stream.make(Add.make({ n: 1 })).pipe(
  counter(),
  Stream.runCollect,
  Effect.provide(JournalLedger.layer()), // was: Effect.provide(Journal.layerMemory)
  Effect.provide(MemoryLedger.layer()), // any layer that gives the RemoteLedger
);
```

The layer asks only for the `RemoteLedger`, so any Ledger works: the memory ledger, the SQLite ledger, the Ledger's
object on Cloudflare through `stub`, or the remote ledger over a connection. See
[the Ledger's how-to guides](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/docs/how-to/index.md).

The process named `counter` keeps its journal on the stream `journal/counter`.

## Bound the conflicts

When the stream moved under a save, the journal reads it again and decides again. Name how many conflicts in a row one
save takes; the default is 5:

```ts
const journal = JournalLedger.layer({ conflicts: 3 });
```

More than a few in a row means a second writer, which more tries do not fix.

## Restart when the Ledger fails

A Ledger that cannot be reached, a failed storage, a row the journal cannot read, or a save that met the bound ends the
process with the defect `JournalLedger.ProgramUnavailable`. Nothing inside tries again. Supervise the program, so a
restart policy decides:

```ts
const supervised = counter.pipe(
  Program.supervise({ restart: Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(3)]) }),
);

const live = Layer.mergeAll(journal, SupervisorLedger.layer).pipe(
  Layer.provide(MemoryLedger.layer()),
);

const kept = Stream.make(Add.make({ n: 1 })).pipe(
  supervised(),
  Stream.runCollect,
  Effect.provide(live),
);
```

The restarted process starts again on its own journal, so nothing confirmed runs twice. The Supervisor's records go
on `supervisor/counter`.

## Read why a process ended

When the Schedule runs out, the stream fails with the defect. To act on it, catch the defect and check its `reason`.
Never retry a `BadRow`: the same row reads the same way again.

```ts
const isUnavailable = Schema.is(JournalLedger.ProgramUnavailable);

const watched = kept.pipe(
  Effect.catchDefect((defect) =>
    isUnavailable(defect) && defect.reason._tag !== "BadRow"
      ? Effect.logWarning(`the journal is down: ${defect.reason._tag}`)
      : Effect.die(defect),
  ),
);

Effect.runPromise(Effect.andThen(once, watched)).then(console.log);
```

A save the Ledger refuses, such as one past its size limit by itself, without its checkpoint, ends the process with that
refusal as the defect, not with `ProgramUnavailable`.

## Run one process per key

The newest open of a journal key owns it. A raw run call's key is its program's name, so a second raw run of one
program, in this app or another on the same ledger, takes the first over: the first stops at its next save with the
defect `Journal.TakenOver`. To run several processes of one program, start each under its own process name: see
[How to start processes and send them messages](./start-and-message-processes.md). To move a process on purpose, see
[How to move a process to another app](./move-a-process-to-another-app.md).

## See also

- [The ledger entry point](../reference/ledger.md#journalledger): every rule of the journal on the Ledger.
- [Recovery](../reference/Journal.md#recovery): what a process started again runs.
