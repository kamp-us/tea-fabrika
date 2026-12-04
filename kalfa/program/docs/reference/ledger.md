# The ledger entry point

The inbox, the journal, the processes and the Supervisor's records, each kept on the Ledger.

```ts
import { InboxLedger, JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
```

Each layer asks only for the `RemoteLedger` from `@kalfa/ledger`, so it runs the same over a connection as in memory,
and a layer that gives the full `Ledger` gives it too. The entry point imports the Ledger's service, types and errors,
never a Ledger layer: the app picks one. The streams it writes are listed in [Streams](./streams.md).

## `JournalLedger`

| Name | Type | What it is |
| --- | --- | --- |
| `layer(settings?)` | `Layer<Journal, never, RemoteLedger>` | The journal on the Ledger. |
| `Settings` | Schema `{ conflicts }` | `conflicts` is the most conflicts in a row one save takes, a whole number of 1 or more. |
| `defaults` | `Settings` | `{ conflicts: 5 }`. |
| `ProgramUnavailable` | Tagged error | The journal could not keep a process's steps. |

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
- A save the Ledger refuses, such as one past its size limit, ends the process with that refusal as the defect.
- **One key is open once.** A second open of a key still open in the same layer dies with
  `the journal stream <stream> is open already in this layer`. The key is free again once the first open's scope closes.
- Settings that do not decode die when the layer is built.
- The Ledger's own `ledger.read` and `ledger.append` spans for the journal's calls go to the tracer of the code that
  opened the process. No span is ever an entry on a journal stream.

### `ProgramUnavailable`

`ProgramUnavailable { reason }`, tag `ProgramUnavailable`. `reason` is the Ledger's own failure, `Unreachable`,
`StorageFailed` or `BadRow`, or the last `RevisionConflict`. It is the error's `cause` too. Its message is
`the program's journal could not be kept: <reason tag>`. A `BadRow` reads the same way each time.

## `ProcessLedger`

| Name | Type | What it is |
| --- | --- | --- |
| `layer({ place, recheck?, answer? })` | `Layer<Process, never, RemoteLedger>` | Every child of this place, run as `Process.layerMemory` runs them, with each life's facts on the Ledger and each process reading its inbox. The place is required. |
| `readRegistry` | `Effect<ReadonlyArray<Registered>, ProgramUnavailable, RemoteLedger>` | Every live process on the ledger, sorted by process name. |
| `streamOf(name)` | `(Process.Name) => string` | A process's facts stream, `processes/<process name>`. |
| `Started` | Schema | `started { pid, process, program, parent?, place, journal }` |
| `Exited` | Schema | `exited { pid, reason, down? }`, `reason` being `normal`, `shutdown`, `killed` or `defect { class }`; `down: true` only beside a defect, when the name waits for its restart policy. |
| `Owed` | Schema | `owed { pid }`: the policy said yes, and a restart is owed. |
| `Ended` | Schema | `ended { pid }`: the name ended with no live pid, after a no or a stop while down or owed. |
| `Fact` | Schema | `Started \| Exited \| Owed \| Ended` |
| `Settings` | Schema | `{ recheck, answer }`, each duration text: how long the inbox reader goes with no wake before it reads again, and how long a send to a down name waits. |
| `defaults` | `Settings` encoded | `{ recheck: "10 seconds", answer: "10 seconds" }`. |
| `Registered` | Schema and type | `{ process, pid, place, program }` |

- **Facts per life.** When a life is ready, its stream gets a `started` fact. `parent` is the process that started
  it, by name and pid, left out when the app did. `journal` is the key its journal is opened under. When the life ends,
  the stream gets an `exited` fact. A supervised life that dies on a defect gets `exited` with `down: true`, then `owed`
  when its restart policy says yes, or `ended` when it says no or the name is stopped while down or owed.
- Time and sender are never fields: the entry says them. Args stay in the journal.
- **A fact sent twice is kept once.** Its id is its tag and its pid, as `started:<pid>`.
- **Every place answers alike.** `whereis` reads the name's facts stream on every call: the newest `started` is the live
  pid, unless a later fact about its pid ended it. `readRegistry` lists every stream under `processes/` and folds each.
