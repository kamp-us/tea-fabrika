# Values

The ids, entries and settings of the root entry point. Each is an Effect `Schema` with a type of the same name.

```ts
import {
  child,
  defaults,
  Entry,
  EntryId,
  EntryName,
  Metadata,
  NewEntry,
  Placed,
  Position,
  Revision,
  Settings,
} from "@kalfa/ledger";
```

## `EntryId`

A string of 1 to 255 characters of letters, digits, `-`, `_`, `.` and `:`, branded. The writer makes it. Another
package's own id is this type under its own name, with no mapping: `export type ReplyId = EntryId`.

## `EntryName`

A fixed word for `child`, branded: 1 to 209 characters of letters, digits, `-` and `_`.

## `child(name, parent)`

`(name: EntryName, parent: EntryId) => EntryId`. Builds one id from another, so one act can append several entries.
Pure, and for a name and a parent of their types it never fails.

| When `<name>:<parent>` is | It gives                                                                      |
| ------------------------- | ----------------------------------------------------------------------------- |
| 255 characters or fewer   | `<name>:<parent>`                                                             |
| longer                    | `<name>.h:` and the parent's SHA-256 in base64url (43 characters, no padding) |

A plain id's text before its first `:` is its name, and a hashed one's is `<name>.h`. No name holds `.`, so the two
never meet. `child` reads both arguments as their types before it joins them: a name that holds `.` or `:`, or a parent
that is no `EntryId`, sent past the types, throws the `SchemaError` of the decode.

## `Revision`

A whole number from 0, branded: an entry's place in its own stream. `0` is a stream with no entry, and the first entry
is 1.

## `Position`

A whole number from 0, branded: an entry's place in the whole log, across every stream.

## `Metadata`

`Record<string, Json>`: named slots, one per package. The Ledger keeps them and never reads them.

## `NewEntry`

An entry as its writer hands it to `append`.

| Field      | Schema                                   |
| ---------- | ---------------------------------------- |
| `type`     | non-empty string                         |
| `body`     | `Schema.Json`                            |
| `metadata` | `Metadata`, optional; `{}` when left out |

`type` is open text its writer picks, not a `_tag`. `body` and every slot are JSON, so a body typed as a TypeScript
`interface` does not compile, since an interface has no index signature.

## `Entry`

An entry as `read` gives it back: exactly these eight keys.

| Field       | Schema                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------- |
| `id`        | `EntryId`                                                                                       |
| `stream`    | non-empty string                                                                                |
| `revision`  | `Revision`                                                                                      |
| `position`  | `Position`                                                                                      |
| `arrivedAt` | whole number: the Ledger's own clock, in milliseconds since 1970, never lower than the last one |
| `type`      | non-empty string                                                                                |
| `body`      | `Schema.Json`                                                                                   |
| `metadata`  | `Metadata`                                                                                      |

## `Placed`

`Schema.TaggedClass` tagged `Placed`, with `revision: Revision` and `position: Position`: the answer to an append, or
the first answer again for a resend.

## `Settings`

`{ limits: { bytes } }`, with `bytes` a whole number from 1: the most bytes one entry counts, its stream, id, type, body
and metadata as UTF-8 text. The package imports no settings engine: an app reads the value through its own settings and
hands it to a provider's layer.

## `defaults`

`{ limits: { bytes: 2_000_000 } }`, a Cloudflare object's row limit. Every provider's layer takes it when given no
settings.
