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

## Declare an entry

Export a declaration and its implementation together when the host needs to inspect the program before starting it.
The declaration has four maps of Effect schemas. Give startup and each input its own list of possible direct actions.
Use an empty list when it has none. List the operations the host must supply in `needs`.

```ts
import { Program, State } from "@kalfa/program";
import { Effect, Schema } from "effect";

const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });

export const declaration = Program.make("counter", {
  args: { initial: Schema.Int },
  inputs: { add: Schema.Struct({ by: Schema.Int }).annotate({ actions: [] }) },
  events: {},
  outputs: { total: Schema.Int },
  startup: { actions: [] },
  needs: [],
});

export const implementation = Program.implement(declaration, {
  init: ({ args }) => Total.set(args.initial),
  inputs: { add: ({ by }) => Total.update((total) => total + by) },
  outputs: () => Effect.map(Total, (total) => ({ total })),
});
```

A host can read the names, types, actions and service contracts with `Program.inspect(declaration)`.
`Program.bind({ declaration, implementation })` checks the pair and returns the callable program in a
`Result`. Supply a journal and the declared Effect services to its stream. In this example, start with
`{ initial: 7 }` and send `{ _tag: "add", data: { by: 3 } }` to read `{ total: 10 }`.
Each service's Layer supplies the shared operation contract and a `call` function typed by `Program.Provider`.

A service can have optional members, each a `Program.Provider` of its own operation, for what only some hosts can do.
List every one beside the need's contract, as in
`needs: [{ service: Reader, contract: read, optional: { readAll } }]`. `Program.make` does not compile when one is not
listed. A program looks for a member before it calls it: `reader.readAll?.contract === readAll`.

For two rooms that both offer `counter`, call
`Program.bind({ declaration, implementation }, { name: "/packs/example/counter" })` with each
program's full path. Registration uses that name. Inspection still shows the local name `counter`.
Omitting the second argument registers the local name as before.

A program that can import only this package can reach Effect's schema module as `Program.Schema`,
`Context.Service` as `Program.Service` and `Effect.gen` as `Program.gen`.
`Program.Setup<typeof declaration>` describes the callbacks for that declaration.

Two programs can share the same field check by using `Program.PositiveInt` for a safe integer greater
than zero or `Program.NonBlankString` for text containing a non-whitespace character. Both keep the
supplied value unchanged. `Program.CommitId` is the check of a full git commit id. A script hands
a checked commit only to an input with this very check, or to one that takes any text. An equal check
written again is refused.

`Program.CommitIds` is the check of a list of such ids that is never empty. Use it in the event and in the
input when a script hands the list on: there too, an equal check written again is refused, and so is a plain
list. Its type is any list, so a caller may hand over one it made first.

Use `Program.ActorName` for an argument that takes a name with `@` in fabsh. `--by @scribe` gives
`{ name: "scribe" }`, and plain `scribe` is refused. A host that looked the name up adds `to`, the process it meant
then: `{ name, id, computer, room }`. The name can move to another process later, and `to` does not.

Use `Program.retryWhile(() => provider.call(request), isPending)` only when the provider can replay
the same request safely. Keep the original delivery id. The interruptible wait uses exponential
backoff with jitter. It ends when the provider returns a definitive answer. Pending replies use
none of the supervisor's restarts. A stopped process recovers its unfinished step from the Journal.

A program that answers once should use `Program.ask(() => provider.call(request))` instead. It asks an unavailable provider
again for a minute. A refusal then ends the program on purpose. Whoever follows it learns that it ended. Only
the sender learns why. See [`ask`](./docs/reference/Program.md#ask).

A host can bind a service to one running process and save which one a call was sent to. What holds for your calls then:

- **Ask inside a tool's `execute` when you try again.** All tries of one tool use are one request with one saved
  recipient. A plain call in `retryWhile` is a new request, and a new saved row, at each try.
- **Asking twice asks twice.** Two tool uses, or two plain calls, with the same input each get an answer. Two calls with
  the same input inside one tool use count as one request.
- **Both carry the step's one delivery id.** So a provider that keeps its receipt by that id does the work once.
- **A request that left keeps its recipient,** also when a crash runs the step again. If that process ended for good, the
  host ends the job. It never sends the request to a replacement.
- **A refusal is not yours to handle.** When the sender may not make a call, the host refuses the whole step. A catch or a
  retry around the call does not see it. The step closes, keeps none of its writes, and the process takes its next input.
  One limit: work that waits, in a region that cannot be interrupted, for something only a refused child would do never closes.

## Install

```sh
npm install @kalfa/program effect
```

The package needs `effect` as a peer, 4.2 or newer. It depends on `@kalfa/ledger`, and on `@demlik/tea`, its engine,
at one exact version. It ships JavaScript, its type files and its source. Any package manager installs it, npm too.

Only `@kalfa/program/cloudflare` needs more. It runs in a Worker and loads `@kalfa/ledger/cloudflare`. It also loads
outside a Worker, as a deploy tool does in Node, but a runner object can be made only in one. Install `@kalfa/transport`
beside the package, and `@cloudflare/workers-types`, an optional peer, for its types:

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
