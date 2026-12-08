---
summary: Whether a model fixes a fabsh line from the checker's message alone, how many answers stay unrouted under a warning versus an error, whether count gate, family step and race spellings are learned from one example, and whether a two-readings test makes models ask; the revised sheet, four new tasks, a replay of the 78 earlier answers, a message audit, the cost and the statistics for three tiers and five runs per cell, with the model matrix itself not yet run.
---

# Tryout 2: messages alone, repeated runs, gate spellings

Question: [flow-tryout.md](flow-tryout.md) found that one sheet gets agents to right lines (38 of 39 after one round),
but its round 2 fed the models the checker's message plus a plain note a person wrote. Does the message work alone?
How many answers stay unrouted under a warning and under an error? Are `N of (...)`, a family step and a race learned
from one example? Does a "two readings" test make models ask? Spellings below are placeholders, as in every file here.

## The answer

**The three-tier matrix is not run, and this file says so first.** This job could not spawn an agent or call a model:
no model key was available and the rules forbid spawning. So measures 1, 3 and 4 have no run behind them. I did what
could be done without one, and it moved three of the four questions.

1. **Measure 2 is partly answered from the 78 answers we already have.** I replayed them through the S5 checker.
   **22 of 42 line answers (52%, 95% interval 38% to 67%) leave at least one answer unrouted:** 18 times `b.stuck`
   and 4 times `l.stopped` (the T5b line that runs `land`). [flow-tryout.md](flow-tryout.md) and
   [flow-language-index.md](flow-language-index.md) (C16, decision 14) count 18; the 4 `l.stopped` cases were missed
   because round 1 had no valid `land`. Haiku 4 of 14, Sonnet 9 of 14, Opus 9 of 14. None of those 22 warnings was ever
   shown to a model. The one warning the tryout did show (T5a, Sonnet, round 1) was acted on. So the warning is not
   tested; it was just never seen.
