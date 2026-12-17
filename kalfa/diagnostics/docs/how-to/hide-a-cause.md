# How to hide an error's cause

Use this when a typed error holds a cause that may quote a value, such as a secret store's client error that repeats
what it read. The cause stays in memory for your own code. Every codec that writes outward writes the fixed text
`<redacted>` instead.

## Give the error a hidden cause

Type the field as `Hidden.Cause`, and wrap the cause with `Redacted.make` when you make the error:

```ts
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Redacted, Schema } from "effect";

export class StoreFailed extends Schema.TaggedError<
  StoreFailed,
  { readonly brand: unique symbol }
>()("StoreFailed", {
  cause: Hidden.Cause,
}) {}

// The cause is made with `Redacted.make`; `Schema.toCodecJson` of the error writes its `cause` as "<redacted>".
const failed = new StoreFailed({ cause: Redacted.make(new Error("bad value")) });
```

A cause that is not a `Redacted` does not compile.

## Check what goes out

Encode the error with `Schema.toCodecJson`, as a socket or a log file does:

```ts
const written = Schema.encodeSync(Schema.toCodecJson(StoreFailed))(failed);
// { _tag: "StoreFailed", cause: "<redacted>" }
```

The output is the same whatever the cause was. If you gave the `Redacted` a label, the label is not written either.
Encode with the codec, not `JSON.stringify`: `JSON.stringify` writes a labeled cause as `<redacted:label>`.

## Read the cause on purpose

Inside the process, read the cause with `Redacted.value`:

```ts
const original = Redacted.value(failed.cause);
```

A copy read back from JSON holds no cause: `Redacted.value` gives `undefined`, since the value never left the process.
Any wire text other than `<redacted>` is refused when read back.

## Make the cause optional

If the error does not always have a cause, use `Schema.optional(Hidden.Cause)`. With no cause, the key is left out of
the JSON:

```ts
class LookupFailed extends Schema.TaggedError<LookupFailed, { readonly brand: unique symbol }>()(
  "LookupFailed",
  {
    cause: Schema.optional(Hidden.Cause),
  },
) {}

const withoutCause = Schema.encodeSync(Schema.toCodecJson(LookupFailed))(new LookupFailed({}));
// { _tag: "LookupFailed" }
```

## Show the user a line, not the cause

A user should see what went wrong and what to do, never the cause. Give the error a diagnostic, as
[Carry a diagnostic on an error](./carry-a-diagnostic.md) shows, and write its message without the value. The command
prints that diagnostic's line, as [Show a diagnostic's line](./show-a-diagnostic.md) shows.

See [`Hidden` in the reference](../reference/Hidden.md) and
[About hidden causes](../explanation/about-hidden-causes.md) for why `Schema.Redacted` alone is not enough.
