# Plan: the supervisor takes a new delivery limit only while its journal is idle (ticket 2927)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2927. The pull request says `Closes #2927`. Version: `next/`,
`next/packages/libfabrika` only. Lines are checked against `origin/main` at `c6dec35`. Installed: effect 4.1.3,
`@demlik/tea` 0.25.0. No `WindowMachine` file is touched (another lane, ticket 2854, works there).

```ts
// next/packages/libfabrika/src/runtime/internal/supervisor.ts, the whole product change (sketch)
/** A load's program limit. It changes only while the journal is idle: open work keeps the limit it was charged by. */
limited: (s, m) => {
  if (!Journal.isAnyOf(["idle"])(s.journal) || (s.maxDeliveries ?? null) === m.maxDeliveries) {
    return unchanged(s);
  }
  const { maxDeliveries: _old, ...rest } = s;
  return [m.maxDeliveries === null ? rest : { ...rest, maxDeliveries: m.maxDeliveries }, []];
},
```

**Doubt first (call 2, 80%).** The product change is two lines. Most of the diff is test code moving: the generated
walk that drives the supervisor through every journal state lives inside `supervisor.laws.test.ts`, and that file sits
at its line cap (1473 of 1473, `.oxlintrc.json:241`), so no new law can use the walk until the walk moves to its own
`supervisor.walk.test-support.ts`. The smaller road, a hand-scripted driver in the limit laws file, reaches six of the
twelve journal states and misses `stepping`, `writing_down` and `waiting_recovery`. I picked the move.

## What is true today

- `supervisor.ts:390`: `limited` checks only whether the value is new. Every other handler checks the journal first
  (`begin` :400, `swapped` :372, `healthy` :663 take `idle` only).
- The one sender is `Runner.ts:1494-1501`, inside `load`. `load` runs only from `ready` (`Runner.ts:1839`), after
  `ensure` and after `recovering(supervision)` is false (`Runner.ts:1826-1830`). `recovering` is "not `Work`"
  (`Runner.ts:795`), and `Work` is `idle | checking | stepping` (`recovery.ts:119`). So the runner's order keeps
  `limited` out of `writing_dead` today, but nothing in the machine says so, and `checking` and `stepping` are not
  ruled out by the runner at all.
- The dead row reads the limit at write time: `Runner.ts:991`, `limit: deliveryLimit(s)`. A `limited` that lands in
  `writing_dead` changes what that row reports, which is the ticket's bug.
- The generated walk offers `limited` only from `idle` (`supervisor.laws.test.ts:376`), and its oracle sets the limit
  for every `limited` it sends (`:593`). No law sends `limited` to a busy journal. J10's stale replays skip it too:
  `limited` is not in `COMPLETIONS` (`:165`).
- `swap_completed` (`supervisor.ts:354`) already installs a swap's own limit at the moment the swap closes, so a build
  change through a swap never needs `limited`.

## How others do it

- **Elm.** `update` gets every Msg in every state; a Msg that does not fit the current state returns the model as it
  is. The state type says which work is open, and the handler checks it first
  (https://guide.elm-lang.org/types/custom_types.html; Richard Feldman, "Making Impossible States Impossible",
  elm-conf 2016). The rest of this reducer already works this way.
