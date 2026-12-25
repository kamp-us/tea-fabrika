# q7-counter

Prediction: a read for a missing note answers a typed `NoNote` for a plain unknown id.
I expect a break at an edge: a note that was opened then removed, or an odd id (empty string, `__proto__`), may answer `null` or `undefined`.

## What ran

Setup: `pnpm install --frozen-lockfile` at the repo root (the first run failed without it: `fast-sha256` was not
found from `kalfa/ledger`), then `cd lab && npm install` and the four setup scripts.

Command, from `lab/`: `npx vitest run findings/v1/late/q7-counter --disable-console-intercept`

Result: 2 tests passed. The test file is `counter.test.ts` in this folder.

## What I saw

Smallest input that breaks the wanted behavior: `read:words {id: 99}` asked of the notebook program itself
(`study/notes/maintainer/c2/notebook.ts`). It answers `null`. The read's declared success is
`NullOr(Array(String))`, and a comment there says a read cannot fail with a declared error on this API. So the typed
`NoNote` does not come from the program. The host makes it: `open.ts` turns `null` into
`{ failed: { tag: "NoNote", data: {} } }`. A caller that skips the host gets `null`.

At the host (`app.read("words", ...)`), after one saved note:

| Argument                                         | Answer                                       |
| ------------------------------------------------ | -------------------------------------------- |
| `{id: 99}`, `{id: 0}`, `{id: -1}`                | `NoNote`                                     |
| `{id: 1.5}`, `{id: 1e21}`                        | `Refused`, SchemaError "Expected an integer" |
| `{id: "2"}`, `{id: "constructor"}`, `{id: null}` | `Refused`, SchemaError "Expected number"     |
| `{}`                                             | `Refused`, SchemaError "Missing key"         |
| no argument                                      | `Refused`, SchemaError "Expected object"     |

No host read answered `null`. An argument that is not a whole number is refused by the payload schema before the
lookup, so the odd keys I predicted (`constructor`) never reach the record. That part of my prediction was wrong.
`{id: "__proto__"}` was also sent, but my test lost its row when it printed, so it has no result here.

Not tried: a note that was saved and then removed (the notebook has no remove), a read after `reopen`, and the
`rival` and `probe` hosts, which use the same `null` to `NoNote` line.

## What this cannot show

It cannot show whether the program's read could carry `NoNote` as a declared error if the API allowed it, only that
today the type lives in the host and the program says `null`.
