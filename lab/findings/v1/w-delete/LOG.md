# Log: trying to delete candidate 2

Revision at the start: `e23b495244560af2d0c3be2e7314f02b46855ad8`, branch `claude/v1-delete`. Started 06:47 UTC.

## Set up and the healthy control

```sh
pnpm install --frozen-lockfile            # at the repo root
cd lab && npm install
node candidates/joined/setup.mjs && node findings/edits/setup.mjs && node findings/author/setup.mjs && node findings/v1/setup.mjs
npx vitest run findings/v1/test/candidate2.test.ts findings/v1/test/guards.test.ts   # 2 files, 18 pass, 06:47 UTC
```

The undeleted page passes: 18 of 18. Each deletion below is a copy of `candidate2/pages.ts` and of
`test/candidate2.test.ts` in its own folder here, with the test pointed at the copy.

## Predictions, written before any deletion was made (06:52 UTC)

1. **No `reads` group.** First loss: "a read with an argument is no step: ten reads, no row" (Bank's `balance`), since
   the only other place for a payload is an input, and an input is a step. Notes' `find` becomes a step too. The page
   gets 3 or 4 lines shorter. Won back only by Kalfa.
2. **No watcher (`Step.after`, `Fold.ts`).** Search loses nothing: it can be a plain read over the list. Audit loses
   first the line for a step it did not wrap: the `undo` line (the handler comes from the Undo library), and the names
   of the states a step changed. Then "away". The page gets longer, since each handler is wrapped. Won back for `undo`
   by the author (a wrap), for the changed states only by Kalfa. Undo itself is a watcher, so with the hook gone from
   the public page Undo must live in the kernel or every handler must tell it what it did.
3. **Undo's special support.** Held button: no test in `candidate2.test.ts` fails, since each test presses the button
   it just read. The first loss is a stale button that takes back another edit. `family`: the Bank transfer undo test
   fails. `asks`: the Jobs test fails (`Blocked, asked` becomes `Ready`). `restores` and `shared`: no test here fails.
   The page stays the same length for all of them, but for one word each. The loss that hurts first: `family`.
4. **My own choices.** `events`: `said(...)` in the control fails, page 2 lines shorter. `outputs` (reads stay): no
   loss, each output becomes a read with an empty payload, page about the same. `State.family`: no loss but cost, a
   record in one state. Typed failures: `Missing` becomes a union answer, the test's failure tag changes, no loss a
   caller cannot work around, but a failed step that wrote would be kept. Middleware: a check inside the handler loses
   the declared failure on the contract. Contract apart from code: loses the caller that imports no code.
5. **Smallest I would teach:** `inputs`, `reads` (with outputs folded in), state, and libraries as values. I expect to
   refuse the deletion of the watcher hook and of typed failures.

## What ran

Clock times are from `date -u +%H:%M` on this machine.

- 06:49 `d1-reads`: 3 of 11 fail. Predicted: "ten reads, no row" (`expected 12 to be 2`) and the contract test.
  **Not predicted: "AWAY AND BACK" fails**, the second trail line has no `away`. Page 143 to 139, as predicted (shorter).
- 06:50 `d2-watcher` (Audit as a wrap, Search as a read, Undo still a watcher): 2 of 11 fail. The contract count is 13,
  not 12. The trail's `states` loses `note-ids/next`. Predicted: the changed states. **Wrong: I said `away` would go
  and the `undo` line would go. Both stay** (the slice keeps its own marks, and the author can wrap Undo's handler).
  **Wrong: I said the page gets longer.** It is 7 lines shorter, since Search's fold is gone.
- 06:53 `d2-watcher/slices.ts` (Undo as a slice too): the control passes. Step size at the 30th save: 871 bytes with
  the watcher, 3647 with slices. **Wrong: I said Undo must live in the kernel without the hook.** It can be a slice,
  at the cost in the report.
- `d3-undo` (run by a subagent): as predicted, `family` fails a copied test first, `asks` fails one, the button and
  `restores` fail none. 19 of 19 with nothing cut.
- `d4-more` (run by a subagent): `events` and typed failures as predicted in which test fails. **Not predicted in
  kind:** without typed failures the Bank rule keeps the minted money (130, not 100). `State.family`: no loss, as
  predicted. `outputs`: **wrong for candidate 2 as it is**, the same caller breaks. Right once the wiring serves a
  read with no payload by its plain name (`d5-smallest/kalfa.ts`).
- 06:52 `d5-smallest`: first run 10 of 11 with no test edited, the one failure being the contract test that names
  `declaration.outputs`. After that edit, 11 of 11.

## Failed attempts

- The first copy of the contract test for `d5-smallest` still read `Contract.outputs`: a type error and a `TypeError`
  at run time. Fixed by pointing it at `Contract.reads`.
- The first wrap in `d2-watcher/pages.ts` made the page name Undo's handlers one by one, so the "4 places" count of
  the contract test went to 13. Kept, as a loss.
- Nothing else failed. `oxfmt` and `tsc` were clean on each pass.

## The last run

```sh
npx vitest run findings/v1/w-delete findings/v1/test/candidate2.test.ts findings/v1/test/guards.test.ts   # 13 files, 118 pass
npx tsc --noEmit -p findings/v1                                                                         # clean
pnpm exec oxfmt lab/findings/v1/w-delete                                                                # from the repo root
```
