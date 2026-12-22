# The Cloudflare entry point

```ts
import {
  defaults,
  RegisteredRunnerObject,
  RunnerObject,
  Settings,
  start,
  startHosted,
  supervise,
} from "@kalfa/program/cloudflare";
```

The runner: a Durable Object that hosts processes, one place per object, and sleeps between wakes. For the steps, see
[How to run programs on Cloudflare](../how-to/run-programs-on-cloudflare.md); for why it works this way, see
[About the Cloudflare runner](../explanation/about-the-cloudflare-runner.md).

The entry imports `effect`, `@kalfa/ledger`, `@kalfa/ledger/cloudflare` and the platform's module `cloudflare:workers`.
`@kalfa/ledger/cloudflare` loads `@kalfa/transport`, so an app installs it beside the package. Its types read
`@cloudflare/workers-types`, an optional peer of the package.

Where the platform's module does not load, as in Node, the entry still loads, so a deploy tool can read a Worker that
uses it. Making an object of either runner class there throws an error with the load's failure as its cause.

## `RunnerObject(options)`

Gives the class an app extends, exports and binds as a SQLite Durable Object.

| Option     | Type                                  | Meaning                                                                                                             |
| ---------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `programs` | a list of programs                    | The programs this runner hosts, by name. A supervised program is a type error.                                      |
| `ledger`   | `(env, place) => { namespace, name }` | The Ledger object this place keeps its processes on: the namespace of the app's Ledger class and the object's name. |
| `settings` | `Partial<Settings>`                   | Left out: [`defaults`](#settings).                                                                                  |
| `services` | `(env) => Layer`                      | Required exactly when the programs need services beyond `Process`.                                                  |

The constructor builds the stub of the Ledger, the object's reader and the app's services, for the object's life. It
throws, and the object refuses to start, writing nothing, for:

- an object name that is no place;
- two programs of one name;
- a supervised program that got past the types, naming [#3343](https://github.com/kamp-us/tea-fabrika/issues/3343);
- settings that do not read.

An object of the class has three public calls, `start`, `woken` and `alarm`, and no other public member.

| Call          | Who calls it                                  | Answers                                                                                |
| ------------- | --------------------------------------------- | -------------------------------------------------------------------------------------- |
| `start(call)` | The app, through [`start`](#startrunner-spec) | An encoded `StartAnswer`. Rejects when the Ledger could not be reached.                |
| `woken(call)` | The Ledger's Waker                            | Nothing. It hands the call to the object's reader first, then wakes. It never rejects. |
| `alarm()`     | The platform                                  | Nothing. Rejects only when the alarm could not be set, so the platform calls it again. |

## `start(runner, spec)`

```ts
start(runner, { name, program, args }): Effect<StartAnswer, Unreachable | BadRow>
```

Encodes `args` with the program's own schema, calls the object's `start` and reads its answer. `args` is there only and
exactly when the program declares args.

| Answer                         | When                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `started` with the pid         | The init ended well, and one `started` fact names this place and the journal key.                                                     |
| `already_started` with the pid | The runner finds a live pid and has no local start or cleanup pending. Two places racing to start one name get the same pid.          |
| `already_present`              | A local start or its cleanup is pending, or a supervised name is owed a restart. During cleanup the Ledger may still show a live pid. |
| `not_started` with the class   | The init failed, or the Ledger returned `BadRow` while the runner claimed the name or read the inbox floor.                           |

If the init fails, the runner keeps no fact or row. A `BadRow` while finishing the start gives a `not_started` defect
of class `ProgramUnavailable`. A later wake with no caller reports it to Effect's `ErrorReporter`. If the Ledger may
have saved the start, the runner checks for that pid's `started` fact. It writes a matching `exited` fact only for a
saved start. A temporary failure during cleanup holds the name here (`already_present`) and retries only cleanup.
A `BadRow` during cleanup is reported and stops retries, even if the Ledger still shows the pid as live.

A start of a program the runner does not host, args for a program with none, or args that do not fit, dies naming it.

## `RegisteredRunnerObject(options)`

This class hosts one registered process per object. It takes a fixed `place` and `ledger(env)`,
the same settings and services as `RunnerObject`, and a list of `{ program, version, selection? }`.
The host supplies the full program version. The selection defaults to the declaration name.
Declaration names and selections must each be unique.

The object's name and parked reader are its saved process id. A wake loads the registration from
the project Ledger and checks it against the saved row and installed selection. Missing code leaves
the row intact. An empty object can only start from a matching claim. The inbox reader and output
catch-up skip mail addressed to any other id.

A restart needs a saved down exit and an owed restart for the current pid. The object saves a
replacement pid before publishing it. It keeps the id, arguments, journal and original inbox floor.
Eviction alone preserves the pid. A plain program can still receive an external restart decision.

## `supervise(program, policy)`

```ts
const watched = supervise(counter, { waits: [100, 500], exhaustion: "hold" });
```

Give the result to both `RegisteredRunnerObject` and `startHosted`. The constructor copies the waits.
Each is a nonnegative safe integer in milliseconds. Zero is due immediately. An empty list grants no
automatic restart. An arbitrary `Program.supervise` schedule cannot be recovered by this host.

Here the first defect waits 100 ms. A second defect on that delivery waits 500 ms. The next one
exhausts the policy. A successful step or a typed error starts the count over for the next delivery.
The host saves the decision with the failed pid's exit and reports it to the restart log on the
project Ledger. Its down message carries `owed`, true for a restart and false for exhaustion.

Choose `"end"` to release the name, `"hold"` for a root or service awaiting a protected manual
restart, or `"room"` to retain the room for system recovery. A manual restart selects one new pid
and leaves the count intact. A final stop cancels a pending restart. Children keep their own policies.

### Children and signals in registered steps

Set `runners: (env) => env.RUNNERS` to let a parent start installed children on the same
project Ledger. A leaf may omit the namespace. A step can call `Process.startChild` or
`Process.startChildren`. Init cannot start a child. Use the exact installed program, including
its supervisor. A child defaults to the parent's room and the installed version.

Each start keeps its first proposal under the parent id and tool key. The claim sets the
child's id and start order. After a lost reply the same operation returns the original result.
A host that sets `retryOnPending` can retry an `already_present` answer under that key.
A restarted parent still owns its healthy children. A fresh holder of the same name owns none
of them. Only an explicit link carries a failure.

`Process.terminateChild` binds a name or an exact name and id to one owned child. The child
handles shutdown on its own wake. A trapping child reads one exit before input ends. The parent
retries until the Ledger confirms release. Repeating a refusal still gives `NotChild`.
A stop or kill recorded before a scheduled restart takes effect cancels that restart.
A host can require a matching `startRequest` even after the name changes hands. A host that
sets `signal` to `"kill"` ends that child on its next wake without delivering a trapped exit.
Group shutdown, deadlines and escalation are tracked in
[End hosted children in reverse order across wakes](https://github.com/kamp-us/tea-fabrika/issues/3344).

`link`, `unlink` and `exit` address running pids. A trapped `exit(pid, "shutdown")` lets
the receiver continue. A kill ends it even if it traps exits. A hosted `monitor` belongs to
the watching pid and observes one pid. Eviction keeps both. A restarted watcher must monitor
again. A `demonitor` recorded before the watched pid ends suppresses its down message.

A host can supply `ProcessLedger.hostedPublications(ledger, sources)` to a flow. Supply each
child's name, id, owner id, program, version and optional installed selection. The result is
`None` until every source has matching evidence. Save each occurrence's source, position,
revision and index with the actions it prompted. Pending deferred tools retry on a later
wake with the same token and key, even if the inbox is empty.

## `startHosted(project, spec)`

```ts
startHosted({ place, runners }, { name, program, args, request, room, version, selection? })
```

This Effect needs the project's `RemoteLedger`. The args follow the same rule as `start`.
The host saves the request, process id and selection before asking `runners.getByName(id)` to
start it. The call carries only the process name, id and saved request. A pending retry must
match the selection, including the args, room and restart policy. A completed request returns its first
`Process.StartAnswer` even after the name changes hands. A successful start includes both id and pid.

A Ledger failure gives `ProgramUnavailable`, a rejected object call gives `Unreachable` and an
invalid reply gives `BadRow`. Retry an uncertain call with the same request. A definite init failure
saves `not_started` before release. After a final exit the object retains its cleanup row until it
can confirm release. A fresh use of the name gets a new id and an empty journal.

## Settings

| Setting     | Default        | Meaning                                                                                           |
| ----------- | -------------- | ------------------------------------------------------------------------------------------------- |
| `recheck`   | `"5 minutes"`  | The longest a runner sleeps with no wake before it looks at every inbox again.                    |
| `retry`     | `"10 seconds"` | How soon a wake that failed on the Ledger tries again; also the guard alarm each wake sets first. |
| `batch`     | `100`          | The most inbox entries one process scans in one wake. With more waiting, the alarm is set to now. |
| `answer`    | `"10 seconds"` | How long `Process.send` waits on a name awaiting restart.                                         |
| `conflicts` | `5`            | The journal's bound of conflicts in a row before a save fails.                                    |

`Settings` is the schema; durations are Effect's duration text, counts whole numbers from 1. `defaults` is the encoded
default.

## Types

| Type                           | What it is                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `RunnerOptions<Programs, Env>` | The options of [`RunnerObject(options)`](#runnerobjectoptions).                                                    |
| `LedgerOf`                     | What `ledger` answers: `{ namespace, name }`.                                                                      |
| `RunnerClass<Env>`             | The class `RunnerObject` gives: a Durable Object with the `Calls`.                                                 |
| `Calls`                        | An object's public calls: `start`, `woken` and `alarm`.                                                            |
| `StartCall`                    | What `start` sends the object's `start` call, encoded.                                                             |
| `StartSpec<P>`                 | The second argument of [`start`](#startrunner-spec): `name`, `program`, and `args` exactly when `P` declares them. |
| `Cause`                        | Why a wake ran: `"start"`, `"ledger"` or `"alarm"`.                                                                |

## A wake

Every call is one wake, under one lock:

1. Set the alarm to now plus `retry`, so a wake the platform cuts is run again.
2. Read the hosted rows from the object's storage.
3. Serve each row: ask the Ledger whether its inbox has new entries, and with entries, a due timer or a step a cut wake
   left, open its journal with the row's own open id, run the left step and the due timers, then scan up to `batch`
   inbox entries past the saved cursor. Skipped mail advances the cursor and counts toward the batch. Only handled
   entries count toward the wake's `taken` total. Fire due timers after each step. Each step's end goes to the process's
   [output stream](./streams.md) before the next step, and then the row is put with the cursor it reached. A step the
   journal kept past the row's cursor, whose end a cut or failed wake did not write, is caught up first.
4. Set the alarm to the earliest of every row's earliest timer, now plus `recheck`, now when a process had more than
   `batch` entries, and now plus `retry` after a Ledger failure. A registered restart contributes its
   saved due time. Timers and mail wait until the replacement pid is published. Clear the alarm when
   the object is empty, permanently unreadable or held with no work.

Nothing a later wake reads is kept in memory.

## How a process ends

This table describes `RunnerObject`. A registered process also saves the start answer and releases
the name as described under [startHosted](#starthostedproject-spec).

| What happened                                                                                     | The runner                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A step called `Process.finish` and ended well                                                     | Keeps its last output, if any, writes one `exited` fact with reason `normal`, then drops the row.                                                                     |
| A step died, or the Ledger answered `BadRow` for a live process                                   | Writes one `exited` fact with the defect's class, then drops the row. A later send to the name fails `NoProcess`.                                                     |
| The Ledger refused an output entry (`AdmissionRefused`, `TooBig`, `BadEntry`, `RevisionConflict`) | Writes one `exited` fact naming the refusal, then drops the row: it never heals, so the runner does not retry it. `IdReused` counts as written.                       |
| The init died or failed                                                                           | Writes no fact and drops the row: the start answers `not_started` with why. When a later wake finished the start, it reports the failure to Effect's `ErrorReporter`. |
| A newer open took the journal over                                                                | Writes one `taken_over` fact, then drops the row. The name no longer reads live here, so a later send fails `NoProcess`.                                              |
| The Ledger failed (`Unreachable`, `StorageFailed`, or conflicts past the bound)                   | Reports it to Effect's `ErrorReporter`, keeps the row, and sets the alarm at most `retry` ahead.                                                                      |
| The platform cut the wake                                                                         | Nothing: the guard alarm runs it again, and the cut step runs once more.                                                                                              |

## Inside a step

The two classes give the step a `Process` with these calls. Only registered steps can use children and signals.

| Call                                                           | On the runner                                                                   |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `send`                                                         | Appends one entry to the target's inbox; a step run again appends nothing more. |
| `whereis`                                                      | Answers from the name's facts.                                                  |
| `finish`                                                       | Ends after the successful step, even in the middle of a batch.                  |
| `startTimer`, `cancelTimer`                                    | Kept in the journal; the alarm wakes the runner for the earliest.               |
| `terminateChild`                                               | Waits for the exact child to end.                                               |
| `startChild`, `link`, `unlink`, `exit`, `monitor`, `demonitor` | See [Children and signals](#children-and-signals-in-registered-steps).          |

## Storage

| Key                     | Holds                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hosted/<process name>` | One row per hosted process: its program, args, pid, journal key and open id, and, once live, the floor of its inbox, the inbox revision it reached, and its earliest timer. The revision and the timer are hints for asking the Ledger; the journal is the truth. The revision also marks how far the output stream holds every step's end. |

A finishing step leaves its delivery id in the journal. After a cut the runner uses that id to retry
the final output, even for a timer or a local answer. Once the output is safe, a `finished` row owes
only the normal exit. A temporary failure retries that fact with the same pid, without opening the inbox.

The object has one alarm. The journal and the inbox are on the Ledger: see [Streams](./streams.md).

## Spans

Each wake is one `program.cloudflare.wake` span: see [Spans](./spans.md#the-cloudflare-runner).
