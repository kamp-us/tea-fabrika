# Errors

Every error the Ledger answers with. Each is a `Schema.TaggedError`, so it crosses a wire as data, and so does an `Exit`
that failed with one. No error carries a body or metadata.

```ts
import {
  AdmissionRefused,
  BadEntry,
  BadRow,
  EmptyTypes,
  Failure,
  IdReused,
  Refusal,
  RevisionConflict,
  StorageFailed,
  TooBig,
  Unreachable,
} from "@kalfa/ledger";
```

## Refusals

A refusal says the Ledger will not keep this entry. A refused append keeps nothing.

| Error              | Fields                                                                                          | When                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `BadEntry`         | `part`: `"stream"`, `"id"`, `"entry"`, `"type"`, `"body"`, `"metadata"` or `"expectedRevision"` | A part of the append is wrong. It names the part, never its content.            |
| `TooBig`           | `bytes`, `limit`                                                                                | The entry counts more bytes than `limits.bytes`.                                |
| `IdReused`         | none                                                                                            | The stream holds this id with another type or body.                             |
| `RevisionConflict` | `expected`, `actual`, both `Revision`                                                           | `expectedRevision` is not the stream's head revision; `actual` is the head now. |
| `AdmissionRefused` | `admission`, `reason`, both text                                                                | An admission refused the entry: its tag's key and its reason.                   |

Which refusal wins, when an append breaks several rules, is [One append, step by step](./append-order.md).

## `Refusal`

`Schema.Union([BadEntry, IdReused, TooBig, AdmissionRefused, RevisionConflict])`, and its type.

## `EmptyTypes`

A read that asked for entries by type and named no type. It has no fields, and its message is
`types must hold at least one type: leave types out to read every entry`. It is a read's own error: it is neither a
refusal nor a failure.

## Failures

A failure says the Ledger could not answer.

| Error           | When                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `Unreachable`   | The Ledger could not be reached. In this package, only the stub raises it: a call whose promise rejected, or a read or list whose body broke. |
| `BadRow`        | A stored row, or an answer across the object call, could not be read back.                                                                    |
| `StorageFailed` | The storage under the Ledger threw.                                                                                                           |

Each has one field, `cause`, a `Hidden.Cause` of `@kalfa/diagnostics/Hidden`:

- In memory it is a `Redacted`, which no rendering shows, since a driver's own error can quote a row. Make one with
  `Redacted.make(cause)`, and read it on purpose with `Redacted.value(error.cause)`.
- In JSON, a failure is its tag and its cause written as the text `<redacted>`. It reads back with an empty hidden
  cause: a wire carries that a cause was held, never what it was.

The memory ledger raises no failure.

## `Failure`

`Schema.Union([Unreachable, BadRow, StorageFailed])`, and its type.
