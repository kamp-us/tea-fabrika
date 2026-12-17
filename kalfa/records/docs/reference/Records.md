# Records

`import { Records } from "@kalfa/records/Records"`. Also public: `@kalfa/records/RecordKind` (the kind),
`@kalfa/records/Search` (wordings and hits) and `@kalfa/records/History` (git's view, for a search).

## The service

| Call                        | Gives                                                                                       | Fails with                                             |
| --------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `kinds`                     | The repo's record kinds, in the order the settings file writes them.                        | Nothing.                                               |
| `list(kind)`                | One kind's records, in path order, each with its path from the repo root and its summary.   | `UnknownKind`, for a name no kind has.                 |
| `search(wordings, remotes)` | Every kind a search reads, each with its folder, whether it is there, and its hits, ranked. | `SettingsError`, when two of those kinds share a name. |
| `searching`                 | The `[search]` values: `deleted`, `leftOut` and `lines`. Not an Effect.                     | Nothing.                                               |

A search reads the repo's kinds, then the private kinds of each `records.repos` entry whose remote names one of
`remotes`, read under `HOME`. A record hits when its path, a line break and its whole text hold a wording, case
ignored. Its count is the sum over the wordings of their occurrences, none overlapping. Records whose summary holds a
wording come first, then count, high first, then path. Only a record that hits has its summary read. The service never
asks git: the caller hands in the remotes.

A `RecordKind` has a `name`, its `files`, a `prompt` and a `summary`: an `Option` of the frontmatter value that is each
record's summary. `files` is `{ _tag: "folder", path }`, the kind's folder, or `{ _tag: "globs", globs }`.

A folder kind's **records** are every `.md` file under its folder, at any depth and dot names too, but the folder's own
`README.md`. A globs kind's records are the files its globs name, from the repo's root, dot names too. For both, a file
inside `.git` or in a place the root `.gitignore` ignores is no record; a private kind's folder is read whole. Its summary is the frontmatter value its kind names when that value is text that is not blank, or, when the
kind names none, the text of the body's first level-one heading. Anything else gives no summary, never an error.

A folder that is not there lists nothing, and neither does a glob that matches nothing. A folder in the walk that cannot
be listed, or a record that cannot be read, stops `list` with a defect: the list is never shorter than what is there.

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
| `flags`   | What a command got for `Cli.flags(Settings.group)`, read first. None by default.                          |

The layer needs `FileSystem` and `Path` and stops with `SettingsError` when the setting is wrong. Each call makes one
span, `records.kinds`, `records.list` (with `kalfa.records.kind`) or `records.search`.

## `History`

`import { History } from "@kalfa/records/History"`. What git knows of a repo: `top(folder)`, the top of the repo that
holds a folder or none; `remotes(top)`, its remote URLs; `deleted(top)`, every deleted `.md` path with the newest commit
that deleted it, newest first, a renamed file's old path included. Each fails with `HistoryError`. `History.layer` runs
the git binary and needs a `ChildProcessSpawner`. Only `kalfa records search` asks for it.

## Peers

`effect`, from `^4.2.0`, and `@kalfa/cli`, from `^0.1.0`, which gives the command its host.
