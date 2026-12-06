# @kalfa/records

Two checks on our records, in our tooling
(). The package is private. It imports
no product code, and it reads the repo it is run in.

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

`Finding` (the one union of the checks' findings) and `cli`. The other files are private: `MapSize`,
`Runbooks`, `Markdown` and `Frontmatter` hold the checks and what they read, and `Tracked` is the service
behind `git ls-files`, so no law starts git and a law hands in a list.
