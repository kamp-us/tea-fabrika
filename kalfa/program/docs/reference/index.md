# Reference

The facts of the package, for looking up while you work. Each page mirrors one entry point or one module of the root. To
learn the package, start with the [tutorial](../tutorials/first-program.md); for a task, see the
[how-to guides](../how-to/index.md).

## The root, `@kalfa/program`

```ts
import { Journal, Process, Program, State, Supervisor, Tool } from "@kalfa/program";
```

| Page | Covers |
| --- | --- |
| [`Program`](./Program.md) | `make`, `inputs`, `outputs`, `init`, `supervise`, the run call, `Step`, `DeliveryId`, `Metadata`, `deliver`, `Listed` and the program types. |
| [`State`](./State.md) | `make`, reads and writes, the JSON form, and two states of one name. |
| [`Journal`](./Journal.md) | The journal service, `Journal.layerMemory`, what is saved and when, and recovery. |
| [`Tool`](./Tool.md) | `make`, uses, `Key`, kept answers, and the tools the core declares. |
| [`Process`](./Process.md) | Starting, ending, finding and sending to processes; exit reasons, links, monitors and timers. |
| [`Supervisor`](./Supervisor.md) | The Supervisor service, its records, and what a restart does. |

## The other entry points

| Import | Page | Holds |
| --- | --- | --- |
| `@kalfa/program/ledger` | [The ledger entry point](./ledger.md) | `JournalLedger`, `ProcessLedger`, `SupervisorLedger`: the journal, the processes and the records on the Ledger. |
| `@kalfa/program/memory` | [The memory entry point](./memory.md) | `SupervisorMemory`: the Supervisor's records in memory. |
| `@kalfa/program/view` | [The view entry point](./view.md) | A view, a page's loop, the output entries and the inbox admission. |

## The rules every entry point shares

- [Failures](./failures.md): typed errors, defects, interrupts, how a process stops, and every defect the package names.
- [Streams](./streams.md): the Ledger streams the package writes and reads.
- [Spans](./spans.md): each span the package makes and its attributes.

## Not for outside use

| Import | What it is |
| --- | --- |
| `@kalfa/program/test` | [The test entry point](./test.md): `step`, one step run alone, and `suite`, the laws every journal passes. Not meant for outside use by the readiness bar. |

`internal/` and the test files are private: they are not entry points. `@kalfa/program/package.json` is exported for
tools that read the manifest.

## Not on main yet

These tickets add to the reference when they land. Each adds the page or section named here.

| Ticket | Adds |
| --- | --- |
| [#2142](https://github.com/kamp-us/tea-fabrika/issues/2142), takeover | A `## Takeover` section on [The ledger entry point](./ledger.md), and the `taken_over` record in [`Supervisor`](./Supervisor.md). |
| [#2143](https://github.com/kamp-us/tea-fabrika/issues/2143), the inbox on the ledger | The reader of `inbox/<process name>` on [The ledger entry point](./ledger.md), and its row in [Streams](./streams.md). |
| [#2146](https://github.com/kamp-us/tea-fabrika/issues/2146), the Cloudflare runner | A new page, `cloudflare.md`, for its entry point, and a row in the table above. |

## Words

The words the package uses, such as process, pid, place, delivery, tool and view, are in
[GLOSSARY.md](../../GLOSSARY.md).
