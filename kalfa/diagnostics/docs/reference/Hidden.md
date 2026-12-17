# Hidden

Import: `import * as Hidden from "@kalfa/diagnostics/Hidden"`.

The schema for a typed error's cause that may quote a value, and the fixed text written in its place.

## Cause

Schema. A hidden cause: an Effect `Redacted` in memory.

| Codec                                                            | Writes                      | Reads back                                           |
| ---------------------------------------------------------------- | --------------------------- | ---------------------------------------------------- |
| `Schema.toCodecJson`, and the string-tree and Go-style JSON ones | `placeholder`, `<redacted>` | an empty `Redacted`: `Redacted.value` is `undefined` |
| `Schema.toCodecIso`                                              | the `Redacted` itself       | the same `Redacted`                                  |

- The type is `Redacted<unknown>`. A value that is not a `Redacted` does not compile, and fails a check at run time.
- The outward codecs write `<redacted>` whatever the cause was. A `Redacted`'s label is not written either.
- A read of any wire text other than `<redacted>` is refused.
- A cause is made with `Redacted.make(cause)` and read with `Redacted.value(error.cause)`.
- `Schema.optional(Hidden.Cause)` leaves the key out when there is no cause.

```ts
export class StoreFailed extends Schema.TaggedError<
  StoreFailed,
  { readonly brand: unique symbol }
>()("StoreFailed", {
  cause: Hidden.Cause,
}) {}

// The cause is made with `Redacted.make`; `Schema.toCodecJson` of the error writes its `cause` as "<redacted>".
const failed = new StoreFailed({ cause: Redacted.make(new Error("bad value")) });
```

## placeholder

Constant. `"<redacted>"`, typed as that literal. It is Effect's own text for a `Redacted` with no label.
