# Records

`import { Records } from "@kalfa/records/Records"`. Also public: `@kalfa/records/RecordKind` (the kind), and
`@kalfa/records/Finding` (the one union of the checks' findings).

## The service

| Call         | Gives                                                                                     | Fails with                             |
| ------------ | ----------------------------------------------------------------------------------------- | -------------------------------------- |
| `kinds`      | The repo's record kinds, in the order the settings file writes them.                      | Nothing.                               |
| `list(kind)` | One kind's records, in path order, each with its path from the repo root and its summary. | `UnknownKind`, for a name no kind has. |

A `RecordKind` has a `name`, a `path`, a `prompt` and a `summary`: an `Option` of the frontmatter value that is each
record's summary.

A **record** is every `.md` file under its kind's folder, at any depth and dot names too, but the folder's own
`README.md`. Its summary is the frontmatter value its kind names when that value is text that is not blank, or, when the
kind names none, the text of the body's first level-one heading. Anything else gives no summary, never an error.

A folder that is not there lists nothing. A folder inside it that cannot be listed, or a record that cannot be read, stops
`list` with a defect: the list is never shorter than the folder.

Files are read through Effect's `FileSystem`, never git.

## `Records.layer(options)`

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

| Option    | Meaning                                                                                                   |
| --------- | --------------------------------------------------------------------------------------------------------- |
| `version` | The version of the app that starts the service. A repo that needs a newer one is refused.                 |
| `repo`    | The repo's folder. Defaults to `"."`.                                                                     |
| `here`    | The folder the program ran in, from which each nested settings file is read. Defaults to the repo's root. |

The layer needs `FileSystem` and `Path` and stops with `SettingsError` when the setting is wrong. Each call makes one
span, `records.kinds` or `records.list` (with `kalfa.records.kind`).

## Peers

`effect`, from `^4.2.0`, and `@kalfa/cli`, from `^0.1.0`, which gives the command its host.
