# How to run programs on Cloudflare

Use this when your app runs on Cloudflare Workers and its processes should live in Durable Objects. A runner object
hosts processes at one place. It wakes for a start, for a new inbox entry and at its alarm, runs what is due, and
sleeps again. It keeps nothing in memory between wakes, so the platform may evict it at any time.

You need a Ledger object in the same Worker: see `@kalfa/ledger/cloudflare`. This entry point loads it, so install
`@kalfa/transport` beside the package, and `@cloudflare/workers-types` for the types:

```sh
npm install @kalfa/program @kalfa/transport effect
npm install --save-dev @cloudflare/workers-types
```

`Env` in the samples is your Worker's own type of its bindings, such as the one `wrangler types` writes. `LEDGER` and
`RUNNERS` are the Durable Object bindings of your Ledger class and your runner class.

## Write the runner class

```ts
import { Program, State } from "@kalfa/program";
import { RunnerObject } from "@kalfa/program/cloudflare";
import { Effect, Schema } from "effect";

const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
const Add = Schema.TaggedStruct("add", { n: Schema.Int });

export const counter = Program.make("counter").pipe(
  Program.inputs(Add, (message) => Total.update((total) => total + message.n)),
);

export class Runner extends RunnerObject({
  programs: [counter],
  ledger: (env: Env) => ({ namespace: env.LEDGER, name: "workspace" }),
}) {}
```

- Each runner object is one place. The place is the object's name, so reach it with `env.RUNNERS.getByName(place)`. A
  place is 1 to 255 letters, digits, `_`, `.`, `:` or `-`.
- `ledger` says which Ledger object this place keeps its processes on. It gets the env and the place, so one app may
  split its places over several Ledgers.
- When your programs need services beyond `Process`, `services` is required: `services: (env) => Layer`. You may also
  pass one for a tracer or an `ErrorReporter`.
- Bind the class as a SQLite Durable Object, beside your Ledger object.

## Wire the Ledger's Waker to the runners

The Ledger object wakes a reader when its stream grows. Use the reader name as the object name. A shared runner uses its place, and a registered runner uses the saved process id. Keep Program's live-name admission in the Ledger, so a send to an ended process keeps nothing:

```ts
import { defaults } from "@kalfa/ledger";
import { LedgerObject, Waker } from "@kalfa/ledger/cloudflare";
import { InboxLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";

export class Ledger extends LedgerObject(defaults, {
  admissions: { list: [InboxLedger.LiveNameAdmission], layer: InboxLedger.admission },
  waker: (env: Env) =>
    Waker.layer((reader, call) =>
      Effect.tryPromise(() => env.RUNNERS.getByName(reader).woken(call)),
    ),
}) {}
```

A lost wake costs time, not data: every runner looks at every inbox again at its recheck, five minutes unless you say.

## Start a process and send it messages

```ts
import { Process } from "@kalfa/program";
import { start } from "@kalfa/program/cloudflare";

const started = (env: Env) =>
  start(env.RUNNERS.getByName("eu-1"), { name: Process.Name.make("counter:1"), program: counter });

// In a Worker's fetch: Effect.runPromise(started(env)) answers { _tag: "started", pid: "..." }.
```

- `start` takes `args` only and exactly when the program declares them, and encodes them with the program's schema.
- A new start answers `started`. A live name here or at another place gives `already_started` with the pid.
- A pending local start or cleanup gives `already_present`, even if the Ledger still shows a live pid.
  A supervised name owed a restart also gives `already_present`.
- For `not_started`, check the failure class and the init. A defect of class `ProgramUnavailable` can also mean the Ledger returned `BadRow`
  while the runner claimed the name or checked for earlier mail. The runner stops that start. Check the
  [cleanup rules](../reference/cloudflare.md#startrunner-spec) before starting the name again.
- It fails `Unreachable` when the call did not get through, and `BadRow` when the answer does not read.

Send a message by appending to the process's inbox, `inbox/<process name>`, as a page does. The append wakes the
runner through the Waker. Inside a step, `Process.send` does the same.

## Give one process its own object

Use a separate binding for a project whose processes each have their own Durable Object. Keep the binding
private. Give the host and every object the same project Ledger. The build supplies the full version of
`counter` as `counterVersion`. If the host chose a qualified program name, include it as `selection`
in the installation and the start.

```ts
import { RemoteLedger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { RegisteredRunnerObject, startHosted } from "@kalfa/program/cloudflare";
import { Effect } from "effect";

const place = Process.Place.make("eu-1");
const installed = { program: counter, version: counterVersion };

export class ProjectRunner extends RegisteredRunnerObject({
  place,
  programs: [installed],
  ledger: (env: Env) => ({ namespace: env.LEDGER, name: "workspace" }),
}) {}

const launch = (env: Env, writer: RemoteLedger["Service"], request: string) =>
  startHosted(
    { place, runners: env.PROJECT_RUNNERS },
    { ...installed, name: Process.Name.make("counter:1"), room: "public", request },
  ).pipe(Effect.provideService(RemoteLedger, writer));
```

Use `env.PROJECT_RUNNERS` in the [Waker](#wire-the-ledgers-waker-to-the-runners) for this Ledger.
Pass the same request and selection to recover a lost reply. Keep the returned id with the process
name when addressing a message. Have the receiving OS authenticate the send and keep its receipt in
the Ledger transaction. A new start after the process ends needs a new request.

## Read a pane's outputs

For a program with outputs, the runner appends each step's end to `outputs/<process name>`: a `shown` when the step
ended well, a `refused` when it failed typed. A page reads it with `outputStream(name)` from `@kalfa/program/view`, as in
[How to run a page's loop](./run-a-page-loop.md).

- Only the runner should write that stream. kalfa checks no writer there; your app's Ledger admissions decide who may
  append where.
- An admission that refuses the runner's append to it ends the process, with an `exited` fact naming
  `AdmissionRefused`, so let the runner's appends to `outputs/` through.

## Set how often it wakes

```ts
export class Runner extends RunnerObject({
  programs: [counter],
  ledger: (env: Env) => ({ namespace: env.LEDGER, name: "workspace" }),
  settings: { recheck: "1 minute", batch: 50 },
}) {}
```

Each setting you leave out keeps its default: `recheck` 5 minutes, `retry` 10 seconds, `batch` 100, `answer` 10
seconds, `conflicts` 5. See the [reference](../reference/cloudflare.md#settings) for what each one does.

## Finish a hosted process

Use [`yield* Process.finish`](../reference/Process.md#finish) in the last input handler. After a
successful step the runner keeps its output, if any, and records a normal exit. It skips the rest
of the batch. See [how a process ends](../reference/cloudflare.md#how-a-process-ends) for failures.

## Know what does not run here yet

- Supervised programs: the class refuses them
  ([#3343](https://github.com/kamp-us/tea-fabrika/issues/3343)).
- Inside a step, `Process.finish`, `Process.send`, `Process.whereis` and the timer calls work. `Process.terminateChild` dies naming
  [#3344](https://github.com/kamp-us/tea-fabrika/issues/3344); `startChild`, links, monitors and `exit` die naming
  [#3345](https://github.com/kamp-us/tea-fabrika/issues/3345).
- Each wake replays the journal from its start; a checkpoint comes with
  [#3346](https://github.com/kamp-us/tea-fabrika/issues/3346).