- **Every sent `started` gets its `exited`.** A life that ends while its `started` append is still out, or after one that
  failed but was kept, still gets its `exited`. An `exited` whose `started` was never kept stands alone, and the fold
  ignores it.
- **A failed Ledger is `ProgramUnavailable`,** never tried again. A `started` that fails ends that life, so a plain child
  answers `not_started` and a supervised one restarts. An `exited` that fails is reported to Effect's `ErrorReporter`,
  and the process ends or restarts as it would have. `readRegistry` fails with it; `whereis` dies with it.
- **A broken entry is loud.** These end `readRegistry` and `whereis` with a defect naming the stream:
  - a stream under `processes/` whose name is no process name: `the stream <stream> is under processes/ but names no process`;
  - an entry no fact schema reads: `the facts stream <stream> holds an entry no fact reads, at <revision>`;
  - a `started` that names another process: `the facts stream <stream> holds a started of <process>, at <revision>`.

- **Each process reads its inbox,** `inbox/<process name>`, as its input, and `send` appends to it. See
  [`InboxLedger`](#inboxledger) and [How to feed a process from its inbox](../how-to/feed-a-process-from-its-inbox.md).
- Settings that do not decode die when the layer is built, naming the setting.

## `InboxLedger`

| Name | Type | What it is |
| --- | --- | --- |
| `streamOf(name)` | `(Process.Name) => string` | A process's inbox stream, `inbox/<process name>`. |
| `LiveNameAdmission` | Service of `LedgerAdmission` | The live-name admission, for the list an app hands its Ledger. |
| `admission` | `Layer<LiveNameAdmission>` | Its layer. |
| `Slot` | Schema | Program's slot on an entry a step writes: `{ reply: { process, delivery }, at }`. |
| `Stamp` | `LedgerMiddleware` service | Program's stamp, slot `program`. |
| `stamp` | `Layer<Stamp>` | Its layer: the step's own process and delivery id from the caller's context, and the time from its `Clock`. |

- **The admission folds the facts inside the append.** An entry on `inbox/<name>` is kept only while the name is live or
  owed a restart. A down name is refused with `down`, any other with `no process`. A name whose facts do not read is
  refused naming it. Every stream not under `inbox/` passes, and the admission never reads an entry's metadata or body.
- **A send appends once.** `Process.send` folds the name's facts: a name with no live process and no restart owed fails
  `NoProcess` with nothing appended; a down one waits for its policy's answer, up to `answer`, counted from the first
  read that finds it down; any other gets one append. In a step the entry id is
  `send:<base64url of the sender's process name>:<key>`, a long name carried in parts; outside one it is the caller's
  id, which must be a Ledger entry id. The admission's `down` makes the send wait again; its `no process` fails
  `NoProcess`.
- **A message that is not JSON** dies at the send with `a message sent on the ledger must be JSON`. The same id sent
  again with another message dies naming the id.
- **The reader pulls only when asked.** It reads the next entry past its cursor, placed after this start's first
  `started`, else waits on the Ledger, or `recheck`, and reads again. The place's own mailbox comes first.
- **Each entry is an encoded delivery:** its id as the delivery id, its metadata whole, and the `trace` slot's span as a
  link when it holds a non-empty trace id and span id. Its body is read with the program's inputs before the journal
  saves it.
- **A failed Ledger is `ProgramUnavailable`.** A send dies with it. A reader's `Unreachable` or `StorageFailed` is
  reported to Effect's `ErrorReporter` and tried again after `recheck`; a `BadRow` ends the process.
- **The stamp** fills `program` only inside a step; outside one it leaves the slot out. Nothing in the package reads it
  back.

## `SupervisorLedger`

| Name | Type | What it is |
| --- | --- | --- |
| `layer` | `Layer<Supervisor, never, RemoteLedger>` | The Supervisor, keeping each record on `supervisor/<process name>`. |
| `streamOf(process)` | `(string) => string` | The stream of one process's records. |

- A record's id is its tag, then the pid of the life that died and its count, as `restart:<pid>.2`, so a record sent
  twice is kept once.
- A raw run's records go under its program's name.
- A Ledger failure is reported to Effect's `ErrorReporter` as `ProgramUnavailable`, and the restart goes on: a lost record
  never costs a restart. A refusal of the Ledger is a defect with itself.
