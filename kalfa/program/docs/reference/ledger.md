# The ledger entry point

The inbox, the journal, the processes and the Supervisor's records, each kept on the Ledger.

```ts
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
```

Each layer asks only for the `RemoteLedger` from `@kalfa/ledger`, so it runs the same over a connection as in memory,
and a layer that gives the full `Ledger` gives it too. The entry point imports the Ledger's service, types and errors,
never a Ledger layer: the app picks one. The streams it writes are listed in [Streams](./streams.md).

## `JournalLedger`

| Name                 | Type                                  | What it is                                                                              |
| -------------------- | ------------------------------------- | --------------------------------------------------------------------------------------- |
| `layer(settings?)`   | `Layer<Journal, never, RemoteLedger>` | The journal on the Ledger.                                                              |
| `Settings`           | Schema `{ conflicts }`                | `conflicts` is the most conflicts in a row one save takes, a whole number of 1 or more. |
| `defaults`           | `Settings`                            | `{ conflicts: 5 }`.                                                                     |
| `ProgramUnavailable` | Tagged error                          | The journal could not keep a process's steps.                                           |

- **One key, one stream.** The journal under `key` is the stream `journal/<key>`: the kind first, then the key whole, so
  every journal is under `journal/`, and a name with `/` in it lands on no other process's stream.
- **Each save is one entry.** A step's message, its answer and its confirmation are each one entry, appended with the
  revision the journal just read, so nothing before it is ever written again. An entry's id is a fixed name for its kind
  and the key of what it saves, so a save sent twice is kept once, and a step that runs again appends under the same ids.
- **A conflict is read again.** When the stream moved under a save, the journal reads it again and decides again, and the
  step's code never sees it, up to `conflicts` in a row.
- **A failed Ledger ends the process** with the defect `ProgramUnavailable`: when the Ledger cannot be reached, its
  storage fails, it hands back a row it cannot read, or a save meets the bound. Nothing inside tries again: a supervised
  program restarts on the defect, by its restart policy.
- **A checkpoint that does not fit is skipped, and the next record tries again.** Now and then a save that
  keeps the state also carries a checkpoint, a copy an open can rebuild the state from. When the save goes over the
  Ledger's size limit only with its checkpoint, it is kept without it, and the next save that keeps the state tries
  again. Every open reads the whole log; while no checkpoint fits, it also rebuilds the state from the first record.
- Any other save the Ledger refuses, such as one past its size limit by itself, ends the process with that refusal as
  the defect.
- **A second open takes the key over.** A second open of a key still open, in the same layer or in another app on the
  same ledger, succeeds, and the first open's next save is refused. See [Takeover](#takeover).
- Settings that do not decode die when the layer is built.
- The Ledger's own `ledger.read` and `ledger.append` spans for the journal's calls go to the tracer of the code that
  opened the process. No span is ever an entry on a journal stream.

### `ProgramUnavailable`

`ProgramUnavailable { reason }`, tag `ProgramUnavailable`. `reason` is the Ledger's own failure, `Unreachable`,
`StorageFailed` or `BadRow`, or the last `RevisionConflict`. It is the error's `cause` too. Its message is
`the program's journal could not be kept: <reason tag>`. A `BadRow` reads the same way each time.

## Takeover

Every journal counts its opens, the memory journal and the journal on the Ledger alike. The newest open of a key owns its
journal; an older open's next save is refused.

- **Each open is counted on the journal itself.** An open reads the whole log and appends an `opened` record with the
  next count, from 1, and a random id. On the Ledger its entry is `opened:<count>`, of type `opened`. An open whose
  append was kept and whose answer was lost finds its own record when it reads again, and counts no second one.
- **The newest open owns the journal,** counted by opens, never by a clock. A clock that runs behind or ahead changes
  nothing.
- **Two opens at once.** Two opens that read the same head both try count n. The Ledger keeps one; the other reads again
  and takes n + 1, so it is the newest.
