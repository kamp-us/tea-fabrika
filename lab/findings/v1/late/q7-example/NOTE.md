# q7-example

Prediction: a read for a missing note in the c2 maintainer code answers a typed `NoNote` failure, not `null`.
I expect the example to pass as the code is; if the read answers `null` or an untyped defect, that is the gap.

## What ran

Setup: `pnpm install --frozen-lockfile` at the repo root (the lab imports `kalfa/ledger`, which needs it), then
`cd lab && npm install` and the four setup scripts from the brief.

Command, from `lab/`: `npx vitest run findings/v1/late/q7-example`

Saw: 1 file, 2 tests, 2 passed.

- At the host's port (`study/notes/maintainer/c2/open.ts`): `read("words", { id: 99 })` answers
  `{ failed: { tag: "NoNote", data: {} } }`. A note that is there answers `{ ok: ["buy", "tea"] }`. The wanted
  behavior holds here.
- At the program's own read (`notebook.ts`, `read:words`): the answer is `null`. This is the gap. The read's success
  schema is `NullOr(Array(String))` and the code says a read cannot declare an error on this API. The host turns
  `null` into `NoNote` by hand with a string tag.

So the prediction was half right: typed at the port, `null` inside the program. The `NoNote` tag is a plain string
in the host, not a schema the library checks.

A first try also asked the program for the read's declared error schema. `Notebook.reads` is not on the program
object, so that line threw and I dropped it. Whether a read could declare an error was not tested.

This cannot show whether `candidate2/kalfa.ts` could carry a typed error on a read, or how the rival and probe
hosts answer: it ran one missing id on the c2 maintainer code only.
