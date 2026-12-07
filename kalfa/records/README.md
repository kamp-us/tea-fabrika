# @kalfa/records

The repo's records: the Records service, which lists each record kind and its records, and two checks on our records,
in our tooling. The package is private. It imports no product code, and it reads the repo it is run in.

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
Files are read through Effect's `FileSystem`, never git. `Records.layer({ version, repo })` needs only `FileSystem`
and `Path`, and stops with `SettingsError` when the setting is wrong. Each call makes one span, `records.kinds` or
`records.list` (with `kalfa.records.kind`), and no file text, prompt or summary goes in a span.

The kinds are one setting, `records.kinds`, in the `[records]` table of the repo's `.kalfa/kalfa.toml`. Only that
file sets it: a variable, a flag or the user's file stops the start, and so does a repo file without it.

```toml
[records]

[[records.kinds]]
name = "runbooks"
path = ".kalfa/runbooks/"
summary = "summary"
prompt = "One file per operation done by hand."
```

A name is a lowercase word with single hyphens, never `check`. A folder is written from the repo root and ends in
`/`, with no `./`, and no folder sits inside another's. A key the kind does not name stops the start, at its line.
`@kalfa/records/Settings` exports the setting and its group, `group` and `all`.

## What the checks print

```text
$ kalfa records check
AGENTS.md: warning records/map-too-long: The map has 231 lines, over 200. Hint: Move text to its home until the map fits: a shorter map is followed better.
```

Each finding is reported through Diagnostics (`@kalfa/diagnostics`), and `kalfa` prints it on standard error as one
line: its place, its severity, its code, what is so and what to do. A runbook finding is an error, so the exit code
is 1. A map finding is a warning: it never fails the command. With nothing to say, nothing is printed and the exit
code is 0. The command itself prints nothing on standard output.

## The checks

| Check | What it finds |
|---|---|
| `map` (warning) | A tracked `AGENTS.md`, the root or one folder down, with more than 200 lines. The 200 is `maxLines` in `MapSize.ts`: Claude Code's memory guide says to keep each file "under 200 lines per file" ([memory](https://code.claude.com/docs/en/memory)). Lines count as `wc -l` counts them. A constant, not a setting. |
| `runbook` | Runs only by its name, and `pnpm lint` runs it: each tracked `.kalfa/runbooks/*.md` has a `summary`, each `.kalfa/runbooks/sev-*.md` has the level-two headings Trigger, Roles, Steps, Exit and Comms, and `.agents/skills/sev/SKILL.md` links every sev runbook and none that is not there. |

Markdown is read by micromark into mdast (`mdast-util-from-markdown` with GitHub's tables), so a
link's text may wrap and a table cell is its own block.

## The command

```text
kalfa records check            the map check
kalfa records check runbook    one check by name: map or runbook
```

`pnpm lint:records` and `pnpm lint:runbooks` run these two. Run it in the repo's root: the tracked files come from
`git ls-files -s` in the working folder. `@kalfa/records/cli` exports `subcommand`, made with
`@kalfa/cli/Subcommand`, and `"kalfa": { "cli": "./cli" }` in `package.json` lets `kalfa` find it, since the root
lists this package. `kalfa` is the edge: it runs the command on Node's platform with `Tracked`'s git layer, prints
each report and picks the exit code.

| Code | Severity | Found by |
|---|---|---|
| `records/map-too-long` | warning | `map` |
| `records/no-summary` | error | `runbook` |
| `records/missing-heading` | error | `runbook` |
| `records/unlinked-runbook` | error | `runbook` |
| `records/dangling-link` | error | `runbook` |

A finding whose path no diagnostic's place can hold, such as a file name with a `\`, is reported at the whole repo
(`.`), and its message names the path.

## Public modules

`Records`, `RecordKind` and `Settings` (the service, its kind and its setting), `Finding` (the one union of the
checks' findings) and `cli`. The other files are private: `MapSize`,
`Runbooks`, `Markdown` and `Frontmatter` hold the checks and what they read, and `Tracked` is the service
behind `git ls-files`, so no law starts git and a law hands in a list.
