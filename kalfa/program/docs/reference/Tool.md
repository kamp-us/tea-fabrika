# `Tool`

Outside work a step does, such as posting a comment, declared once, whose answer the journal keeps.

```ts
import { Tool } from "@kalfa/program";
```

## `make`

```ts
Tool.make(name, { parameters, success?, error?, execute }): Tool<Name, P, S, E, R>
```

| Option       | Type                                    | What it is                                                                |
| ------------ | --------------------------------------- | ------------------------------------------------------------------------- |
| `name`       | a string                                | The tool's name, kept with each answer and on its span.                   |
| `parameters` | `Saving`                                | The schema of what a use takes.                                           |
| `success`    | `Saving`                                | The schema of a use's success. `Schema.Void` when left out.               |
| `error`      | `Saving`                                | The schema of the typed errors a use keeps. `Schema.Never` when left out. |
| `execute`    | `(params, key: Key) => Effect<S, E, R>` | The outside work. It gets the parameters and the use's key.               |

`Saving` is `Schema.Codec<any, any, never, never>`: a schema whose encoding and decoding need no service, so any
journal can keep it.

Calling the tool, `tool(params)`, gives one use: an `Effect<S, E, R>`, typed by the schemas and by what `execute`
requires. A tool also carries `name`, `parameters`, `success` and `error`.

## Uses

- Each time a step yields a tool is one use. A step's uses are numbered from 1 in the order they start, so a step that
  runs again numbers them the same way, two side by side included.
- The first time a use runs, its success, or a typed error the tool lists, is kept on the journal before the use ends,
  in its JSON form with the tool's name and parameters.
- A step that runs again after a stop gets each kept answer back in order, and `execute` does not run.
- A defect or an interrupt keeps nothing, so that use runs again with the same key.

## `Key`

Branded schema for a use's key: `tool-<n>:<delivery id>`, or `tool-<n>.h:` and the base64url SHA-256 of the delivery
id when that is longer than 255 characters.

- It is a Ledger entry id as it is: 1 to 255 letters, digits, `-`, `_`, `.` and `:`.
- It is the same each time that use runs, and differs for every other use in the process.
- The delivery id is unique within one process, not across processes, and so is the key.

## Defects

| When                                                                   | Defect                                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A tool is used in an init, an output or plain code                     | `tool <name> was used outside a step`                                           |
| A step run again uses another tool where its first run used a kept one | `program <program>: step <id> used tool <tool> where its first run used <tool>` |
| A kept answer no longer fits the tool's schema                         | a defect at that use                                                            |

## The tools the core declares

Inside a step, these calls of [`Process`](./Process.md) are tools, so a step run again gets their first answers and
does nothing twice: `startChild`, `terminateChild`, `whereis`, `send`, `exit`, `monitor` and `demonitor`. A timer's start
in a step is a use the core declares, `program.startTimer`.

## Testing

A test fakes a tool by providing the service its `execute` requires. A tool has no layer of its own.
