# @kalfa/program

A program is a named piece of work with named states, run as a stream of messages, with Effect. Each running copy, a
process, takes one message at a time, and each message is one step. Every step is written down in a journal before and
after it runs, so a process started again goes on from its last step and never runs a finished one twice. The journal
lives in memory or on the Ledger. Processes have names, pids, links, monitors, timers and supervisors, and a page draws
one process through its view.

```ts
import { Journal, Program, State } from "@kalfa/program";
import { Effect, Schema, Stream } from "effect";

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

```sh
npm install @kalfa/program effect
```

The package needs `effect` as a peer, 4.2 or newer. It depends on `@kalfa/ledger`, and on `@demlik/tea`, its engine,
at one exact version. It ships JavaScript, its type files and its source. Any package manager installs it, npm too.

Only `@kalfa/program/cloudflare` needs more. It runs in a Worker and loads `@kalfa/ledger/cloudflare`, so install
`@kalfa/transport` beside the package, and `@cloudflare/workers-types`, an optional peer, for its types:

```sh
npm install @kalfa/transport
npm install --save-dev @cloudflare/workers-types
```

## Entry points meant for outside use

| Import                      | What it gives                                                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/program`            | `Program`, `State`, `Journal`, `Tool`, `Process` and `Supervisor`: programs, states, the journal service and the memory journal, tools, processes and their timers, and the Supervisor's records. |
| `@kalfa/program/ledger`     | `InboxLedger`, `JournalLedger`, `ProcessLedger` and `SupervisorLedger`: the inbox, the journal, the processes and the records on the Ledger.                                                      |
| `@kalfa/program/memory`     | `SupervisorMemory`: the Supervisor's records kept in memory.                                                                                                                                      |
| `@kalfa/program/view`       | A view of a program, a page's loop, the output entries, and the inbox admission. A page can import it.                                                                                            |
| `@kalfa/program/cloudflare` | `RunnerObject` and `start`: the runner, a Durable Object that hosts processes, one place per object, and sleeps between wakes.                                                                    |

`@kalfa/program/package.json` is exported for tools that read the manifest. `internal/` and the test files are
private.

The root imports no other package of its repository, no Node module and no telemetry. Only `@kalfa/program/ledger`
and `@kalfa/program/cloudflare` import `@kalfa/ledger`. The ledger entry point never imports a Ledger layer: the app
picks one. The Cloudflare entry point reaches its Ledger object through the stub of `@kalfa/ledger/cloudflare`. The view
entry point imports the Ledger only as types. The engine under the package, `@demlik/tea`, never shows: no name of it is exported.

## Documentation

- [Tutorial](./docs/tutorials/index.md): write a program, run it on a stream, keep its steps on a ledger, and see a
  second run pick up where the first left off.
- [How-to guides](./docs/how-to/index.md): write a program with inputs and outputs, run it on the ledger journal,
  define a view, run a page's loop, check inbox appends, feed a process from its inbox, handle errors, hand in a
  delivery, use a tool, set a timer, supervise, start and link processes, run them on the ledger, move one to another
  app, test a program, and run programs on Cloudflare.
- [Reference](./docs/reference/index.md): every export of the five entry points, every defect, the streams and
  the spans.
- [Explanation](./docs/explanation/index.md): programs as streams, recovery, processes, views, and the Cloudflare
  runner.

The words the package uses are in [the glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/GLOSSARY.md).
