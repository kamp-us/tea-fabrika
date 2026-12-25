# Undo and the result of outside work

## The answer

A result of outside work is a fact about the world, so Undo must never take it back, and one run must end once.
A plain edit made before the result should still go back. Of the four ways tried, only one gives all of that: keep
the outside facts in a state that does not go back, and keep what a person edits in a state that does. It needs no
change to the Undo library and 17 more lines in the page. The two library marks (5 lines each) keep the result, and
then lock every edit made before it. The page rule (10 lines) keeps the result and leaves the button lying.

## The numbers

One page, [`Deploys.ts`](./Deploys.ts), a copy of `w-outside/Deploys.ts` with a `way` argument. One library copy,
[`Scoped.ts`](./Scoped.ts). Tests in [`undo-result.test.ts`](./undo-result.test.ts): 22, of them 18 pass and 4 are
`it.fails`.

| way     | lines in the library | lines in the page | result stays, ends once | same after reopen and resend | button does not offer the result | earlier label of another job still goes back |
| ------- | -------------------- | ----------------- | ----------------------- | ---------------------------- | -------------------------------- | -------------------------------------------- |
| `none`  | 0                    | 0                 | no, 2 `ended`           | not run                      | no                               | not run                                      |
| `state` | 0                    | 17                | yes                     | yes                          | yes                              | yes                                          |
| `input` | 5                    | 1                 | yes                     | yes                          | yes                              | no (`it.fails`)                              |
| `said`  | 5                    | 1                 | yes                     | yes                          | yes                              | no (`it.fails`)                              |
| `page`  | 0                    | 10                | yes                     | yes                          | no (`it.fails`)                  | no (`it.fails`)                              |

Line counts are by hand from `diff`, without the changed import paths. The whole library diff is 9 added lines for
both marks together.

- `state`: `jobs` is made with `reversible: false`, labels move to a state of their own, and Undo is over the labels.
- `input`: `Undo.make("edits", { records: ["report"] })`. The library marks such a step like one that asked.
- `said`: `Undo.make("edits", { said: "block" })`. A step that said an event is marked the same way. This fourth
  way is mine. It needs no list of inputs, since `report` says `ended`.
- `page`: the page's own `undo` reads the next choice and answers `blocked` when it is `report`.

The Undo tests of `../../../edits/` against my library copy, with both marks off by default: 75 of 75 pass. The
plain run is also 75. The brief says 96, and I did not find the other 21. With `said: "block"` as the default, 5 of
the 75 fail, so that rule cannot be the default: programs there say events in plain edits.

The control holds: with `none`, Undo of `report` answers `undone`, the job reads `running`, and after the worker's
late answer there are 2 `ended` events for 1 run. A plain label goes back and comes again in all five ways.

## The smallest code that shows it

The whole library change, in the step watcher of `Scoped.ts`:

```ts
...(records.includes(step.name) || (said === "block" && step.events.length > 0)
  ? { asked: true as const }
  : {}),
```

The smallest input that breaks it, four messages:

```ts
await p.ask("start", { what: "site" });
await p.ask("start", { what: "docs" });
await p.ask("label", { job: 2, label: "blue" });
await p.ask("report", { job: 1, size: 5 });
// nextUndo is Blocked, asked. The label of job 2 can never go back.
```

Why: a blocked step is the last one that touched the state, and no command steps over it. This was already true
of `start`. The marks make it true of every result too, so on a busy page Undo is nearly always blocked.

The `state` way in the page:

```ts
const jobs =
  yield *
  State.make("jobs", {
    schema: Schema.Array(Job),
    defaultValue: () => [],
    reversible: way !== "state",
  });
const labels =
  yield *
  State.make("labels", {
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  });
const edits = (yield * Undo.make("edits")).over([labels], { restores: [] });
```

## Guesses of mine that were wrong

- I guessed the input mark would be the best way. It is not. It keeps the result and locks earlier edits.
- I guessed the state mark would be too wide and block plain edits. Wrong, once the page splits its state: it is
  the only way where a plain edit before a result still goes back.
- I guessed the break would need a step that writes a plain edit and a result together. The break is smaller: any
  plain edit before any result.
- I guessed the page rule could be skipped by a direct call. I did not test that. What I found instead: the
  `nextUndo` output still says `Ready, of: report`, and then `undo` answers `blocked`.
- Right: both library marks are well under 15 lines.

## How sure

Sure that the result stays in all four ways for this page and this order of messages: each has a test with a fresh
button, a button held from before the result, a reopen, and the same `report` id sent again. Each ran once, at
08:03 UTC, and the 4 `it.fails` tests fail as written. I did not read each failure to see that it fails on the
line I meant. Fairly sure of the ranking. Less sure that `state` has no break: I looked for one with the same
inputs that break the others and found none, and I did not try more.

## What this cannot tell us

- Whether a real page can always split its state. Here the split was easy. The library's `fields` option picks
  fields of one record and cannot pick a field inside each item of a list, so the page had to move the labels.
- What a record saved before the `state` change does: old labels inside `jobs`, and old log entries over `jobs`.
  Not run.
- Whether the library should step over a blocked step when the earlier edit is apart from it. That mend would
  rescue `input` and `said`. Not built.
- The `refuse` policy, `cancel`, `again`, Redo across a result, a step that writes a label and a result at once,
  and a second program. Not run.
- Whether people read `Blocked` on the button as "the deploy cannot be taken back". No person was asked.
