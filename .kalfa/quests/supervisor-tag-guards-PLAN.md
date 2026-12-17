# Plan: the supervisor reads its journal through the union's own guards (ticket 2957)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2957. The pull request says `Closes #2957`. Version: `next/`,
`next/packages/libfabrika` only. Lines are checked against `origin/main` at `1ef796c`. Installed (`pnpm-lock.yaml`):
effect 4.1.3 (patched; the patch touches only the arbitrary model and `TestConsole`, not `Schema`), `@demlik/tea`
0.31.0 in libfabrika. `Runner.ts` is not touched: its copy of the idle rule is ticket
https://github.com/kamp-us/tea-fabrika/issues/2958, and other lanes edit it now.

```ts
// next/packages/libfabrika/src/runtime/internal/supervisor.ts (sketch): the whole idea.
const Journal = Schema.TaggedUnion({ idle: {...}, checking: {...}, stepping: {...}, /* 9 more */ });

// Beside the Journal type: each subset the reducer checks more than once, as the union's own isAnyOf.
const idle = Journal.isAnyOf(["idle"]);
const checking = Journal.isAnyOf(["checking"]);
const stepping = Journal.isAnyOf(["stepping"]);
const attempting = Journal.isAnyOf(["checking", "stepping"]);

// Before: finished: (s, m) => s.journal._tag === "stepping" && s.journal.attempt.seq === m.seq ? ... : unchanged(s),
finished: (s, m) =>
  stepping(s.journal) && s.journal.attempt.seq === m.seq
    ? [{ ...s, journal: Journal.cases.idle.make({ process: s.journal.attempt.process }) }, []]
    : unchanged(s),
```

No behavior changes. Every existing supervisor law stays green with the same seed (119120), and three new laws pin the
one thing a guard rewrite can break: which Msg each journal state takes.

## What is true today

- `supervisor.ts` compares `_tag` by hand 38 times: the schema filter (`:125`-`:172`, plus `"origin" in j` at `:162`),
  `waitingFor` (`:271`, `:273`), `failed` (`:289`), and the handlers `swap_prepared` `:351`, `swap_completed` `:355`,
  `swapped` `:373`, `begin` `:401`, `admitted` `:419`, `refused` `:436`, `reply_written` `:444`, `abandoned` `:450`,
  `attempt_cleared` `:455`, `check_threw` `:462`, `finished` `:477`, `threw` `:481`, `interrupted` `:492`/`:494`,
  `dead_written` `:509`, `exit_written` `:515`/`:522`, `down_written` `:566`, `due` `:578`, `started` `:595`/`:597`,
  `checkpointed` `:613`/`:618`, `restart_requested` `:645`, `healthy` `:665`. (`rg -n '_tag\s*[!=]==' supervisor.ts`.)
- Only `limited` (`:392`) uses `Journal.isAnyOf(["idle"])`. So the file mixes both styles, as the ticket says.
- The checks are on four unions, all `Schema.TaggedUnion`, so all four carry `match`, `matchOrElse` and `isAnyOf`:
  `Journal` (`:89`), `Origin` (`:56`), `StartTiming` (`:63`) and `Failure` (`internal/recovery.ts:60`). `capture`'s
  `phase === "fresh"` (`:46`) and `begin`'s `m.phase === "fresh"` (`:409`) read `Phase`, a `Schema.Literals`, not a
  tagged value: they stay.
- `Journal` is module-private. Nothing outside the file reads it, so its guards stay private too (`lint:dead` would
  flag an export nobody imports).
- On effect 4.1.3, `isAnyOf`'s keys are bound by the union's own tags (`Schema.ts:6586`,
  `<const Keys extends keyof Cases>`), so `Journal.isAnyOf(["idel"])` does not compile. `match` wants one key per case
  (`Schema.ts:6590`), and `matchOrElse` takes some keys plus a fallback (`Schema.ts:6591`).
- A schema filter runs only after the value parsed (`internal/schema/interpreter.ts:187`-`:197`: checks run on
  `Success` only). So a `Journal.match` inside the `Supervision` filter never meets an unknown tag: J1's
  `_tag: "starting"` mutation is refused by the union before the filter runs, as today.

## How others do it

