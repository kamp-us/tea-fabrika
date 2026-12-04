# `Format`

`@kalfa/transport` exports `Format`, the service every stream function asks for each frame, its one Layer, and
`TraceState`.

```ts
import { Format, TraceState } from "@kalfa/transport";
```

## `Format`

A service of three calls:

| Call                  | Shape                               | Does                                    |
| --------------------- | ----------------------------------- | --------------------------------------- |
| `codecFor(schema)`    | `Schema.Codec<A, unknown>`          | How a value of the schema becomes data. |
| `write(notification)` | `Effect<Frame, FormatError>`        | How data becomes a frame.               |
| `read(frame)`         | `Effect<Notification, FormatError>` | How a frame becomes data.               |

A notification is `{ method, value, trace }`: a method word, a value already written by `codecFor`, and an
`Option<Tracer.ExternalSpan>`. Another format is another Layer of `Format`; no stream function changes.

## `Format.layerJsonRpc`

`Layer<Format>`. JSON-RPC 2.0, one notification in each frame:

```text
{"jsonrpc":"2.0","method":"value","params":{"value":{"_tag":"Progress","done":3,"of":10},"_meta":{"traceparent":"00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"}}}
```

- The stream functions write the method word `value`. The hello writes `challenge`, `hello` and `answer`. `decode`
  refuses any other word with `FormatError` of `method`.
- The value is under `params.value`, never spread into `params`, so a bare string, a number or a value with its own
  `_meta` key all fit.
- The value is written by Effect's JSON codec (`Schema.toCodecJson`): a `BigInt` is a string, a `Uint8Array` is base64,
  and `-0` is written `0`. Each schema's codec is built once, and held only while the app holds its schema.
- A frame has no `id`, `result` or `error`. One that has any of them, is not one notification, or has no
  `params.value` fails `read` with `FormatError` of `message`. Text that is no JSON fails with `text`.
- `write` of data no JSON holds (a `BigInt`, a cycle) fails with `FormatError` of `value`. The stream functions never
  reach it, since the codec writes only JSON.

## The trace on the wire

The trace is `params._meta.traceparent`, with `params._meta.tracestate` beside it when there is one, as MCP carries
trace context. A frame with no trace holds neither key.

- A trace id shorter than 32 digits is written padded on the left with zeros.
- An id that is no W3C id (a capital letter, a dash, the wrong length, all zeros) writes no trace key at all.
- A `tracestate` that is empty, longer than 512 characters or not printable ASCII is dropped, and its trace still
  crosses.
- A frame with a broken `traceparent` reads as a value with no trace, never an error.

## `TraceState`

`Context.Service<TraceState, string>`. The W3C `tracestate` has no field on Effect's `ExternalSpan`, so a read trace
keeps it in the span's `annotations` under this key, and a written trace reads it from there.
