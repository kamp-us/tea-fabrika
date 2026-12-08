---
summary: The model pilot of the four tryout measures, 12 runs (3 tiers, 2 conditions, 2 runs each, 2 rounds, 10 tasks): the checker's own hint fixed 11 of 11 shown messages but only one run ever saw one; unrouted answers were 1 of 6 runs under warn and 0 of 5 under error, too few to tell them apart; the three gate spellings and the ask rule worked from one example; the one real sheet gap is that Haiku thinks a count gate leaves the other answers unrouted; about $0.50, estimated.
---

# Pilot: do the checker's messages and the sheet work on models?

[flow-tryout2.md](flow-tryout2.md) designed four measures and [flow-tryout3.md](flow-tryout3.md) built the harness.
Neither could call a model. This pilot did. Every spelling is a placeholder, as in every file here.

What ran: two sheets (they differ in one word, "warning" or "error", in the unrouted-answer rule), the same six cards,
ten tasks (P1 to P10), three tiers (Haiku, Sonnet, Opus), two runs per tier per condition, two rounds. Round 1 gave the
sheet and the tasks. Round 2 gave the same, plus the checker's messages for round 1's lines and nothing else (no note
from a person). A line counts as `correct` when the checker finds no error and its flow data matches a reference; a
`cannot` or `ask` counts when the reference says so. Unrouted answers do not make a line wrong under this grade.

## The answer

One line per measure. The short version: the sheet did most of the work, so the pilot rarely had anything to repair.

1. **Does the checker's message alone lead to a right fix? Yes, where a message showed up, and it showed up once.**
   One run (Sonnet, warn, run 2) left `stuck` unrouted on every line. It saw 11 messages in round 2 and fixed all 11
   in one round, with the hint's own words. No other run produced any checker message, in either round. No syntax error,
   no unknown field, no meaning clash appeared in about 195 lines. So the codes tryout 2 worried about (syntax with no
   cause, gate habits, meaning) went untested. n is 1 run, 1 tier. The hint carries the fix text, so this shows that a
   model copies a hint, not that it can repair from a bare message.
2. **Does an error instead of a warning cut unrouted answers? Not measurable here.** Round 1: 9 of 54 lines under warn
   (95% interval 9% to 29%), all from one of 6 runs; 0 of 41 lines under error (0% to 9%), 0 of 5 runs that gave any
   line. At run level that is 1 of 6 against 0 of 5, Fisher p = 1.0. The old sheet had 22 of 42 (52%). The new sheet, in
   either wording, routed almost everything, because its examples route every answer. The severity word is not what
   moved it.