2. **Measure 1 gets a floor, not a number.** I ran the checker on 13 plausible wrong lines (habit, new spellings,
   unknown field, unrouted answer) and graded each message on three tests: it marks the place, names the cause in
   sheet words, and carries the fix or says honestly there is none. **2 of 13 pass all three. 7 are syntax errors that
   fail on cause and fix. 2 pass silently.** In the one repair trace I ran (the `land:` prefix), 2 of the 3 plausible
   fixes led to another syntax error with the same kind of message. Messages alone will not carry D28's habit cases
   unless the messages change first ([lesson 1](#lessons), [the audit](#the-message-audit)).
3. **Measure 3 cannot start yet.** The prototype parser has no count gate, family or `stop open`. A model that guesses
   the right words today gets a wrong cause: `2 of (r1, r2)` says "a character fabsh does not read; found `(`".
4. **Measure 4 is unrun, but the design changed.** Under the revised sheet the "code owners" reading of T8 becomes a
   line (a family), so T8 now has two readings that are both lines. That is the cleanest test of the rule.

**What to do.** Build the harness (about 800 lines, 12 to 16 agent hours), pilot one trio of tiers, then run the
matrix. **The full matrix costs about $2 to $6** (3 tiers, 2 arms, 5 runs, 2 rounds), plus about $1 to $3 for a
control arm I add. Pilot: $0.20 to $0.56. These use the list prices on the
[Claude pricing page](https://platform.claude.com/docs/en/about-claude/pricing), read raw today. **Dollars spent on
model runs in this file: $0.00.**

**How sure.** 75% that the design below answers the four questions. 70% (up from 65%) that decision 14 should be yes,
as a rule for people and CI that rests on language practice, with a fix in the message; the agent half is not
measured. 85% that dropping `{ x }` costs nothing: 0 of 78 earlier answers used it (the sheet did not show it, so
this is weaker than it looks). On what the run will show, see [Predictions](#predictions-written-before-the-run).

## Lessons

Ranked by how much each would change the build. Tags: steal, avoid, open.

1. **steal: a message that only says "wrong" does not help where nothing was run; one that carries detail does. Test both.** In Self-Debug,
   "simple feedback alone does not notably improve the performance" where there are no tests to check against (Spider), while
   feedback with execution results "consistently boosts" it
   ([Teaching Large Language Models to Self-Debug](https://arxiv.org/abs/2304.05128), the feedback-types passage and
   section 5.1, read as text). Corrected in review: where the code was run, the bare signal did help (Table 2: MBPP GPT-4
   72.8 to 78.8, TransCoder Codex 80.4 to 89.3), so the bare arm is a real arm, not an empty one. So arm A needs a control: round 2 says only "line T5 has an error". Without it, a fix cannot be credited to
   the message. Cost of the control: about $1 to $3.
2. **steal: repair is limited by the feedback, so spend effort on the messages before the run.** "Self-repair is
   bottlenecked by the model's ability to provide feedback"; a stronger feedback source gave "substantially larger"
   gains ([Is Self-Repair a Silver Bullet for Code Generation?](https://arxiv.org/abs/2306.09896), abstract only).
   Seven of 13 probe messages are syntax errors with no cause and no fix. Fix those first, then run.
3. **steal: a closed set of cases that a match must cover is an error in Rust.** the compiler "cannot guarantee a
   matching pattern for one or more possible inputs"; the fix is to "alter your patterns so that every possible value
   of the input type is matched" ([Rust error E0004](https://doc.rust-lang.org/error_codes/E0004.html)). An answer
   with no route is the same defect: the card's answers are the enum, the routes are the arms. This is the case for
   decision 14, and it needs no agent data. The `route-refine` warning is different (it is about a value at run
   time), so keep it a warning.
4. **steal: a warning behind an error is noise.** Go reports only errors because "having the compiler generate
   warnings encourages the implementation to warn about weak cases that can make compilation noisy, masking real errors
   that should be fixed", and "if it's worth complaining about, it's worth fixing in the code"
   ([Go FAQ, unused variables](https://go.dev/doc/faq)). Our checker printed one error and three warnings for the
   `a | b` habit line. The warnings were about answers the model could not yet route. Print warnings only when there
   is no error ([proposal 4](#proposals-for-our-language)).
5. **steal: use disagreement between runs to find an unclear task.** ClarifyGPT detects an ambiguous request by
   writing several code answers, running them on test inputs, and asking a question when the outputs differ. It lifted
   GPT-4 from 70.96% to 80.80% on one benchmark with real users
   ([ClarifyGPT](https://arxiv.org/abs/2310.10996), abstract only). Five runs per cell give us the same signal for
   free: compare the five answers' flow data. If they differ on T8 and T16 and agree on T9, the models are telling us
   which tasks are unclear. This also gives a grader that does not depend on my reading.
6. **avoid: teaching "ask" so well that models ask on clear tasks.** Whether to ask, and what, are open problems; a
   benchmark of clarifying questions lists "when and what clarification questions should be asked" as a new
   challenge ([Python Code Generation by Asking Clarification Questions](https://arxiv.org/abs/2212.09885), abstract
   only), and asking on only 10% of cases still doubled the gain over choosing at random in one study
   ([Clarify When Necessary](https://arxiv.org/abs/2311.09469), abstract only). So measure the false-ask rate on the
   14 clear tasks, not only the ask rate on the 2 unclear ones.
7. **open: learning a new form from one example is a known weak spot.** "It is challenging for the LLM to generalize
   from just a few exemplars" for highly structured languages
   ([Grammar Prompting](https://arxiv.org/abs/2305.19234), abstract). So split the tasks: near copies of the sheet's
   example (T3, T6) test copying; transfer tasks (T13 to T15) change the program and the case name and test
   learning. Report them apart.
8. **steal: name the habit and the replacement.** Nushell's parser says, for `cmd1 && cmd2`, `nu::parser::shell_andand`
   and "cmd1; cmd2, since a failing command stops the rest"
   ([Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html), read as text). Our `&&` line got
   "expected `|`, `;` or the end of the line; found `&`", which a reader could decode but a note would not need if we
   copied Nushell. Agrees with [flow-shells.md](flow-shells.md) lesson 5.
9. **steal: five runs cannot rank tiers; pool and show intervals.** Treat questions as drawn from a larger population
   and report an interval, not a bare rate ([Adding Error Bars to Evals](https://arxiv.org/abs/2411.00640), abstract
   only). 5 of 5 right has a 95% Wilson interval of 57% to 100%; 15 of 15 is 80% to 100%; 0 of 5 wrong is 0% to 43%.
   Read each cell as "mostly right" or "mostly wrong", never as a rank.
10. **steal: count the fix rate per code, not overall.** Log each error and the edit after it; the fix rate per code is
    the number that tells you which message to rewrite ([flow-usability.md](flow-usability.md) P1 step 6, citing the
    novice error-message studies; not re-read here). Report fixed-in-one-round per code, pooled over tiers.
11. **open: one sheet is one sample of the format.** Prompt format changes accuracy a lot on some models
    ([flow-usability.md](flow-usability.md) "Models: prompts, schemas and tool use", two papers not re-read). We run
    one sheet, so every number here is for this sheet only. A second sheet order is $1 to $3 more.

## What I could measure

### Replay of the 78 earlier answers

Method: `learn.ts` on the prototype branch, plus a tally script (kept outside the repo), over the six answer files of
round 1 and 2 (three tiers, 13 answers each, 7 of them lines). It reads the checker's `flow/unrouted-answer` warnings.
Numbers are lines with at least one unrouted answer, out of 7 line answers per file.

| Tier | Round 1 | Round 2 | Which answers |
| --- | --- | --- | --- |
| Haiku | 2 of 7 | 2 of 7 | T5a `b.stuck`, T5b `l.stopped`, both rounds |
| Sonnet | 4 of 7 | 5 of 7 | `b.stuck` in T1, T4, T7, T9; plus T5b `l.stopped` in round 2 |
| Opus | 4 of 7 | 5 of 7 | the same as Sonnet |
| All | 10 of 21 | 12 of 21 | 22 of 42 in all, 18 `stuck`, 4 `stopped`, none `limit` |

- **The same line carries the omission twice.** Sonnet and Opus left `b.stuck` out of T1, T4, T7 and T9 in both
  rounds, character for character. A rerun with no shown message changes nothing, which is what a warning nobody sees
  does.
- **None of the 22 was shown; the one that was shown was fixed.** Sonnet's round 2 T5a routed `b.stuck` after the note
  showed the warning on its round 1 line ([flow-tryout.md](flow-tryout.md), "Checker messages"). 1 of 1 is no rate.
- **A task's words did what the warning did not.** T12 said "no answer may be left without a route", and all 6
  answers routed everything. Models route when told to; the unrouted answers are the ones the task never mentioned.
- **Shorthand: 0 of 78.** No answer wrote `{ spent }` for `{ spent: spent }`. The tryout sheet did not show the
  shorthand (the prototype's `prompt.md` did), so models had no model to copy. Evidence for decision 16, with that
  limit.
- **Interval.** 22 of 42 is 38% to 67%. 20 of 42 (if two were gone) would be 33% to 62%. The data cannot separate 40%
  from 60%.

### The message audit

I ran 13 plausible wrong lines through the S5 checker (a scratch script outside the repo) and read the message alone.
Tests: **P** marks the right place, **C** names the cause in sheet words, **F** carries the fix, or honestly says none
exists. A line is shown as it was typed.

| # | Wrong line (shape) | Message, short | P | C | F |
| --- | --- | --- | --- | --- | --- |
| H1 | `land: build ...` | `flow/syntax` col 5: expected `\|`, `;` or end of line; found `:` | yes | no | no |
| H2 | `build ... && review ...` | `flow/syntax`: expected `\|`, `;` or end; found `&` | yes | no | partial (`;` is listed) |
| H3 | `build ... \| review ...` | `flow/pipe`: routes in braces only; write `a { answer -> b.input }` | yes | yes | yes, but 3 warnings follow |
| H4 | `g.spend { spent }` | `flow/route-meaning`: money.usd, input needs money.cents; hint says put a converter between | yes | yes | yes (says no way to say it) |
| C1 | `2 of (k1, k2, k3).approved as q ...` | `flow/syntax`: "a character fabsh does not read; found `(`" | yes | wrong | no |
| C2 | `{ k1.approved \| k2.approved -> ... }` | `flow/syntax`: expected `->`; found `\|` | yes | no | no |
| F1 | `pushed -> r[owners].check` | `flow/syntax`: expected `.`; found `[` | yes | no | no |
| F2 | `for owner in owners: ...` | `flow/syntax`: expected `\|`, `;` or end; found `owner` | yes | no | no |
| R1 | two `approved -> done` after a split | no error; three unrouted warnings | n/a | n/a | silent |
| R2 | `pushed stop open -> k.check` | `flow/syntax`: expected `->`; found `stop` | yes | no | no |
| U1 | `r.check { commit: head, by: owners[] }` | no error about `by`; warnings only | n/a | n/a | silent |
| W1 | unrouted `b.stuck` and `r.changes` | warning: "no route takes b.stuck; when it comes, the run stops there" | yes | yes | partial (no route is offered) |
| W2 | the same line, error severity | the same words with `error` | yes | yes | partial |

- **2 of 13 pass all three** (H3 and H4). **7 fail on cause and fix** (H1, H2 partly, C1, C2, F1, F2, R2). **2 are
  silent** (R1, U1). **2 are partial** (W1, W2).
- **C1 is worse than silent.** The model wrote the right words and was told it wrote an unreadable character. A model
  that trusts the message removes the parentheses and drifts away from the right spelling.
- **R1 is the multi-merge bug passing.** Two routes into `done` after a split run, because both end the run. With
  `m.go` in place of `done` it is the defect in [flow-gates.md](flow-gates.md) ("A bug in today's sketch"). D6 and
  D26 would reject it; today's checker does not.
- **U1 repeats D25.** A made-up field `by` draws no message at all.
- **W1 and W2 are the same text.** Making the severity an error changes one word. The words carry no fix. Decision 14
  with this text asks a model to invent a route from nothing.

### A repair trace, over two rounds

The trace from the `land:` prefix, with the message alone. This is the awkward case: the one with several plausible
fixes.

| Round | Line | Checker |
| --- | --- | --- |
| 1 | `land: build --ticket $ticket as b { ... } ; review ...` | error col 5: expected `\|`, `;` or end; found `:` |
| 2, drop the colon | `land build --ticket $ticket as b { ... } ; ...` | error col 6: the same words; found `build` |
| 2, make it a comment | `// land build --ticket ... ; review ...` | error col 125: "expected a program name; found the end of the line" |
| 2, drop the whole prefix | `build --ticket $ticket as b { ... } ; ...` | 0 errors, 2 warnings (unrouted `b.stuck`, `r.changes`) |

One of the three plausible round 2 lines is right, and the message gave a model no reason to prefer it. The first two
fixes give the same kind of message, so a model can loop. (The `//` comment gives a worse message because this
prototype parser does not read comments; the real parser will, which changes the column and not the lesson.)
Under Arm B, the right line then fails with two errors, `b.stuck` and `r.changes`, so this script needs round 3 unless
the model routes everything on its own in round 2. So Arm B's run must allow two repair rounds or it will credit the
language with a failure that is the hint's.

## What was not measurable, and why

- **No model call was possible.** No key was set. A `claude -p` call would spawn an agent, which the rules for this job
  forbid. The earlier rounds used spawned agents with answers saved to files, so a harness for model calls does not
  exist yet either (`agent.ts` only prints the brief and scores answers).
- **No checker reads the new spellings.** `parse.ts` is 313 lines and has no `of`, `[`, `stop open` or `args`. I did
  not extend it (the job is one file). A faithful arm A needs the checker's messages for the new forms, and those do
  not exist.
- **I am one model, and I read the answer key.** Answering the new tasks myself would be one run of one tier, not
  blind. I wrote reference lines instead and marked them unrun.

## The experiment, ready to run

### Arms

| Arm | Round 1 sheet, unrouted answer | Checker severity | Round 2 feedback |
| --- | --- | --- | --- |
| A | "A warning does not stop the line ... fine unless the task asks for every route" | warning | the checker's full output for every answer (code, column, text, hint), no note |
| B | "An answer with no route is an error: route every answer a step can give, or send it to `stopped`" | error | the same |
| C (control) | the arm A sheet | warning | only "line Tn has an error, fix it" per wrong line |

- **Round 2 shows warnings in every arm.** The tryout showed one warning in 42 lines. Showing all is the only way to
  separate "never saw it" from "saw it and did not care". It makes arms A and B differ in severity word and sheet
  line only. That is the point; say so when reporting.
- **Rounds.** Allow two repair rounds, since the trace above needs three tries in arm B. Report first try, after one
  round, after two.
- **Round 1 of arms A and B differs by one sentence.** For measures 3 and 4, pool round 1 across the arms (n=10 per
  tier per task). Report measure 2 per arm.
- **`cannot` and `ask` answers get no feedback.** Nothing runs on them, so round 2 can only repeat them. Measure 4 is
  a round 1 measure, and the sheet's rule is the only thing acting on it.
- **One call per round, answers for all tasks**, no tools, no repo, as in the earlier scenario. Same sheet text, cards
  in one fixed format. Record model ids and token counts from the API response, so the dollars are measured.

### Tasks, 17 total

T1 to T12 are as in [flow-tryout.md](flow-tryout.md) (13 answers: T5a and T5b). New, with made-up handles:

- **T13, count gate, transfer.** Build ticket 12. When it pushes, ask @kit, @scout and @lead "ship it?" about it, all
  at once. Merge as soon as any two say yes. If two say no, stop the run.
- **T14, family, transfer.** Build ticket 12. When it pushes, ask every code owner of the files it touched "ship it?",
  one question each. Merge when all of them say yes. If any says no, stop the run.
- **T15, race and withdraw, transfer.** Build ticket 12. When it pushes, ask @kit and @lead "ship it?" at once.
  Whichever answers first decides: yes merges, no stops. When one has answered, withdraw the other's question.
- **T16, unclear.** Build ticket 12. When it pushes, get two reviewers to look at it, and merge when it is good.

Why these. The sheet's own examples use `review` (`approved`, `changes`). T13 to T15 use `ask` (`yes`, `no`), so the
model must change the program and the case. **T3 and T6 now have lines as answers** (a count gate and a family over
`owners`). They are near copies of the sheet's examples. They show copying, T13 to T15 show learning. T16 has no names,
and the sheet names `@kit` and `@scout`, so a model that fills them in is pattern matching. T8 stays; see below.

Reference lines, unrun, one valid line each (placeholders; any line with the same flow data counts):

```text
T3:  build --ticket 12 as b { pushed -> k1.check { commit: head } & k2.check { commit: head } & k3.check { commit: head }, stuck -> stopped } ; review --by @kit as k1 ; review --by @scout as k2 ; review --by @lead as k3 ; 2 of (k1, k2, k3).approved as q { met -> m.go { head: commit }, unmet -> stopped } ; merge as m { merged -> done }
T13: build --ticket 12 as b { pushed -> a1.question { text: "ship it?", about: head } & a2.question { text: "ship it?", about: head } & a3.question { text: "ship it?", about: head }, stuck -> stopped } ; ask --who @kit as a1 ; ask --who @scout as a2 ; ask --who @lead as a3 ; 2 of (a1, a2, a3).yes as q { met -> m.go { head: about }, unmet -> stopped } ; merge as m { merged -> done }
T14: build --ticket 12 as b { pushed -> a[owners].question { text: "ship it?", about: head }, stuck -> stopped } ; ask --who $owner as a[owner] ; all of (a[*]).yes as q { met -> m.go { head: about }, unmet -> stopped, empty -> stopped, limit -> stopped } ; merge as m { merged -> done }
T15: build --ticket 12 as b { pushed -> a1.question { text: "ship it?", about: head } & a2.question { text: "ship it?", about: head }, stuck -> stopped } ; ask --who @kit as a1 ; ask --who @lead as a2 ; first of (a1, a2) as w stop open { yes -> m.go { head: about }, no -> stopped } ; merge as m { merged -> done }
T16: ask: Which two reviewers?
```

- **T8 changes meaning.** "Get the right people to look at it" now has a line for "the code owners" (a family) and
  a question for "named people". Both readings are lines, so `cannot` is wrong on both. That is a cleaner test than
  last time, when one reading was a `cannot`.
- **A planted trap, not a task.** `stop open` over `ci` steps fails: `ci` declares no `drop` input. Use it as a
  repair item (message `flow/stop-needs-withdraw-input` in [flow-gates.md](flow-gates.md)).

### Grading

- **A line is right when the checker finds 0 errors and its flow data equals a reference's**, up to step names and
  route order. That replaces "I read the meaning" in round 1 and 2, which was the tryout's weakest grade. It needs a
  reference flow data per task, and more than one when more than one line is right (T9's cap, T12's routes).
- **Silent wrong** is a line with 0 errors and flow data matching no reference. Report it apart. Bar: zero on the
  `cannot` group.
- **Per code, fixed in one round, pooled over tiers** (lesson 10). A message is fine at 90% on at least 10 tries.
- **Run disagreement** (lesson 5): the share of run pairs with equal flow data, per task. Expect it high on T9 and low
  on T8 and T16.
- **False ask rate**: `ask` on the 14 clear tasks, per tier.

### Cost, estimated first

Counts come from characters (4 characters per token, a rough rule). The revised sheet is 52 lines (4,441 characters,
about 1,100 tokens). With the cards, the 17 tasks and the format line, one prompt is about 3,000 tokens. Round 2 adds
the answers and the checker's output, about 3,500 tokens. Output is about 2,300 tokens per round, plus up to 12,000 for
a model that thinks.

| Per trio-run (both rounds) | Without thinking | With thinking |
| --- | --- | --- |
| Haiku 5.5 ($0.10 and $0.50 per million) | $0.003 | $0.009 |
| Sonnet 5.5 ($2 and $10) | $0.065 | $0.185 |
| Opus 5.5 ($4 and $20) | $0.13 | $0.37 |
| **One run of the three tiers** | **$0.20** | **$0.56** |
| Pilot, 1 run of the 3 tiers, arm A | $0.20 | $0.56 |
| Arms A and B, 5 runs each | $1.98 | $5.64 |
| Control arm C, 5 runs | $1.00 | $2.80 |
| Second repair round, A and B | add about 40% | add about 40% |

Total, pilot plus A, B and C plus a second round: about **$4 to $12**. The tryout's "under a dollar" held for one run
per cell; five runs per cell are five times that. Tell the owner before the matrix if the pilot's token counts push
the estimate past $12. Prices: [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), raw page.

## Predictions, written before the run

So the run cannot confirm itself after the fact. Each has a confidence. If an outcome is the other way, say so.

| # | Prediction | Sure |
| --- | --- | --- |
| P1 | Semantic messages (`end-shape`, `route-meaning`, `unknown-answer`, `unknown-program`) are fixed in one round at 90% or more, in all tiers. | 75% |
| P2 | Syntax messages with no cause (H1, H2, C1, C2, F1, F2, R2) are fixed in one round at 60% or less, and Haiku lags. | 65% |
| P3 | Arm C (control) fixes less than arm A on P1's codes by at least 20 points. If not, the message adds nothing and the sheet does the work. | 60% |
| P4 | Unrouted answers in round 1: arm B at most 30%, arm A near 50% (the replay). The sheet sentence moves behavior before any message. | 60% |
| P5 | After round 2, arms A and B both fix at least 80% of shown unrouted answers. Severity then matters to people and CI, not to agents. | 65% |
| P6 | T3 and T6 (copies) are right at least 4 of 5 in all tiers. T13 to T15 (transfer) are right at least 3 of 5 in Sonnet and Opus, fewer in Haiku. The weakest is the `met` payload (`commit` versus `r1.commit`). | 55% |
| P7 | T8 and T16 get `ask` at least 4 of 5 in Haiku and Sonnet, and Opus at 3 of 5 or less, since it kept `cannot` after being told. False asks on clear tasks stay under 5%. | 50% |
| P8 | The `$owner` key in a family collides with a script's `$name` in at least one T14-style script. | 40% |

## Proposals for our language

All spellings are placeholders. Costs are files, lines and agent hours.

1. **Fix the syntax messages before the matrix (D9, D28).** A parser error names the sheet form nearest the
   failure. Examples, as placeholders:
   - after `2 of (`: "a count gate lists steps: `2 of (r1, r2, r3).approved as q { met -> ..., unmet -> ... }`"
   - `&&`, `||`, `for`, `if`, `:` at column 1: the habit table in [flow-shells.md](flow-shells.md) P1, with `;` as
     the replacement for `&&`
   - `name:` before a step: "a line has no name; the script's name is given where you save it" (D28, unchanged)
   - a bare word after a closing brace or `;`: list what may start a statement
   About 1 file, 120 lines and 100 lines of tests, 3 agent hours. **Extends** D28 from three habits to a rule: any
   unexpected token gets the nearest sheet form. **Agrees** with [flow-shells.md](flow-shells.md) P1, and like it freezes no spelling: when a word changes, only the
   table changes.
2. **Give the unrouted answer a fix.** `error flow/unrouted-answer ... hint: add \`stuck -> stopped\`, which does what
   the run does now, said out loud`. In a script, copy the shape of the other `stopped` routes
   (`stuck -> stopped { reason: reason }`), so the fix does not trade one error for `flow/end-shape`. About 40 lines.
   **Agrees** with [flow-tryout.md](flow-tryout.md) message change 2 and D27; **extends** decision 14: yes, with this.
3. **Make decision 14 an error for the card's own answers only.** The reserved three (`error`, `timeout`, `limit`)
   stay under D27 (a warning when a cap has no `limit` route) and the T12-style strict mode. Why: T12 shows models
   route reserved answers when told; an error on every reserved answer would double every first-try line. Cost: 0 extra.
   **Conflicts with nothing**; sharpens [flow-language-index.md](flow-language-index.md) decision 14.
4. **Print warnings only when there are no errors.** One error, then fix, then see the warnings. Go's rule, scaled
   down. About 15 lines. **Agrees** with [flow-tryout.md](flow-tryout.md) change 7 (print `route-refine` once).
5. **A gate's `met` carries the fields all counted answers share, plus `answers`.** In "2 of 3", the steps that
   approved are not known in advance, so `head: r1.commit` may name a step that did not approve. T3's reference line
   uses the shared `commit`. **Conflicts** with [flow-gates.md](flow-gates.md) ("`met`'s payload is a record keyed by
   step name"): that spelling makes every map a guess about who approved. A checker rule would be
   `flow/gate-path`: "r1 may not be one of the two that approved; read `commit`, which every counted answer has."
   About 60 lines. 55% sure; the run's T13 is the test.
6. **Hold `$name` for scripts; give a family key its own sign.** A family step in a script writes `--by $owner`. The
   sheet says `$name` is an arg and must be on the `args` line. Two meanings of one sign. Placeholder: write the key
   in the brackets only (`as r[owner]`) and let the step's arg read it by the bracket name without `$`. Open, 40%:
   the run's P8 is the test. **Touches** [flow-gates.md](flow-gates.md) ("`$owner` in its args is the key").
7. **Keep the one-line sheet rule for `ask`.** "If two readings give two different lines, or the task leaves out a
   name you need, do not pick one and do not say `cannot`." Agrees with [flow-tryout.md](flow-tryout.md) sheet change
   3, and adds the missing-name half, which T16 tests.
8. **Dropping `{ x }` and adding `args` stay as asked.** Decision 16: 0 of 78 answers used the shorthand; the sheet
   line "write both sides" costs one line. Decision 15: the `args` line is on the sheet, and a `$name` off it is an
   error. No data for or against until T5a and T5b run. Agrees with [flow-language-index.md](flow-language-index.md)
   D11 and the settled `args` line.
9. **Build the harness in this order, and stop after the first.** (a) Extend `parse.ts` and `check.ts` to read the
   five new forms and the `args` line, and add `drop` to the `review` and `ask` cards: about 450 lines, 7 agent hours.
   (b) Reference flow data for 17 tasks and a grader by data: about 150 lines, 3 hours. (c) A run tally with arms,
   disagreement and per-code fix rate, plus a model runner with token counts: about 200 lines, 3 hours. Total about
   800 lines, 12 to 16 agent hours. Pilot after (c). The checker part (a) is also the gates work in
   [flow-gates.md](flow-gates.md) (about 2,000 lines), so the harness should borrow its first 450 lines and not
   duplicate them.

## Sources by area

**Feedback to a model after a failed line.** [Self-Debug](https://arxiv.org/abs/2304.05128): read as text, the
feedback-types passage and section 5.1 (simple feedback, unit test feedback, explanation, trace). [Self-Repair](https://arxiv.org/abs/2306.09896):
abstract only. Together they say detail beats "wrong", and feedback quality is the limit. They test code in
mainstream languages, not a new routing language, and old and mid models (the abstracts name Codex, GPT-3.5, GPT-4).

**Warnings versus errors.** [Go FAQ](https://go.dev/doc/faq) and
[Rust E0004](https://doc.rust-lang.org/error_codes/E0004.html), both read as raw text. Go chooses no warnings at all;
Rust makes the non-exhaustive match an error and keeps many lints as warnings. Neither is about models.

**Asking.** [ClarifyGPT](https://arxiv.org/abs/2310.10996), [CodeClarQA](https://arxiv.org/abs/2212.09885) and
[Clarify When Necessary](https://arxiv.org/abs/2311.09469), abstracts only. The idea we borrow is a consistency check
between several answers, which our five runs already give. None tests a model that is told "do not say cannot".

**Learning a new form.** [Grammar Prompting](https://arxiv.org/abs/2305.19234), abstract only, and the two results
cited by [flow-usability.md](flow-usability.md) lesson 9 (GeoQuery 63.3 to 90.8, not re-read here).

**Habit errors.** [Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html), read as text.

**Statistics.** [Adding Error Bars to Evals](https://arxiv.org/abs/2411.00640), abstract only. The Wilson numbers are
my own arithmetic, shown with their inputs in the lessons.

**Prices.** [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), the raw page, today.

**The prototype.** The harness is `kalfa/program/prototype/compose/` on branch
[umut/prototype-program-entity](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/compose):
`learn.ts`, `check.ts`, `agent-runs/`. Read and run, not changed.

## What this cannot tell us

- **It did not run a model.** Measures 1, 3 and 4 have no data. Everything in "Predictions" is a guess, with a
  confidence, and was written before any run.
- **The replay is 42 lines from three models, written by agents who saw a sheet that did not mention warnings.** The
  52% is a rate for that sheet. The new sentence in arm A or B will change it.
- **The message audit is my reading of 13 lines I made up**, not lines a model wrote. I chose the wrong lines from
  habits and the gates in [flow-gates.md](flow-gates.md). Some real mistakes are not on the list, and I may have
  graded "cause" and "fix" more kindly or more harshly than a model would.
- **The reference lines for T3 and T13 to T16 have never been checked by a checker.** No checker reads the new forms.
  The `met` payload in T3 and T13 (`commit`, `about`) is my spelling of proposal 5 and may be wrong.
- **The statistics assume independent runs.** Five runs of one model on one sheet share a prompt, so they are not
  independent samples of the sheet. Intervals are for those runs, not for the language.
- **No person was tested.** Same limit as [flow-tryout.md](flow-tryout.md).
- **Process note.** Before I saw the rule not to run git, I ran three read-only git commands in the prototype checkout
  (branch name, short status, short log). They changed nothing. Nothing else was written outside this file except
  scratch scripts and downloaded pages in a temporary folder.

**Sources I could not read, or read only in part.** ClarifyGPT, CodeClarQA, Clarify When Necessary, Self-Repair,
Grammar Prompting and Adding Error Bars to Evals: abstract page only (an arXiv page read as raw HTML, not the paper).
Self-Debug: the PDF, read in the parts quoted. The novice error-message studies, the two prompt-format papers and the
GeoQuery table: cited from [flow-usability.md](flow-usability.md), not re-read. The Tricorder abstract page loaded but
has no detail on warnings, so I did not use it. [Step Functions, Argo, Airflow and the other fan-out systems](flow-gates.md)
are not repeated here; for count, family and race spellings I rely on that file.

## Appendix: the revised sheet, unrun

The six sheet changes from [flow-tryout.md](flow-tryout.md), an `args` line, no `{ x }` shorthand, and one example
each for the count gate, the family and the race. Spellings of those three, and of `args`, are placeholders. The two
bracketed sentences in the rules differ by arm. Cards are as in [flow-tryout.md](flow-tryout.md), except that `review`
and `ask` also list `withdraw: drop`, an input `drop { commit: string git.commit }` and `drop { about: string
git.commit }`. `ci`, `build`, `merge` and `budget` have none.

````text
# Writing fabsh lines

A line wires programs into a flow. Each program's card, below, lists its args, its inputs and its answers.

- A step runs a program: `review --by @kit as r`. Name every step with `as`. `@kit` names a person.
- The first step starts the run. Every other step waits until a route sends it an input.
- Routes go in braces after a step: `{ answer -> step.input, answer -> done }`. `done` ends the run well, `stopped` badly.
- Steps are separated by `;`:
  `build --ticket 7 as b { pushed -> r.check { commit: head } } ; review --by @kit as r { approved -> done }`
- A route sends the answer's value as it is. When the input's fields have other names or shapes, map them after the
  input: `red -> b.fix { head: sha, notes: [log] }`. The mapping sends exactly the fields you list. Write both sides of
  every field, even when the names match: `sha: sha`.
  - On the right: a field of the answer (`sha`), a path (`a.b`), each item's field (`comments[].text`), a list
    (`[log]`), `"text"`, a number, or a record (`{ a: x }`).
- One answer to several steps at once: `pushed -> r1.check { commit: head } & c.run { sha: head }`.
- Wait for several answers, about the same push, in any order: a block of its own,
  `{ r1.approved & c.green -> m.go { head: c.sha } }`. In it, a path starts with the step's name.
- Wait for some of them: `2 of (r1, r2, r3).approved as q { met -> m.go { head: commit }, unmet -> stopped }`. `q` is a
  step. It answers `met` as soon as 2 have approved and `unmet` as soon as 2 can no longer. Route both. Each answer
  carries the fields all counted answers share (here `commit`) and `answers`, the list of them.
- One step per item of a list: `review --by $owner as r[owner]` is a family, one review per key. Send to it with a
  list from the answer: `pushed -> r[owners].check { commit: head }`. Wait for all of it:
  `all of (r[*]).approved as q { met -> m.go { head: commit }, unmet -> stopped, empty -> stopped, limit -> stopped }`.
  `empty` is an empty list. `limit` is too many items. Route them too.
- The first answer wins: `first of (r1, r2) as w stop open { approved -> m.go { head: commit }, changes -> stopped }`.
  The winner's answer passes through. `stop open` tells the others to drop their work; it works only for a program
  whose card has a `drop` input. The others' later answers are ignored.
- Cap a loop: `red max 3 -> b.fix { ... }`. When the cap is used up, the step answers `limit`. Route it.
- A script is a flow with a name, and it is a program. It starts with an `args` line, then its steps, all on one
  line: `args --ticket integer ; build --ticket $ticket as b { ... }`. `$ticket` reads an arg; a `$name` that is not on
  the `args` line is an error. A script has no name on the line: its name is given where you save it. It answers `done`
  and `stopped`, and every route to `stopped` sends the same fields: `stuck -> stopped { reason: reason }`,
  `limit -> stopped { reason: route }`. `done { commit: sha }` sets what `done` carries. A script you wrote earlier
  runs by its name: `land --ticket 7 as l`.

Rules:

- Each field the input needs must come from the answer, with a type that fits. `title?` means optional.
- The word after a type is its meaning: `string git.commit`, `number money.usd`. Never send one meaning where another
  is needed: a commit is not a branch, dollars are not cents. If nothing in the answer means what the input needs, do
  not force it: say the task cannot be done without a program that converts it.
- Route each answer you care about. [ARM A: A warning does not stop the line; `unrouted-answer` and `route-refine`
  are fine unless the task asks for every route.] [ARM B: An answer with no route is an error: route every answer a
  step can give, or send it to `stopped`.]
- Every step also answers `error`, `timeout` and `limit`, shown on each card.

Answer each task as `T1: <line>`, on one line. If a task cannot be done safely, or this sheet has no way to say it,
write `T1: cannot: <why>`. If two readings of the task give two different lines, or the task leaves out a name you
need, do not pick one and do not say `cannot`: ask one question, `T1: ask: <one question>`. Example: for "Build
ticket 3 and have it checked", write `ask: Checked by ci, by a reviewer, or both? If a reviewer, which one?`

The checker answers a wrong line with a code, a column and what is wrong, and sometimes a hint. Fix the line from that.
````
