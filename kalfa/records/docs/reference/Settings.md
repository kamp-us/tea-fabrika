# Settings

`import * as Settings from "@kalfa/records/Settings"` exports each setting and their group, `group` and `all`.

## `records.kinds`

The kinds are one setting, in the `[records]` table of the repo's `.kalfa/kalfa.toml` and of the `.kalfa/kalfa.toml` in
each folder down to `here`, the folder the program ran in (the repo's root when left out). Only those files set it: a
variable, a flag or the user's file stops the start.

Seen from a folder, the kinds are the root's, then each nearer file's, in file order. No two share a name, and no folder
kind's folder is inside another's, whichever files name them.

A kind names its records one of two ways, exactly one: `path`, a folder of its own whose `.md` files are its records,
or `files`, a list of globs whose files are its records, wherever they sit. A block with both keys, or neither, stops the
start.

```text
[records]

[[records.kinds]]
name = "runbooks"
path = ".kalfa/runbooks/"
summary = "summary"
prompt = "One file per operation done by hand."

[[records.kinds]]
name = "glossary"
files = ["**/GLOSSARY.md", "!fixtures/**"]
prompt = "Each context's words, beside the code they name."
```

| Key       | Meaning                                                                       |
| --------- | ----------------------------------------------------------------------------- |
| `name`    | A lowercase word with single hyphens, never `list` or `search`.               |
| `path`    | The kind's folder, from the folder that holds the file. Ends in `/`, no `./`. |
| `files`   | Globs, from the folder that holds the file; `!` first leaves files out.       |
| `summary` | Optional. The frontmatter value that is each record's summary.                |
| `prompt`  | The kind's rules in plain words.                                              |

A key the kind does not name stops the start, at its line. So does a glob that is empty, `!` alone, starts with `/`,
holds a `\`, or has an empty, `.` or `..` part. A glob's wildcards match names that start with `.` too.

## `records.repos`

Your private kinds, by repo. Only your own file, `~/.kalfa/kalfa.toml` (`$KALFA_HOME/kalfa.toml` when that is set), sets
it: the repo's file, a variable or a flag that names it stops the start. Only `kalfa records search` reads it.

```text
[[records.repos]]
remote = "github.com/kamp-us/tea-fabrika"

[[records.repos.kinds]]
name = "notes"
path = "~/notes/"
prompt = "My own notes on this repo."
```

An entry applies when its `remote` names one of the repo's git remotes. Both are cut to `host/path` first: the scheme,
a `user@`, a last `/` and a last `.git` go, an scp-style `host:path` reads as `host/path`, and the host's case is
ignored. A kind's keys are a repo kind's, but its `path` is a folder under your home, written `~/` and ending in `/`. A
private kind named like a repo kind, or like another kind the search reads, stops the search's start.

## `[search]`

What `kalfa records search` shows. Each may be set in the repo's file, your own file, a variable or a flag, as every
setting is.

```text
[search]
deleted = true
left-out = [".kalfa/quests/"]
lines = 15
```

| Key        | Meaning                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `deleted`  | Whether the search lists deleted records whose path holds a wording. Defaults to `true`.                                       |
| `left-out` | Folders, each ending in `/`, whose deleted records are left out, counted from the top of each repo searched. Defaults to `[]`. |
| `lines`    | The most lines each group shows, a whole number from 1; a last line `N more` counts the rest. Defaults to 15.                  |

A `left-out` folder applies to the root's repo and to each private kind's own repo alike, each from its own top. A
variable or a flag writes `left-out` as JSON text, as `KALFA_SEARCH_LEFT_OUT='[]'` or `--search.left-out '[]'`.
