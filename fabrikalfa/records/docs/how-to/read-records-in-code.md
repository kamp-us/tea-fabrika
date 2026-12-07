# Read records in code

Use the `Records` service when a program, not a person, needs the kinds or a kind's records.

1. Import `Records` from `@kalfa/records/Records`.
2. Provide `Records.layer({ version, repo, here })`. It needs only `FileSystem` and `Path`. `repo` is the repo's folder
   and `here` the folder the program ran in; both default to the working folder.
3. Call `kinds`, or `list(kind)`:

```ts
import { Records } from "@kalfa/records/Records";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const records = yield* Records;
  const kinds = yield* records.kinds;
  const found = yield* records.list("runbooks");

  return { kinds, found };
}).pipe(Effect.provide(Records.layer({ version: "0.1.0", repo: "." })));
```

`list` fails only with `UnknownKind`, for a name no kind has. A folder that is not there lists nothing. The layer stops
with `SettingsError` when the `[records]` setting is wrong.

No file text, prompt or summary goes in a span: each call makes one span, `records.kinds` or `records.list`, with
`kalfa.records.kind` on the second.
