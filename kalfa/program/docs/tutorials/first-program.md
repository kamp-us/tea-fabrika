# Run your first program

In this tutorial we will write a small program that adds up numbers, run it on a stream of messages, and see what it
shows. Then we will keep its steps on a ledger, run it a second time, and see it pick up where it left off.

You need Node 26 or newer, pnpm, a terminal, and a checkout of the package's source repository.

## Make a folder for the program

The package is not on npm until its first release, so first we pack it from the checkout, together with
`@kalfa/ledger` and `@kalfa/diagnostics`, the two packages of that repository it needs. In the checkout, run:

```sh
pnpm install
pnpm --filter @kalfa/program pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/ledger pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
mkdir -p ~/kalfa-packs/patches
cp patches/@demlik__tea@0.31.0.patch ~/kalfa-packs/patches/
```

The last two lines copy a patch. The package runs on `@demlik/tea` 0.31.0 with one fix that is not released yet, and
pnpm applies it for us when it installs.

Now make an empty folder for our program, and in it a file named `package.json` with this text:

```json
{
  "name": "program-demo",
  "private": true,
  "type": "module",
  "dependencies": {
    "@kalfa/program": "file:../kalfa-packs/kalfa-program-0.0.0.tgz",
    "@kalfa/ledger": "file:../kalfa-packs/kalfa-ledger-0.0.0.tgz",
    "effect": "4.2.0"
  },
  "devDependencies": {
    "tsx": "^4.20.0"
  }
}
```

Next to it, make a file named `pnpm-workspace.yaml`:

```yaml
overrides:
  "@kalfa/ledger": file:../kalfa-packs/kalfa-ledger-0.0.0.tgz
  "@kalfa/diagnostics": file:../kalfa-packs/kalfa-diagnostics-0.0.0.tgz

patchedDependencies:
  "@demlik/tea@0.31.0": ../kalfa-packs/patches/@demlik__tea@0.31.0.patch

peerDependencyRules:
  allowedVersions:
    "@demlik/tea>effect": ^4.2.0
```

The paths assume the folder sits in your home folder, next to `kalfa-packs`. Install:

```sh
pnpm install
```

The archives hold the package's TypeScript source, and Node does not run TypeScript inside `node_modules`, so we run
the program with `tsx`.

## Write a program and run it

Make a file named `counter.ts` with this text:

```ts
import { Console, Effect, Schema, Stream } from "effect";
import { Journal, Program, State } from "@kalfa/program";

const Add = Schema.TaggedStruct("add", { n: Schema.Finite });

const Total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter").pipe(
  Program.inputs(Add, function* (message) {
    yield* Total.update((total) => total + message.n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Total;
  }),
);

const run = Stream.make(Add.make({ n: 1 }), Add.make({ n: 2 })).pipe(
  counter(),
  Stream.runCollect,
  Effect.flatMap((shown) => Console.log("shown", shown)),
  Effect.provide(Journal.layerMemory),
);

Effect.runPromise(run);
```

Run it:

```sh
pnpm exec tsx counter.ts
```

```text
shown [ 1, 3 ]
```

Our program is named `counter`. It reads `add` messages, and for each one its step adds `n` to a state named `total`.
After each step, its outputs show the total. We sent two messages, so it showed two outputs: 1, then 3.

`counter()` turned a stream of messages into a stream of outputs. The steps were saved in a journal kept in memory,
`Journal.layerMemory`, which is gone when the program ends.

## Keep the steps on a ledger

Now we keep the journal on a ledger, and run the program twice on it. Make a file named `again.ts`:

```ts
import { Console, Effect, Schema, Stream } from "effect";
import { RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Program, State } from "@kalfa/program";
import { JournalLedger } from "@kalfa/program/ledger";

const Add = Schema.TaggedStruct("add", { n: Schema.Finite });

const Total = State.make("total", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter").pipe(
  Program.inputs(Add, function* (message) {
    yield* Total.update((total) => total + message.n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Total;
  }),
);

const runOnce = (...numbers: ReadonlyArray<number>) =>
  Stream.fromIterable(numbers.map((n) => Add.make({ n }))).pipe(counter(), Stream.runCollect);

const run = Effect.gen(function* () {
  yield* Console.log("first run", yield* runOnce(1, 2));
  yield* Console.log("second run", yield* runOnce(10));

  const ledger = yield* RemoteLedger;
  const streams = yield* Stream.runCollect(ledger.streams("journal/"));
  yield* Console.log("streams", streams);
}).pipe(Effect.provide(JournalLedger.layer()), Effect.provide(MemoryLedger.layer()));

Effect.runPromise(run);
```

Run it:

```sh
pnpm exec tsx again.ts
```

```text
first run [ 1, 3 ]
second run [ 13 ]
streams [ 'journal/counter' ]
```

The program did not change. Only the journal did: `JournalLedger.layer()` keeps each step on a ledger, here a ledger in
memory from `MemoryLedger.layer()`.

The first run ended with a total of 3. The second run started on the same journal, so it got that total back, and adding
10 showed 13. The ledger holds one stream for our program, `journal/counter`, named after it.

## What we did

We wrote a program with one input, one state and one output. We ran it on a stream, and saw an output after each step.
Then we swapped the journal for one on the ledger, and a second run picked up the total the first one left.

## Next

- [How to write a program with inputs and outputs](../how-to/write-a-program.md): args, an init, and several outputs.
- [How to run a program on the ledger journal](../how-to/run-on-the-ledger-journal.md): on a real ledger, and what to do
  when the ledger fails.
- [About programs as streams](../explanation/about-programs-as-streams.md): why a step that ended never runs again.
