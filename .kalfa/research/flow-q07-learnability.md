---
summary: What makes the flow language learnable in 15 minutes by a person and from one prompt by a model (words over marks, a 30-line page 1 where every rule has an example, messages with place, cause and a typed fix, errors in tiers), how to measure it (grade by flow data, a range over sheet layouts, a fresh-draw arm, a placebo arm for people), and what is still unmeasured; four load-bearing claims checked against their sources, one corrected.
---

# q07: Learnable in 15 minutes and from one prompt

Systematic review answer for q07. Built on the files the map names and the two gap reads,
[flow-gap-repairmsgs.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-repairmsgs.md) and [flow-gap-sheetsize.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-sheetsize.md). Every spelling
below is a placeholder. Read and checked on 2026-12-08. No model was run, so this file cost $0.00.

## Question

Which syntax, rule sheet and messages let a person learn the language in 15 minutes and a model write correct lines
from one prompt, and how is that measured?

## Answer

**Certainty: moderate overall.** Moderate for the model half, low for the person half, high for two measuring rules
(report a range over sheet layouts; detailed feedback beats a bare "wrong").

1. **Syntax: words for ideas, one mark per meaning.** Familiar C-style marks did no better than random keywords for
   novices, while word-based languages did. Keep `as`, `max`, `done`, `->` and one `&`. Never use `and`, `not`,
   `after` or `within` on page 1: people misread them.
2. **Sheet: one page 1 of about 30 lines and 15 rules, everything else on page 2 and the program cards.** Every rule
   has an example, and no example breaks a rule: models copy the nearest example, and a rule with none becomes a false
   `cannot`. Page 1 says a route fires when an answer is entered. A model gets both pages in one prompt.
3. **Messages: place, cause in the sheet's words, and a fix typed by how safe it is.** Detail beats a bare "wrong"
   (two controlled studies agree). Show syntax errors before meaning errors before warnings. Name common habits
   (`&&`) and say the sheet's form.
4. **Measuring, models:** grade by flow data, not text; tasks by someone other than the sheet's author; report a range
   over at least 3 sheet layouts; compare repair against a fresh draw; count silent wrong, false `cannot` and false
   `ask`; save raw replies. A harness and a 12-run pilot (about $0.50) exist.
5. **Measuring, people:** a timed, placebo-controlled test in the style of the syntax study below, about 17 people per
   arm, plus read-back questions. Zero people have been tested, so "15 minutes" is a goal, not a result.

## Evidence

