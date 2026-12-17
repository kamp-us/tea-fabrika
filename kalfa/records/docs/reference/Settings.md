# Settings

`import * as Settings from "@kalfa/records/Settings"` exports the setting and its group, `group` and `all`.

## `records.kinds`

The kinds are one setting, in the `[records]` table of the repo's `.kalfa/kalfa.toml` and of the `.kalfa/kalfa.toml` in
each folder down to `here`, the folder the program ran in (the repo's root when left out). Only those files set it: a
variable, a flag or the user's file stops the start.

Seen from a folder, the kinds are the root's, then each nearer file's, in file order. No two share a name, and none is a
folder inside another, whichever files name them.

```text
[records]

[[records.kinds]]
name = "runbooks"
path = ".kalfa/runbooks/"
summary = "summary"
prompt = "One file per operation done by hand."
```

| Key       | Meaning                                                                       |
| --------- | ----------------------------------------------------------------------------- |
| `name`    | A lowercase word with single hyphens, never `check`.                          |
| `path`    | The kind's folder, from the folder that holds the file. Ends in `/`, no `./`. |
| `summary` | Optional. The frontmatter value that is each record's summary.                |
| `prompt`  | The kind's rules in plain words.                                              |

A key the kind does not name stops the start, at its line.
