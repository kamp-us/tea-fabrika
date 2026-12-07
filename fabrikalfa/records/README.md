# @kalfa/records

The repo's records: the Records service, which lists each record kind and its records, and two checks on our records,
in our tooling. It lives in `fabrikalfa/records`, beside the app that runs this repo's own work. The package is private.
It imports no product code, and it reads the repo it is run in. It peers on `@kalfa/cli`, as a plugin of `kalfa` does,
and `fabrikalfa/app` runs its checks as `lint:records` and `lint:runbooks`, so a change here runs them.

## The Records service

`Records` (`@kalfa/records/Records`) has two calls:

- `kinds`: the repo's record kinds, in the order the settings file writes them. A kind (`RecordKind`) has a name, a
  folder, a prompt and, when its records' summaries come from their frontmatter, the name of that value.
- `list(kind)`: one kind's records, in path order, each with its path from the repo root and its summary. It fails
  only with `UnknownKind` for a name no kind has. A folder that is not there lists nothing.

A record is every `.md` file under its kind's folder, at any depth and dot names too, but the folder's own
`README.md`. Its summary is the frontmatter value its kind names when that value is text that is not blank, or, when
the kind names none, the text of the body's first level-one heading. Anything else gives no summary, never an error.
The heading is found by parsing only the body through its first line that may be one, so a long record costs little;
the whole body is parsed only when that part holds no level-one heading, or when the heading's text holds a `[`,
which a link or footnote definition anywhere in the body may change. A folder that is not there lists nothing, but a
folder inside it that cannot be listed, or a record that cannot be read, stops `list` with a defect: the list is never
shorter than the folder.
Files are read through Effect's `FileSystem`, never git. `Records.layer({ version, repo, here })` needs only
`FileSystem` and `Path`, and stops with `SettingsError` when the setting is wrong. Each call makes one span, `records.kinds` or
`records.list` (with `kalfa.records.kind`), and no file text, prompt or summary goes in a span.

