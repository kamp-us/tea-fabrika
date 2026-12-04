# @kalfa/program

A program is a named piece of work with named states, run as a stream of messages. This is the core: one process is one stream, on the
memory journal. The words are in [`GLOSSARY.md`](./GLOSSARY.md).

The core imports no other package of this repository, no Node module and no telemetry. Only the ledger entry point,
`@kalfa/program/ledger`, imports `@kalfa/ledger`: its service, its types and its errors, never a Ledger layer. The engine under it never
shows: no name of it is exported, and only `src/internal/` imports it.

## A program, written as a person who knows Effect writes it

```ts
import { Console, Effect, Schema, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { Journal, Program, State } from "@kalfa/program";

const Lookup = Schema.TaggedStruct("lookup", { user: Schema.String });

// Declared once, as a library would. Its type is its own requirement, as a Context.Service key's is.
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const github = Program.make("github").pipe(
  Program.inputs(Lookup, function* (message) {
    const res = yield* HttpClient.get(`https://api.github.com/users/${message.user}`);

    yield* Console.log(yield* res.json);
    yield* Seen.update((n) => n + 1);
  }),
);

Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(Journal.layerMemory),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

- **`Program.make(name)`** starts a program. Give it args with `Program.make(name, { args: Schema })`: a step and the outputs are then
  handed `{ args }`, typed by the schema, and the program is called with that value. A program with no args takes none.
- **`Program.inputs(schema, step)`** says what the program reads. The step is a generator, or a function that gives an Effect. It
  runs once for each message. A program has one `inputs`.
