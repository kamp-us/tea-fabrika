# q7-control

Prediction: a plain map lookup that returns a tagged `NoNote` value for a missing id will pass with no special
mechanism. The type checker alone will stop a caller from treating the answer as a note without checking the tag.

## What ran

From `lab/`, after `npm install` only (the four setup scripts were not run, the control imports nothing from the lab):

```sh
npx vitest run findings/v1/late/q7-control
npx tsc --ignoreConfig --noEmit --strict --target es2022 --module nodenext --skipLibCheck --allowImportingTsExtensions findings/v1/late/q7-control/control.test.ts
```

What I saw: 1 file, 4 tests, all passed. `tsc` exited 0. With the `@ts-expect-error` line taken out of a throwaway
copy, `tsc` said `TS2339: Property 'ok' does not exist on type 'Answer'`, so the compiler does stop an unchecked read.

`control.test.ts` holds one made-up note in a plain record by id, as the c2 maintainer's `byId` state does. `words(id)`
answers `{ ok: words }` or `{ failed: { tag: "NoNote", id } }`. A missing id and an inherited key (`toString`) both
answer `NoNote`, never `null`. The prediction held.

For contrast, read and not run: `study/notes/maintainer/c2/notebook.ts` answers `null` from the read, and
`study/notes/maintainer/c2/open.ts` line 63 turns that `null` into `NoNote` at the host. The plain control does in one
function what c2 splits over two files.

What this cannot show: the control never crosses a program boundary, so it says nothing on whether kalfa's read can
carry a declared error over Rpc, through saved state, or across a version swap.