Grades: A formal or spec text, B code read or our run, C controlled or measured study, D official docs, E report.

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | 72 novices (12 per language): Java .396 and Perl .429 accuracy were not above random keywords (.344); Ruby, Python and Quorum were. Design: example sheet only, timed tasks, per-token score, placebo language | [An Empirical Investigation into Programming Language Syntax](https://doi.org/10.1145/2534973), Table XXIII | C | flow-usability.md | steal |
| 2 | Non-programmers used "and" as "then" in 43% of uses; people split on whether two events must be simultaneous | [Studying the Language and Structure in Non-Programmers' Solutions](http://alumni.cs.ucr.edu/~ratana/PaneRatanamahatanaMyers00.pdf); [Supporting Mental Model Accuracy in Trigger-Action Programming](https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf) | C | flow-usability.md | open |
| 3 | With ambiguous rule order, correct predictions fell from 83.6% to 22.4% (153 people); "afterwards" was misread by 35.1% of those who erred on one bug; people struggled with "not" | [How Users Interpret Bugs in Trigger-Action Programming](https://par.nsf.gov/servlets/purl/10106413) | C | flow-enduser.md | steal |
| 4 | Answering "why did" and "why not" cut debugging time to about an eighth; 34 of 38 barriers about what a run did were never overcome | [Designing the Whyline](https://hci.rwth-aachen.de/materials/conferences/CHI2004/1p151.pdf); [Six Learning Barriers in End-User Programming Systems](https://faculty.washington.edu/ajko/papers/Ko2004LearningBarriers.pdf) | C | flow-enduser.md | steal |
| 5 | Gradual levels, one new thing each: 12.2% of 9,714 learner programs erred, no control; changing commands between levels was hard | [Gradual Programming in Hedy](https://www.hedy.org/research/Gradual_Programming_in_Hedy_A_First_User_Study_2021.pdf) | C | flow-usability.md | steal |
| 6 | Novices read a message's words as orders; fix rates per message kind ran 36% to 84%; the authors advise not proposing fixes (an opinion, no test arm); rewriting messages helped in one study and not in another | [Mind Your Language](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-mind-lang-novice-inter-error-msg/paper.pdf); [Measuring the Effectiveness of Error Messages](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-measur-effect-error-msg-novice/paper.pdf); [Enhancing syntax error messages appears ineffectual](https://bibtex.github.io/ITiCSE-2014-DennyLC.html) | C | flow-gap-repairmsgs.md | open |
| 7 | A bare "wrong, fix it" did not help where nothing was run (Spider, Codex 81.3 to 81.3); where code ran it did (MBPP GPT-4 72.8 to 78.8); detail adds 3 to 35 points of failures | [Teaching Large Language Models to Self-Debug](https://arxiv.org/abs/2304.05128), Table 2 | C | flow-gap-repairmsgs.md | steal |
| 8 | Repair is limited by the feedback: a human note raised repair success from 33.3% to 52.6%; at equal cost repair often loses to a fresh draw | [Is Self-Repair a Silver Bullet for Code Generation?](https://arxiv.org/abs/2306.09896) | C | flow-gap-repairmsgs.md | steal |
| 9 | Tool documentation with no demonstrations matched few-shot demonstrations | [Tool Documentation Enables Zero-Shot Tool-Usage](https://arxiv.org/abs/2308.00675) | C | flow-usability.md | steal |
| 10 | Having the model write the small part of the grammar it will use lifted an unseen-function split from 63.3 to 90.8 (Codex); pasting the whole grammar alone gave no gain | [Grammar Prompting for Domain-Specific Language Generation](https://arxiv.org/abs/2305.19234), section 3 and Table 2 | C | flow-usability.md (corrected in review) | open |
| 11 | Meaning-preserving format edits move accuracy a median 7.5 points, up to 76; rankings can reverse | [Quantifying Language Models' Sensitivity to Spurious Features in Prompt Design](https://arxiv.org/abs/2310.11324) | C | flow-gap-sheetsize.md | steal |
| 12 | Prompt template moved GPT-3.5 up to 40% on code translation; no format wins across models | [Does Prompt Formatting Have Any Impact on LLM Performance?](https://arxiv.org/abs/2411.10541) | C | flow-gap-sheetsize.md | steal |
| 13 | Strong models keep up to about 100 to 250 independent rules; earlier rules are kept better; misses are mostly omissions | [How Many Instructions Can LLMs Follow at Once?](https://arxiv.org/abs/2507.11538) | C | flow-gap-sheetsize.md | steal |
| 14 | With 1 to 10 rules on one task, each rule alone stays high but "all at once" falls; one rule went from 99% to 20% beside five others | [ManyIFEval and StyleMBPP](https://arxiv.org/abs/2509.21051) | C | flow-gap-sheetsize.md | steal |
| 15 | Models writing CI YAML fail on meaning (missing steps, skipping parts as optional), not syntax | [Can LLMs Write CI?](https://arxiv.org/abs/2507.17165) | C | flow-gap-sheetsize.md | steal |
| 16 | In generated TypeScript, 6% of compile errors were syntax and 94% type errors; repair with type feedback gained most | [Type-Constrained Code Generation with Language Models](https://arxiv.org/abs/2504.09246) | C | flow-usability.md | avoid (constrained decoding as the lever) |
| 17 | 29-line sheet and cards: Haiku 7 of 8 first try (its miss a fair refusal); Sonnet 6 of 8, 8 of 8 after one round; Sonnet fixed one syntax error from the bare message alone | [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md) | B | flow-usability.md | steal |
| 18 | Tryouts: 35 of 39 first try; 22 of 42 lines left an answer unrouted when the sheet never named it; only 2 of 13 old messages gave place, cause and fix; after a rewrite 26 of 26 passed the author's audit | [flow-tryout.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout.md), [flow-tryout2.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout2.md), [flow-tryout3.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout3.md) | B | those files | steal |
| 19 | Pilot, 12 runs: no syntax or meaning error in about 195 lines; family and race 23 of 23; `ask` 23 of 23 with 0 of 207 false asks; Haiku missed the count gate 4 of 8 for want of one sentence | [flow-pilot.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-pilot.md) | B | flow-pilot.md | steal |
| 20 | The hint with the exact text fixed 11 of 11 shown messages, all from 1 run; unrouted lines 1 of 6 runs under warning, 0 of 5 under error (p = 1.0); error wording gave more false `cannot` (4 of 11 against 2 of 12, p = 0.37) | [flow-pilot.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-pilot.md) | B | flow-pilot.md | open |
| 21 | A parser that names a shell habit and shows the right form helps newcomers (`&&` is not Nu; write `cmd1; cmd2`) | [Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html) | D | flow-shells.md | steal |
| 22 | A missing case of a closed set is an error that says what to add; Go reports only errors | [Rust error E0004](https://doc.rust-lang.org/error_codes/E0004.html); [Go FAQ](https://go.dev/doc/faq) | D | flow-tryout2.md | steal |
| 23 | The TypeScript compiler asks for meaning errors only when there are no syntax errors | [typescript-go program.go](https://github.com/microsoft/typescript-go/blob/main/internal/compiler/program.go) | B | flow-tryout3.md | steal |
| 24 | A message stands alone; hints are statements, not "did you mean"; each suggestion has a safety mark, and only `MachineApplicable` may be applied unread | [rustc dev guide, Diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html) | D | flow-usability.md, flow-gap-repairmsgs.md | steal |
| 25 | No-code tools that work for non-programmers show real sample data at the step; JSON Schema has an `examples` slot | [Zapier, Sample data](https://docs.zapier.com/platform/build/sample-data); [JSON Schema Validation 9.5](https://json-schema.org/draft/2020-12/json-schema-validation) | D | flow-enduser.md | steal |

## What we verified

I picked the claims the answer leans on most and read each primary source myself (PDF text, or the README through
`gh api`).

1. **Familiar syntax did no better than random keywords (row 1). Held.** Table XXIII of the syntax study gives the
   cross-task means: Ruby .558, Python .528, Quorum .508, Perl .429, Java .396, Randomo .344. Study 4 had 72 people,
   12 per group. Tukey tests put Quorum (p = .033), Python (p = .011) and Ruby (p = .003) above the placebo; Perl and
   Java were not. The standard deviations are about .19 to .25, which sets the person-trial size below.
2. **Detail beats a bare "wrong" (row 7). Held, with a limit, now corrected in its source file.** Table 2 of Self-Debug
   shows Spider unchanged under simple feedback (Codex 81.3 to 81.3, GPT-4 73.2 to 73.4). But where the code was run,
   the bare signal did help (MBPP GPT-4 72.8 to 78.8; TransCoder Codex 80.4 to 89.3). The map's claim "simple feedback
   does not notably help" holds only where nothing ran. Our checker always runs, so our bare arm is a real arm.
   Corrected in [flow-tryout2.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout2.md), measure 1, marked "corrected in review".
3. **Showing the grammar raised unseen functions from 63.3 to 90.8 (row 10). Did not hold as worded; corrected.** The
   numbers are right (Table 2, NewFunc column, Codex). The cause is not. Section 3 of the paper says that simply
   prepending the full grammar with an instruction "did not yield any improvements" in early tries. The gain comes from
   having the model write a small grammar for each answer before the answer; the full grammar only added "small
   improvements" on top. Corrected in [flow-usability.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-usability.md), summary point 4 and lesson 9, both marked
   "corrected in review". So the rule is "examples first; a pasted grammar is not a lever", not "paste the grammar".
4. **Ambiguous order is the worst rule-reading bug (row 3). Held.** "Compared to 83.6% correctness for fixed rules,
   correctness for buggy rules was only 22.4%" (153 people), for the Nondeterministic Timing bug. 35.1% of those who
   erred on one bug misread "afterwards". The paper reports people "struggled" with a `not` operator.
5. **The composition test's scores (row 17). Held.** Haiku 7 of 8 (its miss a fair refusal), Sonnet 6 of 8, then 7
   once the author's wrong rule was fixed, then 8 of 8 after one round. New for this question: Sonnet fixed
   `ci as c { }` from the bare message `expected an answer name; found }` alone, the only case on file of a repair from
   a message with no hint. The grammar was then changed to accept the line, so it is one case of a grammar gap, not of
   message quality.

## Conflicts

1. **Unrouted answer: error or warning for agents.** Open. [flow-tryout2.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout2.md) and
   [flow-tryout3.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout3.md) lean error; [flow-pilot.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-pilot.md) found no gap (1 of 6 runs against 0
   of 5) and a lead that error wording raises false `cannot`. No source varies severity. Owner question 1.
2. **Propose fixes or not.** Resolved in part. The novice-study advice not to propose fixes is the authors' opinion,
   with no arm that tests it, and it contradicts what their students asked for. The pilot's 11 of 11 shows models copy
   a right hint. Split by fix safety: a fix that keeps the line's meaning ships as a hint; where no fix exists, the hint
   says what to decide and proposes no route. The planned "message with hint" against "message, hint cut off" arms test
   the rest. This matches the `fix` and `suggest` split in [flow-q06-errors.md](flow-q06-errors.md).
3. **Sheet size: 50 lines with gates on page 2, or 45 lines with gates on the one sheet.** Resolved for now. A model
   gets both pages in one prompt, so for agents the question is total size, and [flow-gap-sheetsize.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-sheetsize.md)
   sums it at 61 lines and 34 rules. A person reads page 1 alone: 30 lines, 15 rules. Neither size is measured.
4. **Step separator `;` or `|`.** Open. The task's own example uses `|`; every tested sheet used `;`;
   [flow-line-prior-art.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-line-prior-art.md) warns `|` reads as "at the same time". The settled notes also list
   `|` as open (each program would need to declare the answer it carries). The read-back test never ran. Owner
   question 3.
5. **Shorthand `{ spent }`.** Resolved by the settled ruling "one syntax, the most explicit one, with no shortcuts for
   now": write both sides. Not reopened.
6. **A spelled hole `_` for drafts** ([flow-interactive.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-interactive.md), 60%). Touches the same settled
   ruling. Open, for the owner; not overruled here. A draft hole can live in the editor, not the line.
7. **"The first statement is the entry step"** ([flow-normalform.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-normalform.md)). Touches the settled
   "nothing goes by position". Open, for the owner; not overruled. Every tested sheet already says "the first step
   starts the run", and models followed it.
8. **Who takes a gate member's other answers.** Resolved toward the checker: the gate takes them, and the sheet says so
   in one sentence beside the gate example. Haiku's 4 false `cannot` on the count gate came from the missing sentence,
   and a refusal fires no message, so only the sheet can fix it.
9. **Hashes in the short form.** Resolved toward [flow-usability.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-usability.md) P5 and P6: a 15-minute reader
   never sees `sha256:...`; hashes stay in the long form, the JSON and the checker's internal fix-safety test.
10. **Page 1 keeps growing.** Resolved by the sheet-size gap read: 12 new sentences proposed, 1 kept on page 1 (a
    clause in the fork line), the rest to page 2, cards or the author page. Page 1 grows by one line. Still open inside
    it: [flow-budgets.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-budgets.md) puts `within` on the sheet, [flow-enduser.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-enduser.md) bans time
    windows from it. Kept off page 1 until tested.
11. **New from this review: "show the grammar" against "examples carry the load".** Resolved by verification 3: the
    grammar paper itself found a pasted grammar did nothing alone. Examples stay the lever.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **Words for ideas, one mark per meaning.** Keep `as`, `max`, `done`, `stopped`, `->`, one `&`, `//` for comments
   (settled). No `&&`, `and`, `not`, `after` or `within` on page 1. Moderate (rows 1 to 3, two checked).
2. **Page 1 is about 30 lines, 15 rules, levels 1 to 5** (a step, a route, a cap, a fork, a join, plus one mapping
   line). Page 2 holds gates, families, race, budgets, scripts. Program-specific rules live on cards. Moderate for
   agents (rows 17 to 19), low for people (no data).
3. **Every rule has an example; no example breaks a rule.** A new rule is not added without one. 8 of the 12 proposed
   sentences have none yet. Moderate (rows 17 to 19, index lesson 15).
4. **Page 1 says when a route fires:** when the step's answer is entered, not while it holds (settled), and that both
   sides of a `&` fork start now, in no order. Moderate (row 3, checked; row 2).
5. **The answer format is on the sheet with one example each:** a line, `cannot: <why>`, and
   `ask: <one question that names the two readings>`. Moderate (row 19).
6. **Do not rely on a pasted grammar for models.** Give docs and examples; publish the grammar for tools and editors.
   A tryout of "name the rules you will use, then the line" is allowed but unproven for us. Moderate (rows 9, 10, the
   second checked and corrected).
7. **Every diagnostic carries a place, the cause in the sheet's words, and a hint stated as a fact.** Each fix has a
   safety class (placeholder `exact`, `choose`, `hole`, `none`); only `exact` may be applied unread. Moderate (rows 7,
   8, 24; row 7 checked).
8. **Show diagnostics in tiers:** syntax, then what the line leaves out, then warnings. One mistake prints one error.
   Moderate (rows 22, 23, 18).
9. **Keep a habit table in the parser:** `&&`, `||`, `if`, bash pipes; name the habit and show the sheet's form.
   Moderate (rows 18, 21).
10. **Answer "why did" and "why not" for a run** (which route fired, which answer had no route). Moderate (row 4, one
    small language).
11. **Measure models like this:** tasks by a non-author; grade by flow data; a range over at least 3 layouts; arms for
    fresh draw, bare error, message, message with hint, message with a note; per-line averages with Wilson intervals;
    count silent wrong, false `cannot`, false `ask`; save raw replies and per-call dollars. High for the layout range
    and the detail-beats-bare direction (two C sources each), moderate for the rest.
12. **Measure people like this:** timed reading of page 1 and three cards, then read-back questions (does `a ; b` run
    both; what an unrouted answer does; what the cap does on the third `changes`; what `&` waits for), then four
    writing tasks shared with the model tasks; a placebo sheet with random marks as the control; about 17 people per
    arm. Low (row 1 gives the design and the spread; nothing is tested).

**How the person sample size was set.** The syntax study's spread is about 0.2 accuracy. To see a 0.2 gap between
our sheet and a placebo sheet at 80% power, 5% two-sided, a two-group test needs about 16 to 17 people per arm. A
round of 5 can find problems to fix, but cannot show a pass rate: 5 of 5 passing still leaves a 95% lower bound near
57%.

## Decisions only the owner can make

1. **Is the unrouted answer an error for agents too, shipped with the gate sentence and an applied `exact` fix?**
   Recommend yes. Why: an error with an exact fix costs an agent at most one round, and a warning it never sees changes
   nothing; the gate sentence answers the false-`cannot` lead. Cost: one sheet sentence and a fix mode in the checker.
   How sure: 60%; the severity arm of the repair trial could overturn it.
2. **Fund a person trial (about 34 people, page 1 against a placebo sheet) before claiming the 15-minute bar?**
   Recommend yes. Why: the person half has zero data, and 5-person rounds cannot show a pass rate. Cost: about 34
   sessions of 30 minutes plus setup, about 20 to 25 person hours. How sure: 75%.
3. **Keep the step separator open until a read-back test of `;` against `|` runs, using `;` on agent sheets meanwhile?**
   Recommend yes. Why: every tested sheet used `;`, the task's example uses `|`, and prior art says `|` reads as
   concurrent; no data picks one. Cost: one read-back item in the person trial. How sure: 70%.

## What would change this answer

- The repair trial ([flow-gap-repairmsgs.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-repairmsgs.md), about $3.40 to $7): if a message with its hint
  cut off fixes as well as the full hint, hints matter less; if `choose` hints give much silent wrong, they should
  become questions.
- The sheet-size run ([flow-gap-sheetsize.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-sheetsize.md), about $6.6): if Haiku loses 10 points or more
  at 61 lines, page 2 moves to on-demand cards for agents too.
- Any person data. A person trial that fails page 1 at 15 minutes reopens the whole sheet.
- A layout spread larger than any rule's effect would mean sheet wording matters less than format, and the score
  should be the worst layout, not the best.

## Limits

- **No person has been tested.** The person half rests on studies of other languages, mostly novices and small groups.
- **Every model score is on sheets and tasks the sheet's author wrote,** from 2 to 12 runs, and the pilot's raw
  replies were not saved.
- **Two load-bearing sources were misread in earlier files** (verifications 2 and 3). Other claims I did not check
  myself: the "and" studies, Whyline, Hedy, the novice-message papers, the prompt-format and many-rule studies, the
  typed-code study. Their numbers come from the gap reads and earlier files.
- **The stand-in studies are not our case:** Python, SQL, YAML and keyword rules, older models. None varies the rule
  count of a route sheet or the severity of a message.
- **The person sample size uses another study's spread;** our tasks may spread more or less.
- **The settled rulings** were read whole from the working notes; none is overruled here. Three conflicts with them
  (shorthand, hole, first-statement entry) are listed above.
