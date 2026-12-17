# Plan: the runner reads its journal through the union's guards (ticket 2974)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2974. The pull request says `Closes #2974`. Version: `next/`,
`next/packages/libfabrika` only. Lines are checked against `origin/main` at `5f5860f`. No behavior change: every site
below picks exactly the journal states it picks today.

```ts
// next/packages/libfabrika/src/runtime/internal/supervisor.ts (sketch): the union and its named subsets, exported.
/** @internal */
export const Journal = Schema.TaggedUnion({/* unchanged */});
/** The journal subsets read more than once, here or in the runner, each the union's own guard. */
export const idle = Journal.isAnyOf(["idle"]);
export const checking = Journal.isAnyOf(["checking"]);
export const stepping = Journal.isAnyOf(["stepping"]);
export const swapping = Journal.isAnyOf(["swapping"]); // new name; `swap_completed` (:351) uses it too
export const attempting = Journal.isAnyOf(["checking", "stepping"]);

// next/packages/libfabrika/src/runtime/Runner.ts (sketch): a value per case reads through matchOrElse.
const waitUntil = (s: Supervision | null): number | null =>
  s === null
    ? null
    : Journal.matchOrElse(
        s.journal,
        {
          writing_down: ({ recovery }) => recovery.until,
          waiting_recovery: ({ recovery }) => recovery.until,
          waiting_start: ({ timing }) => (timing._tag === "scheduled" ? timing.until : null),
        },
        () => null,
      );
```

## What is true today

- `Journal` (`supervisor.ts:88`) is a `Schema.TaggedUnion` and is not exported. The four guards 2973 added
  (`:105`-`:109`) are module-private. Runner imports only `capture`, `defaultPolicy`, `deliveryLimit`, `supervisor`,
  `Supervision`, `SupervisorMsg` (`Runner.ts:92`-`:99`).
- Runner compares the journal's `_tag` by hand at 17 places (table below). The ticket's line numbers are from
  `1ef796c`; 3048 moved them.
- Not journal, so out of scope: `marker?._tag` at `:1233` (the activity marker from `store.readActivity`),
  `timing._tag` (`:801`, `:1197`), `origin._tag` (`:1013`, `:2980`), lifecycle `state._tag`, answers, exits.
  `isWork` (`:256`, `Schema.is(Work)`) already reads through a schema. `journal._tag` at `:2678` reads the tag as data
  for `not_now { state }`, not a branch: it stays.
- `isAnyOf` narrows (`node_modules/effect/src/Schema.ts`, `TaggedUnion.isAnyOf` returns
  `value is Extract<..., { _tag: Keys }>`), and its keys must be the union's tags, so a misspelled tag does not compile.

## How others do it

