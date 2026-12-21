# The MCP entry point

`ProgramMcp.server` offers a program's ordinary inputs to a harness. Building the server starts no process and opens no connection.

```ts
import * as ProgramMcp from "@kalfa/program/mcp";

const build = ProgramMcp.server(review, { sender, check, send, read });
```

Use the declaration from [`Program.make`](./Program.md), or `Program.binding(program).declaration` for a bound program.
The returned `Server` pairs the program's `name` with `registrations`, an Effect layer for `McpServer`. Supply both to the transport.

## What a harness sees

Each input supplies its tag, its schema's `description` annotation and one argument named `data`.
For example, the `note` tool on `review` can appear as `mcp__review__note`. Given a body of
`Schema.Struct({ line: Schema.NumberFromString })`, the arguments `{ data: { line: "7" } }`
send `{ _tag: "note", data: { line: 7 } }`. Use `{ data: {} }` for an empty struct.

Programs with outputs also offer `read` with empty arguments. Without outputs, an input named `read` is an ordinary send.

## What the host supplies

Bind the callbacks to one trusted sender and the same target process for the connection's life.

| Field                          | Contract                                                                                                                                                                                                               |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sender`                       | The identity established by the host before opening the connection.                                                                                                                                                    |
| `check(sender, action)`        | Run the same current permission check as for a person. The action is `{ _tag: "send", tag }` or `{ _tag: "read" }`. Return an Effect of `false` if authority is unavailable.                                           |
| `send(sender, message, trace)` | Check final admission and hand over the decoded message. Complete the Effect at admission. Each repeat is a fresh send. Only string values of `callId` and `claudecode/toolUseId` from request metadata reach `trace`. |
| `read(sender)`                 | Required for programs with outputs. Return an Effect of the latest projection. Only declared fields are encoded.                                                                                                       |

Check final admission in both `send` and `read`. If the permission changed, fail the Effect with
`Effect.fail<"not_allowed">("not_allowed")` before delivering anything or fetching output.

Listing grants no access. Every call checks permission before reading arguments or touching the process.
Success is `{ _tag: "taken" }`, with `output` in JSON form for a read. A refusal is `{ _tag: "refused", reason }`.
Both the structured response and the text response carry this answer.

| Reason        | When                                                                     |
| ------------- | ------------------------------------------------------------------------ |
| `not_allowed` | The first check or final admission denied the action.                    |
| `bad_input`   | Arguments fail decoding, including extra struct fields.                  |
| `no_process`  | The host's send or read failed with [`Process.NoProcess`](./Process.md). |

## Build failures

[Inspection](./Program.md) can fail with `Program.InvalidProgram`. A tool that cannot be listed fails the entire build with
`ProgramMcp.NotListable`, which names the `tag` and one `reason`. A bad program name identifies the first tool.
If the program has no tools, the tag is the empty string.

| Reason           | When                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bad_name`       | The program name or tag contains anything outside ASCII letters, digits, underscores and hyphens, a tag is empty, or the full `mcp__program__tag` exceeds the client's 64-character limit. |
| `name_clash`     | An input and the output reader both need the name `read`.                                                                                                                                  |
| `no_description` | An input lacks a nonblank description.                                                                                                                                                     |
| `no_json_schema` | Conversion failed or produced a malformed schema or an unresolved reference.                                                                                                               |
| `open_schema`    | A value in the arguments can be arbitrary JSON, including inside an array, record or alternative.                                                                                          |
