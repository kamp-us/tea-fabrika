# `Process`

A running program under a process name, with a new pid for each life: started, ended, found, sent to, linked, watched,
and woken by its own timers.

```ts
import { Process } from "@kalfa/program";
```

`Process` is a `Context.Service` keyed `@kalfa/program/Process`. It is used two ways:

- **Inside a step**, through its static calls, such as `Process.startChild(child)`. Most are tools, so a step run again
  gets the first answers and does nothing twice.
- **Outside a program**, through the service, such as `(yield* Process).startChild(child, { id })`. Each call that
  changes the table takes an `id`, and a repeat with the same caller and id gets the first answer.

Nothing here checks who may start, end, send to, link, signal or watch a process. A guard is an Effect that pipes onto
the call, and its error shows on it.

## Layers

| Layer                            | What it gives                                                                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `Process.layerMemory(options?)`  | `Layer<Process>`. Every child in one place, in memory, named `memory` unless `options.place` names it. All of it is lost when the app stops. |
| `ProcessLedger.layer({ place })` | The same, with each life's facts on the Ledger. See [The ledger entry point](./ledger.md#processledger).                                     |

No program reads its place.

## The service

| Call                                    | Type                                                       |
| --------------------------------------- | ---------------------------------------------------------- |
| `startChild(child, { id, caller? })`    | `Effect<StartAnswer, never, RequirementsOf<P> \| Journal>` |
| `terminateChild(name, { id, caller? })` | `Effect<void, NotChild>`                                   |
| `whereis(name)`                         | `Effect<Option<Where>>`                                    |
| `send(name, message, { id, caller? })`  | `Effect<void, NoProcess \| SendConflict>`                  |
| `link(name, caller)`                    | `Effect<LinkAnswer>`                                       |
| `unlink(pid, caller)`                   | `Effect<void>`                                             |
| `exit(pid, signal, { id, caller? })`    | `Effect<void>`                                             |
| `monitor(name, { id, caller })`         | `Effect<Ref>`                                              |
| `demonitor(ref, { caller })`            | `Effect<void>`                                             |

`caller` is `{ name, pid }`, the process that calls. Left out, the app calls.

## Calls inside a step