The kinds are one setting, `records.kinds`, in the `[records]` table of the repo's `.kalfa/kalfa.toml` and of the
`.kalfa/kalfa.toml` in each folder down to `here`, the folder the program ran in (the repo's root when left out). Only
those files set it: a variable, a flag or the user's file stops the start. Seen from a folder, the kinds are the
root's, then each nearer file's, in file order. No two share a name, and none is a folder inside another, whichever
files name them.

```toml
[records]

[[records.kinds]]
name = "runbooks"
path = ".kalfa/runbooks/"
summary = "summary"
prompt = "One file per operation done by hand."
```

A name is a lowercase word with single hyphens, never `check`. A folder is written from the folder that holds the
file, which is the repo root for the root's file, and ends in `/`, with no `./`, and no folder sits inside another's.
A package that keeps its own notes names them in its own file, `fabrikalfa/app/.kalfa/kalfa.toml` with
`path = ".kalfa/notes/"`, and the kind's folder is `fabrikalfa/app/.kalfa/notes/` from the root, so the file keeps
working when the package moves. A key the kind does not name stops the start, at its line.
`@kalfa/records/Settings` exports the setting and its group, `group` and `all`.

## The listing

```text
$ kalfa records
decisions	.kalfa/decisions/	The ADR format in the `domain-modeling` skill. ...
runbooks	.kalfa/runbooks/	One file per operation done by hand, ...
$ kalfa records runbooks
One file per operation done by hand, ...
.kalfa/runbooks/sev-1.md	A sev for a broken deploy, and when to open this file.
```

`kalfa records` prints one line per kind, in the settings file's order: its name, its folder and its prompt.
`kalfa records <kind>` prints the kind's prompt, then one line per record, in path order: its path from the repo root and
its summary. Run from inside a folder, both verbs also list the kinds that folder's file, and each file above it, name.
Fields are joined by a tab. Each field is escaped as JSON escapes a string's insides (a control, format or surrogate
character, U+2028, U+2029 and `\`), so no text breaks its line or adds a field. A `"` is left as it is, so to undo the
escape, write each `"` as `\"` and read the field as a JSON string's insides. A record
with no summary keeps its line, with an empty summary, and is reported. Both verbs only read, through the Records
service, and run on the repo `kalfa` runs in, from the folders `kalfa` gives every subcommand, the repo's root and the
folder it was run in.

## What the checks print

```text
$ kalfa records check
AGENTS.md: warning records/map-too-long: The map has 231 lines, over 200. Hint: Move text to its home until the map fits: a shorter map is followed better.
```

Each finding is reported through Diagnostics (`@kalfa/diagnostics`), and `kalfa` prints it on standard error as one
line: its place, its severity, its code, what is so and what to do. An error makes the exit code 1. A warning never
fails the command. With nothing to say, nothing is printed and the exit code is 0. No verb prints a diagnostic itself.

## The checks

| Check | What it finds |
|---|---|
| `map` (warning) | A tracked `AGENTS.md`, the root or one folder down, with more than 200 lines. The 200 is `maxLines` in `MapSize.ts`: Claude Code's memory guide says to keep each file "under 200 lines per file" ([memory](https://code.claude.com/docs/en/memory)). Lines count as `wc -l` counts them. A constant, not a setting. |
| `runbook` | Runs only by its name, and `pnpm lint` runs it: each tracked `.kalfa/runbooks/*.md` has a `summary`, each `.kalfa/runbooks/sev-*.md` has the level-two headings Trigger, Roles, Steps, Exit and Comms, and `.agents/skills/sev/SKILL.md` links every sev runbook and none that is not there. |

Markdown is read by micromark into mdast (`mdast-util-from-markdown` with GitHub's tables), so a
link's text may wrap and a table cell is its own block.

## The command

```text
kalfa records                  every record kind: name, folder, prompt
kalfa records <kind>           one kind's prompt, then its records: path, summary
kalfa records check            the map check
kalfa records check runbook    one check by name: map or runbook
```

`pnpm lint:records` runs the two checks, as the `lint:records` and `lint:runbooks` tasks of `fabrikalfa/app` (turbo
does not cache them: they read files no package owns). The checks run in the repo's root: the tracked files come
from `git ls-files -s` in the working folder. The listing reads the root's `.kalfa/kalfa.toml` and each one down to the
folder `kalfa` ran in. `check` reads no
settings, so a broken `[records]` table never stops it. `@kalfa/records/cli` exports `subcommand`, made with
`@kalfa/cli/Subcommand`, and `"kalfa": { "cli": "./cli" }` in `package.json` lets `kalfa` find it, since the nearest package lists this one: the root and `fabrikalfa/app` do. `kalfa` is the edge: it runs the command on Node's platform with `Tracked`'s git layer, prints
each report and picks the exit code. The listing starts the Records service with this package's own version, since
`kalfa` hands a subcommand no version.

| Code | Severity | Found by |
|---|---|---|
| `records/map-too-long` | warning | `check` (`map`) |
| `records/no-summary` | error | `records <kind>`, `check runbook` |
| `records/no-folder` | error | `records <kind>`: the kind's folder is not there, or is a file |
| `records/unknown-kind` | error | `records <kind>`: no kind has the name, matched exactly |
| `records/missing-heading` | error | `check runbook` |
| `records/unlinked-runbook` | error | `check runbook` |
| `records/dangling-link` | error | `check runbook` |

A finding whose path no diagnostic's place can hold, such as a file name with a `\`, is reported at the whole repo
(`.`), and its message names the path. A name no kind has is reported at `.` too, and a missing folder at the folder
without its last `/`.

## Public modules

`Records`, `RecordKind` and `Settings` (the service, its kind and its setting), `Finding` (the one union of the
checks' findings) and `cli`. The other files are private: `Listing` writes the listing's lines, `MapSize`,
`Runbooks`, `Markdown` and `Frontmatter` hold the checks and what they read, and `Tracked` is the service
behind `git ls-files`, so no law starts git and a law hands in a list.
