Plancheck-Version: 3

# Plan: @kalfa/program, Process.send, one process sends another a message by name (ticket 2137)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/2137. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 0065 (processes follow OTP). The branch stacks on 2136's
branch `umut/t2136-process-registry` (https://github.com/kamp-us/tea-fabrika/pull/3274, in the merge queue), whose
registry is `kalfa/program/src/internal/registry.ts` and whose public face is `kalfa/program/src/Process.ts`. Delivery
stays in memory; https://github.com/kamp-us/tea-fabrika/issues/2143 appends to the inbox on the ledger. It lands as one
pull request, after 2136.

```ts
import { Journal, Process, Program } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Effect, Layer, Schema } from "effect";

const Spawn = Schema.TaggedStruct("spawn", { n: Schema.Int });
const Ping = Schema.TaggedStruct("ping", { n: Schema.Int });

const boss = Program.make("boss").pipe(
  Program.inputs(Spawn, function* ({ n }) {
    yield* Process.startChild({ name: Process.Name.make(`tracker:${n}`), program: tracker });
    // Inside a step, a tool: its key is the use's key, so a step run again sends nothing twice.
    yield* Process.send(Process.Name.make(`tracker:${n}`), Ping.make({ n }));
    //     ^? Effect<void, Process.NoProcess, Process>
  }),
);

// Outside a program, the plain service takes an id; a repeat with the same id sends nothing new.
Effect.flatMap(Process, (process) =>
  process.send(Process.Name.make("boss"), Spawn.make({ n: 1 }), { id: "spawn-1" }),
).pipe(Effect.provide(Layer.mergeAll(Process.layerMemory(), Journal.layerMemory)));
```

## Doubts, at the top

The owner is away, so each is a lane call the lead can take or flip in the build brief. All five are under 80%.

1. **A send in `init` dies, as every tool does; the ticket's "a send made in `init` ... fails `NoProcess`" is the rule
   that gives (75%).** See "The send in init" below. Start order still matters, and a law shows it in a step.
2. **A name between a death and its policy's answer makes a send wait for that answer (70%).** Today the registry
   marks a name `restarting` before the restart policy is asked, so a send in that gap is kept even when the policy then
   runs out, and the message is lost after the send said yes. This plan adds a `down` life and asks the policy before
   the wait (`Schedule.toStep` and an explicit sleep), so "kept only while a restart is owed" holds exactly. The other
   way is to accept the gap and say so in the docs.
3. **A name that has never been ready (`starting`) fails `NoProcess` (75%),** even a supervised child whose init died
   and is owed a restart before its first ready life. The ticket says "a process that has not started yet fails
   `NoProcess`", and `whereis` already answers none there. OTP registers a name before `init` runs, so OTP would take
   the message; the ticket's words win.
4. **The receiver's delivery id is new, minted when the message arrives, not the sender's key (75%).** The registry
   dedupes a resend by the sender and the key, so the receiver sees each message once. A key is unique within one
   process only (glossary, **Key**), so two senders can make the same key, and a receiver that took it as its delivery
   id would give two messages one id, and their tool keys would meet. 2143 must build the inbox entry id from the
   sender and the key; that is its call, named in "What later tickets need".
5. **The tool keeps the target's name, never the message (80%).** The message's JSON form belongs to the target's
   inputs schema, which the sender does not hold, and the ticket says the message is not checked at the call. The
   target saves it when it arrives. `startChild` keeps the program's name, not its args, the same way.

## The four questions the brief named

**The send in init (doubt 1).** The ticket's acceptance line "a send made in `init` to a process that has not started
yet fails `NoProcess`" meets 2133's rule that a tool used outside a step is a defect (glossary, **Tool**: "A tool used
outside a step is a defect"; `kalfa/program/src/internal/tool.ts`, `use`; law U10 in `kalfa/program/src/Tool.test.ts`).
The brief's order is decisions, glossary, code, then the map's comments: the glossary and the code both say a tool in an
init dies, and 1900's line is under "What this cannot tell us", a consequence of start order, not a rule about init.
Call, 75%: the init line gives. A send in an init dies with `tool program.send was used outside a step`, and the start
ends `not_started { defect }`, as for any tool. Start order still matters: a step that sends to a name not started yet
fails `NoProcess` (law D6). The other way, giving init its own tool uses under a fixed id `init`, makes every tool work
in an init, changes the glossary's **Tool** line and turns U10 red; about 30 product lines. Elm's `init` returns commands
and OTP's `init/1` may send, so the other way is the makers' way; it is a follow-up ticket if the owner wants it.

**Restart owed.** Call, 90%: the send reads the registry's own life of the name, not a field on the `exited` fact.
2136 already keeps `restarting` (`internal/registry.ts`, `Life`), the `exited` fact is 2144's and not built, and the
ticket lets the plan pick. 2144 writes what the registry already knows when it puts the table on the ledger.

**The gap before the policy answers (doubt 2).** Read in `internal/supervise.ts`: a life that dies calls
`hooks.restarting(pid)` first, then `step(cause)` from `Schedule.toStepWithMetadata`, which decides and sleeps in one
call (Effect 4.1.3, `Schedule.ts`, `toStepWithMetadata`: "calls the schedule step ... sleeps for the returned duration").
When the policy has run out, the Supervisor's `Stop` record is written, then the stream fails, and only then does
`settle` mark the name `ended`. A send anywhere in that stretch, a Supervisor write on the ledger among it, is kept and
never read. The fix: the death marks the name `down`; the policy is asked with `Schedule.toStep` (decide only); a yes
marks the name `restarting` and then sleeps; a no marks it `ended` before the `Stop` record. A send to a `down` name
waits for the answer. The `Restart` record is still written after the wait, as 2135 and 2136 left it.

**Who sends.** The registry keeps each send's first answer by the caller's name (or the app) and the id, the same
`Answers` table 2136 keeps for starts, and forgets a caller's answers when its name starts again.

## What changes, in one paragraph

`Process` gains `send`. The plain service's `send(name, message, { id, caller? })` hands one message to the live process
under the name, or keeps it while a restart is owed; every other name fails `NoProcess { process }`. A repeat with the
same caller and id gets the first answer and sends nothing. `Process.send(name, message)` is the in-step form, a tool
named `program.send` whose key is the id and whose caller is the step's process. In memory a message goes into the
name's mailbox, wrapped as a delivery with no id, so the receiver mints its own delivery id on arrival and cannot be
handed a forged one. The name's life gains `down`, between a death and the policy's answer, and a name stays `starting`
until its first ready life. Each send is one `program.send` span. Nothing in the core checks who may send.

## How others do it

- **Erlang/OTP** (decision 0065 takes its words). `Name ! Msg` and `erlang:send/2` to a registered name nobody holds
  raise `badarg`; to a pid that died, the message is dropped with no error. Messages from one process to another arrive
  in the order sent; there is no order across senders. A supervisor's restart registers the name again on the new pid,
  and a send in between fails. `gen_server` registers the name before `init/1` runs. (From
  https://www.erlang.org/doc/system/ref_man_processes.html, "Message sending", and
  https://www.erlang.org/doc/apps/erts/erlang.html, `send/2`; read from memory, not re-read for this plan.) This plan
  takes the failing send to a free name and the per-sender order. It differs where 1900 ruled: a message is kept while a
  restart is owed.
- **Akka** keeps an actor's mailbox across a supervisor's restart; only the message that failed is not handed again,
  and a message to a stopped actor goes to dead letters (Akka docs, "Supervision and Monitoring", from memory). 1900's
  "kept while a restart is owed" is this rule; here the failed message is run again, from the journal, as the glossary's
  **Restart** says.
- **Temporal.** A workflow's `signalExternalWorkflow` is a command kept in the workflow's history, so a replay does not
  signal twice; the server dedupes a signal by its request id. That is this plan's tool key plus the registry's id table.
- **Effect 4.1.3** (installed). `Queue.offer` answers `false` once the queue is done (`Queue.ts`, `offer` docs), which
  is how a send tells a child that `terminateChild` already ended. `Schedule.toStep` returns the decision with its delay
  and does not sleep (`Schedule.ts` line 358). Effect's cluster dedupes persisted messages by a primary key, the same idea.
- **Elm.** No process names; a parent steps its children by hand, and `init` may return commands. Nothing to follow for
  a send by name.
- **Our base.** Decision 0020: programs meet only by saved mail to a named inbox. Decision 0009: an inbox is a ledger
  stream with many writers, deduped by id. This plan is the memory half; 2143 is the saved half.

## Searched first

- `rg -il "Process\.send|NoProcess|no_process|noproc"`, `"restart owed|restart is owed"`, `"mailbox|inbox"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/program`. Read: decisions 0009,
  0020, 0065; the Program glossary (**Tool**, **Restart owed**, **Delivery id**, **Key**, **Input**).
- 2136's issue calls (journal key `<name>#<random id>` per start, saved answers forgotten when a name starts again, a new
  parent under a reused name owns the old children) and its plan's hand-off to 2137; 2133's U10; 1900's answers.
- `unreachable-ledger.json`: `registryOf` is listed as read only by the laws until this send.

## The shape

### Public: `kalfa/program/src/Process.ts` and `internal/schemas.ts`

```ts
// Sketch. Every union's tag is `_tag`.

/** A send to a name with no live process and no restart owed. */
export class NoProcess extends Schema.TaggedError<NoProcess, { readonly brand: unique symbol }>()("NoProcess", {
  process: Name,
}) {}

export class Process extends Context.Service<Process, {
  // ...startChild, terminateChild, whereis, unchanged
  /** Hands one message to the process under `name`, or keeps it while a restart is owed; a repeat of the id sends nothing. */
  readonly send: (name: Name, message: unknown, options: CallOptions) => Effect.Effect<void, NoProcess>;
}>()("@kalfa/program/Process") {
  static readonly NoProcess = schemas.NoProcess;

  /** Inside a step: a tool, so a step run again sends nothing twice. Used outside a step, it dies as a tool does. */
  static readonly send = (name: Name, message: unknown): Effect.Effect<void, NoProcess, Process> => ...;
}

// The tool: name `program.send`, parameters `{ name: Name }` (doubt 5), success Void, error NoProcess.
// `execute` closes over the message and calls the service with `{ id: key, caller: <the step's Self> }` and InTool set.
```

`message` is `unknown`, as the ticket says it is not checked against the target's inputs at the call. A typed send
(`send<P>(name, message: InputOf<P>)`) is not possible: the sender holds a name, not the target's program.

### Inside the package

```ts
// internal/registry.ts (sketch): the life of a name gains one case.
type Life =
  | { readonly _tag: "starting" } // until the first ready life, whatever dies before it
  | { readonly _tag: "live"; readonly pid: Pid }
  | { readonly _tag: "down"; readonly last: Pid; readonly answered: Deferred.Deferred<void> } // died; the policy has not answered
  | { readonly _tag: "restarting"; readonly last: Pid } // restart owed
  | { readonly _tag: "ended" };
// One helper changes `entry.life`, and it completes a `down` life's `answered` whenever the life leaves `down`
// (a yes, a no, a kill, the layer closing), so no send waits forever.

// internal/self.ts: the hooks a supervised run calls.
interface Hooks {
  // ...name, journal, link, ready
  readonly down: (pid: Pid) => Effect.Effect<void>; // was `restarting`: a life died on a defect
  readonly decided: (pid: Pid, owed: boolean) => Effect.Effect<void>; // the policy answered: restarting, or ended
}
// Before the first ready life, both leave the name `starting`.

// The send, under the table's lock, after the id check (first answer by caller and id, as starts):
//   live | restarting -> Queue.offer(mailbox, deliver(message, {})); `false` (the mailbox was ended) -> NoProcess
//   down              -> leave the lock, await `answered`, try again (the id's answer is not kept until then)
//   starting | ended | no entry -> NoProcess
// A start of a name forgets `sends` answers by that caller name, as it forgets `starts` and `ends`.
```

- **`internal/supervise.ts`.** `Schedule.toStepWithMetadata` becomes `Schedule.toStep` with `Clock.currentTimeMillis`,
  then `hooks.decided(pid, true)`, then `Effect.sleep(duration)`, then the `Restart` record and the next life, as now.
  Done or a failure of the policy calls `hooks.decided(pid, false)` before the `Stop` record. The death calls
  `hooks.down(pid)` where it calls `hooks.restarting(pid)` today. Only `meta.duration` is read today, so nothing else
  is lost.
- **The registry's `mailbox` accessor goes.** Its only reader is the laws' stand-in `send` in
  `Process.test-support.ts`, which becomes the real plain service. `registryOf` keeps its other law readers (`peekPid`,
  `counting`), so it stays in `unreachable-ledger.json` as only-called-from-tests, with its reason rewritten: the laws'
  way to peek at the table (80%). The send reaches the registry through the service `layerMemory` builds, which needs
  no lookup.
- **One span per call (85%),** as 2136's `traced`: `program.send`, attributes `kalfa.program.process` (the target) and
  `kalfa.program.caller` when a process called. The in-step tool's span is the call's span.
- **The id table grows for the app's life (80%).** One entry per send, as 2136's starts. It is memory, lost when the app
  stops, and 2143's ledger dedupes by entry id instead. Named under "What this cannot tell us".

## One value traced

1. The app starts `boss` (pid `B1`) and `tracker:1` is started by `boss`'s step (pid `T1`), both `live`, on
   `Process.layerMemory()`.
2. A message `spawn { n: 1 }` reaches `boss`, delivery id `d1`. Its step calls
   `Process.send("tracker:1", ping { n: 1 })`. Use 2 of the step, key `tool-2:d1`. No saved answer.
3. `execute` calls `process.send("tracker:1", ping, { id: "tool-2:d1", caller: { name: "boss", pid: B1 } })`. Under the
   lock: no first answer under `("boss", "tool-2:d1")`; `tracker:1` is `live T1`; `Queue.offer` takes
   `deliver(ping, {})` and answers `true`. The answer `void` is kept under `("boss", "tool-2:d1")`. One `program.send`
   span.
4. The step dies before the tool keeps its answer on `boss`'s journal. `boss` is supervised: the death calls
   `down(B1)`; the policy answers yes, `decided(B1, true)`, `restarting B1`; after the wait, life `B2` runs the step again.
5. Use 2 has no saved answer, so `execute` runs again with the same key `tool-2:d1`. The registry finds the first answer
   under `("boss", "tool-2:d1")` and offers nothing. `tracker:1`'s mailbox holds one `ping`.
6. `tracker:1` takes it: `arrive` sees a delivery with no id and mints `e7`; the message is saved with the tracker's
   inputs schema, and its step reads `Program.Step` id `e7`.
7. Later `tracker:1`'s step dies; its name goes `down T1`. `boss` sends `ping { n: 2 }`: the send waits on `answered`.
   The policy answers yes: `restarting T1`, the send retries, offers, and answers. Life `T2` runs the step that died,
   then reads `ping { n: 2 }`.
8. `boss` terminates `tracker:1`: its mailbox ends, then the name is `ended`. A send now fails
   `NoProcess { process: "tracker:1" }`, and a new `tracker:1` started later reads nothing of the old mailbox.

## Generators

- **(a) send runs:** 1 to 25 sends from 3 senders (the app, and two processes `p:1`, `p:2` named as callers) to 2 live
  targets, each with an id from a pool of 4 per sender so repeats and equal ids across senders both happen, run in order
  against a model: per target, the list of `(sender, id)` it should read, each once, a repeat adding nothing.
- **(b) target fates:** the name never started; `starting` (an init that waits on a latch); `starting` with a supervised
  init that died once; `live`; `terminating` (`terminateChild` ran, its step still blocks); ended by `terminateChild`
  (`shutdown`); ended past its shutdown time (`killed`); a defect with no policy; a policy that ran out; `down` with the
  policy then saying yes; `down` with the policy then saying no; `restarting` during the wait. Each is a `Process.Name`,
  so it passes the type and reaches the life check.
- **(c) cut points** around a step's send: before the use; after `execute` answered, before the tool kept it; after it
  was kept.
- **(d) name reuse:** a target ended with 0 to 3 messages still unread in its mailbox, then started again under the same
  name, then sent 1 to 3 new messages.
- **(e) misfit messages:** a value that fails the target's inputs schema when encoded: a wrong tag, a field of the wrong
  type, a value with no JSON form. Each is a value the sender's types accept (`unknown`), so it passes the call and
  reaches the target's save.

## Laws

| Law                                                                                                                                                                                                                                              | Kind              | Inputs                        | Plant (product code made wrong, and what turns red)                                                                                                                                                                                  | File                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| D1, a sent message arrives, in order, once: for every (a) run, each target reads exactly the model's list, each sender's messages in the order sent                                                                                              | test, 100 runs    | (a)                           | key the id table by id alone, so two senders' equal ids meet: red, a message is missing; drop the id check: red, a repeat arrives twice                                                                                              | kalfa/program/src/Send.test.ts                                          |
| D2, a step run again after a stop sends nothing twice: for every (c) cut, a supervised sender's step that dies there and runs again leaves the target with one message                                                                           | test, 50 runs     | (c)                           | forget the id table's answer: red at "after `execute`"; let the tool take a fresh key each run: red at the same cut                                                                                                                  | kalfa/program/src/Send.test.ts                                          |
| D3, a message is kept while a restart is owed: for the (b) fates `restarting` and `down` then yes, the send succeeds and the next life reads it after the step it ran again; for `down` then no, the send fails `NoProcess` and nothing is read  | test, `TestClock` | (b)                           | answer `NoProcess` for `restarting`: red; mark `restarting` before the policy answers, as today: red at `down` then no (the send succeeds, nothing reads it); offer to a `down` name without waiting: red at the same case           | kalfa/program/src/Send.test.ts                                          |
| D4, every other fate fails `NoProcess` and keeps nothing: for each (b) fate not in D3 and not `live`, the send fails `NoProcess { process }` with the name, and no later process under the name reads it                                         | test              | (b)                           | offer to an `ended` name's mailbox: red; accept a `starting` name: red; ignore `Queue.offer`'s `false`: red at `terminating`; let a supervised init's death move a never-ready name to `restarting`: red at `starting` after a death | kalfa/program/src/Send.test.ts                                          |
| D5, a new process under an ended name reads none of the old one's messages: for every (d) case, the new process reads exactly its own messages                                                                                                   | test, 50 runs     | (d)                           | give a new start the old entry's mailbox: red                                                                                                                                                                                        | kalfa/program/src/Send.test.ts                                          |
| D6, start order matters: a step that sends to a name not started yet fails `NoProcess`, and a step after the start sends; a send in an init dies with `tool program.send was used outside a step` and the start answers `not_started { defect }` | test              | none: two fixed programs      | create an entry on a send to a free name: red; give init a step's tool uses: red at the init case                                                                                                                                    | kalfa/program/src/Send.test.ts                                          |
| D7, the message is not checked at the call: for every (e) misfit, the send succeeds, and the target's life dies on the encode at its save; a supervised target restarts and reads the next message                                               | test              | (e)                           | decode the message against the target's inputs in `send`: red, the send fails                                                                                                                                                        | kalfa/program/src/Send.test.ts                                          |
| D8, a delivery cannot be forged: a message that is itself a `Program.deliver(...)` value with an id arrives as a message, and the target's step reads a new delivery id, not the forged one                                                      | test              | none: one value               | offer the message bare, unwrapped: red                                                                                                                                                                                               | kalfa/program/src/Send.test.ts                                          |
| D9, a guard pipes on: a stand-in guard on `Process.send` and on the plain `send` refuses with its own error, and nothing arrives; its error shows on the call's type                                                                             | test and type     | none: one guard               | send when the call is built, not run: red                                                                                                                                                                                            | kalfa/program/src/Send.test.ts, kalfa/program/src/Process.types.test.ts |
| D10, a sender's answers are forgotten when its name starts again: a new `p:1` that sends with an id the old `p:1` used delivers its message                                                                                                      | test              | (d)                           | do not forget `sends` on a start: red, the new message is swallowed as a repeat                                                                                                                                                      | kalfa/program/src/Send.test.ts                                          |
| T4, types: `Process.send` is `Effect<void, NoProcess, Process>`; the plain service's `send` needs an `id` and fails only `NoProcess`; `Process.NoProcess` is a schema                                                                            | type              | none: types                   | widen the error to `unknown`: red; make `id` optional: red                                                                                                                                                                           | kalfa/program/src/Process.types.test.ts                                 |
| S4, spans: each send, in a step or not, makes exactly one span named `program.send`, with the target's name, and the caller's when a process called                                                                                              | test              | (a)                           | span in both the tool and the service: red, two spans                                                                                                                                                                                | kalfa/program/src/Spans.test.ts                                         |
| P2 and P4, amended: `Process` carries `NoProcess` and `send`                                                                                                                                                                                     | test              | none: the package's own files | leave `send` off `Process`: red                                                                                                                                                                                                      | kalfa/program/src/Package.test.ts                                       |
| Every law of 2126 to 2136, unchanged in meaning: the laws' stand-in `send` is the real plain service with a fresh id, and 2135's restart records still come after the wait                                                                       | test              | as before                     | as before                                                                                                                                                                                                                            | kalfa/program/src/*.test.ts                                             |

D3, D4 and D7 drive the policy with Effect's `TestClock` and a latch, as 2135's laws do. No host-only law: everything
runs on the memory journal and the memory registry.

## Acceptance criteria and their laws

| Criterion                                                                                                                     | Laws                                     |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| A sent message arrives as a message of the named process, after every earlier message from the same sender                    | D1                                       |
| A step that runs again after a stop sends nothing twice                                                                       | D2, D10                                  |
| A message to a name whose process stopped on a defect, with a restart still owed, is kept, and the restarted process reads it | D3                                       |
| A send to a name that never started, ended on purpose or ran out of restarts fails `NoProcess`, and nothing is kept           | D4                                       |
| A new process under a name an ended process held reads none of the old one's messages                                         | D5                                       |
| Start order matters: a send made in `init` to a process not started yet fails `NoProcess`                                     | D6, with the init half changed (doubt 1) |
| The send can tell whether a restart is owed (field on `exited`, or read the Supervisor's records)                             | the registry's life (call above), D3     |
| Nothing in the core checks who may send: a stand-in guard pipes on `send`                                                     | D9                                       |
| The message is not checked against the target program's inputs at the call                                                    | D7                                       |
| The call's span is named `program.send`                                                                                       | S4                                       |

## What later tickets need from this

- **2138 (monitors, exit reasons):** `Life` has a `down` case now; the dead pid's exit reason `defect` belongs at the
  `down` hook, which fires at the death, before the policy is asked. A monitor's `noproc` is the same fact as `NoProcess`.
- **2139 (links):** a link's exit signal that ends a `restarting` name ends its mailbox, so later sends fail `NoProcess`.
- **2143 (the inbox on the ledger):** the inbox entry id must be built from the sender and the key, never the key alone
  (doubt 4; decision 0009 dedupes an inbox by entry id, and keys are unique per process only). The sender's journal key
  (`<name>#<random id>`, 2136) is unique per start, so it also covers a reused name. The receiver's delivery id is then
  that entry id, as the glossary's **Delivery id** says for a runner.
- **2144 (the registry across places):** "restart owed" is the life `restarting`; its facts need the `down` and
  `restarting` moves, or the send on the ledger reads the Supervisor's records as the ticket's other way.
- **Agents' `tell` (1904):** a send carries no metadata; who sent it is not on the message. If `tell` needs it, `send`
  gains a metadata option then.

## Files

| File                                                                    | Change    | Product lines expected | What                                                                                                                    |
| ----------------------------------------------------------------------- | --------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/registry.ts                                  | build     | 70                     | the `down` life and its helper, `starting` until first ready, `send` with its id table, forget on start, drop `mailbox` |
| kalfa/program/src/internal/supervise.ts                                 | build     | 20                     | `toStep` and an explicit sleep; `down` at death, `decided` after the policy answers                                     |
| kalfa/program/src/internal/self.ts                                      | build     | 8                      | `down` and `decided` in `Hooks`, in `rawHooks`                                                                          |
| kalfa/program/src/internal/schemas.ts                                   | build     | 6                      | `NoProcess`                                                                                                             |
| kalfa/program/src/Process.ts                                            | build     | 40                     | the service's `send`, `Process.NoProcess`, the in-step `Process.send` tool, its span                                    |
| kalfa/program/src/index.ts                                              | build     | 1                      | the `Process` doc names `send`                                                                                          |
| unreachable-ledger.json                                                 | build     | 1                      | `registryOf`'s reason: the laws' peek at the table                                                                      |
| kalfa/program/src/Send.test.ts                                          | laws, new | none                   | D1 to D10                                                                                                               |
| kalfa/program/src/Process.test-support.ts                               | laws      | none                   | the stand-in `send` becomes the plain service; send helpers and the (a), (b), (d), (e) generators                       |
| kalfa/program/src/Process.types.test.ts, Spans.test.ts, Package.test.ts | laws      | none                   | T4, D9's type, S4, P2 and P4                                                                                            |
| kalfa/program/README.md                                                 | docs      | none                   | "Sending a message" under "Processes"; the `restarting` line names `down`                                               |
| kalfa/program/GLOSSARY.md                                               | docs      | none                   | the words below                                                                                                         |
| .changeset/kalfa-program-send.md                                        | docs      | none                   | one line                                                                                                                |

About 146 product lines.

## Existing tools

2136's `Answers` table for the ids, its lock and `traced`; 2133's `Tool.make` for the in-step form; `Program.deliver`
(`Step.ts`) for the wrapper; Effect's `Queue.offer`, `Deferred`, `Schedule.toStep`, `Clock` and `TestClock`. Nothing new
from npm.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Send**: Handing one message to the process started under a process name. It arrives after every earlier message
  from the same sender. A name with no live process keeps it only while a restart is owed; any other fails with no
  process. _Avoid_: Tell (Agents' word, built on this), post, cast, mail.
- **No process** (`NoProcess`): What a send fails with when its name has no live process and no restart is owed: the
  name never started, has not started yet, ended, or ran out of restarts. _Avoid_: Not found, dead letter, `noproc` (a
  monitor's exit reason).
- **Restart owed**, amended: add "A message sent to its name is kept, and the restarted process reads it."

## Settings

None. No number is fixed here: the wait is the restart policy's, and the shutdown time is the child spec's.

## What fact is lost if not recorded now

Nothing: memory keeps nothing past the app. The one shape set now is the receiver's delivery id, which 2143 replaces with
the inbox entry id.

## Size

About 146 product lines, under 2135's 320. The slices, each landing whole on the branch as one commit:

1. **The life of a name, exact.** `down`, `decided`, `toStep` and the explicit sleep, `starting` until first ready
   (registry, supervise, self). Every 2135 and 2136 law stays green.
2. **The send.** `NoProcess`, the registry's `send` and id table, the service and in-step forms, the span, the exports,
   the laws' stand-in replaced, the ledger reason (D1 to D10, T4, S4, P2, P4).
3. **Docs.** README, glossary, changeset.

Sibling lanes 2138, 2139, 2141 and 2144 also change `internal/registry.ts` and `internal/supervise.ts`. Slice 1 is the
likely merge conflict; whichever lands second rebases onto the other's `Life`.

## What this cannot tell us

- Nothing was run or type-checked. Effect's `Queue.offer`, `Schedule.toStep` and `toStepWithMetadata` were read in the
  installed 4.1.3 source; OTP, Akka and Temporal are from memory.
- How long a policy's answer can take. A `Schedule` with an effectful step makes a send to a `down` name wait that long.
- Memory growth: the id table keeps one entry per send for the app's life. A dashboard that sends every 5 minutes adds
  about 290 a day; no number was measured.
- A message kept while a restart is owed is lost if the name is then killed in its wait, or a later life runs out of
  restarts. The send had already answered yes; OTP drops a dead process's mail the same way.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. The five doubts at the
top are lane calls for the lead's build brief.

1. Send in init dies; ticket's init line gives? Lean yes, 75%.
2. `down` life, send waits for the policy? Lean yes, 70%.
3. `starting` (never ready) fails `NoProcess`? Lean yes, 75%.
4. Receiver mints its own delivery id; 2143 builds entry id from sender and key? Lean yes, 75%.
5. Tool keeps the target's name, not the message? Lean yes, 80%.

## Findings

1. **The registry today keeps a send made after the policy has run out.** `internal/supervise.ts` calls
   `hooks.restarting(pid)` before `step(cause)` asks the policy, and on done writes the `Stop` record before the stream
   fails and `settle` marks the name `ended`. So between a death and `settle`, `whereis` and `startChild` treat a name
   whose restarts ran out as owed a restart. Only a send can lose data from it, so this plan fixes it (doubt 2); 2136's
   `already_present` answer in that gap is wrong too. Proof: `internal/supervise.ts` (`life`, `restartAfter`) and
   `internal/registry.ts` (`hooks.restarting`, `settle`).
2. **The code's word "mailbox" is on the glossary's _Avoid_ list.** **Input** says _Avoid_: "Event stream, mailbox",
   but `internal/registry.ts` names each child's queue `mailbox` (`Entry.mailbox`, `Registry.mailbox`). It is internal,
   but a reader of the code meets a word the glossary rules out. Proof: `kalfa/program/GLOSSARY.md` (**Input**),
   `kalfa/program/src/internal/registry.ts`.
3. **The glossary's Key line says it is "a Ledger entry id as it is", which invites 2143 to use it as the inbox entry
   id.** Keys are unique within one process only (2133's doubt 2; glossary **Delivery id**: "not across processes"), and
   an inbox has many writers (decision 0009). Proof: `kalfa/program/GLOSSARY.md` (**Key**, **Delivery id**),
   `.kalfa/decisions/0009-ledger-is-the-storage.md`.