- **`Program.init(body)`** says what runs once when a process starts, before its first message. It is optional, and a program has at
  most one. See [Init](#init).
- **`Program.outputs(schema, output)`** says what it shows: one generator that only reads states, and returns a value of the schema. Show
  several things as one struct. A `set`, an `update`, another service or a typed failure inside it does not compile. A program has one
  `outputs`. A program with none emits nothing.
- **`State.make(name, { schema, defaultValue })`** declares a state once. `yield* Seen` reads it, `Seen.set(n)` and `Seen.update(f)`
  write it. A read sees the step's own writes. The writes are kept together when the step ends well, and dropped when it fails. A state
  has no reset and no delete.
- **`Journal`** is where a process's steps are saved. It has no default, so a program run without one does not compile.
  `Journal.layerMemory` keeps steps in memory for the app's life and is lost when the app stops. `JournalLedger.layer()`, from
  `@kalfa/program/ledger`, keeps them on the Ledger. See [The journal on the ledger](#the-journal-on-the-ledger).

## Install

```sh
npm install @kalfa/program effect
```

Not on npm yet: the package waits on a release of `@demlik/tea`, its engine, that accepts effect 4.2
([kamp-us/demlik#1059](https://github.com/kamp-us/demlik/issues/1059)) and has `answerOf`, which this repository adds
by a patch today ([kamp-us/demlik#1060](https://github.com/kamp-us/demlik/issues/1060)).

The package needs `effect` as a peer, 4.2 or newer. Its runtime dependencies are `@demlik/tea` and `@kalfa/ledger`. It
imports no Node module, and its build checks that. The archive holds the built JavaScript, its types, and the source
its maps point into.

## Entry points meant for outside use

| Import | What it gives |
| --- | --- |
| `@kalfa/program` | Programs, states and tools; the Journal, Process and Supervisor services, and their memory layers. |
| `@kalfa/program/memory` | `SupervisorMemory`: the Supervisor's records in memory. |
| `@kalfa/program/ledger` | `JournalLedger`, `ProcessLedger` and `SupervisorLedger`: the journal, processes and Supervisor records on the Ledger. |
| `@kalfa/program/view` | A page's view of a process, and `admissions`, the inbox admission. |

`@kalfa/program/package.json` is exported for tools that read the manifest. `internal/` and the test files are private.
A test fakes with the memory layers: `Journal.layerMemory`, `Process.layerMemory()` and `SupervisorMemory.layer`.

## What the run needs, and what it does not

`github()` is a function from the input stream to the output stream. Its stream needs `Journal` and whatever the steps use (here
`HttpClient`). It needs nothing per state: each state is in its step's requirements, and the run takes them out.

Each process opens its own place in the journal, so one declaration used by two processes, or by two programs, gives each its own value.
A process takes one message at a time, and each message is one step.

## Init

```ts
class NoToken extends Schema.TaggedError<NoToken, { readonly brand: unique symbol }>()("NoToken", {}) {}

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const counter = Program.make("counter", { args: Schema.Struct({ start: Schema.Finite }) }).pipe(
  Program.init(function* ({ args }) {
    if (args.start < 0) return yield* new NoToken(); // a failure stops the start
    yield* Seen.set(args.start); // the first step reads it
  }),
  Program.inputs(Schema.Finite, function* (n) {
    yield* Seen.update((s) => s + n);
  }),
  Program.outputs(Schema.Finite, function* () {
    return yield* Seen;
  }),
);

Stream.make(1, 2).pipe(counter({ start: 10 }), Stream.runCollect, Effect.provide(Journal.layerMemory));
// [11, 13]
```

- It runs **once per process**, before the first message, even when the input is empty. Two processes of one program each run their own.
- It is a generator, or a function that gives an Effect, as a step is. It is handed `{ args }` when the program declares them.
- It may **set states** and **use services**. Its services join the stream's requirements, and its states leave them, as a step's do.
  The first step reads what it wrote. A program without an init starts from each state's `defaultValue`.
- **No output follows it.** The first output comes after the first step, as for a program without one.
- **A failure stops the start.** No step runs, nothing is shown, and nothing is reported or saved. A typed error fails the stream with
  init's typed errors, in order, so the stream's error type is the input's and init's (`E2 | NoToken` above). A defect, a typed error
  beside one, a write its schema cannot encode or a clash of state names ends it as a defect, as for a step. An init that interrupts
  itself ends it with the defect `program <program>: init interrupted itself`.
- A hard stop during init interrupts it, as it would a step.

## A step's delivery id and metadata

Each message a step handles has a **delivery id** and **metadata**. The step reads them with `yield* Program.Step`:

```ts
const Refresh = Schema.TaggedStruct("refresh", {});

const board = Program.make("board").pipe(
  Program.inputs(Refresh, function* () {
    const step = yield* Program.Step;

    step.id; // "press-7f3a": the inbox entry id that was handed in
    step.metadata; // { identity: { ... } }: carried to the step, never read by the program
  }),
);

// The code that reads an inbox hands each entry in with its own id and metadata.
Stream.make(
  Program.deliver(Refresh.make({}), { id: Program.DeliveryId.make("press-7f3a"), metadata: { identity: {} } }),
).pipe(board(), Stream.runDrain, Effect.provide(Journal.layerMemory));

// A plain stream needs nothing: each message gets a new id when it arrives, and metadata {}.
Stream.make(Refresh.make({})).pipe(board(), Stream.runDrain, Effect.provide(Journal.layerMemory));
```

- **Only a step can read it.** The run provides `Program.Step` to each step, so a step that reads it adds nothing to the stream's
  requirements. An init that reads it leaves `Program.Step` in them, so the run does not compile until someone provides it. An output
  cannot read it at all. Code outside a program that reads it does not compile without `Effect.provideService(Program.Step, ...)`.
- **`Program.deliver(message, { id, metadata })`** hands a message in with its delivery id and metadata. The run call takes plain
  messages and deliveries in one stream. Leave out `id` and the message gets a new one; leave out `metadata` and it is `{}`.
- **A delivery id** (`Program.DeliveryId`) is 1 to 255 letters, digits, `-`, `_`, `.` and `:`, the Ledger entry id's shape, so an inbox
  entry id is one as it is. A new id is a random UUID, made when the message arrives, from Effect's `WebCrypto` reference. An id that is
  no delivery id, sent past the types, ends the process with the defect
  `program <program>: a delivery id must be 1 to 255 letters, digits, -, _, . or :`.
- **Metadata** (`Program.Metadata`) is a record of JSON values in named slots that other packages own, such as `identity`. The step
  reads the same object that was handed in; the program reads none of it and puts none of it on a span. Metadata that is no record of
  JSON values, sent past the types, ends the process with the defect
  `program <program>: a delivery's metadata must be a record of JSON values`.
- The id and metadata ride with the message on the journal, so a step that runs again reads the ones its first run read.
- The program does not drop a message whose id it has seen: two deliveries with one id are two steps. Telling a resend apart is the
  inbox reader's job.
- A step's **typed error** is reported with that step's `Program.Step` in the reporting fiber's context, for logs. Do not use a reporter
  to record which message failed: `ErrorReporter.make` hears one error object once, so a second step that fails with the same object
  is never heard. Inside this package, the run gives each step that did not die, in order, as shown (its output) or refused (its
  `Cause`), with the step's delivery id, so the code that writes what a process answered has one stream to read.

## Two states of one name

A program lists no states. So two declarations with one name are found at two moments:

- With **different value types**, the run call does not compile. The type names the clash.
- With the **same value type**, the types cannot tell them apart. It is a defect at the first touch of the second one, with the message
  `program <program>: two states are named <state>`. It is not found at the program's start, because nothing there knows the states.

## What a failed step does

A failed step keeps none of its writes and shows nothing. What happens next depends on how it failed:

- **A typed error** (an error in the step's type) is reported, and the process goes on. The next message starts from the values before
  the failed step. The error goes to Effect's `ErrorReporter`, so the app hears it through the reporters it provides with
  `ErrorReporter.layer`, with the failed step's `Program.Step` in the reporting fiber's context. The public stream has no errors of
  its own, and the stream's error is the input's and the init's, never a step's.
- **A defect** (`Effect.die`, a throw, a write its schema cannot encode) ends the process. The stream fails with the step's reasons, in
  order, and nothing is reported. A typed error beside a defect in one `Cause` is a defect too: it becomes a defect that holds the same
  error value, as `Effect.orDie` does. So the stream's `Cause` holds no typed error of the step, and a `Stream.mapError` or
  `Stream.tapError` on the stream never sees one.
- **A step that interrupts itself** (an `Effect.interrupt` in its body, or a child fiber it joins that was interrupted) is a defect,
  since no type expects it. The stream ends with the defect `program <program>: a step interrupted itself`, an `Error` whose `cause` is
  the step's `Cause`.

`ErrorReporter.make` never reports one error object twice, so a step that fails twice with one shared object is reported once. That is
Effect's rule. A reporter made by hand, without `make`, hears it twice.

```ts
import { Effect, ErrorReporter, Stream } from "effect";

const reporter = ErrorReporter.make(({ error }) => console.error(error.message));

Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(Journal.layerMemory),
  Effect.provide(ErrorReporter.layer([reporter])), // hears each typed error of github's steps, a failed request among them, once
  Effect.provide(FetchHttpClient.layer),
);
```

## How a process stops

A process has no stop call. It stops the way any Effect stream stops:

- **Gentle stop:** the input stream ends. The last step runs to its end, its output is shown, and then the run ends well.
- **Hard stop:** the fiber that runs the stream is interrupted, for example with `Fiber.interrupt`. The step in flight is interrupted at
  once, its writes are dropped, and nothing is shown or reported.
- **Time limit:** put `Effect.timeout` around the run. When it runs out, the process stops as in a hard stop, and the run fails with
  `Cause.TimeoutError`.

A started process ends each pid with an exit reason, which its monitors read (see [Processes](#processes)): `shutdown` when it ended
well after `terminateChild` asked, `normal` when it ended well and nobody asked, `killed` when it was interrupted, its shutdown time past
or the app's scope closed, and `defect` with the error's class, never its message, when it died. A supervised pid that died on a defect
has its reason written at the death, before the restart policy's wait, so a kill during the wait leaves the defect on record.

## Recovery

Each process keeps its steps in its place in the journal. A message is written before its step runs, and the step's end after: its
writes, or its typed error. A step whose end the journal holds is a confirmed step, and it never runs again. A typed error is reported
before its step is confirmed.

A process started again on the place it opened goes on from what its place holds. It gets the last kept values, and runs again only the
step that has no end there: one cut off by a hard stop, or one that ended on a defect. That step runs before any new message, and then
the process shows its end once, as any step's: its output, its typed error, reported as it ended, or its defect, which ends the process
again. Nothing is replayed from the start. An init that was cut off or failed is not confirmed either, so the next start runs it again.

- A step can run again after its writes were kept, if the process stopped between keeping them and confirming the step. The writes of
  the first run stand, and the second run's are not kept. In the same way, a typed error can be reported twice, but never not at all.
- States and messages are saved in their JSON form, `Schema.toCodecJson` of their schema, so a `Date` is saved as text and read back as
  a `Date`. A state is decoded at its first read in a step, so a saved value that no longer fits its schema is a defect there, and not
  when the process starts.

## The journal on the ledger

```ts
import * as MemoryLedger from "@kalfa/ledger/memory";
import { JournalLedger } from "@kalfa/program/ledger";

Stream.make(Lookup.make({ user: "octocat" })).pipe(
  github(),
  Stream.runDrain,
  Effect.provide(JournalLedger.layer()), // was: Effect.provide(Journal.layerMemory)
  Effect.provide(MemoryLedger.layer()), // any layer that gives the RemoteLedger
);
```

- **The swap is one line.** The program does not change. The layer asks only for the `RemoteLedger`, so it runs the same over a
  connection as in memory, and a layer that gives the full `Ledger` gives it too.
- **One process, one stream.** The process named `github` keeps its journal on the Ledger stream `journal/github`: the kind first, then
  the name whole, so every journal is found under `journal/`, and a name with `/` in it lands on no other process's stream. Until process
  names come, a process's name is its program's name.
- **Each save is one entry.** A step's message, its answer and its confirmation are each one entry, appended with the revision the
  journal just read, so nothing before it is ever written again. An entry's id is a fixed name for its kind and the key of what it
  saves, never the process's name, so a save sent twice is kept once, and a step that runs again appends under the same ids.
- **A conflict is read again.** When the stream moved under a save, the journal reads it again and decides again, and the step's code
  never sees it. `JournalLedger.layer({ conflicts })` bounds how many conflicts in a row one save takes; the default is 5. A conflict on a
  stream with one writer is the journal's own save that landed with its answer lost, which one read settles.
- **A failed Ledger ends the process.** When the Ledger cannot be reached, its storage fails, or it hands back a row it cannot read, or
  a save meets the bound, the process ends with the defect `ProgramUnavailable`. Its `reason` is the Ledger's own failure
  (`Unreachable`, `StorageFailed` or `BadRow`) or the last `RevisionConflict`. Nothing inside tries again: a supervised program restarts
  on the defect, by its restart policy. Code that retries checks `BadRow` first and never retries it. A save the Ledger refuses, such as
  one past its size limit, ends the process with that refusal as the defect.
- **One name is open once.** A second open of a name still open in the same layer dies, naming the stream. Two apps on one ledger running
  the same name are not made safe yet: that is takeover, a later ticket.
- **Spans go to the app's tracer.** The Ledger's own `ledger.read` and `ledger.append` spans for the journal's calls go to the tracer of
  the code that opened the process; no span is ever an entry on a journal stream.
- **The entry point has three parts.** `@kalfa/program/ledger` gives `JournalLedger`, `ProcessLedger` and `SupervisorLedger`. See
  [Processes across places](#processes-across-places).

## Supervise

```ts
import { Effect, Schedule, Stream } from "effect";
import { Journal, Program } from "@kalfa/program";
import { SupervisorMemory } from "@kalfa/program/memory";

const supervised = counter.pipe(
  Program.supervise({ restart: Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(3)]) }),
); // or Program.supervise(counter, { restart })

Stream.make(1, 2, 3).pipe(
  supervised({ start: 10 }),
  Stream.runCollect,
  Effect.provide(Journal.layerMemory),
  Effect.provide(SupervisorMemory.layer), // the Supervisor, and the records a test reads
);
```

- **A defect restarts the process.** It starts again on its own place in the journal, once the Schedule's delay has passed, so the step
  that died runs again first and nothing confirmed runs twice. The input is read once, one message at a time, so a restart loses no
  message and sends none twice. A message handed in with `deliver` keeps its delivery id across a restart. The Schedule is handed the
  `Cause` the life died with, whole.
- **A typed error never restarts anything.** Neither does the input's own failure, typed or a defect, nor a hard stop, one during the
  Schedule's wait among them. Each ends the stream as it would with no supervision.
- **When the Schedule ends**, the process stops and waits for a person: the stream fails with that defect's `Cause`, unchanged, so the
  code above it sees the defect, and no timer starts it again.
- **Each process counts its own restarts**, and counts again from zero once a restarted process gets past the step it ran again. So a
  step that dies on every run still runs the Schedule out, and a process that dies now and then, with good steps between, never does.
- **The `Supervisor` records each restart and each stop.** It decides nothing, and has no default: the app picks it.
  `SupervisorMemory.layer`, from `@kalfa/program/memory`, keeps the records in memory, and `SupervisorMemory.records` reads them back in
  order. A record holds the program's name, the process name (a raw run's is its program's), the pid of the life that died, the
  restart's number, the defect's class, the wait and the time the life stopped; never the defect's message.
- **A supervised program is final.** It runs like its program, and no `inputs`, `init`, `outputs` or second `supervise` takes it.

## Tools

A tool is outside work a step does, such as posting a comment. It is declared once, with its schemas and its `execute`, and a step
yields it like any Effect. Its answer is kept on the journal, so a step that runs again gets the answer back and the work is not done
again.

```ts
import { Context, Effect, Schema } from "effect";
import { Program, Tool } from "@kalfa/program";

class Conversation extends Context.Service<Conversation, {
  readonly post: (thread: string, text: string, key: Tool.Key) => Effect.Effect<Comment, ThreadLocked>;
}>()("app/Conversation") {}

const PostReply = Tool.make("PostReply", {
  parameters: Schema.Struct({ thread: Schema.String, text: Schema.String }),
  success: Comment, // Schema.Void when left out
  error: ThreadLocked, // Schema.Never when left out
  execute: ({ thread, text }, key) => Effect.flatMap(Effect.service(Conversation), (c) => c.post(thread, text, key)),
});
// PostReply({ thread, text }): Effect.Effect<Comment, ThreadLocked, Conversation>

const helper = Program.make("helper").pipe(
  Program.inputs(Ask, function* (ask) {
    const comment = yield* PostReply({ thread: ask.thread, text: `on it: ${ask.text}` });
  }),
);
```

- **Uses.** Each time a step yields a tool is one use. A step's uses are numbered from 1 in the order they start, so a step that runs
  again numbers them the same way, two side by side included.
- **The key.** `execute` gets the use's key: `tool-<n>:<delivery id>`, or `tool-<n>.h:` and the base64url SHA-256 of the delivery id
  when that is longer than 255 characters. It is a Ledger entry id as it is, the same each time that use runs, and different for every
  other use in the process. Outside work that writes under it gets a resend, not a second write. The delivery id is unique within one
  process, not across processes, and so is the key.
- **Answers.** The first time a use runs, its success, or a typed error the tool lists, is kept on the journal before the use ends, in
  its JSON form with the tool's name and parameters. A step that runs again after a stop gets each kept answer back in order, and
  `execute` does not run. A defect or an interrupt keeps nothing, so that use runs again with the same key.
- **Changes between lives.** A step run again that uses another tool where its first run used a kept one, or whose kept answer no longer
  fits the tool's schema, is a defect at that use.
- **Where.** A tool works only in a step. In an init, an output or plain code it is a defect: `tool <name> was used outside a step`.
- **Testing.** A test fakes a tool by providing the service its `execute` requires: `step(helper, ask)` with
  `Effect.provideService(Conversation, fake)`. A tool has no layer of its own.
## Processes

```ts
import { Effect, Layer, Schema } from "effect";
import { Journal, Process, Program } from "@kalfa/program";

const Spawn = Schema.TaggedStruct("spawn", { n: Schema.Int });
const Ping = Schema.TaggedStruct("ping", { n: Schema.Int });

const boss = Program.make("boss").pipe(
  Program.inputs(Spawn, function* ({ n }) {
    // In a step, each call is a tool: a step run again gets the first answer and starts nothing new.
    const answer = yield* Process.startChild({ name: Process.Name.make(`tracker:${n}`), program: tracker });
    const where = yield* Process.whereis(Process.Name.make(`tracker:${n}`)); // Option of { pid, place, program }
    yield* Process.send(Process.Name.make(`tracker:${n}`), Ping.make({ n })); // fails NoProcess when nothing runs there
  }),
);

// Outside a program, the plain service takes an id; a repeat with the same id gets the first answer.
Effect.flatMap(Process, (process) =>
  process.startChild({ name: Process.Name.make("boss"), program: boss }, { id: "start-boss" }),
).pipe(Effect.provide(Layer.mergeAll(Process.layerMemory(), Journal.layerMemory)));
```

- **A process name** is one or more parts joined by `/`, each a lower-case letter or a digit, then lower-case letters, digits, `.`, `_`,
  `:` and `-`: `tracker:1`, `ada/scout`, `ada/scout/helper`. `Process.Name` checks it. Two processes of one program run side by side
  under two names, each with its own states: a child's journal is opened under its process name, `#` and its start. A supervised
  child keeps that one key across its restarts. A name started again gets a new key, so it begins with nothing, and its own calls get
  no answer the old process kept.
- **Each life has a pid.** A restart under the same name is a new pid. When a supervised life dies its name is down until its restart
  policy answers; then a restart is owed, or the name ends. While it is down or owed a restart, `whereis` answers none and a start
  answers `already_present`. A name stays starting until its first ready life, whatever its init's deaths.
- **`startChild`** answers once the child is ready: `started` with its pid; `already_started` with the live pid; `already_present` when
  the name is held with no live pid; or `not_started` with why, when its init failed, `error` for a typed error or `defect`, each named
  by its class, never its message. After `not_started` the name is free. The child runs with the services of the call that started it,
  and its `program.run` span is a root, linked to the call's span.
- **`terminateChild`** ends the caller's own child: its input ends, so the step in flight finishes, and after its shutdown time, five
  seconds unless the child spec says, it is killed. It answers once the child has ended. A name the caller did not start fails
  `NotChild`. A parent is known by its process name, so a parent that restarted still owns its children, and a child is not ended
  when its parent ends. A kill while a restart is owed ends the name: no new life, and no restart record.
- **`send`** hands one message to the process under a name, after every earlier message from the same sender. While a restart is owed
  it keeps the message, and the next life reads it after the step it ran again; a name still down waits for its policy's answer. Any
  other name fails `NoProcess { process }`: never started, still starting, ended, or out of restarts. A new process under an ended name
  reads none of the old one's messages. A send in a step is a tool, so a step run again sends nothing twice; a send in an init dies, as
  every tool there does. The message is not checked at the call: the target saves it with its inputs schema when it arrives, and a
  message that does not fit is a defect there. The receiver gives each message a new delivery id, so a sender cannot pick it.
- **`Process.layerMemory()`** runs every child in one place, in memory, named `memory` unless the app passes `{ place }`. No program
  reads its place.
- **Nothing here checks who may start, end or send to a process.** A guard is an Effect that pipes onto the call, and its error shows on it.
- Each call is one span: `program.startChild`, `program.terminateChild`, `program.whereis` or `program.send`, with `kalfa.program.process`, the target,
  `kalfa.program.caller` when a process called, and `kalfa.program.pid` when a start answers one.

### Links and exit signals

```ts
const Watch = Schema.TaggedStruct("watch", { name: Process.Name });

// Listing Process.Exit among the inputs is the trap. There is no trap flag.
const keeper = Program.make("keeper").pipe(
  Program.inputs(Schema.Union([Watch, Process.Exit]), function* (message) {
    if (message._tag === "watch") {
      const answer = yield* Process.link(message.name); // linked { pid } | noproc
      return;
    }
    // message: { _tag: "exit", pid?, reason }: a linked pid ended, or a `shutdown` came, and keeper lives on.
  }),
);

// Anyone, in a step or from the app, sends an exit signal to a pid.
//   yield* Process.exit(pid, "shutdown")  // a process that traps reads an Exit; any other ends as `shutdown`
//   yield* Process.exit(pid, "kill")      // ends it at once as `killed`, even when it traps
```

- **A link ties two pids**, both ways, once: a second link is nothing, and so is a link to oneself. `link` answers `linked` with the
  live pid, or `noproc` at once for a name with no live process: never started, ended, down, owed a restart, or still in its init. `unlink`
  unties both ways; an Exit already in a mailbox stays. A link belongs to a pid, so it is gone when either pid ends: a restarted process
  has none.
- **When a pid ends, each linked pid gets its exit signal**, with the reason it ended: `normal`, `shutdown`, `killed`, or `defect` with
  the error's class. A process that traps exits reads `Process.Exit { pid, reason }` as its next message, saved in its journal first, as
  any message is. One that does not trap ends with the same reason, and tells its own links in turn; a partner's `normal` changes
  nothing. No process in one memory place ends `normal` today: a child's input ends only through `terminateChild`, which is `shutdown`.
- **A supervised process that dies of a defect tells its links before its restart wait**, then lives again on a new pid with no links.
  A supervised process that a signal ends is not restarted: that is a stop from outside, as `terminateChild` is.
- **`exit(pid, signal)`** sends `shutdown` or `kill`. It answers once the signal is sent, not once the process ended. A pid that is not
  live, an old pid of a restarted name among them, gets nothing. The Exit carries the sender's pid, and none when the app sent it.
- **In a step**, `Process.link` and `Process.unlink` are plain calls on the step's own pid, run again with the step: a step run again on a
  new pid links that pid, which is the true link. `Process.exit` is a tool, so a step run again sends nothing twice. Outside a step,
  the plain `link` and `unlink` take the caller, which must be a process this place runs, else the call is a defect. The plain `exit`
  takes an id, as `startChild` does, and any caller or none: it does not check the sender's pid, which only goes on the Exit.
- **`startChild` links nothing.** A parent that wants its child to end with it links the child right after the start, in the same step.
  An unlinked child outlives its parent, and a new parent under a reused name owns it.
- **Nothing checks who may link or signal.** A guard pipes onto the call, as onto a start.
- Each call is one span: `program.link` with `kalfa.program.process`, the target name; `program.unlink` and `program.exit` with
  `kalfa.program.pid`, the target pid; each with `kalfa.program.caller` when a process called; `program.exit` with
  `kalfa.program.signal`.

### Monitors

```ts
const Watch = Schema.TaggedStruct("watch", { name: Process.Name });

const lander = Program.make("lander").pipe(
  // A watcher lists the down message among its inputs, as any other message.
  Program.inputs(Schema.Union([Watch, Process.Down]), function* (message) {
    if (message._tag === "watch") {
      const ref = yield* Process.monitor(message.name); // a tool: a step run again gets the same ref
      return;
    }
    // { _tag: "down", ref, process, pid, reason: normal | shutdown | killed | defect { class } }
    // or { _tag: "down", ref, process, reason: { _tag: "noproc" } }, with no pid
  }),
);
```

- **`Process.monitor(name)`** binds a monitor to the name's live pid and answers a ref. When that pid ends, the watcher gets one down
  message with the ref, the process name, the pid and its exit reason, after every message that pid put in its mailbox. A restart is a
  new pid, so a monitor fires at a supervised death; monitor again to watch the next life. A name with no live pid, never started,
  ended, starting, down or owed a restart, answers a ref and puts a down message with `noproc` and no pid in the watcher's mailbox at once.
- **A monitor belongs to the watcher's process name.** It lasts across the watcher's restarts and ends when that name ends, so a new
  process under a reused name gets no old down message. Inside a step the call is a tool: a step run again gets its first ref and makes
  no second monitor.
- **The watcher must list `Process.Down`.** A process whose inputs do not take every down message, or a raw run call, which has no
  name in the table, dies at the `monitor` call. The watched process is never told.
- **`Process.demonitor(ref)`** stops the caller's monitor, so its down message never comes. A ref that fired or never was does nothing;
  another watcher's ref is a defect. A down message already in the mailbox stays there.
- Outside a program, the plain service takes the watcher as `caller` and an id: `process.monitor(name, { id, caller })` and
  `process.demonitor(ref, { caller })`. The app has no mailbox, so it cannot monitor.
- Each call is one span, `program.monitor` or `program.demonitor`, with `kalfa.program.caller` and `kalfa.program.ref`; a monitor's also
  has `kalfa.program.process`, the target.

## Timers

A process sets a timer on itself, from a step or its init, and gets one `Process.Timeout` message when the time comes.

```ts
import { Effect, Schema } from "effect";
import { Process, Program, State } from "@kalfa/program";

const Nudge = Schema.TaggedStruct("nudge", { after: Schema.Finite });
const Waiting = State.make("waiting", { schema: Schema.Array(Process.Ref), defaultValue: () => [] });

const reminder = Program.make("reminder").pipe(
  Program.init(() => Effect.asVoid(Process.startTimer("1 hour"))),
  // Process.Timeout is listed among the inputs, or the program's run call does not compile.
  Program.inputs(Schema.Union([Nudge, Process.Timeout]), (message) =>
    Effect.gen(function* () {
      if (message._tag === "nudge") {
        const ref = yield* Process.startTimer(message.after); // millis, "5 minutes", a Duration, or a DateTime
        yield* Waiting.update((refs) => [...refs, ref]);
        return;
      }
      // { _tag: "timeout", ref, at }: `at` is the point the timer was set for, never the time it fired.
      yield* Waiting.update((refs) => refs.filter((ref) => ref !== message.ref));
    }),
  ),
);
```

- **Start.** `Process.startTimer(when)` takes a point, a `DateTime`, or a length from now, and answers the timer's ref, a `Process.Ref`, the same kind a monitor answers. A negative,
  infinite or `NaN` length is a defect: `a timer's length must be finite and not negative`. A point already past fires at once.
- **Fixed once.** In a step the start is a use the core declares, `program.startTimer`, so its ref and its point are kept on the
  journal: a step run again gets both back, though the clock moved. In an init, which has no uses, the timer is minted at the call and
  kept with the init's writes; an init cut before its end runs again and starts one timer, not two.
- **Cancel.** `Process.cancelTimer(ref)` ends one of the process's own timers. A ref that already fired, was canceled or never was
  changes nothing.
- **Kept with the state.** A timer joins the process's state when its step ends well and is dropped with the step's writes when it fails
  typed; a cancel is the same. A process holds many timers; a new one never replaces an old one, and none repeats.
- **Listing the Timeout.** Both calls need `Program.Listed<Process.Timeout>`, which `Program.inputs` removes when its schema takes a
  `Process.Timeout`, and `Program.init` too when the inputs came first. A program built past the types that does not take a `Timeout`
  dies when its timer fires. A `Timeout` that arrives through the input stream is a plain message and touches no timer.
- **When it fires.** Each life sleeps on the app's `Clock` until its earliest timer, and runs every due timer as one step, earliest
  first, ties in start order, under the delivery id `timer:<ref>`. It never fires early. A timer that fell due while the process was
  down fires late, once, as the first step of the next life, before any new message. A timeout step cut and run again handles the same
  timeout. A supervised restart keeps the timers; a name started again under `Process.layerMemory` has a new journal key, so none.
- **Where.** Only a step or an init sets or cancels a timer, on its own process: neither call takes a name or a pid, and anywhere else
  it is a defect: `a timer was set outside a step or an init`.
- **Spans.** Each start is a `program.startTimer` span and each cancel a `program.cancelTimer` span. A timeout's `program.step` span
  links to the span of the step or the init that started its timer, by ids kept with the timer, so the link holds in a later life.
- **Testing.** A law moves time with `TestClock.adjust`; nothing waits on real time.

## Processes across places

```ts
import * as MemoryLedger from "@kalfa/ledger/memory";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";

// Each app or tab names its own place; all of them share one ledger.
const tab1 = Layer.mergeAll(
  ProcessLedger.layer({ place: Process.Place.make("tab-1") }),
  SupervisorLedger.layer,
  JournalLedger.layer(),
);

// In any place on the same ledger, even one that runs nothing of `tracker:1`:
const where = yield* Effect.flatMap(Process, (process) => process.whereis(Process.Name.make("tracker:1")));
const live = yield* ProcessLedger.readRegistry; // every live process: { process, pid, place, program }, sorted by name
```

- **The swap is one line.** `ProcessLedger.layer({ place })` runs the place's children exactly as `Process.layerMemory()` does. The
  place is required, so two apps never share one by default.
- **Two facts per life.** When a life is ready, the stream `processes/<process name>` gets a `started` fact: its pid, process name,
  program name, parent (the process that started it, by name and pid, left out when the app did), place, and journal key. When the life
  ends, it gets an `exited` fact: its pid and its exit reason, `normal`, `shutdown`, `killed` or `defect` with its class. Time and sender
  are never fields: the entry says them, and args stay in the journal.
- **A fact sent twice is kept once.** Its id is its tag and its pid, as `started:<pid>`.
- **Every place answers alike.** `whereis` reads the name's facts stream on every call: the newest `started` is the live pid, unless its
  pid has an `exited`. `readRegistry` lists every stream under `processes/`.
- **The Supervisor's records go on `supervisor/<process name>`**, each under its tag, its pid and its count, as `restart:<pid>.2`.
- **A failed Ledger is `ProgramUnavailable`,** with the Ledger's failure as its `reason`, never tried again. A `started` that fails ends
  that life, so a plain child answers `not_started` and a supervised one restarts. An `exited` or a Supervisor record that fails is
  reported to Effect's `ErrorReporter`, and the process ends or restarts as it would have. `readRegistry` fails with it; `whereis` dies
  with it.
- **A broken entry is loud.** A stream under `processes/` whose name is no process name, an entry no fact schema reads, or a `started`
  that names another process than its stream ends `readRegistry` and `whereis` with a defect naming the stream.
- **Every sent `started` gets its `exited`.** A life that ends while its `started` append is still out, or after one that failed but was
  kept, still gets its `exited`, so no place lists it. An `exited` whose `started` was never kept stands alone, and the fold ignores it.
- **Not yet:** a place that stops without ending its processes leaves them live on the ledger until the name is started again, and two
  places that start one name both run it, the newer one answering `whereis`. Takeover is a later ticket.

## Views: `@kalfa/program/view`

A view is what a page draws from one process's outputs, and the inputs it may send back. It is defined once per program. The entry
point names no drawing library and imports the Ledger only as types, so a page can import it.

```ts
import * as ProgramView from "@kalfa/program/view";

export const boardView = ProgramView.define(board, {
  keys: { refresh: ["r"] }, // `open` carries a field, so `keys: { open: ["o"] }` does not compile
  refused: (press, error) => (error === "HostUnavailable" ? "The host did not answer." : `Refused: ${error}`),
  render: ({ data, press, hint, waiting, refusal }) => draw(data, press, hint, waiting, refusal),
});
boardView.data; // the program's own outputs codec, to and from JSON: the author does not write it again
```

- **`define(program, { render, keys?, refused? })`** takes a program or a supervised one. A program that shows nothing does not compile. A
  key bound to two inputs makes `define` die, naming the key.
- **`press` takes only the program's own inputs.** `Process.Timeout` and `Process.Down` are left out by type: a program lists them to hear
  its own timers and monitors, and no page sends them. An input of the program's own tagged `down` stays.
- **`keys` names only inputs that carry no data,** a class's input with no fields among them. `hint(tag)` is the row's first key, or null.
- **`render` gets `data`, never a missing value.** A page draws nothing until it hears its first `shown` entry, so `props` is none until
  then.

### A page's loop

```ts
const input = ProgramView.keyed(boardView, "r"); // Option: the input the key presses, decoded with the inputs codec
const pressed = yield* ProgramView.press(boardView, refresh); // { id, input, body }: a new UUID, and the input's JSON form
let page = ProgramView.sent(ProgramView.page(), pressed); // waiting: [pressed], refusal cleared
// append `pressed.body` to `inbox/<process name>` under the id `pressed.id`, then for each entry heard on the output stream:
page = ProgramView.heard(page, Result.getOrThrow(ProgramView.decodeEntry(boardView)(body)));
const props = ProgramView.props(boardView, page, send); // Option<Props>: what `render` is handed
```

- **The page mints the id before it sends.** It is the inbox entry's id and the step's delivery id, so the page knows which entry answers
  it, and a resend after a dropped socket is one entry. It comes from Effect's `WebCrypto` reference, so it needs nothing.
- **The output entries.** `Shown { answers, value }`: one output, the delivery ids it answers, and the value's JSON form. `Refused {
  answers, error }`: a step that failed with a typed error, the one id it answers and the error's tag. The Ledger `type` is the `_tag`.
- **The fold.** A `shown` sets `data` and answers every waiting press it lists; when it answers one, the refusal clears. A `refused` that
  names a waiting press of this page answers it and becomes the refusal; any other changes nothing. Sending again clears the refusal.
  Hearing one entry twice gives what hearing it once gave.
- **Only the page that sent a press shows it waiting.** A page reads no inbox, and forgets its waiting presses when it closes.

### The inbox admission

```ts
const admitted = ProgramView.admissions([board]); // { list: [ProgramView.InboxAdmission], layer }
MemoryLedger.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer)); // or the Ledger object's `admissions: admitted`
```

Every append to `inbox/<process name>` is checked inside the Ledger, as one admission over every program the app runs. Other streams pass.

- **The name's program** is the newest `started` fact on `processes/<process name>`. A name with none is refused, and so is a program the
  list does not hold. Liveness is not checked here: a name that ended keeps its newest program.
- **The body** must decode with that program's inputs codec, the JSON form the journal saves messages in. A program with no inputs refuses
  every body.
- **A `timeout` body is refused:** timers fire from the process's own saved timers, never through an inbox. A `down` body passes, since
  monitors across places will send one; nothing yet says who wrote an inbox entry.
- **A refusal** is the Ledger's `AdmissionRefused` keyed `@kalfa/program/view/InboxAdmission`, and the inbox does not move. Its reason
  names no body.
- **Two different programs of one name** in the list die when the layer is built, naming the name. One program listed twice, or beside
  its supervised self, is one.

## Spans

Each process, init, step, outputs run and state call makes a span with Effect's own calls, to the app's tracer: `program.run`,
`program.init`, `program.step`, `program.outputs`, `program.read`, `program.set` and `program.update`. The init's span is a child of the
run's and ends before the first step's starts. They carry `kalfa.program.name`, a state call carries `kalfa.program.state`, and a step
carries `kalfa.program.delivery`, its delivery id. The span of an init or a step a process ran again when it started again also carries
`kalfa.program.recovered: true`. Each restart of a supervised process is a `program.restart` span with `kalfa.program.restarts` and
`kalfa.program.defect`, the defect's class, linked to the span of the last init or step of the life before; each life has its own
`program.run`. Each tool use makes a span named with the tool's name, a child of its step's, which carries `kalfa.program.name`,
`kalfa.program.tool`, `kalfa.program.delivery` and `kalfa.program.key`; a use whose answer was given back also carries
`kalfa.program.saved: true`. No span holds a state value, a message, metadata, a tool's parameters or its answer.
