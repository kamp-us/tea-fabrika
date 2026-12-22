# Reference

The facts of the package, for looking up while you work. Each page mirrors one entry point or one module of the root. To
learn the package, start with the [tutorial](../tutorials/first-program.md); for a task, see the
[how-to guides](../how-to/index.md).

## The root, `@kalfa/program`

```ts
import { Journal, Process, Program, State, Supervisor, Tool } from "@kalfa/program";
```

| Page                            | Covers                                                                                                                                              |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`Program`](./Program.md)       | `make`, `inputs`, `outputs`, `init`, `supervise`, the run call, `Step`, `DeliveryId`, `Metadata`, `deliver`, `Listed`, `say` and the program types. |
| [`State`](./State.md)           | `make`, reads and writes, the JSON form, and two states of one name.                                                                                |
| [`Journal`](./Journal.md)       | The journal service, `Journal.layerMemory`, `Journal.TakenOver`, what is saved and when, and recovery.                                              |
| [`Tool`](./Tool.md)             | `make`, uses, `Key`, kept answers, and the tools the core declares.                                                                                 |
| [`Process`](./Process.md)       | Starting, ending, finding and sending to processes; exit reasons, links, monitors and timers.                                                       |
| [`Supervisor`](./Supervisor.md) | The Supervisor service, its records, and what a restart does.                                                                                       |

## The other entry points

| Import                      | Page                                          | Holds                                                                                                                                                                           |
| --------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/program/ledger`     | [The ledger entry point](./ledger.md)         | `InboxLedger`, `JournalLedger`, `ProcessLedger`, `SupervisorLedger`: the inbox, the journal, the processes and the records on the Ledger, and [Takeover](./ledger.md#takeover). |
| `@kalfa/program/mcp`        | [The MCP entry point](./mcp.md)               | `server`, `Server` and `NotListable`. Offer declared inputs and the latest output with a permission check on every call.                                                        |
| `@kalfa/program/memory`     | [The memory entry point](./memory.md)         | `SupervisorMemory`: the Supervisor's records in memory.                                                                                                                         |
| `@kalfa/program/view`       | [The view entry point](./view.md)             | A view, a page's loop, the output entries and the inbox admission.                                                                                                              |
| `@kalfa/program/cloudflare` | [The Cloudflare entry point](./cloudflare.md) | `RunnerObject`, `start`, `Settings` and `defaults`: the runner, a Durable Object that hosts processes and sleeps between wakes.                                                 |

## The rules every entry point shares

- [Failures](./failures.md): typed errors, defects, interrupts, how a process stops, and every defect the package names.
- [Streams](./streams.md): the Ledger streams the package writes and reads.
- [Spans](./spans.md): each span the package makes and its attributes.

## Not for outside use

`internal/` and the test files are private: they are not entry points. `@kalfa/program/package.json` is exported for
tools that read the manifest.

## Words

The words the package uses, such as process, pid, place, delivery, tool and view, are in
[the glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/program/GLOSSARY.md).
