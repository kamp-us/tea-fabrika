# Plan: the runner sends `swapped` and the supervisor alone decides (ticket 2958)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2958. The pull request says `Closes #2958`. Version: `next/`,
`next/packages/libfabrika` only. Lines are checked against `origin/main` at `8b3ad40`. `@demlik/tea` comes from the
catalog; nothing here touches tea or Effect APIs beyond what the files already use.

```ts
// next/packages/libfabrika/src/runtime/internal/supervisor.ts (sketch): the rule, once, on the machine.
swapped: (s, m) =>
  idle(s.journal) && s.journal.process === m.process && s.build !== m.build
    ? [{ ...s, build: m.build }, []]
    : unchanged(s),

// next/packages/libfabrika/src/runtime/Runner.ts, in `load` (sketch): the runner only reports what it loaded.
if (supervision !== null) {
  yield* send(yield* swappedMsg(process.id, build)); // the machine says whether it moves
  yield* send(yield* limitedMsg(program.maxDeliveries ?? null));
}
```

One behavior change on the machine (an idle `swapped` that names the build already held returns the very same model),
one deletion in the runner, one new law. Every existing law stays green on its seed.

## What is true today

- `Runner.ts:1466` sends `swapped` only when `supervision?.journal._tag === "idle" && supervision.build !== build`.
  That is a hand `_tag` compare plus a build compare, both rules the machine should own.
- `supervisor.ts:368` `swapped` already refuses outside idle and for another process (`unchanged(s)`). But on an idle
  journal whose build already equals `m.build` it returns `{ ...s, build: m.build }`: a new object with equal content.
- `Runner.ts:766` `send` saves only when `next !== s` (identity, not equality). So without the runner's build check,
  every cold `load` (`Runner.ts:1823`, when `live === null`) would write one needless recovery row. The lead's reading
  is right: the build-equal skip must move into the handler before the runner check can go.
- `limited` (`supervisor.ts:387`) already does exactly this: `!idle(s.journal) || same limit` returns `unchanged(s)`,
  and the runner sends it under `supervision !== null` only (`Runner.ts:1477`). `swapped` will match it.
- The `supervision !== null` guard is not the idle rule: `send` fails `bad_row` on a null journal
  (`currentRecovery`, `Runner.ts:761`). It stays, shared by both sends.
- Existing laws: L7 in `supervisor.laws.test.ts:545` checks an idle own-process `swapped` with `toEqual`, so it cannot
  see the needless new object. T2957 L1 (`supervisor.guards.laws.test.ts:256`) always sends a different build
  (`${model.build}+new`, `:186`). Neither pins the same-build case. The walk (`supervisor.walk.test-support.ts:241`)
  picks builds from `build-swap-0..3`, so after one swap a later swap can name the same build: the class is reachable.

## How others do it

