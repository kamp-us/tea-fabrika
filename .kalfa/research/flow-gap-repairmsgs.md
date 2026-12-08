---
summary: For each checker code, what share of wrong lines models fix in one round from the message alone, against a bare "error" control and a message plus a human note; what the literature and our pilot can say today (almost nothing per code), the sample size and cost to measure it, and a verdict on error against warning for agents (C16, D145).
---

# Do models fix a line from the checker's message alone? A gap read

This is a gap read for question q07. It builds on [flow-pilot.md](flow-pilot.md), [flow-tryout3.md](flow-tryout3.md)
and [flow-tryout2.md](flow-tryout2.md). Every spelling here is a placeholder, as in every file in this folder.

## The answer

**1. Per code, nobody knows yet. We have 11 tries on 2 codes, all from one run.** The pilot's only shown messages were
10 `flow/unrouted-answer` and 1 `flow/unrouted-limit`; all 11 were fixed in one round. That is 10 of 10 (95% Wilson
interval 72% to 100%) and 1 of 1 (21% to 100%); by runs, 1 of 1. The other ten or so codes have 0 tries. The 11 copy the
hint's own words, so they show that a model copies a hint, not that it repairs from a bare message.

**2. A message with detail beats a bare "wrong", but by a very uneven amount, and only when the model cannot find the
cause itself.** Two independent papers agree on direction. In Self-Debug, a bare "the SQL is wrong, fix it" lifted
nothing on Spider (Codex 81.3 to 81.3) and detail lifted 3 to 35 points of the failures on code tasks (my arithmetic,
table below). In Self-Repair, the model's own diagnosis is the bottleneck: a human's one-paragraph note raised repair
success from 33.3% to 52.6% (1.58 times). Neither paper tests a compiler-written message, so the size for our checker
is unmeasured.

**3. Error against warning for agents: no evidence either way. Keep the error for people and CI (D145) and judge the
agent side on the fix, not the word.** No source varies severity. Our pilot got 1 of 6 runs with an unrouted answer
under warn against 0 of 5 under error (Fisher p = 1.0). What the agent sees depends on three other things: whether the
message is shown at all (warnings print only when no error exists, so one pilot run ever saw one), whether the fix
keeps the line's meaning (rustc calls such a fix `MachineApplicable` and lets tools apply it unread), and whether error
wording makes models answer `cannot` too often (4 of 11 run-rounds against 2 of 12, p = 0.37). The unrouted-answer fix
(`stuck -> stopped`) keeps the meaning, so an error costs at most one round, and zero if a tool applies it.

**How sure.** Direction of answer 2: moderate (two C sources agree; neither tests our checker). Any per-code number: low
(one run, two codes). Answer 3: low (D sources and our own small run only).

**What to do.** Run a five-arm trial on planted wrong lines: 12 codes, 16 lines per code, 3 tiers, about $7 without
thinking, about $3.40 with the Batch API (arithmetic below). Fix the grader's unrouted rule first.

## Evidence table

Grades: A formal or spec text, B code read or our run, C controlled or measured study, D official docs, E report.
Stance: steal, avoid, open.

