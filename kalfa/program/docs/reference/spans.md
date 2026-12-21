# Spans

Every span the package makes, with Effect's own calls, to the app's tracer. No span holds a state value, a message,
metadata, a tool's parameters or its answer.

## A process

| Span                                            | When                                                                                                                                       | Attributes                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `program.run`                                   | Each life of a process. A started child's is a root, linked to the start call's span.                                                      | `kalfa.program.name`                                                                                                 |
| `program.init`                                  | The init. A child of the run's, ended before the first step's starts.                                                                      | `kalfa.program.name`, and `kalfa.program.recovered: true` when run again                                             |
| `program.step`                                  | Each step.                                                                                                                                 | `kalfa.program.name`, `kalfa.program.delivery` (its delivery id), and `kalfa.program.recovered: true` when run again |
| `program.outputs`                               | Each outputs run.                                                                                                                          | `kalfa.program.name`                                                                                                 |
| `program.read`, `program.set`, `program.update` | Each state call.                                                                                                                           | `kalfa.program.name`, `kalfa.program.state`                                                                          |
| `program.restart`                               | Each restart of a supervised process, linked to the span of the last init or step of the life before. Each life has its own `program.run`. | `kalfa.program.name`, `kalfa.program.restarts`, `kalfa.program.defect` (the defect's class)                          |

A timeout's `program.step` links to the span of the step or the init that started its timer, by ids kept with the timer,
so the link holds in a later life.

## Tools

Each tool use is a span named with the tool's name, a child of its step's.

| Attribute                | Value                                                   |
| ------------------------ | ------------------------------------------------------- |
| `kalfa.program.name`     | The program's name.                                     |
| `kalfa.program.tool`     | The tool's name.                                        |
| `kalfa.program.delivery` | The step's delivery id.                                 |
| `kalfa.program.key`      | The use's key.                                          |
| `kalfa.program.saved`    | `true` when the answer was given back from the journal. |

## Processes

Each process call is one span. Inside a step, the tool's span is the call's and gets the attributes.

| Span                                        | Attributes                                                                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `program.startChild`                        | `kalfa.program.process` (the target), `kalfa.program.caller` when a process called, `kalfa.program.pid` when the answer has one |
| `program.terminateChild`                    | `kalfa.program.process`, `kalfa.program.caller`                                                                                 |
| `program.whereis`                           | `kalfa.program.process`                                                                                                         |
| `program.send`                              | `kalfa.program.process`, `kalfa.program.caller`                                                                                 |
| `program.link`                              | `kalfa.program.process`, `kalfa.program.caller`                                                                                 |
| `program.unlink`                            | `kalfa.program.pid` (the target), `kalfa.program.caller`                                                                        |
| `program.exit`                              | `kalfa.program.pid`, `kalfa.program.caller`, `kalfa.program.signal`                                                             |
| `program.monitor`                           | `kalfa.program.process`, `kalfa.program.caller`, `kalfa.program.ref`                                                            |
| `program.demonitor`                         | `kalfa.program.caller`, `kalfa.program.ref`                                                                                     |
| `program.startTimer`, `program.cancelTimer` | `kalfa.program.name`                                                                                                            |

`kalfa.program.caller` is there only when a process called.

## MCP calls

[`ProgramMcp.server`](./mcp.md) makes one `program.mcp.server` span for the build, including a failed build.
Each routed send or read makes one `program.mcp.call` span, including a refusal. Neither span adds attributes.

[`Stdio.open`](./mcp.md#serving-over-stdio-on-node) makes one `program.mcp.open` span on the host.
The accepted pipe's `program.mcp.pipe` span links to that opening span by trace id, span id and sampled flag.
Both spans have empty attributes. Tool calls stay on the opening host.

## On the Ledger

The journal's reads and appends are the Ledger's own `ledger.read` and `ledger.append` spans, to the tracer of the code
that opened the process. No span is ever an entry on a journal stream.

## The Cloudflare runner

| Span                      | When                                                                                                                                                          | Attributes                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `program.cloudflare.wake` | Each wake of a [runner object](./cloudflare.md#a-wake), a wake with nothing to do among them. Every `program.run` and `program.step` of the wake is under it. | `kalfa.program.cloudflare.cause` (`start`, `ledger` or `alarm`), `kalfa.program.place`, `kalfa.program.cloudflare.hosted` (the rows it read), `kalfa.program.cloudflare.taken` (the inbox entries it handled) |

A wake the platform cuts ends its span with no counts.
