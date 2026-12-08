# Model pilot harness (prototype, never merged)

Runs the four measures of flow-tryout2.md on models. Built from tryout 3's scratch harness, with its grader fixed
(D127: step and gate names no longer leak into the comparison, see `shape.ts`). Run everything from
`kalfa/program/prototype/compose` (Node 26, TypeScript run directly). The pilot calls no model by itself: a model's
reply goes into a file, and these commands grade it.

## Commands

```sh
node pilot/selfgrade.ts                                  # first: the grader checks itself (must end with OK)
node pilot/cli.ts conditions                             # both conditions as JSON: name, sheet, cards, instructions, tasks
node pilot/cli.ts brief <warn|error>                     # round 1 prompt
node pilot/cli.ts grade <warn|error> answers.json        # per task: verdict, error codes, unrouted answers, checker messages
node pilot/cli.ts grade <warn|error> answers.json --json
node pilot/cli.ts feedback <warn|error> answers.json     # round 2 feedback: the checker's output only, no note
node pilot/cli.ts round2 <warn|error> answers.json       # the whole round 2 prompt
node pilot/cli.ts tally <dir>                            # all four measures over a folder
node pilot/cli.ts reference                              # the reference answers, as JSON
```

`answers.json` is one JSON object, `{ "P1": "<line>", ..., "P10": "ask: ..." }`. A code fence or a sentence around it
is tolerated, and so are lines written `P1: <line>`. Tally files are named `<warn|error>.<tier>.<run>.r<round>.json`
(for example `error.sonnet.2.r1.json`).

## The conditions

`warn` and `error` differ in one phrase of one sheet line ("is a warning" or "is an error") and in the checker's
severity of `flow/unrouted-answer`. Cards, tasks and instructions are the same text. Every example on the sheet
routes every answer, so no example breaks the rule in the `error` condition.

## What is graded

- A line is `right` when the checker finds no error and its flow data is the same flow as a reference's, up to step
  names, statement order after the first, route order and a plain `-> stopped`.
- `silent-wrong` is a line with no error that matches no reference. `wrong-line` has an error.
- `right-ask` and `right-cannot` are the expected non-line answers. `false-ask` and `false-cannot` are on a clear task.
  The text of an `ask:` is not graded: read it.
- Unrouted answers are counted from `flow/unrouted-answer` whatever its severity, so the count is comparable across
  conditions. `flow/unrouted-limit` (a capped route with no `limit` route) is a warning in both and counted apart.
- `flow/route-refine` (fires on every `ci` route) is not shown to a model in round 2.

## What it cannot tell us

- A line that a checker passes and a reference does not match is called `silent-wrong`, even if it is a fair reading.
  Read those.
- A line with a syntax error never reaches the unrouted check, so it counts as no unrouted answer.
- Two runs per tier per condition is a smoke test: intervals are wide. No person was tested.
