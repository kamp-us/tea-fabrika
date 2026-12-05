# @kalfa/program

A program is a named piece of work with named states, run as a stream of messages, with Effect. Each running copy, a
process, takes one message at a time, and each message is one step. Every step is written down in a journal before and
after it runs, so a process started again goes on from its last step and never runs a finished one twice. The journal
lives in memory or on the Ledger. Processes have names, pids, links, monitors, timers and supervisors, and a page draws
one process through its view.

```ts
import { Effect, Schema, Stream } from "effect";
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

const shown = Stream.make(Add.make({ n: 1 }), Add.make({ n: 2 })).pipe(
  counter(),
  Stream.runCollect, // [1, 3]
  Effect.provide(Journal.layerMemory), // or JournalLedger.layer(), from @kalfa/program/ledger
);
```

## Install

Use Node 26 or newer. The package needs `effect` as a peer, at the version it is built with, 4.2.0 today. It depends
on `@kalfa/ledger`, which depends on `@kalfa/diagnostics`, and on `@demlik/tea` 0.31.0. Vitest and `@effect/vitest` are
optional peers, needed only for `@kalfa/program/test`.

It is not on npm yet. Until its first release, pack it with its two packages from a checkout of its source repository:

```sh
pnpm install
pnpm --filter @kalfa/program pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/ledger pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
```

Today the package needs a fix to `@demlik/tea` 0.31.0 that is not released
([kamp-us/demlik#1060](https://github.com/kamp-us/demlik/issues/1060)); without it, the package fails to load. tea also
asks for effect `~4.1.1` ([kamp-us/demlik#1059](https://github.com/kamp-us/demlik/issues/1059)). So install with pnpm,
which applies the source repository's patch, `patches/@demlik__tea@0.31.0.patch`, and accepts effect 4.2. The
[tutorial](./docs/tutorials/first-program.md#make-a-folder-for-the-program) has the whole `package.json` and
`pnpm-workspace.yaml`. Both steps go with the package's npm release,
[#3207](https://github.com/kamp-us/tea-fabrika/issues/3207).

The archive holds the package's TypeScript source. Node does not run TypeScript inside `node_modules`, so run your
program through a tool that compiles it, such as `tsx`, or a bundler. To typecheck, set `allowImportingTsExtensions`
and `noEmit` in your `tsconfig.json`.

## Entry points meant for outside use

| Import | What it gives |
| --- | --- |
| `@kalfa/program` | `Program`, `State`, `Journal`, `Tool`, `Process` and `Supervisor`: programs, states, the journal service and the memory journal, tools, processes and their timers, and the Supervisor's records. |
| `@kalfa/program/ledger` | `InboxLedger`, `JournalLedger`, `ProcessLedger` and `SupervisorLedger`: the inbox, the journal, the processes and the records on the Ledger. |
| `@kalfa/program/memory` | `SupervisorMemory`: the Supervisor's records kept in memory. |
| `@kalfa/program/view` | A view of a program, a page's loop, the output entries, and the inbox admission. A page can import it. |
| `@kalfa/program/cloudflare` | `RunnerObject` and `start`: the runner, a Durable Object that hosts processes, one place per object, and sleeps between wakes. |

`@kalfa/program/test` holds `step`, one step run alone, and `suite`, the laws every journal passes. It imports Vitest,
and is not meant for outside use. `@kalfa/program/package.json` is exported for tools that read the manifest.
`internal/` and the test files are private.

The root imports no other package of its repository, no Node module and no telemetry. Only `@kalfa/program/ledger`
and `@kalfa/program/cloudflare` import `@kalfa/ledger`. The ledger entry point never imports a Ledger layer: the app
picks one. The Cloudflare entry point reaches its Ledger object through the stub of `@kalfa/ledger/cloudflare`. The view
entry point imports the Ledger only as types. The engine under the package, `@demlik/tea`, never shows: no name of it is exported.

## Documentation

- [Tutorial](./docs/tutorials/index.md): write a program, run it on a stream, keep its steps on a ledger, and see a
  second run pick up where the first left off.
- [How-to guides](./docs/how-to/index.md): write a program with inputs and outputs, run it on the ledger journal,
  define a view, run a page's loop, check inbox appends, handle errors, use a tool, set a timer, supervise, start and
  link processes, run them on the ledger, and test a program.
- [Reference](./docs/reference/index.md): every export of the four entry points and of `/test`, every defect, the
  streams and the spans.
- [Explanation](./docs/explanation/index.md): programs as streams, recovery, processes, and views.

The words the package uses are in [GLOSSARY.md](./GLOSSARY.md).
