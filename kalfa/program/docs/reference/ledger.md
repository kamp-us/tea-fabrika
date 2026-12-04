# The ledger entry point

The journal, the processes and the Supervisor's records, each kept on the Ledger.

```ts
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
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
`the program's journal could not be kept: <reason tag>`. Code that retries checks `BadRow` first and never retries it.

## `ProcessLedger`

| Name | Type | What it is |
| --- | --- | --- |
| `layer({ place })` | `Layer<Process, never, RemoteLedger>` | Every child of this place, run as `Process.layerMemory` runs them, with each life's facts on the Ledger. The place is required. |
| `readRegistry` | `Effect<ReadonlyArray<Registered>, ProgramUnavailable, RemoteLedger>` | Every live process on the ledger, sorted by process name. |
| `streamOf(name)` | `(Process.Name) => string` | A process's facts stream, `processes/<process name>`. |
| `Started` | Schema | `started { pid, process, program, parent?, place, journal }` |
| `Exited` | Schema | `exited { pid, reason }`, `reason` being `normal`, `shutdown`, `killed` or `defect { class }`. |
| `Fact` | Schema | `Started \| Exited` |
| `Registered` | Schema and type | `{ process, pid, place, program }` |

- **Two facts per life.** When a life is ready, its stream gets a `started` fact. `parent` is the process that started
  it, by name and pid, left out when the app did. `journal` is the key its journal is opened under. When the life ends,
  the stream gets an `exited` fact.
- Time and sender are never fields: the entry says them. Args stay in the journal.
- **A fact sent twice is kept once.** Its id is its tag and its pid, as `started:<pid>`.
- **Every place answers alike.** `whereis` reads the name's facts stream on every call: the newest `started` is the live
  pid, unless its pid has an `exited`. `readRegistry` lists every stream under `processes/` and folds each.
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