- **Elm.** A custom type is read with `case ... of`, one branch per variant; the compiler checks the variants
  (https://guide.elm-lang.org/types/pattern_matching.html). Nobody compares a constructor's name as a string.
- **Erlang/OTP.** `gen_statem` state callbacks match on the state term in function heads
  (https://www.erlang.org/doc/apps/stdlib/gen_statem.html); a subset check is a guard over the pattern.
- **Effect.** `Schema.TaggedUnion` carries `match`, `matchOrElse`, `isAnyOf`. The repo's rule:
  `.kalfa/patterns/effect-tagged-value-is-matched.md` (union's matcher first). Same move as
  https://github.com/kamp-us/tea-fabrika/pull/2973 did inside `supervisor.ts`.

## The rewrite, site by site

Rule (pattern doc, point 1): a yes/no on a subset uses a guard; a ternary that picks a value per case uses
`Journal.matchOrElse`. A subset read in two places or more gets a name in `supervisor.ts`; a one-off stays inline as
`Journal.isAnyOf([...])`. A possibly-undefined journal keeps its `j !== undefined &&` (or `s === null ?`) in front.

| Site on main              | Today                                                                                    | After                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `:799`-`:801` `waitUntil` | `writing_down \|\| waiting_recovery ? recovery.until : waiting_start && scheduled ? ...` | `matchOrElse` as in the sketch                                                                         |
| `:865` `finishSwap`       | `s.journal._tag !== "swapping"`                                                          | `!swapping(s.journal)`                                                                                 |
| `:1195`-`:1197` `waited`  | same three-case ternary, picks `recovery.process` / `request.after`                      | `matchOrElse`, same three keys, `() => null`                                                           |
| `:1216`-`:1218` `current` | `idle ? process : stepping \|\| checking ? attempt.process : null`                       | `matchOrElse({ idle, checking, stepping }, () => null)`                                                |
| `:1231`, `:1233` `letter` | `(stepping \|\| checking) && ...`, `now._tag === "idle" && marker...`                    | `attempting(now) && ...`, `idle(now) && marker...` (marker compare stays)                              |
| `:1257`                   | `waiting._tag === "waiting_recovery"`                                                    | `Journal.isAnyOf(["waiting_recovery"])(waiting)`                                                       |
| `:1265`                   | `latest.journal._tag === "idle"`                                                         | `idle(latest.journal)`                                                                                 |
| `:1278` `abandon`         | `j?._tag === "stepping" \|\| j?._tag === "checking"`                                     | `j !== undefined && attempting(j)`                                                                     |
| `:1323`                   | `j._tag !== "stepping" && j._tag !== "checking"`                                         | `!attempting(j)`                                                                                       |
| `:1363`                   | `j._tag === "checking" && receipt !== undefined`                                         | `checking(j) && ...`                                                                                   |
| `:1388`                   | `j?._tag === "stepping"`                                                                 | `j !== undefined && stepping(j)`                                                                       |
| `:1431`                   | `j?._tag !== "stepping"`                                                                 | `j === undefined \|\| !stepping(j)`                                                                    |
| `:2676`                   | `journal !== undefined && journal._tag !== "idle"`                                       | `journal !== undefined && !idle(journal)`                                                              |
| `:2979` `flying`          | `(writing_exit \|\| waiting_start \|\| checkpointing) && origin manual`                  | `Journal.isAnyOf(["writing_exit", "waiting_start", "checkpointing"])(j) && ...` (origin compare stays) |
| `:3076`                   | `j._tag !== "checking"`                                                                  | `!checking(j)`                                                                                         |
| `:3157`-`:3158`           | `!== "writing_dead" && !== "writing_exit"`                                               | `!Journal.isAnyOf(["writing_dead", "writing_exit"])(supervision.journal)`                              |

After the build, `rg -n '(journal|\bj|now|latest|waiting)\??\._tag (===|!==)' next/packages/libfabrika/src/runtime/Runner.ts`
finds none. The review checks each row against this table.

## One value traced

`abandon` with the journal at `checking { attempt: { seq: 7, ... } }`:

1. Today `j?._tag === "stepping" || j?._tag === "checking"`: true, sends `abandoned { seq: 7 }`.
2. After: `j !== undefined && attempting(j)`: `isAnyOf(["checking", "stepping"])` is true, `j` narrows to
   `checking | stepping`, so `j.attempt.seq` still compiles; sends `abandoned { seq: 7 }`.
3. With `supervision === null`, `j` is `undefined`: both forms answer `Effect.void`.
4. With `writing_reply`: both false, `Effect.void`. Same answer on every case.

## Laws

Law names follow the per-ticket rule (`T<ticket> L<n>`). Main has T2853, T2927, T2957, T2958; `T2974 L1` is free.

| Law                                                                                                                                                                                                                                                                                                           | Kind                                      | Inputs                                          | Plant (wrong rule in product code that turns it red)                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2974 L1: each named journal guard `supervisor.ts` exports accepts a journal exactly when its tag is in the guard's set: `idle` {idle}, `checking` {checking}, `stepping` {stepping}, `swapping` {swapping}, `attempting` {checking, stepping}. The law also asserts it saw every one of `Journal`'s 12 tags. | test, in `supervisor.guards.laws.test.ts` | generated: (j) and (k) below, the file's `SEED` | (j) `attempting` widened to `["checking", "stepping", "writing_reply"]`: a walk-reached `writing_reply` is accepted, red. (k) `swapping` written as `isAnyOf(["swapping", "idle"])`: an idle journal is accepted, red. |
| T2974 L2: the build compiles; each narrowed read after a guard (`j.attempt`, `j.recovery`, `j.request.after`) type-checks only under the right subset                                                                                                                                                         | type (`turbo run typecheck`)              | none: the compiler checks every path            | a guard key that is not a journal tag does not compile; `attempting` where `stepping` was needed still compiles, so that class is held by the existing runner laws and the review                                      |
| Existing: every `Runner*.laws.test.ts`, `RunnerRecovery.laws.test.ts`, `supervisor.laws.test.ts`, `supervisor.guards.laws.test.ts`                                                                                                                                                                            | as today                                  | as today                                        | unchanged; all must stay green. These are the behavior check for the runner rows.                                                                                                                                      |

No new runner-level law. Why: every site sits inside the runner's closures, reachable only through the full runner
harness, and the change is one-to-one per row. A per-site stand-in would test `isAnyOf`, which Effect owns. The table
above plus L2 plus the existing runner laws hold it; the review reads the table row by row.

## Generators

- (j) every journal the walk reaches: `walk(p, tape, ..., { swaps: true })` over `policies` x `tapes`
  (`supervisor.walk.test-support.ts`). Reaches the states the reducer can produce, `swapping` included.
- (k) one made journal per case of `Journal.cases` the walk did not reach, built with `Journal.cases.<tag>.make`
  from the walk's own values (for example `writing_reply` from a reached attempt). Reaches the guard's check on a tag
  the walk may miss, so the "saw all 12" assertion holds by construction.

## Files

| File                                                                           | Change                                                                                                                              | Product lines expected         |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `next/packages/libfabrika/src/runtime/internal/supervisor.ts`                  | export `Journal` (`@internal`) and the five guards; add `swapping`; `swap_completed` uses it; doc line names the runner as a reader | about 7                        |
| `next/packages/libfabrika/src/runtime/Runner.ts`                               | import `Journal` and the guards; the 17 rows above                                                                                  | about 25 changed, net about +5 |
| `next/packages/libfabrika/src/runtime/internal/supervisor.guards.laws.test.ts` | T2974 L1; header names it                                                                                                           | 0 (about 40 test lines)        |

## Size

1. Law commit: T2974 L1. It does not compile on main (the guards are not exported), so the commit is red on main by
   type. About 0.3 agent hours.
2. Build commit: the exports and the 17 Runner rows; L1 green, every existing law green. About 0.5 agent hours.

Checks: `nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/runtime/internal/supervisor.guards.laws.test.ts`,
then `nice -n 15 pnpm exec turbo run test typecheck --filter=@kampus/libfabrika`,
`pnpm format`, `pnpm lint`, `turbo run test typecheck --affected`.

## Calls

- Export `Journal` itself, not only the guards. 85%: three sites pick a value per case, and the pattern doc puts
  `matchOrElse` ahead of a chain of guards. Cost: one more internal export.
- `timing._tag`, `origin._tag` and `marker?._tag` stay. 90%: the brief keeps other unions out, and `StartTiming` and the
  activity marker are not exported either; listed under Findings.
- Name a guard only when it is read twice or more, across both files; one-offs stay inline. 80%: matches the doc
  comment 2973 wrote at `supervisor.ts:104`. Either choice is safe.

## Glossary

No new words.

## What this plan cannot tell us

Whether every existing runner law reaches every row. A wrong guard choice that still compiles (for example
`attempting` where `stepping` was) is caught only if some runner law drives that path. The table is one-to-one, so
the review is the real check for that class.

## Findings

- No lint holds this line. `kalfa/quality/src/oxlint/no-hand-tag.ts` refuses a hand-written `_tag` key, not a
  hand `_tag` compare. Proof: `rg -c '\._tag (===|!==) "' next --glob '*.ts' --glob '!*.test.ts'` counts 895 lines in
  136 files on `5f5860f`. A sibling rule (`no-tag-compare`) would stop new ones; worth its own ticket.
- Other unions in `Runner.ts` are still compared by hand: `StartTiming` (`:801`, `:1197`), `Origin` (`:1013`,
  `:2980`), the activity marker (`:1233`). Same pattern, own ticket if wanted.

## Open questions

None.