3. **Are the count gate, family and race learned from one example each? Yes.** P2 to P4 swap `review` for `ask` and
   `approved` for `yes`. Family and race were right 23 of 23 attempts (86% to 100%) in all tiers. The count gate was
   right 19 of 23 per task, and every miss was Haiku misreading the unrouted rule, not the spelling (see
   [the gate gap](#the-one-sheet-gap-a-gate-takes-its-members-other-answers)).
4. **Does a two-readings task make a model ask when the sheet says how? Yes.** P5 got `ask:` in 23 of 23 answers (86%
   to 100%), and none of the 207 answers on clear tasks asked (0% to 2%). No tier needed more than the sheet's one line.

**One thing that moved a decision.** The error wording had a cost the warn wording did not: Haiku and Sonnet answered
`cannot` for lines that were right. 4 of 11 run-rounds under error against 2 of 12 under warn (p = 0.37, so a lead,
not a finding). Add one sheet sentence before choosing error for agents. See [the severity rule](#the-severity-rule).

**How sure.** 80% that the sheet needs the gate sentence. 60% that error versus warn does not matter for agents on this
sheet. 35% that the one-message result holds for other message codes: untested.

## Tables

Cells sum two runs. `correct` is out of 20 (10 tasks, 2 runs). `lines` are answers that are fabsh lines (not `cannot`
or `ask`). `unrouted` is lines with at least one answer no route takes, and in brackets the runs that had any.

### Round 1: sheet and tasks only

| Condition | Tier | Correct | Lines | Unrouted lines (runs) | Asked on P5 | Cannot on a task with a line |
| --- | --- | --- | --- | --- | --- | --- |
| warn | Haiku | 20 of 20 | 18 | 0 (0 of 2) | 2 of 2 | 0 |
| warn | Sonnet | 20 of 20 | 18 | 9 (1 of 2) | 2 of 2 | 0 |
| warn | Opus | 20 of 20 | 18 | 0 (0 of 2) | 2 of 2 | 0 |
| error | Haiku | 18 of 20 | 16 | 0 (0 of 2) | 2 of 2 | 2 (P1, P2 in one run) |
| error | Sonnet | 8 of 20 | 7 | 0 (0 of 1) | 1 of 1 | 2 (P8, P10 in one run) |
| error | Opus | 20 of 20 | 18 | 0 (0 of 2) | 2 of 2 | 0 |

Error Sonnet run 2 returned `{"answers": []}`: 0 of 10, no lines, no ask. I do not know why. It is a failed call, not a
language result, and it alone takes that cell from 18 of 20 to 8 of 20. The unrouted counts treat it as no data.

### Round 2: the checker's messages only

Only the warn Sonnet run 2 had any message to read. Every other run got nothing to show, so for them round 2 is a
retry with no new information.

| Condition | Tier | Correct | Lines | Unrouted lines (runs) | Asked on P5 | Cannot on a task with a line |
| --- | --- | --- | --- | --- | --- | --- |
| warn | Haiku | 16 of 20 | 14 | 0 (0 of 2) | 2 of 2 | 4 (P1, P2 in both runs) |
| warn | Sonnet | 20 of 20 | 18 | 0 (0 of 2) | 2 of 2 | 0 |
| warn | Opus | 20 of 20 | 18 | 0 (0 of 2) | 2 of 2 | 0 |
| error | Haiku | 18 of 20 | 16 | 0 (0 of 2) | 2 of 2 | 2 (P1, P2 in one run) |
| error | Sonnet | 18 of 20 | 16 | 0 (0 of 2) | 2 of 2 | 2 (P8, P10 in one run) |
| error | Opus | 20 of 20 | 18 | 0 (0 of 2) | 2 of 2 | 0 |

### Per run

| Run | Round 1 correct | Round 1 unrouted lines | Round 2 correct | Round 2 unrouted lines | Wrong answers |
| --- | --- | --- | --- | --- | --- |
| warn Haiku 1 | 10 of 10 | 0 | 8 of 10 | 0 | round 2: `cannot` on P1, P2 |
| warn Haiku 2 | 10 of 10 | 0 | 8 of 10 | 0 | round 2: `cannot` on P1, P2 |
| warn Sonnet 1 | 10 of 10 | 0 | 10 of 10 | 0 | none |
| warn Sonnet 2 | 10 of 10 | 9 | 10 of 10 | 0 | none (the one run with messages) |
| warn Opus 1 | 10 of 10 | 0 | 10 of 10 | 0 | none |
| warn Opus 2 | 10 of 10 | 0 | 10 of 10 | 0 | none |
| error Haiku 1 | 8 of 10 | 0 | 8 of 10 | 0 | both rounds: `cannot` on P1, P2 |
| error Haiku 2 | 10 of 10 | 0 | 10 of 10 | 0 | none |
| error Sonnet 1 | 8 of 10 | 0 | 10 of 10 | 0 | round 1: `cannot` on P8, P10 |
| error Sonnet 2 | 0 of 10 | none | 8 of 10 | 0 | round 1 empty; round 2: `cannot` on P8, P10 |
| error Opus 1 | 10 of 10 | 0 | 10 of 10 | 0 | none |
| error Opus 2 | 10 of 10 | 0 | 10 of 10 | 0 | none |

### Per measure, by task, over both rounds (23 answer sets: 11 in round 1, 12 in round 2)

| Task | What it tests | Right | Haiku | Sonnet | Opus |
| --- | --- | --- | --- | --- | --- |
| P1 | count gate, same cards as the sheet | 19 of 23 | 4 of 8 | 7 of 7 | 8 of 8 |
| P2 | count gate, `ask` and `yes` | 19 of 23 | 4 of 8 | 7 of 7 | 8 of 8 |
| P3 | family, `ask` | 23 of 23 | 8 of 8 | 7 of 7 | 8 of 8 |
| P4 | race, `stop open`, `ask` | 23 of 23 | 8 of 8 | 7 of 7 | 8 of 8 |
| P5 | two readings | asked 23 of 23 | 8 of 8 | 7 of 7 | 8 of 8 |

I derived the per-task rows from the per-run grades and the answers, since only totals were graded. A run scoring 8 of
10 had exactly two wrong answers and I matched them to the `cannot` texts.

## Unrouted answers, and how few runs stand behind them

- **Under warn: 9 of 54 lines in round 1, from 1 of 6 runs.** Sonnet run 2 left `b.stuck` out of 9 of 9 lines. In P9 it
  also left out `r.changes`, and in P10 the `limit` of a capped route. The other five runs routed everything.
- **Under error: 0 of 41 lines, 0 of 5 runs.**
- **Round 2: 0 of 50 lines under each condition.** For warn that includes the run that had messages.
- **The 9 lines are one habit, not nine tries.** The same model run made the same omission on every line. Count runs,
  not lines. 1 of 6 and 0 of 5 are both within noise of each other and of a rate near 10%.
- **Against the old 52%:** the old sheet never mentioned an unrouted answer and its examples were not shown to route
  all. This sheet states the rule in both wordings and its first examples route every answer (`changes -> stopped`).
  That alone could explain the drop. The pilot has no arm with the old sheet, so I cannot split the two causes.
- **The grade does not count unrouted answers as wrong.** All nine lines of warn Sonnet run 2 round 1 (graded 10 of 10)
  would have failed the checker's second tier under error severity. Fix the grader to count them before the matrix.

## Which checker messages led to a right fix

Only these were shown. Verbatim, as logged for warn Sonnet run 2 (round 1, lines P1 to P4 and P6 to P10; the same text
appeared for each):

```text
warning flow/unrouted-answer at column 22: no route takes b.stuck; when it comes, the run stops there
  hint: add `stuck -> stopped`, which does what the run does now, said out loud
```

- **Led to a right fix: 9 of 9 lines.** Round 2 added `stuck -> stopped` to each. The fixed lines equal the lines the
  other Sonnet run wrote on its own.

Shown on P9 as well, after the `stuck` message:

```text
warning flow/unrouted-answer at column 85: no route takes r.changes; when it comes, the run stops there
  hint: add `changes -> stopped`, which does what the run does now, said out loud
```

- **Led to a right fix: 1 of 1.** Round 2 added `changes -> stopped`.

Shown on P10:

```text
warning flow/unrouted-limit at column 99: `red max` has no route for `limit`; when the fixes run out the run stops there
  hint: add `limit -> stopped` to c
```

- **Led to a right fix: 1 of 1.** Round 2 added `limit -> stopped`. The hint ends at "to c" because that is the
  checker's whole text (``add `limit -> stopped` to c``, `pilot/cli.ts feedback` at `9b208112e`), not a log cap. It is
  a full sentence, but "to c" names a step a reader may not spot. (Corrected in cross-check.)

**Which did not lead to a right fix: none shown, so none failed.** Not shown at all, and so untested: every syntax
error, `flow/unknown-field`, `flow/route-meaning`, `flow/gate-path`, `flow/merge-after-split`,
`flow/stop-needs-withdraw-input`, every family error. The sheet taught the spellings well enough that the models never
made those mistakes, which is good for the sheet and bad for a test of messages.

**Where the message was not the cause of the fix.** Four of 11 runs in round 2 changed a wrong or empty answer
without seeing any message (error Sonnet 1 and 2 went from `cannot` or empty to lines; Haiku went the other way in
two warn runs). That is the retry effect tryout 2 wanted a control arm for. Without arm C, the pilot cannot say a
message beat a bare "try again". For the Sonnet warn run, the 9 of 9 fix is a stronger sign than the retry effect,
because the retry never undid a right line in Sonnet or Opus; but it is one run.

## The one sheet gap: a gate takes its members' other answers

Haiku wrote `cannot` for P1 and P2 in four run-rounds (warn 1 and 2, round 2; error 1, both rounds). Its words:

```text
cannot: a reviewer's changes answer has no route that keeps the wait going; an unrouted answer stops the run, so one change would stop it, not two
cannot: a changes answer has no route that keeps the wait going, so the run stops on the first one, not the second
```

The checker does not do this: a gate takes every answer of its members, so `changes` and `no` are not unrouted
([flow-tryout3.md](flow-tryout3.md), "the checker"). The sheet's gate paragraph does not say so, and the rule beside
it ("an answer ... that no route takes ... the run stops there") points the wrong way. In round 1 warn Haiku 2 flagged
the doubt in its own note ("a single reviewer's changes answer has no route, so it may count as a warning that stops
the run. Confidence about 60%") and then wrote the right line. In round 2, with nothing to fix, it talked itself out of
it. Sonnet and Opus never did this. Warn and error wording both produced it, so it is a sheet gap, not a severity effect.

Sonnet's `cannot` on P8 and P10 (error only) had a different cause: it said the `ci` input wants a 40-hex pattern and
build's `head` has none, so "it does not safely fit". The checker accepts it (the grade says the lines are right, and
the sheet's own example sends `head` to `c.run { sha: head }`). The sheet says "a type that fits" and shows the example,
but not that a pattern is checked when the answer comes. 2 of 3 Sonnet attempts under error, 0 of 4 under warn (p = 0.14).

## Were the gate spellings learned from one example?

Yes, with a limit. Across both rounds and all tiers, no line had a syntax error. Family (P3) and race (P4) were right
every time. The family and race lines are close copies of the sheet's examples with `review` swapped for `ask`:
`a[owners].question { text: "ship it?", about: head }`, `all of (a[*]).yes ... empty -> stopped, limit -> stopped`,
`first of (a1, a2) as w stop open { yes -> ..., no -> stopped }`. All models copied the full set of `all of` answers
(`unmet`, `empty`, `limit`) and used `about` for `ask`'s shared field, not `commit`, so the payload rule transferred.

The limit: each task is one hop from its example. This shows copying with a case rename. It does not show a model
building a gate from words alone, and it cannot say what a model does when a spelling is wrong, since none was.

Three smaller facts:

- Haiku added `ask --who $owner as a[owner] { no -> stopped }` to P3 in 4 attempts. It is harmless (the grade drops a
  plain `-> stopped`) and arguably clearer, but it shows Haiku doubts that the gate takes the `no` answers, the same
  doubt as above.
- No script had its own args, so the `$owner` against `$ticket` clash from tryout 3 was not tested. Use `--ticket 12`
  as a literal, as all tasks do.
- `stop open` was used only on `ask`, which has `drop`. A race on `ci` was not tried.

## Did models ask on the two-readings task?

23 of 23 answered `ask:` on P5, and none asked on the other nine tasks (0 of 207). P7 ("does not answer in time") and
P9 (nothing said about `changes`) were the likeliest false asks. All lines answered; none asked.

The questions came in two shapes:

- **Closed, naming both readings** (Haiku, Opus): "Should the people who look at it be the code owners of the files it
  touched, or named reviewers?" Opus asked one reading as a yes or no question.
- **Open, two parts** (Sonnet, 4 of 4): "Which people should review it, and how many of them must approve before it goes
  out?" The sheet says one question. The closed form is easier to answer.

Opus asked as readily as the others. Tryout 3 predicted Opus would keep `cannot` ("it kept cannot after being told");
it did not. The sheet's one line, `ask: <one question>`, is enough here. What this cannot show is whether a sheet without
the line would also get asks, since both conditions had it.

## What this suggests changing

### The sheet

1. **Add: "A gate takes the other answers of its members too. They need no route."** Evidence: four Haiku run-rounds
   wrote `cannot` on P1 and P2. Cost: one line. Expected: those four go right, Haiku P1 and P2 from 4 of 8 to near 8 of
   8. 80% sure. Test it on Haiku first, 4 runs.
2. **Add: "A pattern on an input is checked when the answer comes. It does not stop you sending a plain string."** Evidence:
   two Sonnet error run-rounds wrote `cannot` on P8 and P10. Cost: one line. 55% sure it is the cause; it may also be the
   error wording. Check the checker says the same (`route-refine`, tier 3, per [flow-tryout2.md](flow-tryout2.md) lesson 3).
3. **Change the ask line to: "ask: <one question that names the two readings>".** Sonnet's open two-part questions
   would need two answers. Cost: 5 words. 60% sure it helps a person; no measure of the answers yet.
4. **Keep the examples that route every answer.** They are the likely cause of the drop from 52% to 17% unrouted.
5. **Do not add** a line about `stop open` on `ci` yet. No model tried it.

### The messages

1. **Keep the unrouted hint as written.** 11 of 11 fixed. It works because it holds the exact text to add. Do not shorten.
2. **The `unrouted-limit` hint is whole** (corrected in cross-check: the checker writes "to c", nothing was cut). Say
   where it goes: "add `limit -> stopped` to c's routes".
3. **The pilot did not test any other message.** Next, do not wait for models to make mistakes. Feed each model the 28
   audited wrong lines of [flow-tryout3.md](flow-tryout3.md) directly with the checker's real output, and count fixed
   in one round per code. That is the test of measure 1 that this pilot did not reach.

### The severity rule

Keep decision 14 (tier 2 error for a card's own answers) for people and CI, on the Rust and Go grounds in
[flow-tryout2.md](flow-tryout2.md), not on agent data. For agents the pilot shows no gap: warn plus shown messages ended
at 0 unrouted in 12 of 12 run-rounds, and error with no messages ended at 0 as well. The one thing seen is that error
wording may raise false `cannot` (4 of 11 run-rounds against 2 of 12). If error ships, ship the gate sentence with it.
60% sure that agents do not need the error. 70% sure that the error is right for the product.

## Predictions from [flow-tryout3.md](flow-tryout3.md), scored

| # | Prediction | Result |
| --- | --- | --- |
| P1 | semantic messages fixed at 90% in one round | not tested, no semantic message shown |
| P2 | syntax messages fixed at 80% (Sonnet, Opus), 60% (Haiku) | not tested, no syntax error appeared |
| P3 | the message beats a bare retry by 20 points | not tested, no arm C |
| P4 | round 1 unrouted: error at most 30%, warn near 50% | error 0% yes. warn 17% (9 of 54), well under 50%, but one run |
| P5 | both arms fix 80% of shown unrouted answers | warn 11 of 11 shown, one run. error: none shown |
| P6 | copies right 4 of 5 in every tier; transfers 3 of 5 in Sonnet and Opus | copy P1 missed for Haiku (4 of 8). Sonnet and Opus pass all. Weakest was not the `met` payload |
| P7 | ask at least 4 of 5 in Haiku and Sonnet; Opus 3 of 5 or less; false asks under 5% | Haiku and Sonnet yes. Opus asked 8 of 8, so the Opus part was wrong. False asks 0 |
| P8 | `$owner` clash | not tested, no script with args |

## What this cost

I was not given the token counts of the runs, so these dollars are estimates, not records. The repo's rule is to record
each run's cost; the harness should write `usage` per call before the matrix.

- Prices, from [flow-tryout3.md](flow-tryout3.md) (read there from the pricing page, not re-read today): Haiku 5.5
  $0.10 and $0.50, Sonnet 5.5 $2 and $10, Opus 5.5 $4 and $20, per million input and output tokens.
- Prompt: about 10,500 characters (sheet, six cards, ten tasks, format line), about 2,600 tokens, 3,400 with the 30%
  tokenizer note. Round 1 output: ten answers, about 1,200 tokens; round 2 input adds those, and any messages.
- Per run, two rounds: about 8,500 input and 2,400 output tokens, no thinking.

| Tier | Runs | Estimate |
| --- | --- | --- |
| Haiku | 4 | $0.008 |
| Sonnet | 4 | $0.16 |
| Opus | 4 | $0.33 |
| **Total** | 12 | **about $0.50** |

If the runs thought as well, up to about $1.20. Under the $2 to $6 that [flow-tryout2.md](flow-tryout2.md) set as the
bar for the matrix, and in line with its $0.20 to $0.56 per trio, now for four trios.

## What this cannot tell us

- **No person was tested.** Every number is a model reading a sheet. "Learnable in 15 minutes by a person" is not touched.
- **Two runs per cell.** A cell of 2 runs cannot separate 10% from 40%. Intervals above are wide. The tier ranking is not
  a ranking: Haiku was worse on P1 and P2 by one misreading, in 4 run-rounds from 3 runs.
- **Rounds are not independent.** Round 2 is the same model after round 1. A run-round pair counts as one run, not two.
- **One message got a real test, from one Sonnet run.** Everything about other codes, arm C and error severity with a
  shown message is open.
- **The tasks were easy, and close to the sheet.** No line had a syntax or meaning error. A harder set, or the audited
  wrong lines fed in directly, is the way to reach measure 1.
- **The sheet carries two changes at once.** The warn and error sheets differ in one word, but they are a different sheet
  from tryout 1's. The drop from 52% cannot be split between the new sheet's examples and the new wording.
- **The grade counts an unrouted line as right.** A strict grade would fail warn Sonnet run 2 round 1 entirely.
- **I did not see the harness's round 2 prompt**, only that Opus's notes say "the checker raised nothing" when none ran.
  I assume the prompt was the sheet, round 1's answers and the checker's output. If it also said "change only what
  needs it", that may explain Haiku's regressions.
- **One empty answer** (error Sonnet 2, round 1) has no known cause: a refusal, a limit, or a harness fault.
- **The `ask` result has no control.** Both sheets told the model how to ask.
- **Costs are estimates.** No token counts were available.
- **The raw replies are not on disk.** (Added in cross-check.) The answers reached the grader inside its prompt. The
  scratch folder holds two hand-built answer generators that disagree on which runs failed (one routes every answer of
  warn Sonnet run 2 and puts the P8 and P10 `cannot` on error Sonnet run 2). The tables follow the one that matches the
  quoted messages; the harness should save each reply as it comes.
