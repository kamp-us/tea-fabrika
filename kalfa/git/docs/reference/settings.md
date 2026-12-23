# `Settings`

`@kalfa/git/Settings` holds the schema of the settings every adapter's layer takes. Every value is required and has no
default: the program gives each one where it builds the layer.

```toml
[limits]
commits = 1000
refs = 1000
bytes = 1000000
files = 1000
diff = 10000000
blob = 10000000
time = "10 seconds"
remote = "10 minutes"
kill = "5 seconds"
stale = "1 day"

[committer]
name = "Delivery Bot"
email = "bot@example.test"
```

## `limits`

| Key       | Is                                                                                                                                    |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `commits` | The most commits one `walk`, one merge-base answer, or one rebase's own commits hold.                                                 |
| `refs`    | The most refs one `readRefs` or `fetch` answer holds.                                                                                 |
| `bytes`   | The most bytes one commit object holds, to read or to write, and the most stderr an error keeps.                                      |
| `files`   | The most files one diff or patch id names. A file that changes kind counts once.                                                      |
| `diff`    | The most bytes of file content one diff or patch id compares: each changed file's bytes before and after.                             |
| `blob`    | The most bytes of one file `readFile` and `readFiles` read or `editTree` writes.                                                      |
| `time`    | The longest one call may take, except `fetch`.                                                                                        |
| `remote`  | The longest one `fetch` may take, up to its stow. It can carry a whole repository's objects, so it is usually far longer than `time`. |
| `kill`    | How long git has to stop, once a call has run out of time, before it is killed.                                                       |
| `stale`   | How old a leftover `kalfa-fetch-*` folder must be, by its mtime, before a `/process` layer that opens removes it.                     |

Each count is a whole number of 1 or more. Each time is duration text above zero: a number, white space and a unit from
nanos to weeks, such as `10 seconds` or `1.5 hours`. Nanos take a whole number, a fraction has at most three places,
and a number has a whole part of at most 15 digits. It is the same rule as `@kalfa/config`'s `Setting.DurationText`.

`stale` must be above `remote` plus two `kill` waits, the longest a fetch holds its folder. The schema refuses a smaller
one, naming `limits.stale`, so a fetch that another process runs with the same or shorter limits is never removed. A
stow that runs past `stale` is the one case no limit covers: it is never cut, so its folder can be removed by another
process's open.

## `committer`

| Key     | Is                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------ |
| `name`  | The name every commit the package writes names as its committer: no `<`, `>`, line break or NUL. |
| `email` | Its email: no `>`, line break or NUL.                                                            |

The committer's time is no setting: it is the clock's whole second, at offset `+0000`.

## Exports

| Export                  | Is                                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `Settings`              | Schema `{ limits, committer }`. Decode outside values with `Schema.decodeUnknownSync(Settings.Settings)` so the `stale` rule is checked. |
| `Settings` (type)       | The decoded value.                                                                                                                       |
| `Limits`                | Schema of `limits`.                                                                                                                      |
| `timeLimit(settings)`   | `limits.time` as a `Duration`.                                                                                                           |
| `remoteLimit(settings)` | `limits.remote` as a `Duration`.                                                                                                         |
| `killWait(settings)`    | `limits.kill` as a `Duration`.                                                                                                           |
| `staleAge(settings)`    | `limits.stale` as a `Duration`.                                                                                                          |

Each of the four reads its one key inside a `{ limits: { ... } }` shape, so a missing or bad value throws an error that
names it, such as `limits.time`. A value that came from `Settings` never throws.
