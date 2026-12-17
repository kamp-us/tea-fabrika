# Spans

Every provider builds its calls through one core, so each provider's spans have the same names and attributes. Each
span carries `messaging.system.name` `kalfa.ledger`. With the tracer off (`Effect.withTracerEnabled(false)`), no span is
made.

A stream name, an id and a type are names, so they go into spans, and no secret may be one. A body, metadata and a
slot's value never do, and no log line holds them either.

## The calls

| Span                 | Made by                                | Lasts                                     |
| -------------------- | -------------------------------------- | ----------------------------------------- |
| `ledger.append`      | each `append`, also when it is refused | the append                                |
| `ledger.transaction` | each `transaction`                     | the transaction                           |
| `ledger.read`        | each `read`                            | the read's whole life, whatever its pages |
| `ledger.wait`        | each `wait`                            | as long as the wait                       |
| `ledger.streams`     | each `streams`                         | the list's whole life, whatever its pages |

A `follow` makes no span of its own in one process: it is a `read`, then a `wait`, then a `read`, and each makes its
own span.

### `ledger.append` and `ledger.read`

The messaging names of OpenTelemetry: `messaging.operation.name`, `messaging.operation.type`,
`messaging.destination.name` (the stream), `messaging.message.id` (the id) and `messaging.batch.message_count` (the
entries a read gave). `kalfa.ledger.*` holds the rest: the entry's type, the expected revision, the bytes, the answer,
the revision and position, the limit, the actual revision, `after`, the types, and the admission that refused.

- An attribute is set only once the check for its value has passed.
- `error.type` is the refusal's `_tag` when the call failed, or the failure's, and the span ends failed.
- A refused append's span by an admission sets `error.type` `AdmissionRefused` and `kalfa.ledger.admission` to the
  key, and has no answer, revision or position. A broken admission sets `error.type` `_OTHER`. The reason goes into no
  span and no log line.

### `ledger.transaction`

`messaging.operation.name` `transaction`, and no operation type, since none of the messaging types fits a transaction.

- `messaging.batch.message_count` is the entries it kept. A resend and a refused append count none. An admission's
  charges count, since they are entries.
- A transaction that gave up sets `error.type` to the thrown refusal's `_tag`, or `_OTHER` for a defect, and ends
  failed. A refused one by an admission sets `kalfa.ledger.admission` too.
- No stream, id, body or metadata goes on it, and the appends inside make no `ledger.append` span.

### `ledger.wait`

`messaging.operation.name` `wait`, `kalfa.ledger.after`, `messaging.destination.name` when the stream is a name an append
would take, and `kalfa.ledger.revision`, the revision answered. An interrupted wait ends its span interrupted. No
operation type: a wait answers a revision, not a message.

### `ledger.streams`

`messaging.operation.name` `streams`, `kalfa.ledger.prefix` when the prefix is text with no lone surrogate, and
`kalfa.ledger.stream_count`, the names given. A list its caller stops early still ends its span, counting the names of
the pages it took. No operation type.

## Stamps and admissions

Neither makes a span of its own. A stamped append is the provider's one `ledger.append`, and the fills run before it,
outside it. An admission and its appends make no span.

## On Cloudflare

### The stub

A stub's `follow` is its reads and waits, each with its own span. Each stub call ends one span, `ledger.<call>` (`ledger.append`, `ledger.read`, `ledger.wait`, `ledger.streams`), of kind
`client`:

| Attribute         | Value                                                     |
| ----------------- | --------------------------------------------------------- |
| `rpc.system.name` | `workers_rpc`                                             |
| `rpc.method`      | `Ledger/<call>`                                           |
| `server.address`  | the Ledger object's name                                  |
| `error.type`      | when it failed: the error's tag, or `_OTHER` for a defect |

- A read's and a list's span lasts their stream. A wait's covers every call it made.
- It holds no stream, id, type, body or metadata.
- Each call record carries the span's W3C `traceparent`, so the Ledger object's own spans, which hold the names, are its
  children. With tracing off, a record carries none.

### In the Ledger object

- A parked wait's `ledger.wait` span holds `kalfa.ledger.reader` and `kalfa.ledger.answer`, `ready` or `parked`.
- Each wake is one `ledger.wake` span with the reader, the stream and the revision, in the trace of the call that wrote,
  with `error.type` when the wake failed (`TimeoutError` for one past its timeout).
- A take-out that fails, and a parked row that does not read back, are each marked on one `ledger.wake` span with no
  reader, which ends failed (`BadRow` for the row), and dropped there.
- Each delivery of a follow is one `ledger.push` span, in the trace of the call that wrote, a sibling of its
  `ledger.wake` spans: `messaging.operation.name` `push`, `messaging.operation.type` `send`,
  `messaging.destination.name` (the stream), `kalfa.ledger.reader`, `kalfa.ledger.after` and
  `messaging.batch.message_count`, the entries it pushed. It holds no id, type or body. A delivery that failed ends it
  failed with `error.type`; a read of the rows due that fails, and a row that does not read back, are each marked on
  one `ledger.push` span with no reader, and dropped there.

### Over a connection

The command's `follow` ends one `ledger.follow` span of kind `client` once its `Follow` frame is sent, not when the
follow ends: a follow lasts as long as the page that holds it.