- **Erlang/OTP `gen_statem`.** An event that does not fit the current state is either dropped or `postpone`d, and a
  postponed event is delivered again after the next state change
  (https://www.erlang.org/doc/apps/stdlib/gen_statem.html, "postpone"). OTP's code change works the same way: `sys`
  changes a process's code and state only while the process is suspended, never mid-message
  (https://www.erlang.org/doc/apps/stdlib/sys.html, `change_code/4`). A setting changes only in the quiet state.
- **Refuse or wait?** tea has no postpone; waiting would need a new saved field (a pending limit) in `Supervision`,
  which is version 2 on disk. Refusing needs nothing, because the runner sends `limited` again at every load, and a
  load runs once per process life, after recovery is back at `idle`. So the refused value is not lost: the next life
  takes it. Call 1 below.

## The calls

1. **Refuse, do not wait (90%).** A busy journal returns the same model object. Why: a postponed limit needs a new
   saved field and a migration of version 2, and the runner already resends at every load. What it costs: in the one
   runner path that could reach `load` in `checking` or `stepping` (none is known), that life keeps the old limit
   until the next load. That matches `swapped`, which is refused there too, so the build and its limit stay paired.
2. **Move the walk to `supervisor.walk.test-support.ts` (80%).** Why: the walk is the only generator that reaches every
   journal state the fold knows, and `supervisor.laws.test.ts` may not grow. The move also pays down a capped file:
   it drops to about 850 lines, so its override in `.oxlintrc.json` is deleted, as that file's comment asks ("Delete
   an entry when its file is split"). Cost: a 620-line move in the diff. A `.test.ts` file cannot be imported by
   another without running its tests twice, so a `.test-support.ts` file is the repo's shape for this
   (`chunk.test-support.ts`, `childStarter.test-support.ts` in the same folder).
3. **Only `idle`, not every `Work` state (90%).** The ticket says idle. `checking` and `stepping` hold an open attempt
   whose throw is charged by `deliveryLimit(s)` in `failed` (`supervisor.ts:301`); a limit that moves under an open
   attempt is the same bug one step earlier.
4. **`limited` gets no `process` field (85%).** `swapped` names a process because a build belongs to one life; a limit
   belongs to the program's declaration. Msgs are never queued or saved, so no stale process can send one. Adding it
   is a Msg shape change with nothing to catch.
5. **The guard uses `Journal.isAnyOf(["idle"])`**, per
   [the pattern](../patterns/effect-tagged-value-is-matched.md) and `next/AGENTS.md`. The other handlers' hand
   comparisons stay as they are (Findings 1).
6. **The runner does not change.** The machine is the one owner of the rule (the owner's rule: domain logic in domain
   objects). `send` already saves nothing when the reducer returns the same object (`Runner.ts:776`).
7. **Is this a setting?** No: when a limit may change is a correctness rule of the journal, not a choice a person
   makes.

## One value traced

Policy limit 3, program limit 2, letter `l1`, process `A`.

1. `idle`. `limited {2}` sets `maxDeliveries: 2`. `received l1`.
2. `begin fresh` to `checking`, `check_threw` charges try 1: receipt `tries 1`, journal `writing_exit`. The restart
   runs (`exit_written`, `started`, `checkpointed`) back to `idle` on process `B`.
3. `begin fresh`, `check_threw` charges try 2: `2 >= 2`, receipt `result: refused dead`, journal `writing_dead`.
4. A `limited {5}` lands. **Today:** `maxDeliveries: 5`; the runner writes the dead row with `limit: 5, tries: 2`, a
   row that says the letter died at 2 of 5. **After:** the reducer returns the same object; `send` saves nothing; the
   dead row says `limit: 2, tries: 2`.
5. `dead_written` to `writing_exit`, then the restart to `idle` on process `C`. The next `ready` runs `load`, which
   sends `limited {5}` again, and now it lands: `maxDeliveries: 5` for every letter from here.

## Laws

All are tests in `next/packages/libfabrika/src/runtime/internal/supervisor.limit.laws.test.ts`, on the real
`supervisor` reducer, with fast-check at the file's `SEED` and `RUNS`. No lint law: the rule is about values in a
state, not the shape of code. No type law: making `limited` unrepresentable outside `idle` would need the Msg type to
depend on the model, which tea's `update` table does not offer. No host-only law: the reducer is plain code, and the
runner keeps its own path.

| Law      | Says                                                                                                                                                                                                                                                                                                                                                                                        | Inputs        | Plant that turns it red                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2927 L1 | In every journal state the walk reaches, a `limited` outside `idle` returns the very same model object (`toBe`), and inside `idle` it sets or clears `maxDeliveries` and nothing else. The walk sees a busy `limited` at least once in each of `checking`, `stepping`, `writing_dead`, `writing_exit`, `waiting_start`, `checkpointing`, and in every other journal state any walk reached. | (a), (b), (c) | (P1) delete the idle check; (P2) check `Journal.isAnyOf(["idle", "checking", "stepping"])`, red on (b) in `checking` and `stepping`; (P3) refuse in `idle` too, red on (c) |
| T2927 L2 | The limit in force is always the one the last idle `limited` set: after every step, `deliveryLimit(after)` equals the walk's own account (its idle-only limit, else the policy's), and at every fresh throw the dead-or-not decision uses that account.                                                                                                                                     | (a), (b)      | (P1) delete the idle check: the first busy `limited` that moves the limit makes `deliveryLimit` differ from the account                                                    |
| T2927 L3 | The ticket's case, driven by hand: a letter goes dead at limit n, then `limited m` (m not n) in `writing_dead` changes nothing, `deliveryLimit` stays n, the dead receipt keeps `tries n`; `limited m` in the `writing_exit` that `dead_written` opens changes nothing either; once the restart is back at `idle`, `limited m` sets m.                                                      | (d), (f)      | (P1) delete the idle check                                                                                                                                                 |
| T2927 L4 | In `swapping`, `limited m` changes nothing, and `swap_completed` installs the change's own limit, whatever m was.                                                                                                                                                                                                                                                                           | (d), (f), (g) | (P1) delete the idle check: `limited` moves the limit during the swap (red on the "changes nothing" check before `swap_completed`)                                         |

The existing laws stay as they are and run unchanged after the move: p80, J1, J3, J8 (both), J10, L7, J11, J13, A11
in `supervisor.laws.test.ts`, and T2853 L1 to L3. J3's oracle keeps its `limited` account, which the walk still sends
only from `idle`, so its numbers do not move.

## Generators

- **(a)** The walk: `policies` and `tapes` from the moved `supervisor.walk.test-support.ts`, run with the new option
  `{ limits: true }`. It reaches every journal state the fold knows except `swapping` (the fold has no
  `swap_prepared` move; (g) covers it).
- **(b)** A busy `limited`: with `limits: true`, the walk adds a move `limited_busy` (weight 1) to every non-idle
  journal state. Its value differs from the limit in force, so it passes the equality check at `supervisor.ts:391`
  and reaches the idle check: `null` when a program limit is set and the cell says so, else
  `1 + ((current ?? 0) + 1 + cell.gap % 31) % 32`, which is never `current`. This is the class the new check guards.
- **(c)** An idle `limited`, kept from today's walk (`:376`): `null` or 1 to 4, sometimes equal to the limit in force
  (stopped by the equality check) and sometimes not (reaches the set).
- **(d)** `limits`, kept from T2853: a policy limit 1 to 32 and a program limit none or 1 to 32.
- **(f)** A late limit: none or 1 to 32, filtered to differ from the limit in force, so it passes the equality check.
- **(g)** One `swap_prepared` change that decodes: `was` is the model's build, `checkpoint.saved.build` a new one,
  `checkpoint.turn` null, `from <= checkpoint.saved.v`, `origin` = `{ ...from(), build: <new build> }`, and
  `maxDeliveries` from (d)'s program limit. Fixed shape, generated limits; the shape is not what this law tests.

## Shape of the walk move (sketch)

```ts
// supervisor.walk.test-support.ts: moved verbatim from supervisor.laws.test.ts:42-657 and :1272-1290
// (Tag, the constants, policies, Cell, tapes, World, Move, moves, journalMoves, walk, account, sameWork).
// Only what some laws file imports is exported, each with `/** @internal */`, as chunk.test-support.ts does.

type WalkOptions = { readonly swaps?: boolean; readonly limits?: boolean };

/** @internal Folds one tape through the real machine, calling each observer after every step. */
export const walk = (p: Policy, tape: ReadonlyArray<Cell>, observe: Observer, options: WalkOptions = {}): World

// in moves(): when options.limits and the journal is not idle
{ name: "limited_busy", msg: { ...Tag.cases.limited.make({}), maxDeliveries: differing(w.model, cell) } }
```

L7's call changes from `walk(p, tape, ..., true)` to `walk(p, tape, ..., { swaps: true })`. The header comment moves
with the walk; its stale journal list (it omits `checking`, `swapping`, `writing_reply`, `clearing_attempt`) is
corrected while it moves, and its `limited` line says "changes the limit only while idle".

## Files

| File                                                                            | Change                                                                                           | Product lines expected                      |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| `next/packages/libfabrika/src/runtime/internal/supervisor.ts`                   | the idle check in `limited`, and its doc comment                                                 | 2 to 4                                      |
| `next/packages/libfabrika/src/runtime/internal/supervisor.walk.test-support.ts` | new: the walk, moved, plus `WalkOptions` and `limited_busy`                                      | 0 (about 650 test lines, 620 of them moved) |
| `next/packages/libfabrika/src/runtime/internal/supervisor.laws.test.ts`         | the walk moves out; imports it; L7's call takes `{ swaps: true }`                                | 0 (about minus 610 test lines)              |
| `next/packages/libfabrika/src/runtime/internal/supervisor.limit.laws.test.ts`   | T2927 L1 to L4                                                                                   | 0 (about 150 test lines)                    |
| `.oxlintrc.json`                                                                | delete the `supervisor.laws.test.ts` override at :240-243, since the file drops under 1000 lines | 0 (minus 4 config lines)                    |

No glossary change: "idle", "journal" and "delivery limit" are already in use with this meaning, and no new word comes
in. No decision note: this applies the existing rule that open work keeps its own facts.

## Size

1. **Move the walk.** `supervisor.walk.test-support.ts` holds the walk verbatim, `supervisor.laws.test.ts` imports it,
   the override goes. Every existing law in both supervisor laws files stays green with the same seeds. Lands whole on
   its own. About 1 agent hour.
2. **The laws, then the check.** Add `WalkOptions` and `limited_busy`, write T2927 L1 to L4 and commit them red (L1 to
   L4 red on today's code by plant P1, which is today's code), then add the idle check. About 1 agent hour.

Checks at the end: `pnpm format`, `pnpm lint` (it runs `lint:dead` on the new exports),
`nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`. If a runner integration law goes red after
slice 2, that is a real path reaching `load` in a busy journal, the case the ticket says none is known for: the builder
stops and reports it with the test name, and does not loosen the check.

## Open questions

None for the owner. Every call above picks how the code does what the ticket and the existing reducer already say.

## Findings

1. **The supervisor's other handlers compare `_tag` by hand**, against
   [the tagged-value pattern](../patterns/effect-tagged-value-is-matched.md), which covers `update` handlers too:
   `supervisor.ts:351`, :355, :373, :400, :443, :449, :454, :476, :480, :508, :565, :577, and the schema filter at
   :125-166. Not changed here; worth a ticket if one does not exist.
2. **`Runner.ts:1484` repeats the supervisor's idle rule** for `swapped` (`supervision?.journal._tag === "idle"`)
   before sending, though the reducer already refuses `swapped` outside idle (`supervisor.ts:372`). The rule lives in
   two places; harmless today, but it can drift.

What this plan cannot tell us: whether some runner path reaches `load` in `checking` or `stepping`. I read `ready`,
`ensure` and `adopt` and found none, but I did not run the integration laws; slice 2's end check is where that shows.