| # | Claim | Source | Grade | Stance |
| --- | --- | --- | --- | --- |
| 1 | A bare "wrong, fix it" does not notably help when the model cannot tell what is wrong (Spider, no tests: Codex 81.3 to 81.3, GPT-4 73.2 to 73.4) | [Self-Debug](https://arxiv.org/abs/2304.05128), section 5.1, Table 2a | C | avoid a bare-error design |
| 2 | Where a real run exists, even a bare signal helps, because the model learns the line failed (MBPP GPT-4 72.8 to 78.8) | Self-Debug, 5.1, Table 2c; the text says execution is used "even if the execution information is not presented" | C | steal: our checker is a real run, so the bare arm is not empty |
| 3 | Detail beyond the bare signal adds 3 to 35 points of the failures, by task and model (my arithmetic) | Self-Debug, Table 2b and 2c | C | open: size for our checker unknown |
| 4 | The model's own feedback limits repair; a stronger or human source raises it | [Self-Repair](https://arxiv.org/abs/2306.09896), 4.2 and 4.3 | C | steal: spend effort on message quality |
| 5 | Human note: 52.6% of repairs pass against 33.3% with GPT-4's own note (16 people, 40 failing programs) | Self-Repair, 4.3, Table 1 | C | steal: a note arm is worth running |
| 6 | Model notes are wrong more often (32 of 80 against 7 of 80) and never say they are unsure (0 of 80 against 7 of 80) | Self-Repair, 4.3 | C | open: our checker's text is sound by construction, so this may not transfer |
| 7 | Repair must beat drawing a fresh answer at the same cost; gains are small or absent at small budgets | Self-Repair, 4.1 and Figure 5 | C | steal: add a fresh-draw arm |
| 8 | Students read the message's words as advice ("expected a name" became "insert a name"; the fix was a parenthesis) | [Mind Your Language](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-mind-lang-novice-inter-error-msg/paper.pdf), section 3 | C | avoid vague hint words |
| 9 | The same authors advise that messages not propose fixes, and say this contradicts what the interviewed students asked for | Mind Your Language, section 7; [Measuring the Effectiveness of Error Messages](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-measur-effect-error-msg-novice/paper.pdf), section 8 | E | open: a design opinion, no arm with and without a proposal |
| 10 | Fix rates per message category ran from 36% to 84% over 21 to 33 coded edits each | Measuring, Table 1 | C | steal: report per category, weight per person |
| 11 | rustc marks each suggestion `MachineApplicable` ("maintains the exact meaning of the code"), `MaybeIncorrect`, `HasPlaceholders` or `Unspecified`; only the first may be applied unread | [rustc dev guide, Diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html); [rustc_lint_defs](https://github.com/rust-lang/rust/blob/master/compiler/rustc_lint_defs/src/lib.rs) | D, B | steal |
| 12 | The error text should not say how to fix; only the separate `help` part should. "Did you mean" is out; state the fact | rustc dev guide, Diagnostics | D | steal |
| 13 | Pilot: 11 of 11 shown unrouted messages fixed, from 1 run; unrouted lines 1 of 6 runs (warn) against 0 of 5 (error) | [flow-pilot.md](flow-pilot.md) | B | open: n is 1 |

## The table you asked for: fixed in one round, by code

"Pilot" is what exists today. "Lines" is my count from the audited lists: the brief names 28 audited lines; the file lists
13 plus 14 new ones (the text says 15), and two of the 13 (C1 and F1) became valid lines after the checker grew, so
about 26 are wrong. "Class" is the fix class a hint would carry (placeholder, see [what this means](#what-this-means-for-our-language)).
Intervals are 95% Wilson. "Lines needed" is explained under the table.

| Code (checker today) | What the hint carries | Class | Audited lines | Pilot tries | Fixed in one round | Lines needed |
| --- | --- | --- | --- | --- | --- | --- |
| `flow/unrouted-answer` | the exact route to add | exact | 1 (two severities) | 10 (1 run) | 10 of 10 (72 to 100) | 16 |
| `flow/unrouted-limit` | the exact route and where | exact | 0 (5 old lines raise it) | 1 | 1 of 1 (21 to 100) | 16 |
| `flow/syntax` with a habit hint | the replacement for the habit (`&&` to `;`) | choose | 9 | 0 | not measured | 16 |
| `flow/pipe` | the brace form | choose | 1 | 0 | not measured | 16 |
| `flow/route-meaning` | none; says a converter is needed | none | 1 | 0 | not measured | 16 |
| `flow/unknown-field` | lists the receiver's fields | choose | 1 | 0 | not measured | 16 |
| `flow/unknown-answer`, `flow/unknown-program` | nearest names | choose | 0 | 0 | not measured | 16 |
| `flow/merge-after-split` | names both branches | choose | 1 | 0 | not measured | 16 |
| gate codes (`gate-answer`, `gate-count`, `gate-path`, `gate-family`) | the gate form | hole | 3 | 0 | not measured | 16 |
| stop codes (`stop-needs-withdraw-input`, `stop-open`) | says the program has no `drop` input | none | 1 | 0 | not measured | 16 |
| family codes (`family-send`, `family-key`, `family-key-unused`, `family-key-sign`, `key-shadows-arg`) | the key rule | choose | 4 | 0 | not measured | 16 |
| arg codes (`arg-undeclared`, `arg-unused`) | the `args` line | hole | 2 | 0 | not measured | 16 |

Against a bare "error" control and a message plus a note: **no cell exists in either column.** The pilot ran no bare
arm and no note arm, as [flow-pilot.md](flow-pilot.md) says. The only comparison data is Self-Debug and Self-Repair, below.

### What Self-Debug gives as a stand-in

Self-Debug reports final accuracy, not the share of failures fixed. I turned its tables into a net share of baseline
failures fixed: (after minus baseline) over (100 minus baseline). Net means regressions are already taken out. This is my
arithmetic, not a number the paper prints, and I did not check how many turns each row used.

| Task and model | Bare signal ("wrong, fix it") | Plus unit-test detail | Detail adds |
| --- | --- | --- | --- |
| TransCoder, GPT-4 / GPT-3.5 / Codex | 16% / 23% / 45% | 51% / 33% / 57% | 35 / 10 / 12 points |
| MBPP, GPT-4 / GPT-3.5 / Codex | 22% / 10% / 18% | 29% / 14% / 21% | 7 / 4 / 3 |
| Spider (no tests), GPT-4 / GPT-3.5 / Codex | 1% / 4% / 0% | not run | not run |

Read it as a range. Detail is worth little on MBPP and a lot where the bare signal does not point at the cause
(TransCoder, where over 30% of fixes were differences between the two languages, which running the code makes more
obvious). Our wrong lines are like TransCoder in one way: a bare "error" does not say which part is wrong.

### How many tries per code

- **10 tries is a floor, and a weak one.** 10 of 10 gives 72% to 100%, so it cannot show "fine at 90%" (the bar in
  [flow-tryout2.md](flow-tryout2.md)). With no failures the lower bound reaches 80% at 16 tries, 85% at 22 and 90% at 35;
  with one failure it reaches 80% at 25. "About 90%, give or take 15 points" needs 16 independent tries, give or take 10
  needs 35. At 50% the same widths need 43 and 97.
- **Tries on one line are not independent.** One line shown to 3 tiers is one draw of the line's difficulty (the pilot's
  omission on 9 lines was one habit of one run). The planted line is the unit. I guess a within-line correlation of 0.5,
  so 3 tiers on one line count as 2 tries. Stage 1 replaces the guess.
- **My pick: 16 planted lines per code, shown to 3 tiers once each, 48 tries, about 24 effective.** If everything is
  fixed, the lower bound is about 86%. If 90% are fixed, the interval is about 74% to 98%.
- **Comparing two arms on one code needs far more.** Same lines in both arms (a paired test, exact McNemar, 80% power,
  5% two-sided). To tell 90% from 50% takes 19 to 25 lines. 90% from 60% takes 28 to 37. 90% from 70% takes 52 to 71. 90%
  from 80% takes 158 or more. The low number of each pair assumes a within-line correlation of 0.3, the high number 0.
  So one code at 16 lines sees only gaps of about 40 points. The pool of 192 lines sees a 10-point gap if the
  correlation is 0.3 or more. Report per code with intervals; test arms on the pool.

## Sources, one section each

### Teaching Large Language Models to Self-Debug

[arXiv 2304.05128](https://arxiv.org/abs/2304.05128). I read the full PDF text from section 3 to 5.2.3, with Tables 1 to 4.
The prompt appendices I did not read. It tests four feedback kinds on text-to-SQL, code translation and text-to-Python
with Codex, GPT-3.5, GPT-4 and StarCoder.

- **Bare feedback is one fixed sentence**, "The SQL prediction above is wrong. Please fix the SQL." On Spider it "does not
  notably improve the performance": the model "struggles to distinguish between correct and wrong SQL queries".
- **The bare arm is not empty when a run exists.** On TransCoder and MBPP the model also learns the run failed, so "simple
  feedback" lifts GPT-4 on MBPP from 72.8 to 78.8. Our bare arm tells the model the checker rejected the line, so it is
  the "with a run" kind: it should beat a fresh draw a little, and the message has to beat it by more.
- **One turn is enough.** On Spider, turns after the first add within 0.1%. Without the run, a bare check can hurt
  (MBPP Codex 61.4 to 57.6, Table 3).
- **Limit.** Model-written explanations and unit tests, on benchmark programs. No message from a compiler.

### Is Self-Repair a Silver Bullet for Code Generation?

[arXiv 2306.09896](https://arxiv.org/abs/2306.09896). I read the full text through the conclusion (sections 1 to 6),
Table 1 and the figures' captions. The appendices (prompts, breakdowns) I did not read.

- **Run messages** "are usually very high-level, providing little signal for repair", so the paper adds a feedback step.
  Our checker's text is written to carry the cause; that is the gap it tries to close.
- **Human note against model note.** 16 people wrote 2 notes each for 40 failing GPT-4 programs; 25 repairs were drawn per
  note. Repair success went from 33.3% to 52.6%. The gain grew with difficulty (competition: 3.67% to 14.67%).
- **What the human notes did.** Fewer wrong (7 of 80 against 32 of 80), and sometimes unsure (7 of 80, GPT-4 never).
  Only 2 of 80 held code, so the gain is not pasted code.
- **Fresh draws are the real control.** At equal cost, repair often loses to drawing more samples. For GPT-3.5 on APPS it
  "mostly" lags or matches the baseline. This is the reason for the fresh-draw arm below.
- **Limit.** Self-contained Python, human notes from an hour-long online task, and repair of the model's own code.

### The two Brown novice error-message papers

[Mind Your Language](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-mind-lang-novice-inter-error-msg/paper.pdf)
and [Measuring the Effectiveness of Error Messages](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-measur-effect-error-msg-novice/paper.pdf).
I read sections 2 to 6 and the recommendations of both, and skimmed the vocabulary quizzes. They come from the same
data, so they count as one source, not two.

- **The data.** 64 of 140 students recorded (60 of 120 in the first paper), 6 weekly labs, 4 interviews. Fix rates were
  84% (unbound name), 76% (parentheses), 52% (argument count), 50% (`define`), 49% (`cond`) and 36% (function call), from
  21 to 33 coded edits each. The rate is an average per student, so heavy runners do not dominate. Copy that weighting:
  average per line, not per try.
- **Messages are read as orders.** "Expected a name" led a student to insert a name; the fix was a parenthesis.
- **The advice.** "Error messages should not propose solutions", since proposals "could lead them down the wrong path".
  The authors add that this "directly contradicts requests of the students we interviewed". It is a design principle
  from interviews. No arm shows the same message with and without a proposal, so it is not tested.
- **For us.** The students are novices and the messages were prose. A model also follows the words it is given (the pilot
  copied the hint 11 of 11). The open question is whether a wrong hint misleads more than a right one helps. Arm M against
  arm H, and the "clean but wrong" count, show it.

### rustc and Elm: how suggestions are labeled

[rustc dev guide, Diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html) (read as raw text) and the enum in
[`rustc_lint_defs`](https://github.com/rust-lang/rust/blob/master/compiler/rustc_lint_defs/src/lib.rs) (read as source).

- **Four levels.** `MachineApplicable` ("definitely what the user intended, or maintains the exact meaning of the code"; "should
  be automatically applied"), `MaybeIncorrect` ("may be what the user intended, but it is uncertain"), `HasPlaceholders`
  (the text has holes to fill) and `Unspecified`. The guide says to "be conservative when choosing the level".
- **Safe to apply unread:** only `MachineApplicable`. For our codes that is the unrouted answer and the unrouted limit,
  because the checker's own text says the run stops there now, and the hint says the same thing out loud. Nothing else we
  have passes that test: a habit replacement (`&&` to `;`) may not be what the author meant, a name list is a choice, and
  `args --x <type>` has a hole.
- **Elm** (raw source of [Canonicalize.hs](https://github.com/elm/compiler/blob/master/compiler/src/Reporting/Error/Canonicalize.hs)
  and [Type.hs](https://github.com/elm/compiler/blob/master/compiler/src/Reporting/Error/Type.hs)). Doubt is in words:
  "This is usually a typo", "I suggested the naive fix, but I recommend reading". I found no machine flag in these two
  files and did not search the rest. The Elm news page returned only a script shell.

### Our own pilot, tryout 2 and tryout 3

The pilot and tryout 3 read in full; tryout 2 in the parts on arms, the audit and cost. Token sizes: about 3,400 prompt
tokens, per run of two rounds about 8,500 input and 2,400 output, about $0.125 per trio of tiers ($0.50 over 4 trios).

- **A ceiling.** The pilot's first-try right rate was 106 of 110 answers, leaving out one empty reply (91% to 99%). On
  tasks this easy, "fixed in one round" is mostly the first-try rate, so report each arm minus the fresh-draw arm.
- **The grader** counts an unrouted answer as right ([flow-pilot.md](flow-pilot.md)). Fix that before any severity
  comparison, or error and warn cannot differ by construction.

## The plan

Estimate first, then a handful of cases, then scale (the repo's rule for paid runs).

**Lines.** For each of the 12 codes, make 16 wrong lines by planting one mistake in a right line (the 13 reference lines
and the task lines). Each plant has a named operator (delete one `-> stopped` route; write `&&` for `;`; name a field the
receiver lacks). Stage 0 costs nothing: the checker must report the target code and no other error, and the right line is
the answer key, so no one grades by eye. Drop any line it does not reject with that code. Plant at most 4 per code in one
right line, so one task does not set a code's rate.

**Arms**, all with the task sentence, one round:

| Arm | The model sees | Tests |
| --- | --- | --- |
| R | the task only, a fresh draw | the first-try rate; repair must beat it |
| C | the wrong line and "this line has an error, fix it" | the bare control |
| M | the line and the checker's message with the hint cut off | the message alone |
| H | the line and the full message with its hint | message plus hint (the pilot's case) |
| N | arm H plus one human sentence for the code, written before the run by someone who has not read the model outputs | message plus a human note |

M against H is the test of the Brown advice on models. Arm N's note is per code, not per line, so it cannot hold the
answer; a per-line note is a later arm for the codes where H stays under 80%.

**Grade.** Fixed means the checker finds 0 errors and the flow data equals the right line's, up to step names and route
order (the tryout 3 grader). Count three other things apart: "clean but wrong" (the checker is quiet, the data is not the
right line's); `cannot` or `ask` on a line that has a fix; and no answer. Report each arm per code with an interval, and
the gain over R, not the raw rate. Average per line first, then over lines.

**Severity arm** (about 3 more trio-calls, $0.26). For the two unrouted codes, run H under both severities, with the
pilot's one-word sheet change. Add lines with another error present, so the tier rule hides the warning. Count how often
the agent still ends with an unrouted answer. That is what C16 asks about.

**Run it fast.** One call holds 12 lines mixed across codes, no tools, no repo, calls in parallel: 16 calls per arm per tier,
240 in all. Plain calls should come back in minutes; the Batch API halves the price but adds a wait. I did not time a
call, so the wall time is a guess.

**Stages.** Stage 1: 4 lines per code (48 lines), all five arms, three tiers. It checks the harness, the ceiling in arm R,
and the within-line correlation. Stage 2: the other 144. Stop a code early when its interval's lower end passes 80% or its
upper end falls under 70%. Tell the owner before stage 2 if the stage 1 token counts push the total over $12 (the bar in
[flow-tryout3.md](flow-tryout3.md)). Work: a mutation script of about 150 lines, plus copying tryout 3's harness from its
scratch folder onto a branch (its one blocker): about 2 agent hours, then about 1 to run. One person writes the per-code notes.

**Cost, from the pilot's token sizes.** Prices carried from [flow-tryout3.md](flow-tryout3.md) (not re-read today): Haiku
$0.10 and $0.50, Sonnet $2 and $10, Opus $4 and $20 per million input and output tokens. One call of 12 lines: about 6,400
input tokens (sheet and cards 3,400, plus about 250 for each line, task and feedback) and 1,500 output.

| What | No thinking | With thinking (cap 12,000 extra output per call) | Batch API |
| --- | --- | --- | --- |
| One call per tier, 12 lines (a trio) | $0.085 | $0.45 | half |
| Per line per arm, three tiers | $0.007 | $0.038 | half |
| Stage 1 (20 trio-calls) | $1.70 | $9.02 | $0.85 or $4.51 |
| Whole trial (80 trio-calls) | $6.78 | $36.06 | $3.39 or $18.03 |

This matches the pilot's $0.125 for a bigger two-round trio. The thinking column is a cap, not a forecast: run without
thinking first. The harness must log each call's usage and dollars.

**Predictions, written before any run** (mine, low): (1) on tasks solved at 90% or more first try, C minus R is under 5
points, 75% sure. (2) On `exact` codes H is 90% or more and M is 20 points or more under H, 55%. (3) On `choose` codes H is
80% or more in Sonnet and Opus, 60% or more in Haiku, 60%. (4) On `none` codes H is under 50% and N is 25 points or more
above it, 55%. (5) "Clean but wrong" is under 5% on `exact` and over 10% on `choose`, 45%. (6) Error against warn moves the
final unrouted rate by under 10 points, 60%.

## What this means for our language

Every new spelling is a placeholder.

1. **Put a fix class on every diagnostic.** Four values mapped from rustc: `exact` (keeps the run's meaning), `choose`
   (one of several, listed), `hole` (has a blank to fill), `none` (no fix exists; the hint says what to decide).
   Spelled `fix.class` here. Only `exact` may be applied unread, and a code gets it only if the fix keeps the meaning of the
   line as it runs today. About one type and one line per code. It extends the "fix only if the hash is unchanged" rule in
   D118 to D123 of [flow-language-index.md](flow-language-index.md). Evidence: rows 11 and 12. 65% sure.
2. **Keep the unrouted answer an error for people and CI (D145), and mark its fix `exact`.** Reason: an error with an exact
   fix costs at most one round for an agent, and can cost none if a tool applies it (placeholder: a check mode that
   applies `exact` fixes, in the way `cargo fix` applies rustc's). A warning an agent never sees changes nothing. The
   price: error wording may raise false `cannot` (4 of 11 against 2 of 12, p = 0.37), so the sheet's gate sentence ships
   with it, as the pilot said. 60% sure, and the trial's severity arm can overturn it.
3. **Keep the hint as written for `exact` codes** (pilot: 11 of 11). For `none` codes, say what to decide and give no
   route. Row 9 (the Brown advice) fits those codes; row 2 and the pilot fit `exact` ones. 55% sure.
4. **State the hint as a fact, never a question** (row 12): "no route takes `b.stuck`; add `stuck -> stopped`". The
   unrouted hint already does.
5. **Report per code, per line, with intervals, as a gain over a fresh draw** (rows 7, 10): a rate with no fresh-draw arm
   can be the first-try rate in disguise. **Count "clean but wrong"**: an applied hint can quiet the checker on a line that
   no longer means what the author meant. That is the cost side of `exact`.
6. **Not a conflict, but for the owner.** The settled notes leave open which output cases a route must handle and which
   are progress. D145's error rests on that answer: if a program does not mark progress cases, every unmarked output would
   be an error for an author who never wrote the program. I cannot size this from the reading. It is not overruled here.

## What this cannot tell us

- **Nothing here is measured per code.** The table's measured cells are 2 codes from 1 run. Every other number is a
  plan, a stand-in from a different task, or a guess.
- **The stand-in studies are not our case.** Self-Debug and Self-Repair repair Python and SQL with model or human notes.
  Their gain from detail varies from 3 to 35 points. The two Brown papers study novice people and prose messages.
  None varies severity. None tests a one-line flow language or a checker whose message is sound by construction.
- **My net-share table is my arithmetic**, with turn counts I did not check and no interval.
- **Planted lines are not lines a model wrote.** The model repairs a stranger's line. The pilot's real wrong lines are not
  on disk (the replies were never saved), so I cannot use them.
- **My correlation values (0.5, 0.3, 0) are assumptions;** the sample sizes move with them. Stage 1 measures one.
- **One sheet, one grader.** Prompt format moves results on some models ([flow-tryout2.md](flow-tryout2.md), lesson 11).
  The checker is also the grader, so a checker bug reaches every score.
- **Prices and the Batch discount** come from [flow-tryout3.md](flow-tryout3.md), not re-read today. Token sizes are
  estimates, not recorded counts. No person was tested.

**Sources I could not read, or read only in part.**

- Self-Debug: sections 1 to 5 and Tables 1 to 4 read; the appendices not read. The fetch tool could not read its PDF, so I
  downloaded it and extracted the text locally.
- Self-Repair: sections 1 to 6 read; the appendices not read.
- The two Brown papers: the parts quoted above read; the vocabulary quizzes skimmed; raw data not read.
- rustc dev guide: read as text; I did not read the rustfix tool, so "applied unread" is the guide's and the enum's
  statement, not something I saw a tool do.
- Elm: two compiler files read; the Elm news page returned nothing; I cite no search result.
- Not opened: [How Should Compilers Explain Problems to Developers?](https://www.microsoft.com/en-us/research/publication/how-should-compilers-explain-problems-to-developers/)
  (cited in [flow-usability.md](flow-usability.md) lesson 6), the compose README, and the links inside the settled-rulings
  comment. The comment itself was read whole; none of its rulings is overruled.
- No claim rests on a summarizing fetch. Two fetches (Self-Debug PDF, Elm page) returned nothing usable.