- **Elm.** `update` returns the model; returning the same value means nothing changed, and Elm's `Html.lazy` skips work
  by reference equality on it (https://guide.elm-lang.org/optimization/lazy.html). The caller sends the Msg; it does
  not pre-check the model.
- **Erlang/OTP.** A `gen_statem` caller casts the event; the state callback answers `keep_state_and_data` when the
  event changes nothing (https://www.erlang.org/doc/apps/stdlib/gen_statem.html, "Transition Actions" /
  `keep_state_and_data`). The rule lives in the callback, not in every sender.
- Same shape as https://github.com/kamp-us/tea-fabrika/pull/2973 (ticket 2957): the check lives on the journal machine.

## One value traced

Runner cold-starts; saved journal is `idle` on process `p1`, `build: "h1"`; the loader answers hash `"h1"`.

1. `load` sets `process.build = "h1"`, `supervision !== null`, so it makes `swapped { process: p1, build: "h1" }`.
2. `send` calls the handler: idle, own process, but `s.build === m.build`, so `unchanged(s)` returns `s` itself.
3. `next === s`: no `recovery.save`, no reassignment. Same as today, where the runner skipped the send.
4. Next cold start the loader answers `"h2"`: the handler returns `{ ...s, build: "h2" }`, `send` saves it. Same as today.
5. If the journal were `stepping`, the handler returns `s` (as today); the runner no longer needs to know that.

## Laws

| Law                                                                                                                                                                                                                                                                                            | Kind                                      | Inputs                                                                                                  | Plant (wrong rule in product code that turns it red)                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2958 L1: on every journal the walk reaches, an own-process `swapped` naming the build the model already holds returns the very same model (`toBe`); naming another build while idle moves only `build`. The law also asserts the walk reached both classes (`swapped_same`, `swapped_moved`). | test, in `supervisor.guards.laws.test.ts` | generated: `walk(p, tape, ..., { swaps: true })`, `policies` x `tapes`, `numRuns: 300`, the file's seed | (P1) the handler drops `s.build !== m.build` (today's main): idle same-build returns a new object, `toBe` fails. (P2) the handler refuses every idle `swapped`: `swapped_moved` sees no build change. |
| Existing: L7, J1-J11, T2957 L1-L3, T2927 L1-L4, T2853 L1-L3, RunnerRecovery laws                                                                                                                                                                                                               | as today                                  | as today                                                                                                | unchanged files; must stay green                                                                                                                                                                      |

No runner-level law. Why: the runner change is a deletion, and its safety is two facts that are each pinned or plain:
L1 (the machine returns the same model) and `send`'s `next !== s` (`Runner.ts:774`, three lines, read in place). A
runner stand-in that counts recovery saves would need a new harness around `recoveryStore`; not worth it for this
ticket. The lint for hand `_tag` compares in `Runner.ts` is ticket 2974's ground, not this one.

## Files

| File                                                                           | Change                                                                                               | Product lines expected  |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------- |
| `next/packages/libfabrika/src/runtime/internal/supervisor.ts`                  | `swapped` adds `&& s.build !== m.build`; doc line says the machine owns the skip                     | 2                       |
| `next/packages/libfabrika/src/runtime/Runner.ts`                               | `load`: drop the idle and build check, send `swapped` and `limited` under one `supervision !== null` | about -3                |
| `next/packages/libfabrika/src/runtime/internal/supervisor.guards.laws.test.ts` | add T2958 L1; header comment names it                                                                | 0 (about 35 test lines) |

## Size

1. Law commit: T2958 L1, red on main (P1 is main). About 0.3 agent hours.
2. Build commit: the handler line and the runner deletion; L1 green, every existing law green. About 0.3 agent hours.

Checks: `nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/runtime/internal/supervisor.guards.laws.test.ts next/packages/libfabrika/src/runtime/internal/supervisor.laws.test.ts next/packages/libfabrika/src/runtime/RunnerRecovery.laws.test.ts`,
then `pnpm format`, `pnpm lint`, `turbo run test typecheck --affected`.

## Calls

- The build-equal skip goes in the handler, not the runner. 95%: `send` compares by identity, and `limited` already
  does the same skip on the machine.
- The law goes in `supervisor.guards.laws.test.ts`, beside T2957's accept table, not in `supervisor.laws.test.ts`
  beside L7. 70%: guards is the newer per-ticket file and keeps L7's file untouched. Either works.
- Law names follow the per-ticket convention `T<ticket> L<n>` (T2957, T2927, T2853 on main), so `T2958 L1`.

## Glossary

No new words.

## What this plan cannot tell us

Nothing at the runner level pins that `load` still sends `swapped` at all: deleting the send would keep every law
green except integration runs. That gap is older than this ticket; flagged below, not fixed here.

## Findings

- No law at the runner level checks that a cold load onto a new build moves the saved journal's build. Proof:
  `rg -n "swapped" next/packages/libfabrika/src/runtime/*.test.ts` hits only `runner.swap` answers
  (`RunnerRecovery.laws.test.ts:740`-`:783`), not `load`. Worth its own ticket if the owner wants it.

## Open questions

None.
