# How to run processes on the ledger

Use this when several apps, or several tabs of one app, share one Ledger and must find each other's processes. Each
names its own place, runs its own children, and writes each life's facts on the Ledger, so every place answers
`whereis` alike.

## Give each place its layers

Swap `Process.layerMemory()` for `ProcessLedger.layer({ place })`, and keep the journal and the Supervisor's records on
the same Ledger:

```ts
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Effect, Layer, Option, Schema } from "effect";

const place = (name: string) =>
  Layer.mergeAll(
    ProcessLedger.layer({ place: Process.Place.make(name) }),
    SupervisorLedger.layer,
    JournalLedger.layer(),
  );
```

The place is required, so two apps never share one by default. Each place runs its own children exactly as
`Process.layerMemory()` does.

## Find a process from any place

```ts
const Ping = Schema.TaggedStruct("ping", {});
const tracker = Program.make("tracker").pipe(Program.inputs(Ping, () => Effect.void));
const name = Process.Name.make("tracker:1");

const program = Effect.gen(function* () {
  const tab1 = yield* Layer.build(place("tab-1"));
  const tab2 = yield* Layer.build(place("tab-2"));

  // tab-1 starts the tracker, and it keeps running in tab-1's scope.
  yield* Effect.flatMap(Process, (process) =>
    process.startChild({ name, program: tracker }, { id: "start-tracker" }),
  ).pipe(Effect.provideContext(tab1));

  // tab-2 runs nothing of it, and finds it.
  const where = yield* Effect.flatMap(Process, (process) => process.whereis(name)).pipe(
    Effect.provideContext(tab2),
  );
  console.log(
    Option.match(where, {
      onNone: () => "none",
      onSome: ({ place, program }) => `${program} in ${place}`,
    }),
  );

  const live = yield* ProcessLedger.readRegistry;
  console.log(live.map(({ process, place }) => `${process} in ${place}`));
}).pipe(Effect.scoped, Effect.provide(MemoryLedger.layer()));

Effect.runPromise(program);
```

```text
tracker in tab-1
[ 'tracker:1 in tab-1' ]
```

- `whereis` reads the name's facts stream, `processes/tracker:1`, on every call.
- `readRegistry` lists every live process on the ledger, sorted by process name.
- Each life writes a `started` fact when it is ready and an `exited` fact when it ends. A supervised life that dies on a
  defect writes `exited` with `down`, then `owed` or `ended` by its restart policy's answer. A fact sent twice is kept
  once.
- Each process reads its inbox as its input: see [How to feed a process from its inbox](./feed-a-process-from-its-inbox.md).

## Know what fails

- A failed Ledger is `ProgramUnavailable`, never tried again. A `started` that fails ends that life, so a plain child
  answers `not_started` and a supervised one restarts. An `exited` or a record that fails is reported to Effect's
  `ErrorReporter`.
- A broken entry under `processes/` ends `readRegistry` and `whereis` with a defect naming the stream.

## Know what is not safe yet

- A place that stops without ending its processes leaves them live on the ledger until the name is started again.
- Two places that start one name both run it, each start on its own journal key, and the newer one answers `whereis`.
- A pid taken over by another place writes a `taken_over` fact, so its name reads as not live and a send fails
  `NoProcess`. The messages its inbox held unread are not read by the new place yet.

These are [#3305](https://github.com/kamp-us/tea-fabrika/issues/3305). One journal opened twice is safe: the newest open
owns it, see [Takeover](../reference/ledger.md#takeover). Monitors, links and exit signals across places are
[#2145](https://github.com/kamp-us/tea-fabrika/issues/2145).

## See also

- [`ProcessLedger`](../reference/ledger.md#processledger) and [Streams](../reference/streams.md).