- **Elm.** A custom type is read with `case ... of`, one branch per variant, and the compiler names a missing branch
  (https://guide.elm-lang.org/types/pattern_matching.html). Nobody compares a constructor name as a string.
- **Erlang/OTP.** `gen_statem` picks the code by matching the state in the function head
  (https://www.erlang.org/doc/apps/stdlib/gen_statem.html, "Callback Modules", `state_functions` and
  `handle_event_function`). A state is matched, never compared field by field.
- **tea.** tea's own answer for "which Msgs does this state take" is the transitions form: an `update` table keyed by
  `state._tag`, then `msg._tag`, where a missing cell is a refusal and `acceptedTypes` can ask the table
  (`node_modules/@demlik/tea/docs/explanation/pick-an-update-form.md`). It does not fit here without a redesign. The
  supervisor's model is a `Struct` whose state lives one level down in `journal`, and it is saved as version 2. Also,
  a missing cell throws `NoCellError`, but the runner relies on an off-state Msg coming back as the same model with
  nothing saved (`Runner.ts:776`). So that form is Findings 2, not this ticket.
- **Effect.** A tagged union's own `match`, `matchOrElse` and `isAnyOf` (`Schema.ts:6586`-`:6591`). This repo's
  [tagged-value pattern](../patterns/effect-tagged-value-is-matched.md) orders them: the union's own matcher first,
  `Match.valueTags` second, never `Predicate.isTagged` on a known type.

## The calls

1. **Every `_tag` comparison in `supervisor.ts` goes, not only the journal's (85%).** `Origin`, `StartTiming` and
   `Failure` are the answers that journal states hold, and the pattern's point 3 says each inner answer is matched
   by its own union. It is the same file and the same reducer, so it adds no new risk class. Cost: about 10 more
   sites. The done check is `rg -n '_tag\s*[!=]==' next/packages/libfabrika/src/runtime/internal/supervisor.ts`,
   which must print nothing.
2. **Named guards beside `Journal`, for subsets checked twice or more (85%).** `idle` (7 uses), `checking` (3),
   `stepping` (2) and `attempting` (`checking` or `stepping`, 2) sit right under the `Journal` declaration, per the
   owner's rule that domain logic lives with the domain type, and per the pattern's own sketch
   (`const idle = Model.isAnyOf(["idle"])`). A check used once stays inline: `Journal.isAnyOf(["swapping"])(s.journal)`,
   as `limited` does now. `limited` switches to the named `idle`. Why not `Journal.guards.idle`: it takes `unknown`
   and runs the whole case schema on every Msg (`Schema.ts:6521`, `SchemaParser.is(toType(schema))`), which is more
   than a tag check and costs a full validation per step.
3. **`isAnyOf` where a handler takes one or two cases and refuses the rest; `match` where every case speaks (85%).**
   - The `Supervision` filter becomes one `Journal.match`, one key per case. This is the one place where every case
     has something to say, and it gains the most: a new journal case will not compile until its filter answer is
     written. It also drops the `"origin" in j` probe at `:162`.
   - `exit_written` reads its origin with `Origin.match`: both branches already exist (`manual` at `:522`, crash after
     it).
   - `checkpointed` uses `Origin.match(j.origin, { manual: ({ request }) => request, crash: () => null })`.
   - `started` uses `StartTiming.match` to say whether the start is early.
   - `waitingFor` uses `Journal.matchOrElse`, with `StartTiming.match` inside for `waiting_start`.
   - `failed` uses `Failure.isAnyOf(["fresh"])`, which narrows `failure` for `writing_dead.make`, as the `!==` does now.
   - `restart_requested` keeps its shape: `idle(j) || (waitingFor(j) !== null && !Journal.isAnyOf(["writing_down"])(j))`.
4. **Handlers keep tea's reducer form and their early-return shape (90%).** Turning the reducer inside out per state
   (`Journal.match` first, then the Msg) is the gen_statem shape. But tea's table is keyed by Msg, and doing that
   would rewrite every handler's body. That is a design change, not a guard cleanup.
5. **`Journal` stays in `supervisor.ts` (80%).** The brief allows a journal type file. But `Journal`, its guards and
   the `Supervision` filter that matches it are read only here, and a new file would add an export that only the
   supervisor imports. If a second reader comes (2958's runner check is the likely one), the move is a `git mv`-sized
   follow-up.
6. **Laws first, on today's code (90%).** A pure refactor has no red-to-green moment. So the new laws are written and
   committed green on today's code (they pin today's behavior), and then the rewrite must keep them green. Their
   plants are what prove they bite. The review runs each plant once by hand.
7. **Is this a setting?** No. Which Msg a journal state takes is the machine's correctness rule.

## Shape (sketch)

```ts
// supervisor.ts, right under `const Journal = Schema.TaggedUnion({...})`.
/** The journal subsets the reducer checks more than once, each the union's own guard (the tagged-value pattern). */
const idle = Journal.isAnyOf(["idle"]);
const checking = Journal.isAnyOf(["checking"]);
const stepping = Journal.isAnyOf(["stepping"]);
/** An open attempt: a fresh letter being checked, or a step running. */
const attempting = Journal.isAnyOf(["checking", "stepping"]);

/** A crash origin names the process its journal replaces; a person's restart names none here. */
const replaces = (origin: Origin, replaced: string): true | string =>
  Origin.match(origin, {
    crash: ({ failure }) => failure.process === replaced || "a crash origin names the process it replaces",
    manual: () => true,
  });

// The Supervision filter: one key per journal case, same messages, same order of checks within a case.
Schema.makeFilter((s) =>
  Journal.match(s.journal, {
    idle: () => true,
    checking: () => true,
    stepping: (j) =>
      j.attempt.phase !== "fresh" ||
      Arr.some(s.receipts, (r) => r.letter === j.attempt.letter && r.input !== null) ||
      "fresh stepping keeps its admitted input",
    swapping: (j) => s.build === j.change.was || "an unfinished swap keeps the previous build",
    writing_reply: () => true,
    clearing_attempt: () => true,
    writing_dead: (j) => Arr.some(s.receipts, (r) => /* as today, :141 */) || "dead work keeps its terminal receipt",
    writing_exit: (j) => replaces(j.origin, j.process),
    writing_down: (j) => replaces(j.origin, j.recovery.process),
    waiting_recovery: (j) => replaces(j.origin, j.recovery.process),
    waiting_start: (j) =>
      Origin.match(j.origin, {
        crash: () => replaces(j.origin, j.request.after),
        manual: ({ request }) =>
          (j.request.id === request.id && j.request.code.hash === request.build) ||
          "a person's restart starts with its saved request",
      }),
    checkpointing: (j) =>
      j.after === j.process ? "a checkpoint's successor is not its predecessor" : replaces(j.origin, j.after),
  }),
);

const waitingFor = (j: Supervision["journal"]): { after: string; origin: Origin } | null =>
  Journal.matchOrElse(
    j,
    {
      writing_down: ({ recovery, origin }) => ({ after: recovery.process, origin }),
      waiting_recovery: ({ recovery, origin }) => ({ after: recovery.process, origin }),
      waiting_start: ({ request, origin, timing }) =>
        StartTiming.match(timing, { scheduled: () => ({ after: request.after, origin }), immediate: () => null }),
    },
    () => null,
  );

// exit_written: all three ways out set `restarts` and a journal, so the origin picks only the journal.
exit_written: (s, m) => {
  const j = s.journal;
  if (!Journal.isAnyOf(["writing_exit"])(j) || j.process !== m.process) {
    return unchanged(s);
  }
  const journal = Origin.match(j.origin, {
    manual: (origin) => /* waiting_start immediate, as :523-:528 */,
    crash: (origin) => /* backoff to waiting_start scheduled, or the brake to writing_down, as :533-:563 */,
  });
  return [{ ...s, restarts: m.restarts, journal }, []];
},
```

A handler's return has to stay a tuple. A `[next, []]` literal returned from inside a `match` callback widens to an
array, so the matchers compute a journal or a value, and the handler returns the tuple itself. That is why
`exit_written` is shaped as above.

## One value traced

Policy as `defaultPolicy`, process `A`, letter `l1` received, then `begin fresh` makes the journal
`checking {attempt: {seq 1, letter l1, process A, phase fresh}}`.

1. `finished {seq 1}` arrives. Today: `s.journal._tag === "stepping"` is false, so the handler returns `unchanged(s)`,
   the same object. After: `stepping(s.journal)` is false, so it returns the same object. T2957 L1 sees `toBe`.
2. Plant P1 (`finished` checks `attempting` instead of `stepping`): `attempting` is true and the seq matches, so the
   journal goes to `idle`. L1's `toBe` fails on "finished in checking".
3. `admitted {seq 1, receipt l1 with input}` arrives. `checking(s.journal)` is true, the seq and letter match, so the
   journal moves to `stepping {attempt seq 1}`. L1 sees a changed model, which the table expects for `admitted` in
   `checking`.
4. `finished {seq 1}` again: `stepping` is true, so the journal moves to `idle {process A}`. The `Supervision` filter
   runs only when a model is decoded or made, and `Journal.match` sends it to the `idle` key: `true`.

## Laws

All are tests in the new `next/packages/libfabrika/src/runtime/internal/supervisor.guards.laws.test.ts`, on the real
`supervisor` reducer through `applyCell`, with fast-check at `SEED = 119120` and `RUNS = 100`. No change to
`supervisor.walk.test-support.ts`, so every existing walk draws the same tapes.

**No lint law.** The shape rule ("no hand `_tag` comparison") is a lint rule by the design reference. But the rule the
pattern names is not built yet, and oxlint 1.90 has no `no-restricted-syntax` to stand in for it in one file. The done
check is the `rg` line in call 1, which the review runs. **No type law** beyond what the compiler already does: with
`Journal.match` in the filter, a new journal case does not compile. A types test cannot plant a new case without
editing the union. **No host-only law:** the reducer is plain code.

| Law      | Says                                                                                                                                                                                                                                                                                                                                                                                                             | Inputs        | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T2957 L1 | The accept table. In every journal state reached, a Msg that fits the state's own identity changes the model exactly when the table says that state takes that Msg; otherwise `applyCell` returns the very same object (`toBe`). Every label in the table is reached at least once (12 cases, with `waiting_start` split by timing into 13).                                                                     | (a), (b), (c) | (P1) `finished` or `threw` checks `attempting`: red in `checking`. (P2) `abandoned` checks `checking` only: red in `stepping`. (P3) `due` checks `writing_down`: red in both. (P4) `restart_requested` drops the `writing_down` exclusion: red in `writing_down`. (P5) `waitingFor`'s `StartTiming.match` answers for `immediate` too: `adopted` red in immediate `waiting_start`. (P6) `interrupted` loses its `idle` branch: red in `idle`. (P7) `healthy` drops its `idle` guard: red in every busy state. |
| T2957 L2 | A swapping model decodes only with `build === change.was`: the law's own swapping models decode, and each one with `build` changed (every other field kept) is refused. (Fix round 1 dropped the message check: it pinned wording, not behavior, P8 and P9 turn L2 red without it, and nothing else in `Supervision` compares `build` with the journal.)                                                         | (b), (d)      | (P8) the filter's `swapping` key returns `true`. (P9) it compares `s.build` with `change.checkpoint.saved.build`.                                                                                                                                                                                                                                                                                                                                                                                             |
| T2957 L3 | A person's restart, driven by hand: `restart_requested {live}` leads to `writing_exit manual`; `exit_written` leads to `waiting_start` with `immediate` timing and the request's own id and build; `started` then `checkpointed` lead to `idle`, with `build` equal to the request's build and `requests` holding `{id, build, process}`. A second `restart_requested` with the same id returns the same object. | (e)           | (P10) `checkpointed`'s `Origin.match` answers `null` for `manual`: `build` and `requests` stay. (P11) `exit_written`'s `manual` branch takes the `crash` path: timing is `scheduled`.                                                                                                                                                                                                                                                                                                                         |
| Existing | p80, J1, J3, J8 (both), J10, L7, J11, A11 in `supervisor.laws.test.ts`; T2853 L1-L3 and T2927 L1-L4 in `supervisor.limit.laws.test.ts`; J14 in `supervisor.begin.laws.test.ts` if https://github.com/kamp-us/tea-fabrika/pull/2953 lands first. All green, same seeds, files untouched.                                                                                                                          | as today      | (P12) the filter's `waiting_start` `manual` key returns `true`: J1's request-id mutation decodes. (P13) `started`'s `StartTiming.match` says `scheduled` is never early: J8 "never a start before the deadline". (P14) `replaces` returns `true` for `crash`: J1's foreign-failure mutation decodes.                                                                                                                                                                                                          |

The accept table L1 holds, written in the test as its own oracle and never read from the product:

| Msg                                                                                                             | Journal states that take it                                                                                                    |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `swap_prepared`, `swapped`, `limited`, `begin`, `healthy`                                                       | `idle`                                                                                                                         |
| `swap_completed`                                                                                                | `swapping`                                                                                                                     |
| `admitted`, `refused`, `check_threw`                                                                            | `checking`                                                                                                                     |
| `finished`, `threw`                                                                                             | `stepping`                                                                                                                     |
| `abandoned`                                                                                                     | `checking`, `stepping`                                                                                                         |
| `interrupted`                                                                                                   | `idle`, `checking`, `stepping`                                                                                                 |
| `reply_written` / `attempt_cleared` / `dead_written` / `exit_written` / `down_written` / `due` / `checkpointed` | `writing_reply` / `clearing_attempt` / `writing_dead` / `writing_exit` / `writing_down` / `waiting_recovery` / `checkpointing` |
| `started`                                                                                                       | `waiting_start` (both timings)                                                                                                 |
| `adopted`                                                                                                       | `writing_down`, `waiting_recovery`, `waiting_start` scheduled                                                                  |
| `restart_requested`                                                                                             | `idle`, `waiting_recovery`, `waiting_start` scheduled                                                                          |

`received` and `compacted` read no journal, so the table leaves them out and says so in a comment.

## Generators

- **(a)** The walk: `policies` and `longTapes` from `supervisor.walk.test-support.ts`, run with
  `{ swaps: true, limits: true }`, so it reaches `writing_reply` and `clearing_attempt` (the admission exits) as well as
  the brake's states. Each step's `after` model is a state under test.
- **(b)** Swapping models. The walk never sends `swap_prepared`. So from each reached `idle` model, the law applies a
  fitting `swap_prepared`: `process` is the journal's own; `was` is the model's build; `checkpoint.saved.build` is a
  new build, `${build}+swap`; `turn` is null; `from: 1` and `saved.v: 1`; `origin` is `from({ build: <new> })`;
  `maxDeliveries` is null. That shape passes the `CodeChange` filter (`supervisor.ts:78`-`:86`). The result is both
  the positive case for `swap_prepared` and a `swapping` state under test.
- **(c)** A fitting Msg of each kind for one model. Its identity comes from the journal's own fields, read with
  `Match.valueTags` (the journal is a known type, and `Journal` is not exported): `process` (`idle.process`,
  `attempt.process`, `change.process`, `writing_exit.process`, `recovery.process`, `request.after`,
  `checkpointing.after`); `seq` (`attempt.seq`, `failure.seq`, else `model.seq`); `letter` (`attempt.letter`, else
  `l1`); `load` (`change.load`, else `load-1`); `id` (`request.id`, else a fresh id); and `after`/`process` for
  `checkpointed` (the journal's own, else the named process and a new pid). Times are past every deadline:
  `at = max(recovery.until, timing.until, healthyAt + policy.backoff.resetAfterMs)`. Values are new: `limited` gets a
  value that differs from `maxDeliveries` in force; `restart_requested` gets a fresh id with `live: true`; `adopted`
  gets a pid not equal to `after`; `admitted` and `check_threw` get `receiptFor(letter, process)` with its input;
  `refused` gets a reply with `id = attempt.letter` and `name = model.name`, as the walk's `admissionExits` builds
  one. This class passes every identity, time and value check in every handler, so only the state check can refuse
  it. That is the check this ticket rewrites, and why a widened or narrowed guard shows.
- **(d)** A broken swap: each (b) model, round-tripped through `Schema.encodeSync(Supervision)` and JSON, with `build`
  set to `${build}:other`. It passes the union and the struct, and reaches the filter's `swapping` key.
- **(e)** A person's restart: a request id (`fc.string`, 1-40 characters) and a build (`build-0` to `build-3`), on a
  booted model whose journal is `idle`. Fixed shape, generated identity. The path itself is the law, not the values.

L1's budget: about 23 Msgs per step, 160 steps and 100 runs is roughly 370k `applyCell` calls of plain code. The file
must stay under the 30 s bar from the slow-tests plan (`.kalfa/quests/libfabrika-slow-tests-2815-PLAN.md`). If it does
not, the builder checks the table only on the first `after` model of each label in each walk, and says so in the
file's header.

## Files

| File                                                                           | Change                                                                                                                                                                                   | Product lines expected                  |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `next/packages/libfabrika/src/runtime/internal/supervisor.ts`                  | four guards and `replaces` beside `Journal`; the filter as one `Journal.match`; `waitingFor`, `failed` and 22 handlers read through guards and matchers; `limited` uses the named `idle` | about 90 changed (plus 10, minus 5 net) |
| `next/packages/libfabrika/src/runtime/internal/supervisor.guards.laws.test.ts` | new: T2957 L1-L3 and generators (b)-(e)                                                                                                                                                  | 0 (about 260 test lines)                |

No glossary change: `idle`, `checking`, `stepping` and `journal` keep their meaning. `attempting` is a code name for
an existing pair of cases, not a new domain word. No decision note: this applies the tagged-value pattern.

## Size

1. **The laws, on today's code.** Write `supervisor.guards.laws.test.ts` (T2957 L1-L3), run it green on main, run
   plants P1, P8 and P10 by hand to see each go red, then commit. It lands whole: it only adds a test. About 1 agent
   hour.
2. **The rewrite.** Add the guards and `replaces`, rewrite the filter, `waitingFor`, `failed` and the handlers. Every
   law in the four supervisor laws files stays green with seed 119120, and the `rg` done check prints nothing. About
   1 agent hour.

Checks at the end: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kampus/libfabrika`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. The runner's supervision integration
laws (`RunnerSupervision.integration.test.ts`, `RecoveryStore.integration.test.ts`) run in CI. A red one there means
an off-state Msg changed answer, which L1 should have caught: the builder stops and reports which, with the test
name.

## Open questions

None for the owner. Every call picks how the code does what the ticket and the tagged-value pattern already say.

## Findings

1. **`Runner.ts` has more hand journal checks than 2958 covers:** `:867` (`!== "swapping"`), `:1289` (`=== "idle"`),
   `:2693`/`:2696`, and `:3174`-`:3175` (`!== "writing_dead"`, `!== "writing_exit"`). 2958 is about `:1484` only. The
   runner reads `Supervision["journal"]`, so the guards from this ticket would serve it if `Journal` were exported.
   That is a reason to revisit call 5 when that ticket is planned.
2. **tea's transitions form is the known way to say "this state takes only these Msgs"**
   (`@demlik/tea/docs/explanation/pick-an-update-form.md`), and `acceptedTypes` would make L1's table a reading of the
   machine instead of a copy. It needs the model to be a union at the top, which is a change to the saved version 2
   shape. It also needs the runner to stop relying on an off-state Msg coming back as the same object. Worth a design
   ticket, not a cleanup.
3. **The pattern doc points at decisions that are not in `.kalfa/decisions/`:** it cites "0567"
   (`.kalfa/patterns/effect-tagged-value-is-matched.md:53`), its `## Decision` section names no file (`:139`), and
   `supervisor.walk.test-support.ts:37` cites "0569, 0562". The folder holds 0001-0107.
4. **The supervisor's tests compare `_tag` by hand too** (`supervisor.walk.test-support.ts:262`, `:313`, `sameWork`
   `:687`-`:704`, and `supervisor.laws.test.ts:185`, `:272`-`:276`, `:635`, `:650`, among others). The pattern covers tests. They are left alone here
   so the seeded walks stay byte-for-byte the same.

What this plan cannot tell us: whether L1 runs under 30 s on the laptop with `longTapes`. I estimated from call
counts and did not run it. Also, whether some runner path sends a Msg the table refuses and relies on today's quiet
refusal: no behavior changes here, so it would keep working, but L1 makes that refusal visible for the first time.
