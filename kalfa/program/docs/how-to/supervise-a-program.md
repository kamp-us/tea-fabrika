# How to supervise a program

Use this to start a process again after a defect, by a restart policy you pick, and to keep a record of each restart
and each stop.

## Give it a restart policy

`Program.supervise` takes a `Schedule`. Each defect's whole `Cause` goes to it, as `Stream.retry` hands its Schedule
each error:

```ts
import { Journal, Program, State } from "@kalfa/program";
import { SupervisorMemory } from "@kalfa/program/memory";
import { Effect, Schedule, Schema, Stream } from "effect";

const Add = Schema.TaggedStruct("add", { n: Schema.Finite });
const Total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });

let flaky = 1; // the step dies once, the first time it sees 2

const counter = Program.make("counter").pipe(
  Program.inputs(Add, function* ({ n }) {
    if (n === 2 && flaky-- > 0) return yield* Effect.die(new Error("the disk hiccuped"));
    yield* Total.update((total) => total + n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Total;
  }),
);

const supervised = counter.pipe(
  Program.supervise({ restart: Schedule.max([Schedule.spaced("10 millis"), Schedule.recurs(3)]) }),
); // or Program.supervise(counter, { restart })
```

A supervised program is final: no `inputs`, `init`, `outputs` or second `supervise` takes it.

## Pick where the records go

The `Supervisor` has no default. Provide `SupervisorMemory.layer` for a test or a short-lived app, or
`SupervisorLedger.layer` to keep the records on the Ledger
(see [How to run processes on the ledger](./run-processes-on-the-ledger.md)):

```ts
const run = Effect.gen(function* () {
  const shown = yield* Stream.make(Add.make({ n: 1 }), Add.make({ n: 2 }), Add.make({ n: 3 })).pipe(
    supervised(),
    Stream.runCollect,
  );
  const records = yield* (yield* SupervisorMemory).records;

  const restarts = records.filter((record) => record._tag === "restart");

  console.log(
    shown,
    restarts.map((record) => `${record._tag} ${record.restarts} ${record.reason.class}`),
  );
}).pipe(Effect.provide(Journal.layerMemory), Effect.provide(SupervisorMemory.layer));

Effect.runPromise(run);
```

```text
[ 1, 3, 6 ] [ 'restart 1 Error' ]
```

The step that died ran again first, on the process's own journal, so no message was lost and none ran twice.

## Know what restarts

- A defect restarts the process, once the Schedule's delay has passed.
- A typed error never restarts anything. Neither does the input's own failure, nor a hard stop, one during the wait
  among them.
- When the Schedule ends, the process stops and waits for a person: the stream fails with that defect's `Cause`, and a
  `stop` record is kept.
- Each process counts its own restarts, and counts again from zero once a restarted process gets past the step it ran
  again.
- A record names the defect's class, never its message.

## See also

- [`Supervisor`](../reference/Supervisor.md#what-a-restart-does): every rule of a restart.
- [About processes](../explanation/about-processes.md): why the Supervisor decides nothing.
