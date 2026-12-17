# The records command

`@kalfa/records/cli` exports `subcommand`, made with `@kalfa/cli/Subcommand`. `"kalfa": { "cli": "./cli" }` in the
package's `package.json` lets `kalfa` find it from a package that lists this one.

```text
kalfa records                  every record kind: name, folder, prompt
kalfa records <kind>           one kind's prompt, then its records: path, summary
kalfa records check            every check
kalfa records check <check>    one check by name: map or runbook
```

## The listing

`kalfa records` prints one line per kind, in the settings file's order: its name, its folder and its prompt.
`kalfa records <kind>` prints the kind's prompt, then one line per record, in path order: its path from the repo root and
its summary. Run from inside a folder, both verbs also list the kinds that folder's file, and each file above it, name.

Fields are joined by a tab. Each field is escaped as JSON escapes a string's insides (a control, format or surrogate
character, U+2028, U+2029 and `\`), so no text breaks its line or adds a field. A `"` is left as it is. A record with no
summary keeps its line, with an empty summary, and is reported.

Both verbs only read. `check` reads no settings, so a broken `[records]` table never stops it.

## The checks

| Check           | What it finds                                                                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `map` (warning) | A tracked `AGENTS.md`, the root or one folder down, with more than 200 lines, as `wc -l` counts them. The 200 is Claude Code's memory guide: "under 200 lines per file". A constant, not a setting.                                                                 |
| `runbook`       | Each tracked `.kalfa/runbooks/*.md` has a `summary`; each `.kalfa/runbooks/sev-*.md` has the level-two headings Trigger, Roles, Steps, Exit and Comms; and `.agents/skills/sev/SKILL.md` links every sev runbook and none that is not there. Runs only by its name. |

The checks run in the repo's root: the tracked files come from `git ls-files -s` in the working folder.

## Codes

Each finding is reported through Diagnostics, and `kalfa` prints it on standard error as one line: its place, its
severity, its code, what is so and what to do. An error makes the exit code 1. A warning never fails the command. With
nothing to say, nothing is printed and the exit code is 0.

| Code                       | Severity | Found by                                                       |
| -------------------------- | -------- | -------------------------------------------------------------- |
| `records/map-too-long`     | warning  | `check` (`map`)                                                |
| `records/no-summary`       | error    | `records <kind>`, `check runbook`                              |
| `records/no-folder`        | error    | `records <kind>`: the kind's folder is not there, or is a file |
| `records/unknown-kind`     | error    | `records <kind>`: no kind has the name, matched exactly        |
| `records/missing-heading`  | error    | `check runbook`                                                |
| `records/unlinked-runbook` | error    | `check runbook`                                                |
| `records/dangling-link`    | error    | `check runbook`                                                |

A finding whose path no diagnostic's place can hold, such as a file name with a backslash, is reported at the whole repo
(`.`), and its message names the path. A name no kind has is reported at `.` too, and a missing folder at the folder
without its last `/`.