| Call                           | Type                                                                  | Kind                  |
| ------------------------------ | --------------------------------------------------------------------- | --------------------- |
| `Process.startChild(child)`    | `Effect<StartAnswer, never, Process \| RequirementsOf<P> \| Journal>` | tool                  |
| `Process.terminateChild(name)` | `Effect<void, NotChild, Process>`                                     | tool                  |
| `Process.whereis(name)`        | `Effect<Option<Where>, never, Process>`                               | tool                  |
| `Process.send(name, message)`  | `Effect<void, NoProcess \| SendConflict, Process>`                    | tool                  |
| `Process.link(name)`           | `Effect<LinkAnswer, never, Process>`                                  | plain call            |
| `Process.unlink(pid)`          | `Effect<void, never, Process>`                                        | plain call            |
| `Process.exit(pid, signal)`    | `Effect<void, never, Process>`                                        | tool                  |
| `Process.monitor(name)`        | `Effect<Ref, never, Process>`                                         | tool                  |
| `Process.demonitor(ref)`       | `Effect<void, never, Process>`                                        | tool                  |
| `Process.finish`               | `Effect<void, never, Program.Step>`                                   | step only             |
| `Process.startTimer(when)`     | `Effect<Ref, never, Listed<Timeout>>`                                 | see [Timers](#timers) |
| `Process.cancelTimer(ref)`     | `Effect<void, never, Listed<Timeout>>`                                | see [Timers](#timers) |

A service call through its static helper outside a step is the defect `a process call was used outside a step`. A
tool's key and saved answer follow [`Tool`](./Tool.md). `link` and `unlink` are plain calls on the step's own pid, run
again with the step: a step run again on a new pid links that pid, which is the true link.

## Names, pids and places

| Schema          | Shape                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Process.Name`  | One or more parts joined by `/`, each a lower-case letter or a digit, then lower-case letters, digits, `.`, `_`, `:` and `-`: `tracker:1`, `ada/scout`, `ada/scout/helper`. Branded. |
| `Process.Id`    | A UUID made before init. A restart keeps it. A fresh start gets a new one.                                                                                                           |
| `Process.Pid`   | One life's id: a random UUID, new for each life. Branded, with a Ledger entry id's shape.                                                                                            |
| `Process.Place` | Where a process runs: 1 to 255 letters, digits, `-`, `_`, `.` and `:`. Branded.                                                                                                      |
| `Process.Ref`   | A monitor's or a timer's id: a random UUID. Branded, with a Ledger entry id's shape.                                                                                                 |

- Two processes of one program run side by side under two names, each with its own states.
- A restart under the same name is a new pid.
- A name started again gets a new journal key, so it begins with nothing, and its own calls get no answer the old
  process kept.

## `startChild`

`ChildSpec<P>` is `{ name, program, args?, shutdown? }`: `args` only and exactly when the program declares them, and
`shutdown`, how long `terminateChild` waits before a kill, five seconds when left out.

It answers once the child is ready, a `Process.StartAnswer`:

| Answer                         | When                                                                                                                                         |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `started { id?, pid }`         | A fresh start supplies the id and pid. Replaying a journal from before registration returns the saved pid alone.                             |
| `already_started { id?, pid }` | The name already has a live process.                                                                                                         |
| `already_present { id? }`      | The name is held with no live pid: a start still waiting for its child, or a restart owed.                                                   |
| `not_started { reason }`       | The child's init failed. `reason` is `error { class }` or `defect { class }`, named by the class, never the message. The name is free again. |

- The child runs with the services of the call that started it, and none of its step's. `RequirementsOf<P>` is its
  program's needs without states, and the `Supervisor` for a supervised one.
- A host on the Ledger can say what each program gets. The child then takes nothing from the call that started it. See
  [What an installed program is given](./ledger.md#what-an-installed-program-is-given).
- Its `program.run` span is a root, linked to the call's span.
- A name stays starting until its first ready life, whatever its init's deaths.
- `startChild` links nothing. An ordinary unlinked child outlives its parent. A fresh parent with the same
  name has no authority over that child.
- A host can record the selected `room` and `version` in the child spec. The optional `role` says which
  ownership rules apply. A `"root"` keeps its name and children when its restart policy runs out.
  Its owner can still stop that exact root and wait for its release.

## `startChildren`

A step of a process started with `role: "flow"` calls `Process.startChildren(specs)` with an ordered
list of child specs. The call needs the services of all the children. It returns `Option.some` of the
ordered `{ name, id }` pairs once all are ready. Send the first work input after that answer.
A failed start, a name collision or a lost child stops the sequence. It asks each step it acquired
to stop, last first, and answers `Option.none` after cleanup. Leave borrowed services out of the list.

When the flow ends permanently, its children end in reverse order, even after a kill. Each gets its
own shutdown time starting when asked. A flow restart leaves healthy children alone.

## `finish`

Use `yield* Process.finish` in an input handler to make this the process's last step. The handler keeps
running. Calling it twice has the same effect. The journal keeps the request with the successful step's
writes. A typed error drops both. A step that dies before saving its answer can try again.

After the last output, the process ends without handling more mail, deferred answers or timers.
A child that finishes on its own exits with `normal`. Its supervisor leaves it ended. If the owner already
asked it to stop, a successful end gives `shutdown`. An ending signal already accepted keeps its reason.
A trapped `shutdown` alone is a message and the handler can still finish normally.

## `terminateChild`

- Ends the caller's own child. For a live child that traps exits, it queues one `Process.Exit` with reason
  `{ _tag: "shutdown" }` behind earlier mailbox messages. The message carries the calling parent's current pid.
  A call from the app leaves out the `pid` field.
- It then closes input and starts the shutdown time. A repeated call adds no message, even with another id.
  The step in flight, queued work and cleanup share that time. A defect during a deliberate stop ends
  the child. When time runs out, the child is killed, even if cleanup has yet to start.
- It answers once the child has ended.
- A name the caller did not start, or one nothing runs under, fails `Process.NotChild { process }`.
- Pass `{ name, id }` to end only that child. A replacement under the same name fails `NotChild`.
  A restarted parent keeps its authority under its new pid.
- A kill while a restart is owed ends the name: no new life, and no restart record.

## `whereis`

Answers `Option<Where>`: `{ id?, pid, place, program }` for a name with a live pid, else none. While a supervised name is
down or owed a restart, it answers none.

## `send`

- Hands one message to the process under a name, after every earlier message from the same sender.
- While a restart is owed, it keeps the message, and the next life reads it after the step it ran again. A name still down
  waits for its policy's answer.
- Any other name fails `Process.NoProcess { process }`: never started, still starting, ended, or out of restarts.
- A new process under an ended name reads none of the old one's messages.
- In memory, repeating an id with a different name or message fails `Process.SendConflict`. The installed
  runner compares the original registration, message and authenticated senders before returning a saved answer,
  including on a replay of the step.
- In standalone memory the sender does not check the message. The target saves it with its inputs schema when it arrives, and a message that
  does not fit is a defect there.
- The receiver gives each message a new delivery id, so a sender cannot pick it.
- In a step it is a tool that keeps the name, never the message. In an init it dies, as every tool there does.

## Exit reasons

`Process.ExitReason`, why a pid ended:

| Reason             | When                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `normal`           | It ended well and nobody asked.                                                                                                                                        |
| `shutdown`         | It ended well after `terminateChild` or a `shutdown` signal asked.                                                                                                     |
| `killed`           | It was interrupted, its shutdown time passed, a `kill` came, or the app's scope closed.                                                                                |
| `defect { class }` | It died. `class` is the error's class, never its message.                                                                                                              |
| `taken_over`       | Its journal was opened again elsewhere, and its next save was refused with [`Journal.TakenOver`](./Journal.md#journaltakenover). See [Takeover](./ledger.md#takeover). |

A taken-over pid lives on where its journal was opened again, so this place tells no one it ended: no watcher gets a down
message, no linked pid gets an exit signal, and no `exited` fact is written. The pid leaves this place's table. On
`ProcessLedger` the place writes a `taken_over` fact instead, so the name reads as not live on every place. A restart
taken over before it was ready sent no `started`, so the fact is for the pid its name was owed a restart for. On both
layers `whereis` answers none, a send fails `NoProcess`, and a later start of the name is a fresh start. A start taken over before it was ready answers
`not_started` with `defect { class: "TakenOver" }`.

A supervised pid that died on a defect has its reason written at the death, before the restart policy's wait, so a kill
during the wait leaves the defect on record.

## Links and exit signals

| Schema               | Shape                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `Process.LinkAnswer` | `linked { pid }` or `noproc`                                                                   |
| `Process.NoProc`     | `noproc {}`: the name had no live process. Never an exit reason.                               |
| `Process.ExitSignal` | `"shutdown"` or `"kill"`                                                                       |
| `Process.Exit`       | `exit { pid?, reason }`: the pid that ended or sent the signal, left out when the app sent it. |

- **A link ties two pids**, both ways, once. A second link is nothing, and so is a link to oneself.
- `link` answers `linked` with the live pid, or `noproc` at once for a name with no live process: never started, ended,
  down, owed a restart, or still in its init.
- `unlink` unties both ways. An Exit already in a process's input stays.
- A link belongs to a pid, so it is gone when either pid ends. A restarted process has none.
- **When a pid ends, each linked pid gets its exit signal**, with the reason it ended. A process that **traps exits**,
  one that lists `Process.Exit` among its inputs, reads `exit { pid, reason }` as its next message, saved in its journal
  first. One that does not trap ends with the same reason, and tells its own links in turn. A partner's `normal` changes
  nothing.
- A supervised process that dies of a defect tells its links before its restart wait. A supervised process that a signal
  ends is not restarted.
- **`exit(pid, signal)`** answers once the signal is sent, not once the process ended. `shutdown` is read as an Exit by a
  process that traps exits and ends any other as `shutdown`. `kill` ends it at once as `killed`, even when it traps. A
  pid that is not live, an old pid of a restarted name among them, gets nothing. The Exit carries the sender's pid, and
  none when the app sent it.
- Outside a step, `link` and `unlink` take the caller, which must be a process this place runs, else the defect
  `<call>: <caller> is not a process this place runs`. The plain `exit` takes an id and any caller or none.

## Monitors

`Process.Down`, the down message:

```ts
{ _tag: "down", ref, process, pid, reason } // reason: normal | shutdown | killed | defect { class }
{ _tag: "down", ref, process, reason: { _tag: "noproc" } } // no pid
```

- **`monitor(name)`** binds a monitor to the name's live pid and answers a ref. When that pid ends, the watcher gets one
  down message, after every message that pid sent it.
- A name with no live pid answers a ref and puts a `noproc` down message in the watcher's input at once.
- A restart is a new pid, so a monitor fires at a supervised death. Monitor again to watch the next life.
- Pass `monitor({ name, pid })` to watch the observed life. A stale pid gives `noproc`.
- A monitor belongs to the watcher's id. It lasts across the watcher's restarts and ends when that name ends.
- The watcher must list `Process.Down` among its inputs. One that does not dies at the call:
  `program <program>: its inputs do not list Process.Down, so it cannot monitor <name>`. A raw run call, which has no
  name in the table, dies too: `program <caller>: a process with no name in the table cannot monitor <name>`.
- **`demonitor(ref)`** stops the caller's monitor, so its down message never comes. A ref that fired or never was does
  nothing. Another watcher's ref is the defect `process <caller> cannot stop monitor <ref>: another process made it`. A
  down message already in the watcher's input stays.
- The watched process is never told. The app has no input, so it cannot monitor.

## Timers

A process sets a timer on itself, from a step or its init, and gets one `Process.Timeout` message when the time comes.

| Name                       | What it is                                                                                                         |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Process.Timeout`          | Schema: `timeout { ref, at }`. `at` is the point the timer was set for, a `DateTime.Utc`, never the time it fired. |
| `Process.startTimer(when)` | Sets a timer and answers its `Ref`. `when` is a `DateTime`, or a length: millis, `"5 minutes"`, a `Duration`.      |
| `Process.cancelTimer(ref)` | Ends one of the process's own timers. A ref that fired, was canceled or never was changes nothing.                 |

- A negative, infinite or `NaN` length is the defect `a timer's length must be finite and not negative`. A point
  already past fires at once.
- Only a step or an init sets or cancels a timer, on its own process. Anywhere else it is the defect
  `a timer was set outside a step or an init`.
- **Fixed once.** In a step the start is a use the core declares, `program.startTimer`, so its ref and its point are
  kept on the journal: a step run again gets both back, though the clock moved. In an init the timer is minted at the
  call and kept with the init's writes.
- **Kept with the state.** A timer joins the process's state when its step ends well, and is dropped with the step's
  writes when it fails typed. A cancel is the same. A process holds many timers. A new one never replaces an old one,
  and none repeats.
- **Listing the Timeout.** Both calls need `Program.Listed<Process.Timeout>`, which `Program.inputs` removes when its
  schema takes a `Process.Timeout`. A declared program meets it with a `timeout` handler in `Program.implement`: then its
  init, its input handlers and the handler itself may set and cancel timers, and each fired timer runs the handler as
  one step. The handler is no declared input, so `inspect` does not show it. `bind` refuses a `timeout` that is not a
  function, or one beside a declared input named `timeout`: `InvalidProgram`, reason `handler`, at `["timeout"]`. A program built past the types that does not take one dies when its timer fires:
  `program <program>: a timer fired, and the program does not take Process.Timeout`.
- **When it fires.** Each life sleeps on the app's `Clock` until its earliest timer, and runs every due timer as one
  step, earliest first, ties in start order, under the delivery id `timer:<ref>`. It never fires early.
- A timer that fell due while the process was down fires late, once, as the first step of the next life.
- A supervised restart keeps the timers. A name started again under `Process.layerMemory` has a new journal key, so none.
- A `Timeout` that arrives through the input stream is a plain message and touches no timer.

## Other types

| Name                   | What it is                                                     |
| ---------------------- | -------------------------------------------------------------- |
| `Process.Where`        | Schema: `{ pid, place, program }`.                             |
| `Process.StartAnswer`  | Schema: see [`startChild`](#startchild).                       |
| `Process.NotChild`     | Tagged error `NotChild { process }`.                           |
| `Process.SendConflict` | Tagged error `SendConflict { process }` for a changed request. |
| `Process.NoProcess`    | Tagged error `NoProcess { process }`.                          |

The signatures above also name `ChildSpec<P>`, `Caller` and `RequirementsOf<P>`. They are types of the module, not
exports of any entry point.

## Spans

Each call is one span. See [Spans](./spans.md#processes).