- **The older open's next save is refused.** Before every write, and after every save, a life checks that the newest
  open it read is its own. If it is not, nothing more is written and the life ends with the defect
  [`Journal.TakenOver`](./Journal.md#journaltakenover). A save held while the newer open landed conflicts, reads the log
  again, and is refused the same way.
- **A stale copy cannot take it back.** A copy that wakes later, given more messages or started again on its old open,
  is refused at its first save. Only a new open owns again. A restart on the same open is no new open.
- **A timer moves with the journal.** Timers are kept with the process's states, so a timer the older open set fires
  once, on the newer open, at its time. The older open's fire is a save, refused like any.
- **The opens are checked.** An `opened` record that does not fit, or whose count is not one more than the open before
  it, ends the next life with a defect naming the stream, before its first step. An `IdReused` on any other save reads
  the log once more: a newer open there makes it `TakenOver`, else the life ends with the `IdReused`.
- **Two keys never take each other over.** A started child's key is its process name, `#` and its start, so two process
  names, or one name started twice, never share a journal. A raw run call's key is its program's name, so two raw runs
  of one program, in two apps on one ledger, share one: the newer takes the older over.
- What the registry does with a taken-over process is in [Exit reasons](./Process.md#exit-reasons) and
  [What a restart does](./Supervisor.md#what-a-restart-does).

## `ProcessLedger`

| Name                                              | Type                                                                  | What it is                                                                                                                                                                           |
| ------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `layer({ place, recheck?, answer?, conflicts? })` | `Layer<Process, never, RemoteLedger>`                                 | Every child of this place, run as `Process.layerMemory` runs them, with each life's facts on the Ledger and each process reading its inbox. The place is required.                   |
| `readRegistry`                                    | `Effect<ReadonlyArray<Registered>, ProgramUnavailable, RemoteLedger>` | Every live process on the ledger, sorted by process name.                                                                                                                            |
| `streamOf(name)`                                  | `(Process.Name) => string`                                            | A process's facts stream, `processes/<process name>`.                                                                                                                                |
| `Started`                                         | Schema                                                                | `started { id?, pid, process, program, parent?, place, journal }`                                                                                                                    |
| `Exited`                                          | Schema                                                                | `exited { pid, reason, down? }`, `reason` being `normal`, `shutdown`, `killed` or `defect { class }`; `down: true` only beside a defect, when the name waits for its restart policy. |
| `Owed`                                            | Schema                                                                | `owed { pid }`: the policy said yes, and a restart is owed.                                                                                                                          |
| `Ended`                                           | Schema                                                                | `ended { pid }`: the name ended with no live pid, after a no or a stop while down or owed.                                                                                           |
| `TakenOver`                                       | Schema                                                                | `taken_over { pid }`: the pid's journal was opened again elsewhere, so the name is no longer live here. No `exited`.                                                                 |
| `Fact`                                            | Schema                                                                | `Started \| Exited \| Owed \| Ended \| TakenOver`                                                                                                                                    |
| `Settings`                                        | Schema                                                                | `{ recheck, answer }`, each duration text: how long the inbox reader goes with no wake before it reads again, and how long a send to a down name waits.                              |
| `defaults`                                        | `Settings` encoded                                                    | `{ recheck: "10 seconds", answer: "10 seconds" }`.                                                                                                                                   |
| `Registered`                                      | Schema and type                                                       | `{ process, id?, pid, place, program }`                                                                                                                                              |

- **Registration before init.** A local start reads `processes/<name>` and appends `starting` at the
  revision it read. The entry holds the new id, request, program, encoded args if supplied, place,
  shutdown time in milliseconds and journal key `<name>#<id>`. A registered parent supplies its
  id and pid at the call. The host can also record role, room and version. Only the winning registry
  opens the journal. A conflict reads again up to `conflicts`, with the same default as JournalLedger.
- **One answer per request.** The first `started` for the id answers the winning request. A collision
  or failed init has an `answered` entry. Invalid arguments leave only the refusal. A replay reads the original answer even after `released`,
  which records the name and id when permanent cleanup finishes. A restart writes no release.
  Every restart decodes a new copy of the saved arguments.
- **Closing before cleanup.** The registry appends `closing` with the name and id before it asks a
  child to stop. Until `released`, a contender sees `already_present` and the inbox refuses new work.
  A repeat stop after a failed release resumes cleanup and skips completed child stops.
  These registration entries share the stream with the per-pid facts. Select by type before
  decoding a `Fact`. Older hosted starts may lack an id.
- **Facts per life.** When a life is ready, its stream gets a `started` fact. `parent` is the process that started
  it, by name, id and pid when registered, left out when the app did. `journal` is the key its journal is opened under. When the life ends,
  the stream gets an `exited` fact. A supervised life that dies on a defect gets `exited` with `down: true`, then `owed`
  when its restart policy says yes, or `ended` when it says no or the name is stopped while down or owed. A life taken over
  gets `taken_over`, never `exited`: the process did not end, so no link, monitor or port hears it, but the name is no
  longer live, so `whereis` answers none, a send fails `NoProcess`, and the inbox admission refuses new entries.
  A restart taken over before it sent its `started` gets no fact of its own: the `taken_over` is for the pid the name
  was owed a restart for, so the name stops reading owed.
- Time and sender are never fields: the entry says them. Only registration carries arguments.
- **A fact sent twice is kept once.** Its id is its tag and its pid, as `started:<pid>`.
- **Every place answers alike.** `whereis` reads the name's facts stream on every call: the newest `started` is the live
  pid, unless a later fact about its pid ended it. `readRegistry` lists every stream under `processes/` and folds each.
- **Every sent `started` gets its `exited`, or its `taken_over`.** A life that ends while its `started` append is still
  out, or after one that failed but was kept, still gets its `exited`. An `exited` whose `started` was never kept stands alone, and the fold
  ignores it.
- **A failed Ledger is `ProgramUnavailable`.** After a lost registration or ready reply, the registry
  checks what the Ledger kept. If that read fails, the original place keeps its proposed id and
  arguments until the caller retries the operation. If a ready write cannot be confirmed, the
  registry checks the saved answer before recording a refusal. Retrying a failed start resumes
  any unfinished release and returns the first saved answer without running init again. A missing `started` ends that life, so a plain child answers
  `not_started` and a supervised one restarts. An `exited` that fails is reported to Effect's `ErrorReporter`,
  and the process ends or restarts as it would have. `readRegistry` fails with it; `whereis` dies with it.
- **A broken entry is loud.** These end `readRegistry` and `whereis` with a defect naming the stream:
  - a stream under `processes/` whose name is no process name: `the stream <stream> is under processes/ but names no process`;
  - an entry whose body disagrees with its schema, type or process name
  - a ready life whose identity disagrees with its registration.

- **Each process reads its inbox,** `inbox/<process name>`, as its input, and `send` appends to it. See
  [`InboxLedger`](#inboxledger) and [How to feed a process from its inbox](../how-to/feed-a-process-from-its-inbox.md).
- Settings that do not decode die when the layer is built, naming the setting.

### Exit admission

Add `ProcessLedger.ExitAdmission` to the Ledger's admission list and provide
`ProcessLedger.exitAdmission(mayStop)`. Independent hosts choose their list. The OS installs this rule
on both Memory and SQLite. Without a verified actor and current confirmation it refuses new exits.

For a new `exit` on `ProcessLedger.SIGNALS` (`signals/program`), the rule decodes `ProcessLedger.Exit` and
`metadata.signal`. It folds every page of `processes/<name>` on that draft. The live pid and registration
must both match. Only an older life with no registration can take an exit without an id. A closing,
down or owed process cannot take one. Any other stream or entry type passes this rule untouched.

The app supplies a synchronous `ProcessLedger.MayStop` function. It receives the incoming entry, the
exit with the target's place and optional room, and the transaction's `get`, `read` and `head` calls.
It returns `Result.void` or `Result.fail(reason)`. Check the authenticated actor and the requested
action here, even for a write that skipped the sending guard. A refusal rolls back the whole transaction.

An inbox receipt confirms a message entered the inbox. A control's admission receipt records the
signal's placement. A process can trap a shutdown and keep running. Only `exited` records its end.

### What an installed program is given

A host that installs programs passes an `installation` to `ProcessLedger.recoverOn(ledger, options)`. Two of its fields say
what a program gets:

| Name                 | Type                                   | What it is                                                                                                                          |
| -------------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `contextOf(program)` | `(object) => Context<never>`           | Every service a process of this program gets, beside the runtime's own parts. Optional.                                             |
| `opened(given)`      | `((object) => Context<never>) => void` | Called once with `contextOf`, before any process starts. `given(program)` is what a read from outside runs its code with. Optional. |

- **With `contextOf`, a process takes nothing from its caller.** Its first start, each restart, a reopen and another
  version of it all use this one answer. So do its `init`, its steps, its outputs, and the effects that write and read
  its arguments, inputs and state. What they leave to clean up runs with it too.
- **A schema's plain checks and plain transforms are not covered yet.** They run beside the services of the code that
  called them.
- **The runtime's own parts** are the journal, the supervisor, the scope, and Effect's own settings, such as the clock,
  the loggers and the tracer. They are the ones around the call that opened the registry. A running process also has
  `Process` and what its step needs.
- **A need is looked for in that answer.** A program that declares a need its answer lacks does not start:
  `InvalidProgram` with the reason `service`. Declare the need, and answer with it.
- **Without `contextOf`,** a process runs with the services of the call that started it, and a restored one with those of
  the call that opened the registry.
- **To read outputs from outside,** keep the `given` that `opened` was told, and pass `given: given(program)` in the source
  of `ProcessLedger.observation` or `ProcessLedger.publications`. The outputs then run with the answer of `contextOf`,
  Effect's own settings and a scope that closes right after the read. They get no `Process`, journal or supervisor
  from the runtime. A service that `contextOf` answers still does what it does. Without `given` they run with the reader's services.
- **A check before a start,** `ProcessLedger.prepared`, looks for the declared needs in the caller's services, and the
  program's own code finds nothing else of the caller there.

### Signals between running places

Install `InboxLedger.LiveNameAdmission` on the shared Ledger. Each life reads
[`signals/program`](./streams.md) and the facts of its peers, even while its current step is blocked.
`ProcessLedger.recover` starts the same reader for each life it restores on an exclusively owned Ledger.
Use `ProcessLedger.recoverOn(ledger, options)` to keep a host’s private Ledger out of the services that
a restored or newly started process inherits. A step that links during replay can still be interrupted by the linked pid's death. The reader waits
for the local pid to be ready before writing inbox messages. It stops when the life ends, loses its
journal or leaves scope.

`ProcessLedger.recover` answers once each process it takes back is ready, or has read and checked everything of its own:
its arguments, its journal, the message it runs again and the saved requests of its deferred tools. What it cannot read
there, or a tool that is missing, fails the open, unless the host's guard keeps that process for a later one. From the
moment the program's own code begins, in a cut step or an `init`, the open waits no more, since that code may ask a host
that is quiet or away. So a process may still be finishing its cut step after the open:

- `whereis` answers none until that step is over. Its saved registration names it all the while.
- Mail sent to it is kept, and handled after that step, in order.
- A stop or a kill ends it. A version change waits for the step.
- A fault of its own ends it on record. The host's trouble is reported and saves no end, and the step runs again at a
  later open. But a process that is held once its restarts run out (an installed root, or a flow that
  `holdOnExhaustion` names) is saved `ended` then, and waits for a restart.
- A saved state is read when the program first asks for it. One that does not fit the program there does not fail the
  open. It stays as it was saved, for a version that fits. The report names the process and the state, never the value.

Several registries can share one Ledger. `ProcessLedger.recover` takes back only the starts of its own `place`. With a
`root`, it also leaves the starts that have no parent, and the children of every start it leaves, since another registry
started those. It writes nothing about them. `ProcessLedger.foreignStarts` gives their ids. A child and a parent of two
places stop the recovery, as other damaged history does.

A monitor or link sees the live pid just before its operation in Ledger order. A stale observation or
a name without a live pid gives `noproc`. A monitor keeps its ref across retries and watcher restarts.
A new registration inherits no watches. A link joins two pids until either unlinks or ends. Only
`exited` announces a death. A takeover, missing wake or storage failure announces none.

Each Down or trapped Exit goes through the ordinary inbox. The append checks `down:<registration id>`
against the watcher that owns the name, including an owed restart. It checks `exit:<pid>` against the
live pid. A retry uses the same delivery id, so losing an append reply adds no second message.
A direct kill can still interrupt a step while an earlier inbox write waits. An exit to a missing
pid saves a `noproc` receipt. Reusing the same request cannot signal another pid.

The reader reports temporary failures and retries after `recheck`. It reports a permanent `BadRow` and
stops reading. A malformed operation is reported and skipped. A foreground Ledger failure that cannot
be reconciled ends the call with a `ProgramUnavailable` defect. The app supplies its own guards.

## `InboxLedger`

| Name                | Type                         | What it is                                                                                                  |
| ------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `streamOf(name)`    | `(Process.Name) => string`   | A process's inbox stream, `inbox/<process name>`.                                                           |
| `LiveNameAdmission` | Service of `LedgerAdmission` | The live-name admission, for the list an app hands its Ledger.                                              |
| `admission`         | `Layer<LiveNameAdmission>`   | Its layer.                                                                                                  |
| `Slot`              | Schema                       | Program's slot on an entry a step writes: `{ reply: { process, delivery }, at }`.                           |
| `Stamp`             | `LedgerMiddleware` service   | Program's stamp, slot `program`.                                                                            |
| `stamp`             | `Layer<Stamp>`               | Its layer: the step's own process and delivery id from the caller's context, and the time from its `Clock`. |

- **The admission folds the facts inside the append.** An entry on `inbox/<name>` is kept only while the name is live or
  owed a restart. A down name is refused with `down`, any other with `no process`. A name whose facts do not read is
  refused naming it. Every stream not under `inbox/` passes, and the admission never reads an entry's metadata or body.
- **A registered send on the installed runner** uses the issuing process id and the tool key as its send id.
  `ProcessLedger.recover` passes them to the host's `sendFrom` with the original delivery metadata.
  A retry must match the saved sender chain, destination and message. The host keeps an accepted placement
  and the `addressed` inbox entry in one transaction. An exact retry gets the same decision after the name
  changes hands. A refusal writes no message. A failed first lookup has no room. The original senders
  can still find that refusal as verified project members. A receipt says only that the message entered
  the inbox. The host checks the stored message against the receipt before reporting acceptance.
- **A standalone send appends once.** `Process.send` folds the name's facts: a name with no live process and no restart owed fails
  `NoProcess` with nothing appended; a down one waits for its policy's answer, up to `answer`, counted from the first
  read that finds it down; any other gets one append. In a step the entry id is
  `send:<base64url of the sender's process name>:<key>`, a long name carried in parts; outside one it is the caller's
  id, which must be a Ledger entry id. If a signal already took that id, or a previous send moved
  there, the send uses the next free Ledger child id and keeps the original key in its entry type
  `message:<key>`. A signal that finds its id taken follows its own chain of child ids. Repeating
  either call finds its original entry. The admission's `down` makes the send wait again; its `no process` fails
  `NoProcess`.
- **A message that is not JSON** dies at the send with `a message sent on the ledger must be JSON`. The same id sent
  again with another message dies naming the id.
- **The reader pulls only when asked.** It reads the next entry past its cursor, placed after this start's first
  `started`, else waits on the Ledger, or `recheck`, and reads again. The place's own mailbox comes first.
  Only the registration named in an `addressed` entry takes its enclosed message. Readers skip all other
  addressed entries before decoding any input. Unaddressed entries keep the original start boundary.
- **Each entry is an encoded delivery:** its id as the delivery id, its metadata whole, and the `trace` slot's span as a
  link when it holds a non-empty trace id and span id. Its body is read with the program's inputs before the journal
  saves it.
- **A failed Ledger is `ProgramUnavailable`.** A send dies with it. A reader's `Unreachable` or `StorageFailed` is
  reported to Effect's `ErrorReporter` and tried again after `recheck`; a `BadRow` ends the process.
- **The stamp** fills `program` only inside a step; outside one it leaves the slot out. Nothing in the package reads it
  back.

## `SupervisorLedger`

| Name                | Type                                     | What it is                                                          |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------------- |
| `layer`             | `Layer<Supervisor, never, RemoteLedger>` | The Supervisor, keeping each record on `supervisor/<process name>`. |
| `streamOf(process)` | `(string) => string`                     | The stream of one process's records.                                |

- A restart's or a stop's id is its tag, then the pid of the life that died and its count, as `restart:<pid>.2`. A
  takeover's is its tag and its pid, as `taken_over:<pid>`: one life is taken over once. A record sent twice is kept once.
- A raw run's records go under its program's name.
- A Ledger failure is reported to Effect's `ErrorReporter` as `ProgramUnavailable`, and the restart goes on: a lost record
  never costs a restart. A refusal of the Ledger is a defect with itself.
