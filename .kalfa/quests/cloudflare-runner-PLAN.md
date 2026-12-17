# Plan: the Cloudflare runner, a Durable Object that sleeps between wakes (ticket 2146)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2146. A kalfa library package: `kalfa/program` gains the entry
point `@kalfa/program/cloudflare`. Not `next/`, nothing in `fabrikalfa/`. Read against the branch
`umut/t2142-takeover` at `30d82da81` (2142, https://github.com/kamp-us/tea-fabrika/pull/3330, open) and `origin/main`
at `6906087a6`, which holds 2143's inbox (https://github.com/kamp-us/tea-fabrika/pull/3335). The branch does not hold
2143 yet: the build merges `origin/main` first (see "What the build waits for"). Installed: `effect` 4.2.0,
`@demlik/tea` 0.31.0 (patched), `@cloudflare/workers-types` 5.20261027.1, `alchemy` 2.0.0-beta.85.

## Doubts first

The owner is away and said to make the calls. Each call under 80% is here, with its lean.

1. **The alarm is the earliest of the timers and a recheck, not the timers alone (70%).** The ticket says the one
   alarm is set to the earliest timer. But the Ledger deletes a parked wait's row before it sends the wake
   (`kalfa/ledger/src/cloudflare/internal/parking.ts`, `sweep` then `one`), and the Waker's own doc says "a lost wake
   is caught by the reader's recheck" (`kalfa/ledger/src/cloudflare/Waker.ts`). A runner with no recheck would leave an
   entry whose wake was lost until the next wake of any cause, which may be never for a quiet runner. So the runner
   sets its alarm to the earliest of: its earliest timer, now plus `recheck` (5 minutes when left out), and now when a
   wake left work undone. Cost: a quiet runner that hosts processes wakes about 290 times a day, and each wake sends one
   `wait` per hosted process to the Ledger object. With a timer earlier than the recheck, the alarm is exactly that
   timer, which is what the ticket's law checks. The other way: no recheck, and the ticket's words to the letter.
2. **Inside a step on the runner, `Process` gives `send` and `whereis` only (70%).** The ticket names `Process.send`'s
   check and append. `send` and `whereis` read and write only the Ledger, so they work in a process that sleeps.
   `startChild`, `terminateChild`, `link`, `unlink`, `exit`, `monitor` and `demonitor` keep tables in memory in today's
   registry (`kalfa/program/src/internal/registry.ts`), which a sleeping object loses. On the runner each of them dies
   with a defect that names the call and says it does not run on the Cloudflare runner yet. Cost: a program that links
   or monitors type-checks on the runner and fails at run time. The other way: split `Process` into two services so the
   types refuse it; that changes the root's public `Process` for every app and is its own ticket.
3. **No stop call in this ticket (65%).** A hosted process ends on a defect or a takeover. There is no
   `terminateChild` on the runner, so a process the app is done with stays hosted. Ending a process well needs the
   shutdown time and trapped exits, which need a timer of the runner's own and a step for `Process.Exit`. That is a
   follow-up ticket (listed under "Follow-ups"). The other way: a `stop` that writes `exited` with `shutdown` at once and
   skips a trapping program's exit message, which breaks OTP's rule that a trapped `shutdown` is a message.
4. **Supervised programs do not run on the runner yet (75%).** A restart waits for its policy's `Schedule`, which is
   an in-memory sleep today (`kalfa/program/src/internal/supervise.ts`). On the runner it would be a second kind of
   alarm entry. `RunnerObject` takes `Program.Program` only, so a supervised program is a type error, and one that gets
   past the types dies when the class is built. Follow-up ticket.
5. **A Ledger failure keeps the process and tries again; only `BadRow` is a defect (78%).** On the runner nobody
   restarts a process, so treating `ProgramUnavailable` as a defect, as a plain run does, would end a process for good
   on one `Unreachable`. The runner keeps the process, reports the failure to the app's `ErrorReporter`, and sets its
   alarm to now plus `retry` (10 seconds when left out). `ProgramUnavailable` whose reason is `BadRow` never heals
   (2143's reader treats it the same way, `kalfa/program/src/internal/ledgerInbox.ts`), so that one ends the process as
   a defect.

## The answer in five lines

- `@kalfa/program/cloudflare` exports `RunnerObject(options)`, a class factory like `LedgerObject`: the app writes
  `export class Runner extends RunnerObject({ programs, ledger, services }) {}` and binds it as a SQLite Durable
  Object. Each object is one place, named by its object name. It has three doors: `start`, `woken` (the Ledger's
  wake) and `alarm`.
- Each door runs one **wake** under one lock: it loads what each hosted process needs from the journal on the Ledger,
  runs what is due, writes what the next wake needs, sets the one alarm, and ends. Nothing a later wake reads is kept
  in memory: no state, no timer, no cursor, no fiber, no `setTimeout`.
- The object's own storage holds one row per hosted process: its name, program, args, pid, journal key, its open's
  id, and two hints (inbox cursor and earliest timer). The journal stays the truth: the inbox cursor is folded into the
  journal's Model with each message, so a cut wake never runs a confirmed step again and never skips an entry.
- Every wake asks the Ledger once per hosted process, `ParkedWaits.wait(place, inbox/<name>, cursor)`. `Ready` means
  work to do; `Parked` means none and the object will be woken. That one call finds entries no wake was sent for and
  parks for the next one.
- The journal's save and takeover check, `Process.send`'s read and append, and the `started` fact go through the
  Ledger's stub as read, decide here, append once with an expected revision, as decision 0090 says. The Ledger's class
  runs none of the runner's code.

## Look first: what was read

- `AGENTS.md`; the ticket and its two comments (decision 0110 overturns the Alchemy criterion; widen `labelled`); the
  parent https://github.com/kamp-us/tea-fabrika/issues/1765 and its comments, with the owner's answers from
  https://github.com/kamp-us/tea-fabrika/issues/1900 and https://github.com/kamp-us/tea-fabrika/issues/1876; the
  design reference `.agents/skills/plan/references/design.md` (per AGENTS.md).
- Decisions 0018, 0048, 0065, 0076, 0090, 0110. Pattern `.kalfa/patterns/durable-objects-sleep.md`. Glossaries
  `kalfa/program/GLOSSARY.md` and `kalfa/ledger/GLOSSARY.md` (Stub, Parked wait, Reader, Wake, Waker, Recheck).
- https://github.com/kamp-us/tea-fabrika/issues/3334 and its comments: kalfa is a library, the app passes its
  admission policy, an app may run several ledgers, and the general "who may append" hook folds 2143's
  `LiveNameAdmission` and 3225's view admission. https://github.com/kamp-us/tea-fabrika/issues/3225 (merged in
  https://github.com/kamp-us/tea-fabrika/pull/3333) and https://github.com/kamp-us/tea-fabrika/issues/3226 (waits on
  this ticket; its outputs are out of scope here).
- Ledger on Cloudflare, merged: `kalfa/ledger/src/cloudflare/` `LedgerObject.ts`, `Stub.ts`, `Waker.ts`, `Parked.ts`,
  `Reader.ts`, `internal/object.ts`, `internal/parking.ts`, `internal/storage.ts`, `Laws.integration.test.ts`,
  `deploy.test-support.ts`, `workers.test-support.ts`, `vitest.config.ts`. Open:
  https://github.com/kamp-us/tea-fabrika/pull/3303 (2091) adds sockets to `LedgerObject` and reserves connection
  readers' names; `LedgerObject(settings, { admissions, waker })`, `stub`, `Reader` and `Waker` keep their shapes
  there, so this plan holds either way.
- Program, on the branch: `internal/process.ts` (`runProcess`, `runLife`, `labelled`), `internal/machine.ts`,
  `internal/journal.ts`, `internal/owned.ts` (2142's open count), `internal/timers.ts`, `internal/inbox.ts`,
  `internal/parts.ts`, `internal/schemas.ts`, `JournalLedger.ts`, `Journal.ts`, `Program.ts`, `ProgramTest.ts`,
  `laws/journal.ts`, `JournalLedger.test-support.ts` (`standIn`). On main: `InboxLedger.ts`, `ProcessLedger.ts`,
  `internal/ledgerInbox.ts` (`sendOn`, `readerOn`), `internal/ledgerFacts.ts`, `internal/facts.ts` (`fateOf`),
  `ViewAdmission.ts`, `Package.test.ts`. Docs layout from https://github.com/kamp-us/tea-fabrika/pull/3338:
  `kalfa/program/docs/{tutorials,how-to,reference,explanation}`; `docs/how-to/index.md` already reserves "On
  Cloudflare" for this ticket.
- Platform types in the installed `@cloudflare/workers-types`: `DurableObjectStorage` has `kv: SyncKvStorage`
  (`get`, `put`, `delete`, `list`), `setAlarm`, `getAlarm`, `deleteAlarm`; `DurableObjectState` has `id`, `abort`.
  Effect 4.2.0: `Semaphore.make`, `Clock` with `sleep(duration)`.
- `@demlik/tea` 0.31.0's `dist/do/index.d.ts`: tea ships a Durable Object host (`stepHost`) whose rule is "the
  durable checkpoint is the loop's continuation; the heap is disposable", with the alarm a host concern, not a
  machine Sub. Not used here: tea never shows in Program, and that host is shaped for one HTTP pull carrier.
- `next/packages/libfabrika/src/cloudflare/ProcessObject.ts` and `runtime.ts`: `next/`'s Process object, one object
  per process, saving its wake before it sets the platform alarm.

## How others do it

- **Elm**: a program never runs a timer; it says what it wants from its Model (`subscriptions model`), and the runtime
  holds the one real timer and turns it into a message. The runner is that runtime for a sleeping object: it reads the
  timers from each Model and holds the one platform alarm, and a timeout arrives as a message.
- **Erlang/OTP, `erlang:hibernate/3`** (https://www.erlang.org/doc/apps/erts/erlang.html#hibernate/3): a process
  drops its stack and heap and is resumed by its next message, with the same pid. The runner's wake is that: the same
  pid across wakes, nothing kept but what is saved. OTP timers (`erlang:start_timer`) live in the runtime, which a
  sleeping object does not have, so here the timers live in the journal (decision 0065) and the runtime's part is
  one platform alarm.
- **Orleans, timers vs reminders** (https://learn.microsoft.com/dotnet/orleans/grains/timers-and-reminders): a timer
  lives in the activation's memory and dies with it; a reminder is durable and reactivates the grain. Program's timer
  is a reminder in Orleans' words, and the runner is the activation that is made fresh each time.
- **Akka, passivation and remember-entities**
  (https://doc.akka.io/libraries/akka-core/current/typed/cluster-sharding.html#passivation), and **Akka Projections,
  exactly-once** (https://doc.akka.io/libraries/akka-projection/current/jdbc.html): an entity is stopped when idle and
  rebuilt from its journal on its next message; a projection keeps its offset in the same transaction as its effect,
  so a crash never handles an event twice. The runner keeps the inbox cursor inside the journal record of the message
  it takes, for the same reason.
- **Temporal** (https://docs.temporal.io/workflow-execution/timers-delays): a workflow's timer is durable in the
  server, and a worker holds no state a workflow needs between tasks.
- **Cloudflare's own makers**: one alarm per object, delivered at least once, retried on a throw
  (https://developers.cloudflare.com/durable-objects/api/alarms/); an object's memory is gone after it is evicted
  (https://developers.cloudflare.com/durable-objects/concepts/durable-object-lifecycle/); the Agents SDK keeps every
  scheduled task in the object's SQL and sets the one alarm to the earliest
  (https://developers.cloudflare.com/agents/api-reference/schedule-tasks/). The runner does the same with the earliest
  of its processes' timers.
- **Effect**: the wake is one `Effect` run to its end in a scope that closes; a lock is `Semaphore.make(1)`; the
  journal, the stub and the clock are services (`Clock`, so `TestClock` drives the laws).

## The shape

All of this is a sketch, not type-checked.

### The entry point

```ts
// @kalfa/program/cloudflare
import type { Layer, Schema } from "effect";

/** The runner's settings, each duration text, read when the class is built. */
export const Settings = Schema.Struct({
  recheck: Schema.DurationFromString, // the longest a runner sleeps with no wake: "5 minutes"
  retry: Schema.DurationFromString, // after a Ledger failure, and the guard alarm each wake sets first: "10 seconds"
  batch: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), // inbox entries one process takes in one wake: 100
  answer: Schema.DurationFromString, // how long Process.send waits on a down name: "10 seconds"
  conflicts: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), // the journal's bound: 5
});
export const defaults: typeof Settings.Encoded;

/** Why a wake ran: a start, a wake from the Ledger, or the platform's alarm. */
export type Cause = "start" | "ledger" | "alarm";

/** What the runner reaches of one Ledger object: the platform's namespace of the app's LedgerObject class, and its name. */
export interface LedgerOf {
  readonly namespace: Parameters<typeof stub>[0]; // from @kalfa/ledger/cloudflare
  readonly name: string;
}

/** The services the programs need beyond what the runner gives (Journal, Process, Step, states). */
type Needs<Programs> = Exclude<RequirementsOf<Programs[number]>, Process | Journal>;

export type RunnerOptions<Programs extends ReadonlyArray<Program.Program<any, any, any, any, any, any, any>>, Env> = {
  readonly programs: Programs;
  /** Which Ledger this place keeps its processes on: one runner, one Ledger; an app may run several. */
  readonly ledger: (env: Env, place: Place) => LedgerOf;
  readonly settings?: Partial<typeof Settings.Encoded>;
} & ([Needs<Programs>] extends [never]
  ? { readonly services?: (env: Env) => Layer.Layer<never> } // a tracer or an ErrorReporter, when the app wants one
  : { readonly services: (env: Env) => Layer.Layer<Needs<Programs>> });

/** What a runner object answers over the platform's call: data in, data out, as LedgerObject's Calls. */
export interface Calls {
  readonly start: (call: typeof StartCall.Encoded) => Promise<unknown>; // a StartAnswer, encoded
  readonly woken: (call: unknown) => Promise<void>; // the Ledger's Waker calls this
  readonly alarm: () => Promise<void>; // the platform calls this
}

export type RunnerClass<Env> = new (
  ctx: cf.DurableObjectState,
  env: Env,
) => cf.CloudflareWorkersModule.DurableObject<Env> & Calls;

export const RunnerObject: <const Programs extends ReadonlyArray<Program.Program<any, any, any, any, any, any, any>>, Env>(
  options: RunnerOptions<Programs, Env>,
) => RunnerClass<Env>;

/** A start, typed by the program: encodes the args with the program's schema, calls the object, decodes the answer. */
export const start: <P extends Program.Program<any, any, any, any, any, any, any>>(
  runner: { readonly start: (call: typeof StartCall.Encoded) => PromiseLike<unknown> },
  spec: { readonly name: Name; readonly program: P } & ArgsField<P>,
) => Effect.Effect<StartAnswer, Unreachable | BadRow>;
```

`StartCall` is `{ process: Name, program: string, args?: Json }`. `StartAnswer` is Program's own
(`internal/schemas.ts`). The class has these three public members and no other, as `LedgerObject`'s has its four.

The app's side, as the how-to shows it:

```ts
export class Ledger extends LedgerObject(settings, {
  // The app's own policy (3334): Program's liveness check and the view's input check, both kalfa's, picked by the app.
  admissions: {
    list: [InboxLedger.LiveNameAdmission, ...views.list],
    layer: Layer.merge(InboxLedger.admission, views.layer),
  },
  waker: (env) =>
    Waker.layer((reader, call) => Effect.promise(() => env.RUNNERS.getByName(reader).woken(call))),
}) {}

export class Runner extends RunnerObject({
  programs: [counter, tracker],
  ledger: (env) => ({ namespace: env.LEDGER, name: "workspace" }),
}) {}
```

The runner ships no admission and no rule of fabrika's: who may append where is the app's list on its Ledger object
(3334's owner direction). The how-to says which two kalfa admissions a runner's Ledger should list and why.

### What the object stores

One sync KV entry per hosted process, `hosted/<process name>`, in the object's own storage (`ctx.storage.kv`):

```ts
const Common = {
  process: Name,
  program: Schema.String,
  args: Schema.optionalKey(Schema.Json), // the args' JSON form, by the program's own schema; none for a program with none
  pid: Pid, // minted once at the start; the same in every wake
  journal: Schema.String, // the journal key, `<name>#<start id>`
  open: Schema.String, // this place's open id on that journal: every wake claims it again and appends nothing
};

const Row = Schema.Union([
  // The start is under way: the init may have run, no `started` fact is known to be kept.
  Schema.TaggedStruct("starting", Common),
  Schema.TaggedStruct("live", {
    ...Common,
    floor: Schema.Int, // the last inbox revision placed before this start's `started` fact: older mail is not this start's
    cursor: Schema.Int, // a hint: the inbox revision the last wake reached; the journal's Model is the truth
    earliest: Schema.NullOr(Schema.Finite), // a hint: the earliest timer the last wake saw, epoch millis
    busy: Schema.Boolean, // set before a wake opens the journal, cleared after: a cut wake is found by the next one
  }),
]);
```

**Build note: `busy` was dropped.** The build has no `busy` field. The row's `cursor` is written only after a whole
life, so the entry of a step a cut wake left is always past it, and the next wake's `wait` answers `Ready` for it with
no mark. With the mark in, deleting its check left every law green; the review found it dead state, and the build
removed it. The pseudocode, the trace and R2 below still say `busy`: read them without it.

A row that does not decode is a defect of the runner, never read as "no row" (pattern `durable-objects-sleep.md`:
bad bytes fail as `BadRow`, never an empty fallback).

### The journal changes: the cursor, and an open the runner names

- `internal/machine.ts`: `Input` gains `inbox: Schema.optionalKey(Schema.Int)`, the inbox revision the message came
  from. The `Model` gains `inbox: Schema.optionalKey(Schema.Int)`, folded in the `input` update as the larger of the
  two. A run that reads a plain stream never writes the key, and a log written before it reads as none, as `timers`
  does today. The message and its cursor are one record, so a wake cut after the record was kept still knows the entry
  was taken, and one cut before it takes the entry again.
- `internal/journal.ts`: `openOn(journal, stream, name, guard, id?)`. With an id, `claim` (`internal/owned.ts`)
  already answers an open the log holds "as it is", with no new entry. So a wake reopens with the row's `open` id and
  writes nothing; a newer open by anyone else makes the next save `TakenOver`, as 2142 built.
- `internal/ledger.ts`: `JournalLedger.layer`'s open body moves to `openLedgerJournal(ledger, key, id, conflicts)`, so
  the layer and the runner open the journal with one function.

### The life, split once

Today `runLife` boots and then drives a stream for ever, with one in-memory sleep for its next timer (`arm`). The
build splits it into `bootLife`, which boots the machine and gives a handle, and two drivers:

```ts
// internal/process.ts (sketch)
interface Life {
  /** What a step run again at boot shows, once: [] when none ran again. */
  readonly recovered: Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown>;
  /** One message as one step, with its delivery and, from an inbox, its revision. */
  readonly handle: (arrived: Arrived & { readonly inbox?: number }) => Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown>;
  /** Every timer due by the Clock, earliest first, each one step. */
  readonly fireDue: Effect.Effect<ReadonlyArray<Labelled>, unknown, unknown>;
  readonly earliest: () => Option.Option<number>;
  readonly cursor: () => number; // the Model's `inbox`, 0 when none
}

/** Boots a life on a place it opened. A failed init fails with stopStart's error; a save that failed at boot dies. */
const bootLife: (parts: Parts, options: GivenArgs, opened: Opened, lived: LifeOf) => Effect.Effect<Life, unknown, Scope.Scope | unknown>;

/** Today's driver, unchanged in behavior: boot, then the inbox stream, with the one in-memory sleep. */
export const runLife = (...) => Stream.unwrap(Effect.map(bootLife(...), (life) => /* today's first + taken + arm */));
```

The runner calls `bootLife` and the handle, never `arm`. Every law that runs today stays green: the split moves code
and changes no behavior of `runLife`.

`labelled` widens to every program:

```ts
export const labelled: <Name extends string, Args, In, Out, E, R, I>(
  program: Program<Name, Args, In, Out, E, R, I>,
  ...args: [Args] extends [never] ? [] : [args: Args]
) => <E2, R2>(input: Stream.Stream<In | Delivery<In>, E2, R2>) =>
  Stream.Stream<Labelled<Out>, E2 | InitError<I>, Exclude<R, State.Any | State.Write> | R2 | Journal>;
```

`Parts` keeps the args schema (`args: Schema.Top | undefined`), which `Program.make` already has in hand, so the runner
can save args at a start and decode them in each wake. `internal/parts.ts` says today "nothing saves them yet".

### One wake

```
wake(cause) = Effect.withSpan("program.cloudflare.wake", { cause, place }) under the object's one lock:
  1. setAlarm(now + retry)                            // the guard: a wake cut anywhere is found again
  2. for each row in kv.list("hosted/"), in name order:
       starting  -> finish the start (below), then go on as live
       live      -> serve(row)
  3. setAlarm(min(earliest of every row, now + recheck, now if any serve left work)) // one write
serve(row):
  loop:
    waited = ParkedWaits.wait(place, inbox/<name>, max(row.cursor, row.floor))   // one call: asks and parks
    due    = row.earliest !== null && row.earliest <= now
    if waited is Parked and not due and not row.busy: return                      // nothing to do; parked (`busy` dropped: see the build note)
    kv.put(row with busy)
    scoped:
      opened = openLedgerJournal(ledger, row.journal, row.open, conflicts)     // no new entry
      life   = bootLife(parts, args decoded, opened, { self: {name, pid}, ready: void })
      life.recovered; life.fireDue
      repeat up to `batch`: next entry of inbox/<name> after max(life.cursor(), row.floor) -> life.handle; life.fireDue
    kv.put(row with cursor = max(life.cursor(), floor), earliest = life.earliest(), busy = false)
    if batch used up: left work, return
  on the life's end: TakenOver -> kv.delete, no fact; a defect (or ProgramUnavailable of BadRow) -> `exited` fact
  { pid, defect class }, kv.delete; any other ProgramUnavailable -> report, keep the row, left work after `retry`
```

The three doors:

- `start(call)`: under the lock. A row for the name answers `already_started` (live) or `already_present`
  (starting). A live name on the Ledger, here or at another place, answers `already_started` with its pid
  (`fateOf` over `processes/<name>`). Else: put a `starting` row, open the journal, `bootLife` (the init runs); a failed
  init deletes the row and answers `not_started`. Then read the facts' head, decide, and append `started` (pid, name,
  program, place, journal key) with that expected revision; on a conflict, read again: a live name now answers
  `already_started` with the winner's pid, and the row is deleted; else try again, up to `conflicts`. Then compute
  `floor` from the `started` entry's position (as 2143's reader skips mail placed before it), put the `live` row,
  serve it once, set the alarm, and answer `started`. A `starting` row found by a later wake finishes the same way;
  the fact's id is its tag and pid, so a resend is kept once.
- `woken(call)`: hands the call to the object's `Reader` first, with no lock, so a `Process.send` waiting inside a
  running wake hears it; then runs a wake with cause `ledger`. It never rejects: anything that fails is reported.
- `alarm()`: runs a wake with cause `alarm`. A failure to set the alarm itself is the one thing it lets throw, so the
  platform delivers the alarm again (pattern `durable-objects-sleep.md`: catching it would lose the wake).

The object's constructor builds, once, for its life: the place (`ctx.id.name`, which must be a `Place`), the Reader,
the stub of the Ledger named by `options.ledger`, the runner's `Process` service (below), the app's services, the
settings, the programs by name, and the lock. A name that is no place, two programs of one name, a supervised program,
or settings that do not decode throw from the constructor, so the object refuses to start (as `LedgerObject` does).
None of these is state a wake reads back.

### `Process` inside a step on the runner

`send` is 2143's `sendOn(ledger, { recheck: retry, answer })`, over the stub; `whereis` folds the name's facts.
`startChild`, `terminateChild`, `link`, `unlink`, `exit`, `monitor`, `demonitor` die naming the call and saying it
does not run on the Cloudflare runner yet (doubt 2). The tool wrapping (`remember`, `Tool`) is the root's, unchanged:
a step run again gets its first `send`'s answer.

## One value traced: a press, a reset, and a second press

1. The app calls `start(env.RUNNERS.getByName("place-a"), { name: "counter:1", program: counter })`. Door `start`,
   wake span cause `start`. No row, `processes/counter:1` empty: put `starting` row (pid `p1`, journal
   `counter:1#s1`, open `o1`). Open `journal/counter:1#s1`: one entry, `opened:1` with id `o1`. Boot: no init. Read
   the facts' head, 0; append `started` with expected revision 0: placed at position 41. Floor: the inbox is empty, 0.
   Put `live` row (cursor 0, earliest null, busy false). Serve: `wait("place-a", "inbox/counter:1", 0)` answers
   `Parked`. Alarm: now plus 5 minutes. Answer `started { pid: p1 }`.
2. A page appends `{ _tag: "add", n: 2 }` to `inbox/counter:1`. `LiveNameAdmission` folds the facts: live, so it is
   kept at revision 1. The Ledger sweeps the parked row and calls the app's Waker, which calls the runner's `woken`.
3. Door `woken`: the Reader gets the call; wake cause `ledger`. Alarm now plus 10 seconds (guard). Row `counter:1`:
   `wait(..., 0)` answers `Ready`. Put busy. Reopen with `o1`: the log holds it, nothing appended. Boot: Model
   `{ states: {}, answers: {} }`. Read after 0: entry revision 1, position past 41. `handle`: the journal gets the
   `input` record with `inbox: 1`, the step runs, `total` is 2, `step_ok` is kept. Read after 1: none. Put row cursor
   1, earliest null, busy false. `wait(..., 1)`: `Parked`. Alarm: now plus 5 minutes. The span tree is
   `program.cloudflare.wake` over `program.run` over `program.step`.
4. The platform evicts the object. Nothing in memory was going to be read again.
5. A second press, `n: 3`, revision 2. The wake reaches a new instance. Its constructor builds the stub, Reader and
   lock. The wake reads the row (cursor 1), the journal (`total` 2, `inbox` 1), takes revision 2: `total` is 5.
6. Had the object been reset between the `input` record for revision 2 and its `step_ok`, the guard alarm fires 10
   seconds later. (Built without `busy`, see the build note: the cut step's entry is past the row's cursor, so `wait`
   answers `Ready`.) The row is busy, so the wake opens the journal although `wait(..., 1)` might say `Parked`; boot finds
   the step with no end and runs it once more (`kalfa.program.recovered` on its span); `inbox` is 2, so revision 2 is
   not taken again.

## Generators

- **(a) scripts**: a drawn list of moves over 1 to 3 hosted processes of 2 programs (a counter, and a program with
  args, a timer and a typed error): `append(i, message)`, `appendQuiet(i, message)` (no wake reaches the runner, see
  (l)), `wake(cause)`, `advance(ms)`, `alarm` (fires only when the clock has reached the set alarm), `reset` (drop the
  instance, build a new one over the same storage and Ledger). Seeds fixed, as the package's laws are.
- **(r) resets**: a reset after any move, from none to after every move.
- **(k) cut inside step k**: the step body blocks on a latch; the law interrupts the wake's fiber there and resets.
  Reaches the journal's unconfirmed-step path and the row's `busy` check (dropped: see the build note), past every
  earlier check.
- **(t) timers**: timers set by init and steps at drawn offsets from 0 to 3 recheck lengths, some canceled, across
  processes; clock moves that land before, at and after each.
- **(l) lost wakes**: appends whose Ledger wake is dropped (a Waker stand-in that drops by a drawn mask).
- **(f) Ledger failures**: `Unreachable` or `StorageFailed` at drawn call j of a wake, and `BadRow` at call j (the
  stand-in wraps the RemoteLedger as `JournalLedger.test-support.ts`'s `standIn` does).
- **(c) conflicts**: `standIn`'s `Conflicts` (count under and past the bound) and `Won` at drawn append k.
- **(o) takeover**: a second opener opens a hosted process's journal between drawn moves.
- **(d) defects**: a defect at drawn step k; a message the program cannot decode.
- **(s) start races**: two runner instances at two places start one name, with their facts appends interleaved at a
  drawn point; and a start of a name live at another place.
- **(e) args**: drawn JSON args for a program whose args schema transforms (`Schema.DateTimeUtcFromString` inside a
  struct), so the encoded and decoded forms differ.
- **(b) backlog**: 0 to 3 times `batch` entries waiting at one wake.
- **(m) old mail**: entries left on `inbox/<name>` by an earlier start of the name that ended.

## Laws

Unit laws run in Node with no workerd: the runner core takes its platform parts as services (KV, alarm, `RemoteLedger`
from `@kalfa/ledger/memory`, `ParkedWaits` and `Reader` stand-ins over it, `TestClock`). Each "reset" builds the
runner anew over the same KV and Ledger, sharing no memory. Integration laws need workerd and a port, so they are
`*.integration.test.ts` files that run only in CI (`gh workflow run scheduled.yaml --ref <branch>`), never on the
laptop; each is proved on the Node stand-ins first, and says why the stand-in is not enough.

| Id  | Kind        | Law                                                                                                                                                                                                                                                                                                                                                                                     | Generated                                                        | Plant (wrong product rule that turns it red)                                                                                     |
| --- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| LB1 | type        | `labelled(program, args)` compiles for a program with args; without args, or with args for a program with none, is a type error.                                                                                                                                                                                                                                                        | no: three fixed programs cover the three arms                    | revert `labelled` to `Program<Name, never, ...>`                                                                                 |
| LB2 | test        | Through `labelled`, the init and every step read the args the run was given.                                                                                                                                                                                                                                                                                                            | (e)                                                              | pass `undefined` for args in `labelled`                                                                                          |
| M1  | test        | A log written before the `inbox` key reads with no cursor; a plain-stream run never writes it; an inbox run's Model holds the largest revision taken.                                                                                                                                                                                                                                   | (a)                                                              | fold `inbox` as the last message's value from a `fired` too (a timeout clears it); write `inbox: 0` on plain runs                |
| JO1 | test        | `openLedgerJournal` with an id the log holds appends nothing and owns; with a new id it appends `opened:<n+1>`; a newer open of another id takes the first over at its next save.                                                                                                                                                                                                       | (o)                                                              | mint a fresh id on every open (the journal grows by one `opened` per wake, and the older wake is taken over)                     |
| R1  | test        | Model law: for any script with resets anywhere, after a final wake each process's states equal the plain fold of its inbox messages and its timeouts, each step body ran once per delivery id, and the journals equal those of a run with one instance throughout.                                                                                                                      | (a)(r)(l)(t)                                                     | keep the cursor in an instance field; read the inbox from the row's hint and not the Model                                       |
| R2  | test        | A wake cut inside step k: the next wake of any cause, an alarm with no new entry included, runs step k's body exactly once more and no earlier body; the guard alarm was set at most `retry` ahead before the journal was opened.                                                                                                                                                       | (k)(r)                                                           | drop the `busy` mark (the cut step waits for new mail; built without it, see the build note); set the guard alarm after the work |
| R3  | test        | The alarm after a wake is the minimum of every hosted process's earliest timer, now plus `recheck`, and now when work was left; with no hosted process there is no alarm.                                                                                                                                                                                                               | (t)(b)                                                           | take the last served row's timer, not the minimum; leave out `recheck`                                                           |
| R4  | test        | A timer that fell due while the object slept is handled once, late, its timeout carrying the time it was set for; a wake before that time fires nothing and leaves the alarm at it.                                                                                                                                                                                                     | (t)(r)                                                           | fire timers due within a slack of now; fire from the row's `earliest` hint (a cut step fires twice)                              |
| R5  | test        | No sleep and no fiber outlive a wake: under a counting `Clock`, a wake that leaves timers starts no `sleep`; after the wake's Effect ends, no fiber it forked is alive.                                                                                                                                                                                                                 | (t)                                                              | drive the wake with `runLife`'s `arm`                                                                                            |
| R5b | lint        | No product file under `src/cloudflare/` names `setTimeout`, `setInterval`, `Effect.sleep`, `FiberHandle`, `forkDetach`, `forkIn`, `forkScoped`, `runFork` or `Schedule`. A test reads the files.                                                                                                                                                                                        | no: it reads the source at head                                  | add `Effect.sleep(retry)` in `internal/runner.ts`                                                                                |
| R6  | test        | An entry whose wake was lost is handled at the next wake of any cause: an alarm, a start of another name, or a wake for another stream.                                                                                                                                                                                                                                                 | (l)(a)                                                           | serve only the process whose stream the wake named                                                                               |
| R7  | test        | A Ledger failure at any call: the wake ends without failing, the failed process's row keeps its cursor, other processes are served, the alarm is at most `retry` ahead, the failure reached the `ErrorReporter`, and a later wake ends with R1's fold. `BadRow` ends the process as a defect with one `exited` fact.                                                                    | (f)                                                              | treat every `ProgramUnavailable` as a defect (one `Unreachable` ends the process)                                                |
| R8  | test        | A conflict from the RemoteLedger is read again and decided again as it is in memory: under the bound every body ran once and states equal the fold; at the bound the save is kept nowhere and the next wake goes on (R7).                                                                                                                                                               | (c)                                                              | append again with no read after a conflict                                                                                       |
| R9  | test        | Takeover between wakes: the runner's next save is refused, the row is deleted, no `exited` fact is written, no step body runs here after the newer open, and later wakes leave that journal alone.                                                                                                                                                                                      | (o)                                                              | write `exited` on `TakenOver`; keep the row                                                                                      |
| R10 | test        | A defect at step k: one `exited` fact with the pid and the defect's class, the row deleted, a later send to the name fails `NoProcess` under `LiveNameAdmission`, other processes untouched.                                                                                                                                                                                            | (d)                                                              | keep the row (the process is served again and dies again)                                                                        |
| R11 | test        | A start answers `started` once the init ended well, with one `started` fact naming this place and the journal key; a live name here or elsewhere answers `already_started` with its pid; two places starting one name keep exactly one `started`, and the loser answers the winner's pid and keeps no row; a failed init answers `not_started` with the class, with no fact and no row. | (s)                                                              | append `started` with no expected revision (two facts); answer before the init                                                   |
| R12 | test        | A program with args reads the decoded args in its init and every step, in every wake after any resets.                                                                                                                                                                                                                                                                                  | (e)(r)                                                           | keep the args in instance memory; hand the step the encoded form                                                                 |
| R13 | test        | A backlog past `batch`: one wake takes `batch` entries per process, in order, and sets the alarm to now; all are taken after `ceil(n / batch)` wakes.                                                                                                                                                                                                                                   | (b)                                                              | leave the alarm at `recheck` when the batch ran out                                                                              |
| R14 | test        | Mail placed before this start's `started` fact is never handed to it.                                                                                                                                                                                                                                                                                                                   | (m)                                                              | floor 0                                                                                                                          |
| R15 | test        | Each wake is one `program.cloudflare.wake` span with `kalfa.program.cloudflare.cause`, `kalfa.program.place`, and the counts `kalfa.program.cloudflare.hosted` (rows read) and `kalfa.program.cloudflare.taken` (inbox entries handled); every `program.step` of the wake is under it; a wake with nothing to do is one span too.                                                       | (a)                                                              | fork the serve loop out of the span; drop the cause attribute; count rows served instead of rows read                            |
| R16 | test        | On the runner, `Process.send` to a live name appends one entry to its inbox and a resend of the same step appends nothing more; `whereis` answers from the facts; each other `Process` call dies naming itself.                                                                                                                                                                         | (a)                                                              | give the memory registry's `send`                                                                                                |
| R17 | type        | `RunnerObject` asks for `services` exactly when the programs need services beyond `Process`; a supervised program in `programs` is a type error; the class's public members are `start`, `woken` and `alarm`; `start`'s args field follows the program.                                                                                                                                 | no: fixed programs cover each arm                                | type `programs` as `Program.Any`                                                                                                 |
| R18 | test        | The constructor throws for an object name that is no place, two programs of one name, a supervised program that got past the types, and settings that do not decode, each naming it, before any storage is written.                                                                                                                                                                     | no: four fixed cases, one per check                              | check on the first wake instead                                                                                                  |
| R19 | test        | `woken` hands its call to the Reader before it waits on the lock: a step whose `send` waits on a down name inside a wake hears the facts' wake.                                                                                                                                                                                                                                         | (a)                                                              | take the lock first (the law times out)                                                                                          |
| P1  | test        | The manifest exports `./cloudflare` to `./src/cloudflare/index.ts`, with the platform's types and Alchemy as dev dependencies only, and `test:integration`; the entry's exports are exactly `RunnerObject`, `start`, `Settings`, `defaults` and its types.                                                                                                                              | no: the manifest at head                                         | export `internal/runner.ts` from the entry                                                                                       |
| P2  | test        | The entry imports only effect, this package's files, `@kalfa/ledger` and `@kalfa/ledger/cloudflare`, the platform's types, and `cloudflare:workers` from `internal/object.ts` alone; nothing imports Alchemy or another kalfa package.                                                                                                                                                  | no: the source at head                                           | import `@kalfa/transport` in `ProgramObject.ts`; import `cloudflare:workers` in `runner.ts`                                      |
| P3  | lint        | `pnpm lint:layers`: a new `kalfa-program-cloudflare` layer (`kalfa/program/src/cloudflare`) imports `kalfa-program`, `kalfa-program-ledger` and `kalfa-ledger` only.                                                                                                                                                                                                                    | no                                                               | import `kalfa-transport`                                                                                                         |
| C0  | integration | Probe in workerd: the runner class's storage `kv` round-trips a row, `setAlarm`/`getAlarm` agree, `ctx.abort` resets the object and the row survives.                                                                                                                                                                                                                                   | no: one platform probe; a stand-in cannot say what workerd gives | none: it proves the platform, not product code; run first so a red here names the platform                                       |
| C1  | integration | The laws of `@kalfa/program/test` (`suite`: J1 to J6, J10, J12, U1, U2, U16, T3, O1 to O4, O10) pass on `JournalLedger.layer()` over a Node-side `stub` whose every call crosses a real object call into a Ledger object in workerd (the ledger's C2 relay shape).                                                                                                                      | the suite's own, `runs: 3`                                       | send `append` with no `expectedRevision` over the stub; Node's stand-in shares the stub's code but not workerd's object call     |
| C2  | integration | A conflict from the stub is read again and retried as in memory: L7's `standIn` conflicts over the real stub, and a real conflict from a newer open through a second stub in another caller object ends the older copy with `TakenOver`, writing nothing.                                                                                                                               | (c)(o), `runs: 3`                                                | skip the read after a conflict                                                                                                   |
| C3  | integration | A counter in a `RunnerObject`: start, three appends through the Ledger (each wakes the runner through the real Waker), reset with `ctx.abort`, three more: the states equal the fold, and the journal holds one `opened` entry.                                                                                                                                                         | (a) small, `runs: 2`                                             | mint a fresh open id per wake                                                                                                    |
| C4  | integration | A timer 1.5 s out: `getAlarm` equals its time; reset; its timeout is handled once, late.                                                                                                                                                                                                                                                                                                | no: one timer, real time                                         | set the alarm from `recheck` only                                                                                                |
| C5  | integration | After start, appends and an alarm wake, the test worker's count of live `setTimeout`/`setInterval` handles (it wraps both at module load) is 0.                                                                                                                                                                                                                                         | no: one fixed run                                                | arm the in-memory sleeper                                                                                                        |
| C6  | integration | An append made while the test Ledger's Waker drops wakes is handled at the next alarm (test settings: `recheck` 2 s).                                                                                                                                                                                                                                                                   | no: one fixed run                                                | no recheck in the alarm                                                                                                          |
| C7  | integration | A runner whose `woken` throws (test subclass) never fails the append that woke it, and its entry is handled at the recheck.                                                                                                                                                                                                                                                             | no: one fixed run                                                | have the Waker await the reader without dropping its failure (Ledger side)                                                       |
| C8  | integration | A step's `Process.send` to a process in another runner object reaches its inbox and wakes that runner; a send to a name never started fails `NoProcess` through `LiveNameAdmission`.                                                                                                                                                                                                    | no: one fixed run                                                | append with no admission check (send to a gone name kept)                                                                        |

Integration plants that live on the Ledger side (C7) are there to show the law can go red; the product code they
touch is the Ledger's, already covered by its own C-laws.

## Files

| File                                                                                                             | What                                                                                                                                             | Product lines expected |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/program/src/internal/process.ts`                                                                          | `bootLife` split, `Life` handle, `labelled` widened                                                                                              | +90 / -50              |
| `kalfa/program/src/internal/machine.ts`                                                                          | `inbox` on `Input` and `Model`                                                                                                                   | +12                    |
| `kalfa/program/src/internal/parts.ts`, `Program.ts`                                                              | keep the args schema                                                                                                                             | +8                     |
| `kalfa/program/src/internal/journal.ts`, `internal/ledger.ts`, `JournalLedger.ts`                                | `openOn(..., id?)`, `openLedgerJournal`                                                                                                          | +25 / -10              |
| `kalfa/program/src/internal/ledgerInbox.ts`                                                                      | export the entry-to-delivery step `readerOn` uses, for the runner                                                                                | +10 / -5               |
| `kalfa/program/src/cloudflare/index.ts`                                                                          | the entry and its doc                                                                                                                            | 40                     |
| `kalfa/program/src/cloudflare/RunnerObject.ts`                                                                   | options, `Calls`, `Settings`, `RunnerObject`, `start`                                                                                            | 160                    |
| `kalfa/program/src/cloudflare/internal/object.ts`                                                                | the one file that imports `cloudflare:workers`: the class and its three methods                                                                  | 60                     |
| `kalfa/program/src/cloudflare/internal/runner.ts`                                                                | the wake, serve, start, the alarm's next time, the span                                                                                          | 280                    |
| `kalfa/program/src/cloudflare/internal/hosted.ts`                                                                | the row schema, the KV port and its reads                                                                                                        | 90                     |
| `kalfa/program/src/cloudflare/internal/process.ts`                                                               | the runner's `Process` service                                                                                                                   | 60                     |
| `kalfa/program/package.json`, `vitest.config.ts`                                                                 | export, dev dependencies, `test:integration`, the `cloudflare:workers` alias                                                                     | 15                     |
| `layer-rules.json`                                                                                               | the `kalfa-program-cloudflare` layer                                                                                                             | 6                      |
| `kalfa/program/src/cloudflare/*.test.ts`, `*.test-support.ts`                                                    | R and P laws, the KV, alarm, ParkedWaits and Reader stand-ins, `workers.test-support.ts`                                                         | tests only             |
| `kalfa/program/src/cloudflare/*.integration.test.ts`, `runner-worker.test-support.ts`, `deploy.test-support.ts`  | C laws and the test Worker (Ledger object with both admissions, Waker, runner subclass with `reset`/`alarmAt`/handle count, relay caller object) | tests only             |
| `kalfa/program/src/*.types.test.ts`, `Process*.test.ts`                                                          | LB1, LB2, M1, JO1                                                                                                                                | tests only             |
| `kalfa/program/docs/how-to/run-programs-on-cloudflare.md`                                                        | bind the two classes, the Waker, the admissions list, start, what does not run yet                                                               | docs                   |
| `kalfa/program/docs/reference/cloudflare.md`, `reference/index.md`, `reference/spans.md`, `reference/streams.md` | every export, the span, the stored row                                                                                                           | docs                   |
| `kalfa/program/docs/explanation/about-the-cloudflare-runner.md`, `explanation/index.md`, `how-to/index.md`       | why it sleeps, where the truth lives, the recheck                                                                                                | docs                   |
| `kalfa/program/GLOSSARY.md`, `README.md`                                                                         | the words below; the entry points table                                                                                                          | docs                   |
| `.changeset/program-cloudflare-runner.md`                                                                        | a Changesets note                                                                                                                                | 3                      |

About 960 product lines with the docs left out, most of them in the five new runner files.

## Size

Each slice lands whole and keeps every law green.

1. `labelled` widened and the args schema kept in `Parts` (LB1, LB2). About 30 lines, 1 agent hour.
2. The journal's cursor and the named open (M1, JO1). About 50 lines, 1.5 agent hours.
3. `bootLife` split out of `runLife`, every existing law unchanged and green. About 140 lines moved, 2 agent hours.
4. The runner core in Node with its stand-ins (R1 to R16, R19). About 430 lines, 4 agent hours.
5. The edge: class factory, `object.ts`, entry, package, alias, layer rule (R17, R18, P1 to P3). About 250 lines, 1.5
   agent hours.
6. The test Worker and C0 to C8, run once by `gh workflow run scheduled.yaml --ref <branch>`. About 600 test lines, 3
   agent hours plus CI waits.
7. Docs, glossary, README, changeset. 1.5 agent hours.

About 15 agent hours in all.

## What the build waits for

- **Read `node_modules/effect/AGENTS.md`** before writing the Effect code (design reference), and the ledger's
  `Laws.integration.test.ts` before the C-laws: the test Worker follows its shape.
- **Main's inbox first.** The branch holds 2142 but not 2143 (main's `6906087a6`). Merge `origin/main` into this
  branch before slice 3: `internal/process.ts`, `internal/registry.ts` and `internal/inbox.ts` (renamed `feed.ts` on
  main) changed on both sides. If 2142 (https://github.com/kamp-us/tea-fabrika/pull/3330) lands first, rebase on main
  instead.
- **2091** (https://github.com/kamp-us/tea-fabrika/pull/3303) may land in the middle. It keeps `LedgerObject`'s
  options and `stub`; a runner's reader name must not start with its reserved connection prefix, which a `Place`
  cannot hold if the prefix has a character outside `[A-Za-z0-9_.:-]`. The build checks that prefix once it lands.
- **`cloudflare:workers`' declaration.** `@kalfa/ledger` declares the module in an ambient file its `internal/object.ts`
  references. The runner imports `@kalfa/ledger/cloudflare`, so the declaration comes with it; do not copy the file
  (two `export =` declarations of one module do not compile together). If the compiler does not see it, the fix is a
  type-only reference from `@kalfa/ledger/cloudflare`'s index, in this pull request, with a P-law.

## Words

For `kalfa/program/GLOSSARY.md`:

- **Runner**: The Durable Object that hosts processes on Cloudflare, one place per object. It runs their steps in
  wakes and keeps nothing in memory between them. _Avoid_: Host, worker, actor, ProcessObject (`next/`'s), executor.
- **Wake** (the runner's): One time the runner runs: after a start, the Ledger's wake, or its alarm. It loads what is
  due from the journal and the inbox, runs it, sets the next alarm and ends. _Avoid_: Turn, tick, activation, run; the
  Ledger's **Wake** is the hint, one of a wake's causes.
- **Recheck** (the runner's): The longest the runner sleeps with no wake before it looks at every inbox again, so a lost
  wake is late and never lost. _Avoid_: Poll interval, heartbeat, timeout.

The stored row and its hints are internal and get no glossary word.

## Calls made here

- Hosted processes are listed in the object's own KV storage, not on the Ledger (80%). Listing `processes/` and
  folding each stream on every wake costs a read per process on the whole Ledger; the row is the place's own list, as
  a supervisor's child specs are OTP's. Decision 0076 keeps program state off the Ledger's class, not out of the
  runner's own storage; the facts on the Ledger stay what every other place reads.
- The inbox cursor is folded into the journal's Model with the message (85%), not kept in the row alone, because a
  step that is confirmed never runs twice (glossary, **Confirmed step**) and only one atomic record can promise it.
- Each place keeps one open id per journal and reclaims it each wake (85%): `claim` already answers a held open as it
  is (`internal/owned.ts`), and a takeover still works because any other opener uses another id.
- All work runs under one in-object lock, and each door runs its own wake (80%). Workers' input gates let calls
  interleave at every await, and two wakes on one journal at once would both own its one open.
- A start answers once the init ended well, as `Process.layerMemory` does, and appends `started` with an expected
  revision (decision 0090), so two places never both start one name (75%; under 80% only on the orphaned journal a
  losing start leaves, which nothing reads).
- `batch` bounds one process's entries per wake (100) and the alarm goes to now when it ran out (75%): a wake that took
  every entry of a long backlog could run past the platform's limits for one call.
- `start(runner, spec)` is the typed way in; the class's `start` method takes the encoded call, since only data
  crosses an object call (`LedgerObject`'s `Calls` do the same).
- The runner ships no admission and no fabrika rule (3334's direction): the app lists `InboxLedger.LiveNameAdmission`
  and the view's `admissions(programs)` on its own `LedgerObject`, and the how-to says why. The test Worker lists both.
- 3226's outputs stay out: the wake computes each step's `Labelled` as `runLife` does and drops it. 3226 adds the
  writer at that one spot.

## Follow-ups (for the lead to file)

- Supervised programs on the runner: a restart's wait as an alarm entry (doubt 4).
- `terminateChild` on the runner, with the shutdown time and trapped exits (doubt 3).
- Links, monitors and children across wakes on the runner (doubt 2).
- Reading a journal from its last checkpoint, not from revision 0 (Findings, 1).

## Findings

1. **Every journal load reads the whole stream.** `owned`'s `read` always calls `journal.read(key, 0)` and folds every
   record (`kalfa/program/src/internal/owned.ts`, the `read` member), so on the runner each wake of each busy process
   reads its whole journal over the stub. Cost grows with the journal's length. Not fixed here; follow-up above.
2. **A parked wait's row is gone before its wake is sent.** `sweep` deletes the due rows, then hands each wake to the
   Waker in the background (`kalfa/ledger/src/cloudflare/internal/parking.ts`). That matches the Ledger's design (a
   wake is a hint), and it is why every reader needs a recheck. Not a bug; it is the reason for doubt 1.
3. **`Parts` cannot say a program's args schema** (`internal/parts.ts`: "nothing saves them yet"), so no code outside
   `Program.make` can encode or decode args. This plan adds it (slice 1).

## What this plan cannot tell us

- Nothing here was type-checked or run. The outside sources were cited from the makers' docs as known; they were not
  fetched again for this plan.
- Whether `ctx.storage.kv` and alarms behave in Alchemy's local workerd as in production: C0 is the probe, and it runs
  only in CI. If `kv` is missing there, the row moves to `ctx.storage.sql`, one table, behind the same port.
- Whether workerd's coarse clock (time moves only after I/O) makes an alarm wake read a time just before its timer.
  The runner then fires nothing and sets the alarm to the timer again, which is safe but costs a wake. C4 shows it.
- The cost of a recheck every 5 minutes on a real account, and the CPU time of a 100-entry batch: no numbers yet.
- How the runner and 3334's general admission hook meet: this plan assumes the hook stays on the Ledger's side.

## Unresolved questions

1. Recheck alarm, default 5 min? Lean yes, 70%.
2. Runner `Process`: send and whereis only, rest die? Lean yes, 70%.
3. No stop on runner this ticket? Lean yes, 65%.
4. Supervised programs refused for now? Lean yes, 75%.
5. Ledger failure retried, BadRow a defect? Lean yes, 78%.
