# `Supervisor`

The service that records each restart, each stop and each takeover of a supervised process. It decides nothing: the
restart policy given to [`Program.supervise`](./Program.md#supervise) decides, and a takeover is never restarted.

```ts
import { Supervisor } from "@kalfa/program";
```

## `Supervisor`

`Context.Service` keyed `@kalfa/program/Supervisor`. It has no default, so a supervised program run without one does
not compile. The app picks where the records go.

| Call            | Type                      |
| --------------- | ------------------------- |
| `record(entry)` | `(Entry) => Effect<void>` |

| Layer                                                  | Where the records go                                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `SupervisorMemory.layer`, from `@kalfa/program/memory` | In memory. See [The memory entry point](./memory.md).                                       |
| `SupervisorLedger.layer`, from `@kalfa/program/ledger` | On `supervisor/<process name>`. See [The ledger entry point](./ledger.md#supervisorledger). |

## Records

| Schema                 | Fields                                                          |
| ---------------------- | --------------------------------------------------------------- |
| `Supervisor.Restart`   | `restart { program, process, pid, restarts, reason, wait, at }` |
| `Supervisor.Stop`      | `stop { program, process, pid, restarts, reason, at }`          |
| `Supervisor.TakenOver` | `taken_over { program, process, pid, at }`                      |
| `Supervisor.Entry`     | `Restart \| Stop \| TakenOver`                                  |
| `Supervisor.Defect`    | `defect { class }`: the defect case of the exit reason.         |

| Field      | What it holds                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `program`  | The program's name.                                                                                                                               |
| `process`  | The process name, or the program's name for a raw run call.                                                                                       |
| `pid`      | The pid of the life that died, or that was taken over.                                                                                            |
| `restarts` | Not on a takeover. For a restart, its number since the policy last counted from zero: 1, 2, and on. For a stop, how many restarts came before it. |
| `reason`   | The defect, named by its class, never its message.                                                                                                |
| `wait`     | The Schedule's delay before the new life, in milliseconds.                                                                                        |
| `at`       | When the life stopped, by the app's clock. Never used to decide anything.                                                                         |

The type of one record is `typeof Supervisor.Entry.Type`.

## What a restart does

- **A defect restarts the process.** It starts again on its own journal once the Schedule's delay has passed, so the step
  that died runs again first and nothing confirmed runs twice. The Schedule is handed the `Cause` the life died with,
  whole.
- The input is read once, one message at a time, so a restart loses no message and sends none twice. A message handed in
  with `deliver` keeps its delivery id across a restart.
- **A typed error never restarts anything.** Neither does the input's own failure, typed or a defect, nor a hard stop,
  one during the Schedule's wait among them. Each ends the stream as it would with no supervision.
- **A takeover never restarts anything.** A life whose journal was opened again elsewhere dies of
  [`Journal.TakenOver`](./Journal.md#journaltakenover): one `taken_over` record is written, the stream fails with that
  `Cause`, unchanged, and the Schedule is not asked. See [Takeover](./ledger.md#takeover).
- **When the Schedule ends,** the process stops and waits for a person: the stream fails with that defect's `Cause`,
  unchanged, and no timer starts it again.
- **Each process counts its own restarts,** and counts again from zero once a restarted process gets past the step it
  ran again. So a step that dies on every run still runs the Schedule out, and a process that dies now and then, with good
  steps between, never does.
- A supervised child keeps its journal key across its restarts, and its timers. Each life is a new pid with no links.
- A supervised process that a signal ends is not restarted.
- Each restart is a `program.restart` span. See [Spans](./spans.md).
