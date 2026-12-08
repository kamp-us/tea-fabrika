---
summary: What research on programming language usability, notations, error messages, gradual languages and language models says about making the flow language learnable in 15 minutes by a person and from one prompt by an agent, with a way to measure both, the shape of the rule sheet, which spellings the evidence favors, and the error message format.
---

# Learnability of the flow language, for people and for models

Question ([3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)): the bar is "a person learns
it in 15 minutes, an agent writes correct lines from one prompt". What does the evidence say about getting there, how do
we measure it, and what does it say about `->`, `&`, `|`, braces, words versus symbols, and error messages?

**Method.** I read the papers, specs and docs below myself, mostly as raw text (PDF to text, or page source). Where a page
came through a fetch tool that summarizes, or I only saw a search snippet, the item says so, and the last section lists
all of them. Tags: **steal** (take it), **avoid** (a known trap), **open** (we must decide). Every new spelling in this
file is a **placeholder**. The earlier files in this folder are cited by file name.

## The answer in short

1. **Do not guess at syntax. Test it, on first contact, with a timer.** The best trials we have say that what
   programmers find familiar is a poor guide to what a newcomer can use. Java and Perl syntax did no better than a
   language with random keywords for first-time writers ([lesson 2](#lessons)). So the 15-minute claim needs a test,
   and the test is cheap: 3 rounds of 5 people, plus an agent matrix.
2. **The hard part is meaning, not marks.** In one small study, non-programmers used "and" to mean "then" in about 2
   uses in 5, and about 3 in 4 of the "and"s inside a condition would give the wrong result if read as AND
   ([lesson 3](#lessons)). Our `&` fork and `&` join are exactly that word. The sheet must say in one plain line what
   each one does, and the test must ask about it.
3. **Errors are the second teacher, after the sheet.** Newcomers misread the words and the highlights in error messages,
   and a model's repair loop is limited by the quality of feedback it gets. So messages must stand alone, use the
   sheet's words, name the cause, and say whether a fix is safe ([lessons 5, 6, 10](#lessons)).
4. **For models, one page of documentation, a small grammar and a few examples is the shape that has evidence.**
   Documentation did as well as demonstrations in the tool-use studies. Having the model write out the small part of
   the grammar it will use, before the line, helped most on functions the model had not seen; pasting the whole grammar
   alone gave no gain in that paper's early tries (corrected in review). Constrained decoding is not the lever: only
   about 6% of compile errors in a typed-code study were syntax, 94% were type errors ([lessons 9, 11](#lessons)). Our checker is the type check.
5. **Fifteen minutes buys levels 1 to 5, not the whole language.** One step, naming, a route, a capped loop, split and
   join. Mapping, scripts, counts, families and withdraw are a second page. The prototype's 29-line sheet worked for 8
   tasks; gates and families double it, and every idea costs minutes ([lesson 4](#lessons)).

**What it costs.** A test harness of about 700 lines in 5 files (tasks with reference flow data, a scorer, a runner,
a per-token scorer, cards) and 10 to 14 agent hours. Three rounds of 5 volunteers, about 45 minutes each, is 11 hours of
their time and 6 agent hours to prepare and score. A checker vocabulary test and the label work are about 150 lines
beyond what [flow-types.md](./flow-types.md) already sized. An agent matrix of 810 first tries costs about $5 to $25,
scaled from the prototype's $0.25 for 92k tokens; run 10 tasks on one model first, as the repo asks.

**How sure.** About 80% that the method (timed first-contact tests, a graded sheet, plain-word messages, a per-token
score) is right: the studies that test newcomers point one way, though the evidence that rewritten messages help is mixed. About 65% that levels 1 to 5 fit in 15 minutes: no source tests a
language like ours, and the join semantics are the soft spot. About 50% that any single spelling of `|`, `&` or the map
braces is best: no trial covers them, so those are tests to run, not rulings.

---

## Lessons

Ranked by how much they would change the design.

1. **steal: measure a newcomer's first writing with a timer, an example sheet, and a per-token score.** The trials behind
   the Quorum language gave novices (never programmed) only a sheet of example code, six tasks of 6 minutes each (the
   first three with the sheet open, the last three without), and scored every token as right or wrong. That gives a
   Token Accuracy Map: which exact token people get wrong. It found real trouble spots, such as Quorum's own `then`
   and `end` words: only one participant placed the inner `end` tokens right
   ([An Empirical Investigation into Programming Language Syntax](https://www.vidarholen.net/~vidar/An_Empirical_Investigation_into_Programming_Language_Syntax.pdf),
   DOI [10.1145/2534973](https://doi.org/10.1145/2534973), sections 4.2 to 4.5). It also used a placebo language
   (random keywords) so the test could show it can tell a good syntax from none. We copy the design and the placebo.

2. **avoid: copying syntax because developers know it.** In that study (72 novices, 12 per language), mean accuracy was
   Ruby .558, Python .528, Quorum .508, Perl .429, Java .396, random keywords .344. Only Ruby, Python and Quorum beat the
   random language with statistical confidence (p = .003, .011, .033); Perl (p = .573) and Java (p = .922) did not.
   A smaller first run (18 novices, three languages, 6 each) saw the same for Perl. Limits: first contact only, tiny
   tasks, college students, a two-hour session, and Quorum scored lower in the larger run than the small one. The cautious reading is not "C syntax
   is bad" but "familiarity is not evidence; test". Same source, same table: a single `=` for equality got 67% right in
   Quorum (one task), while `==` was right for 1 of 48 in the other four real languages.

3. **open: "and" means two things, and a join of two events means more.** Non-programmers' own solutions used "and" as a
   plain conjunction in 47% of uses and as "then, afterward" in 43%; of the "and"s inside a condition, 76% would give the
   wrong result if read as boolean AND ("people whose names start with G and L"); "then" meant sequence 91% of the time
   (19 non-programmers; [Studying the Language and Structure in Non-Programmers' Solutions to Programming Problems](http://alumni.cs.ucr.edu/~ratana/PaneRatanamahatanaMyers00.pdf),
   second study). In a survey of 60 adults, a rule "if it turns 10:00 and the doorbell rings" was read by 55% as "only
   if both happen at the same moment" and by the rest as "within 1 or 5 minutes"; the authors found people disagreed
   on whether two events may be joined at all
   ([Supporting Mental Model Accuracy in Trigger-Action Programming](https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf)).
   Our join, `{ r1.approved & c.green -> m.go }`, is "two events, any order, same push". It will be misread unless the
   sheet and the trace say so. Both studies are small and use paper or survey tasks, not a running tool.

4. **steal: grow the language in levels, one new thing per level.** Hedy starts with no brackets, quotes or colons and
   adds one piece of syntax at a time over 13 levels, defers the marks learners find hardest, and offers each concept in
   several forms ([Hedy: A Gradual Language for Programming Education](https://www.hedy.org/research/Hedy_A_Gradual_Language_for_Programming_Education_2020.pdf),
   section 3). Evidence is thin: 9,714 learner programs with 12.2% erroring (no control group), and a 39-child
   classroom study where children liked the control over difficulty but found it hard when commands changed or overlapped
   ([Gradual Programming in Hedy: A First User Study](https://www.hedy.org/research/Gradual_Programming_in_Hedy_A_First_User_Study_2021.pdf)).
   We do not change syntax between levels; we only add. That avoids the thing children found hard.

5. **steal: an error message must stand alone and use only words the learner has met.** Novices struggled with the
   carefully chosen words in a teaching language's messages ("function body" meant nothing to one student after 2.5
   minutes), and read the highlight as "edit here" when it meant several other things
   ([Mind Your Language: On Novices' Interactions with Error Messages](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-mind-lang-novice-inter-error-msg/paper.pdf);
   [Measuring the Effectiveness of Error Messages Designed for Novice Programmers](https://cs.brown.edu/~sk/Publications/Papers/Published/mfk-measur-effect-error-msg-novice/paper.pdf)).
   Their remedy was a fixed vocabulary shared with the course, and one color per thing the message names. rustc's guide
   asks for the same from the other side: a message "able to stand on its own", a primary label that makes sense
   alone, matter-of-fact lower-case text, backticks around names
   ([rustc dev guide, Diagnostics](https://rustc-dev-guide.rust-lang.org/diagnostics.html)).

6. **open: should a message propose a fix?** Three sources disagree. The teaching-language studies advise against
   proposing fixes: students treat the tool as an oracle and follow a wrong one (same two papers). Professional
   developers preferred a complete argument, but accepted a weaker one that came with a resolution
   ([How Should Compilers Explain Problems to Developers?](https://www.microsoft.com/en-us/research/publication/how-should-compilers-explain-problems-to-developers/),
   fetch extract: 68 developers). rustc marks each suggestion `MachineApplicable`, `MaybeIncorrect`, `HasPlaceholders`
   or `Unspecified`, and says suggestions must not be questions ("did you mean" is out)
   (dev guide above). Our answer: propose only when a name, a meaning or a single fit decides, say which kind it is,
   and list choices otherwise (the compose prototype already does this: its README, finding 11; the prototype branch is
   linked from [issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494)).

7. **steal: people already think in when-rules.** In the solutions of 12 non-programming ten- and eleven-year-olds, 54%
   of statements were rules or events starting with "when", "if" or "after" (first study of the paper in lesson 3); the
   authors argue a mainly imperative language is not the natural fit. A route, `red -> b.fix`, is that rule. The trap is the
   difference between an event ("CI turned green") and a state ("CI is green"), which the trigger-action study found
   people mix up. Our routes fire when a case is *entered*; say so once, with the repeat example.

8. **steal: words for ideas, symbols only where one shared meaning exists.** In a rating survey (0 to 10, "how
   intuitive"), non-programmers rated `x and y` 8.29, `x & y` 8.15, `x && y` 6.61; for "or", `x or y` 6.28; programmers
   rated `and` 8.85, `&` 8.65, `&&` 7.99 (same paper as lesson 1, Table VI; ratings of guesses, not of use). The trial
   data point the same way: loops with plain words ("repeat 10 times") scored higher, and `if` forms without
   parentheses and braces scored higher (the authors call the token findings preliminary); a leading `$` scored slightly
   lower; non-programmers rated `//` about as intuitive as the words "note" and "comment"; semicolons cost little
   (section 6, finding 7, and section 3.2.5). So: `&` is as readable as "and", `&&` is worse, and the words `as`,
   `max`, `done` are the right kind of mark.

9. **steal: for a model, documentation is the lever, then grammar, then a few examples.** Giving tool documentation and no
   demonstrations matched few-shot demonstrations, and on a set with hundreds of tools beat few-shot without documentation
   ([Tool Documentation Enables Zero-Shot Tool-Usage with Large Language Models](https://arxiv.org/abs/2308.00675)).
   Giving the model the new language's grammar, and having it write out the part of the grammar it will use before it
   writes the line, raised accuracy a little on seen shapes and a lot when a function appeared only in the grammar:
   GeoQuery "NewFunc" split 63.3 to 90.8
   ([Grammar Prompting for Domain-Specific Language Generation](https://arxiv.org/abs/2305.19234), Table 2; Codex, an old
   model). Corrected in review: the gain is the written-out part, not the pasted grammar. The paper's section 3 says that
   simply prepending the full grammar with an instruction "did not yield any improvements" in early tries, and the full
   grammar only added "small improvements" on top of the specialized grammars. Anthropic's own tool guide: "provide extremely detailed descriptions", "by far the most important factor",
   with `input_examples` as a second step, each costing about 100 to 200 tokens
   ([Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools)).

10. **steal: feed the model precise causes.** Self-repair of code is "bottlenecked by the model's ability to provide
    feedback"; better feedback gave much bigger gains
    ([Is Self-Repair a Silver Bullet for Code Generation?](https://arxiv.org/abs/2306.09896)). In the prototype, one round
    with the checker's message lifted Sonnet from 6 of 8 to 8 of 8 (README, "An agent from one prompt"). Messages are
    part of the one prompt. A cause with two named ends beats long prose.

11. **avoid: relying on constrained decoding to make agents correct.** Syntax is a small part of the failures:
    6% of compile errors in generated TypeScript were syntax, 94% type errors
    ([Type-Constrained Code Generation with Language Models](https://arxiv.org/abs/2504.09246)). Constraining can hurt
    too: it distorts the model's distribution ([Grammar-Aligned Decoding](https://arxiv.org/abs/2405.21047)), and greedy
    token-level constraints that ignore sub-word tokens cut accuracy
    ([Guiding LLMs The Right Way, DOMINO](https://arxiv.org/abs/2403.06988)). Strict JSON formats lowered scores on
    reasoning tasks and raised some classification ones
    ([Let Me Speak Freely?](https://arxiv.org/abs/2408.02442)). Free text from most hosted models cannot be grammar
    constrained anyway (one vendor's custom tool grammar is the exception; see "cannot tell"). We still ship the grammar, for the sheet, for editors and for open-weight runs
    ([GBNF](https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md),
    [Outlines](https://arxiv.org/abs/2307.09702), [Guidance](https://github.com/guidance-ai/guidance)).

12. **open: should an agent hand over the line, or the data?** Writing code as the action beat JSON actions by up to 20%
    success on a tool-use benchmark, because code composes tools ([Executable Code Actions Elicit Better LLM Agents](https://arxiv.org/abs/2402.01030)).
    But a strict tool schema guarantees valid data. The ruling that agents may hand over flow data (0029) stays;
    the test below runs both on the same tasks. I expect lines to win on composition and data to win on shape errors.

Also: **steal the cognitive dimensions as a review checklist before any user test**
([Cognitive Dimensions of Information Artefacts: a tutorial](https://www.cl.cam.ac.uk/~afb21/CognitiveDimensions/CDtutorial.pdf)).
It is a vocabulary for trade-offs, not evidence; the five that bite us are in the table below.

---

## Sources, one short section each

### Empirical language usability (Quorum trials, PLATEAU, PLIERS)

- The Quorum trials are the strongest evidence here: random assignment, a placebo, independent raters (Kappa 0.84), a
  published design. Their findings are about first contact with tiny programs, not about long use. The paper says so
  and calls its token results preliminary. They also say what we want to copy: "we intentionally did not teach
  participants what each line of syntax did", a sheet of examples and written task text only.
- [PLATEAU](https://ecs.wgtn.ac.nz/Events/PLATEAU/) is the workshop on evaluation and usability of languages, begun in
  2009 (search result; page not read in full). It is where our test design could be reviewed.
- [PLIERS](https://arxiv.org/abs/1912.04719) is a process for designing a language with user methods, tested on two
  languages. Its useful parts for us: test early designs with a "Wizard of Oz" (a person plays the missing compiler),
  teach with short multi-part tutorials (about ten minutes each; its longest took 1 h 35 min), expect high variance
  between people, and prefer many small rounds. Our "15 minutes" is far under its tutorials, so it is a stretch target.
- [Studying the Language and Structure in Non-Programmers' Solutions](http://alumni.cs.ucr.edu/~ratana/PaneRatanamahatanaMyers00.pdf)
  is small (12 children, then 19 non-programmers) and on paper, so use it for questions to ask, not for numbers to hit.

### Cognitive dimensions of notations

The tutorial lists the dimensions with one-line meanings. Five matter for us:

| Dimension | Meaning (tutorial's words) | Where it bites |
| --- | --- | --- |
| Consistency | similar semantics, similar syntax | `{` is a route block and a field map; `.` is program plus input and node plus input; `&` is fork and join |
| Hard mental operations | high demand on cognitive resources | the 3-step, 2-fix, 1-join line (reference answer to prototype task T3) |
| Error-proneness | the notation invites mistakes | two `changes -> b.fix` routes after a split are a multi-merge ([flow-gates.md](./flow-gates.md)) |
| Hidden dependencies | important links are not visible | late answers dropped by a round must show in the trace, not vanish |
| Secondary notation | extra information outside formal syntax | layout: a long line needs a canonical multi-line form |

Routes by name make links visible (a strength), and closeness of mapping is good for the when-rule shape
([lesson 7](#lessons)). The framework gives no numbers; I did not read its 1996 source paper.

### Error messages

- [Elm's posts](https://raw.githubusercontent.com/elm/elm-lang.org/master/pages/news/compiler-errors-for-humans.elm)
  ([second](https://raw.githubusercontent.com/elm/elm-lang.org/master/pages/news/compilers-as-assistants.elm)) and
  [rustc's guide and blog](https://blog.rust-lang.org/2016/08/10/Shape-of-errors-to-come/) are practice, not trials.
  [flow-types.md](./flow-types.md) section 8 already took their layout rules (code as written, one primary mark,
  hints, JSON report, applicability). I add what it lacks: the human evidence above and a way to test our messages.
- The evidence that rewriting messages helps is mixed. A study of an enhanced-message editor reported fewer errors and
  fewer repeated errors across about 200 students ([Becker 2016](https://researchrepository.ucd.ie/entities/publication/d4b1c9ce-e7ff-48e7-b9b9-f0ebe0c15e8e),
  search snippet); another titled itself "[Enhancing syntax error messages appears ineffectual](https://bibtex.github.io/ITiCSE-2014-DennyLC.html)"
  (title and abstract only); a working-group review gives ten guidelines (readability, lower cognitive load, context,
  positive tone, examples, hints, scaffolding, logical argument, timing), each marked historical, anecdotal or empirical
  ([review](https://neverworkintheory.org/2021/09/02/compiler-error-messages-considered-unhelpful.html), fetch extract;
  [working group page](https://iticse19-wg10.github.io)). Read: do not polish prose; make each message *precise*, and
  measure it.
- Method worth copying: log every error and the edit that follows (the teaching-language studies did, at keystroke
  level). It gives a fix rate per code, the metric we use below.

### Models: constrained decoding

GBNF, Outlines, Guidance and [XGrammar](https://arxiv.org/abs/2411.15100) turn a grammar into allowed next tokens. The
cost is engineering and, as above, sometimes accuracy. GBNF's README warns that a repeated optional `x? x? x?` is very
slow and to write `x{0,N}`; a grammar we ship should avoid that shape. Types are out of reach for these tools: ours live
in the checker, after the line is written. In the type-constrained paper, repair of non-compiling code got 37%
(relative) better with type constraints, which says the repair loop is where types pay off.

### Models: prompts, schemas and tool use

- Format sensitivity is large and model-specific: up to 76 accuracy points from meaning-preserving formatting changes
  on a 13B open model ([Quantifying Language Models' Sensitivity to Spurious Features in Prompt Design](https://arxiv.org/abs/2310.11324));
  up to 40% on a code task for GPT-3.5, with bigger models steadier
  ([Does Prompt Formatting Have Any Impact on LLM Performance?](https://arxiv.org/abs/2411.10541)). So never report one
  sheet's score. Report the range over variants.
- Tool guidance from the maker: unambiguous parameter names, error text that is "specific, actionable" instead of codes,
  and testing tools with agents on held-out tasks
  ([Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents), fetch extract).
- Hosted APIs can accept a grammar for free-text tool input (OpenAI's custom tools take a Lark grammar or regex;
  secondary sources say enforcement is not absolute). I did not find the same for the Claude API. See "cannot tell".

---

## Proposals

### P1. The 15-minute test for people (placeholder protocol)

Copy the Quorum design, shrink it, add a read-aloud check and a repair task.

1. **Who.** Rounds of 5 people, three rounds, with fixes between rounds (the small-rounds advice from
   [Why You Only Need to Test with 5 Users](https://www.nngroup.com/articles/why-you-only-need-to-test-with-5-users/),
   fetch extract: 5 users find about 85% of problems; 3 rounds beat one big study). Two groups reported apart:
   developers who use a shell daily, and people who use chat tools but not a shell. Not project members.
2. **Read (15 minutes, timed).** The sheet (P3) and three program cards. No talking. No tool.
3. **Read-back (5 questions, 3 minutes).** Show 5 lines, ask what happens. At least: does `a | b` run `a` or `b`; if
   `r2` approves before `r1`, does the merge start; what happens to an answer with no route; what does the cap do on
   the third `changes`; is `{ spent }` the same as `{ spent: spent }` (drop this question if the shorthand goes).
4. **Write (4 tasks, 5 minutes each, sheet open).** One step; a route; a capped fix loop; a split and join. Then **2
   tasks with the sheet closed**, as the Quorum trial did, to see what stuck.
5. **Repair (3 broken lines with the real message, 3 minutes each).** The only help is the message.
6. **Score.** Per-token correct or wrong (Token Accuracy Map). Time to first correct route. Checker round trips per task.
   Read-back score per question. Per-code fix rate on repair. A think-aloud is optional; a survey of learnability
   methods found a question-suggestion protocol exposed more issues than plain think-aloud
   ([A Survey of Software Learnability](https://research.autodesk.com/publications/a-survey-of-software-learnability-metrics-methodologies-and-guidelines),
   search snippet only).
7. **Placebo arm for calibration.** A copy of the language with the marks swapped for random ones (as Randomo did), on
   an agent panel, to show the harness can tell a syntax from none. Cheap; do it once.
8. **Bar (placeholders).** "Learned in 15 minutes" means: at least 4 of 5 people in a round write tasks 1 to 3 right
   within two checker tries; median time to first correct route under 5 minutes; no token below 50% in the map; read-back
   at least 4 of 5. Change the language until two rounds in a row pass. The 50% floor is a guess: Quorum's weakest
   tokens were at 8% to 67%, and it still beat the random language.

**Wizard of Oz first.** Test new spellings (gates, map braces, the step separator) before building anything: a person
or an agent plays the checker from the error list. Cost: one afternoon per spelling, no code.

### P2. The one-prompt test for agents

1. **The prompt** is the sheet (P3), the cards generated from declarations, and the task. Nothing else. No tools, no
   repo, as in the compose prototype's scenario 8 (its `agent.ts` harness is 93 lines; branch linked from
   [issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494)).
2. **Tasks.** About 30, in four groups: lines the sheet covers (10); lines that need a gate, cap or map (10); tasks that
   must be **refused** because no program fits (a commit is not a branch) (5); tasks that read a third author's
   program card the sheet author never saw (5). Written by someone other than the sheet's author: the prototype's
   8 tasks were written by the person who wrote the sheet, so they cannot show a gap the author does not see.
3. **Score** four things, not one: parses; passes the checker; compiles to the reference flow data (compare data, not
   strings, since route order varies); refuses when it should. Report two numbers: first try, and after one round with
   the checker's message (the prototype's table shape). Count **silent wrong**: passes the checker and means something
   else. The bar is zero on the refusal group.
4. **Matrix.** 3 models (small, middle, large) times 3 sheet variants (reordered examples; plain versus markdown;
   cards compact versus JSON) times 3 samples = 810 first tries. Report the range over variants (lesson 9's formatting
   studies), the smallest model's number as the headline, and the per-token failures as in the person test.
5. **Both ways.** The same tasks as strict flow data, for [lesson 12](#lessons). And read-back: give the line, ask the
   model to explain it, check the explanation (does it say a join waits for both).
6. **Placeholder bar.** Smallest model: first try at least 85%, after one message at least 95%, silent wrong zero.
   Cost about $5 to $25 for the whole matrix; run a handful first.
7. **Share tasks** with the person test. A token that fails for both people and agents is the syntax's fault.

### P3. The shape of the rule sheet (placeholder text)

Graded like Hedy, grammar like Grammar Prompting, rules with their reason, plain words. Budget: 50 lines, about 600
words, each level adds one new mark and one example that already runs. Levels 1 to 5 are the 15-minute page. The step
separator is shown as `|`, the sketch's spelling; the prototype used `;`. That choice is open (see P4).

```
Writing fabsh lines                                              (placeholder sheet, abridged)
1. A step runs a program. Name it:           build --ticket 7 as b
2. Routes go after a step, in braces:        build --ticket 7 as b { pushed -> r.check }
   Read it as: when b answers `pushed`, send it to r.check.
3. Each route names an answer the program declares (see its card). An answer with no route ends the run there.
4. Cap a loop:   ci.check as c { red max 2 -> b.fix }       After 2 trips the answer `limit` fires instead.
5. Both at once: pushed -> r1.check & r2.check              sends to both.
   Wait for both: { r1.approved & c.green -> m.go }         starts when both have answered, in any order, same push.
   ---- page 1 ends here: 15 minutes ----
6. Fields differ? Map them:   red -> b.fix { notes: [log] }
7. Scripts: `$ticket` is an arg; `//` starts a comment; `done { commit: sha }` is what the script answers.
8. Counts, families, withdraw: second page.
Grammar (EBNF, 8 lines)         line ::= step ( "|" step )*   step ::= program args "as" name routes? ...
Three lines that work. Three messages the checker gives, each with the fix.
Rules, each with its reason:  Name every step (a route points at a name, never a position).  If nothing means what the
input needs, say the task cannot be done and name the missing program (a wrong guess runs and does the wrong thing).
```

Time budget (placeholder): levels 1 and 2, 2 minutes; 3, 2; 4, 1; 5, 3; cards, 3; slack, 4. If level 5 takes over 5
minutes in a round, move the join to page 2 and keep the fork on page 1. Cards come from the declarations in one fixed
compact format, so a person and a model read the same thing (the prototype's `card()`).

### P4. Which spellings the evidence favors or warns against

| Spelling | Evidence | Verdict |
| --- | --- | --- |
| `->` in a route | no trial on arrows; people write rules as "when ... then" (lesson 7) | keep; A/B against a word (`then`, `goes to`) in the read-back |
| `&` fork and join | `&` about as readable as "and", `&&` worse (lesson 8); "and" is misread (lesson 3) | keep one `&`, one meaning per side, said in one line; no `&&`; test the join read-back; prefer the word gates of [flow-gates.md](./flow-gates.md) (`2 of (...)`) for anything beyond "all" |
| `\|` as "then" | no trial; shell and regex readers see pipe or "or"; [flow-line-prior-art.md](./flow-line-prior-art.md) ("Where prior art says the sketch is wrong", 2) already warns | open: A/B `\|`, `;` and a new line per step, with the read-back question "does `a \| b` run a or b" |
| `{ }` blocks | nested closers were the worst tokens in Quorum (8% to 67% right); Hedy defers brackets; mismatched brackets are the top syntax error in a 37-million-compile study, as cited by Hedy (second hand) | keep; never nest; the error for a missing `}` labels the opening brace as the second mark |
| `{ }` as a field map after an input | same mark, second meaning (consistency) | open: test against call-style `b.fix(notes: ...)` in [flow-types.md](./flow-types.md) |
| `{ spent }` shorthand | adds a second spelling for one idea | drop for now (agrees with "one syntax, no shortcuts"); the prototype README added it |
| `--name value` | shell convention; no trial; likely familiar to models (my reading) | keep (decided) |
| `as`, `max`, `done`, `limit` | words for ideas score higher (lesson 8) | keep as words; cap as `max N`, never a symbol |
| `$name`, `//` | `$` slightly lower in the token map; `//` read like "comment" | keep both; define `$` once |
| `.` | two meanings ([flow-line-prior-art.md](./flow-line-prior-art.md), 3); a consistency failure | open: test whether people confuse program and step |
| a trailing `?` | readers split on its meaning (same file, 1) | avoid any symbol with 3 readings |
| one long line | hard mental operations on the T3 line; no secondary notation | add a canonical multi-line layout (`fabsh fmt`), one step per line; people and models read both |

### P5. The error message format (placeholder)

Builds on the sketch in [flow-types.md](./flow-types.md) (d). Eight rules:

1. **First line stands alone.** What is wrong and which names, lower case, no final period, backticks on names, under
   100 characters. If only that line shows (an editor), it still makes sense.
2. **The learner's line as typed**, with one mark per named thing, each numbered `(1)`, `(2)`. Numbers work without
   color and in an agent's text. Each label is one fact.
3. **Words only from the sheet**: step, answer, route, input, arg, card, plus names the line used. Test it: scan every
   message template against the glossary (about 60 lines). "Terminal", "AST", "unify" are out.
4. **Roles are `gives` and `needs`**, as flow-types.md has it, never "expected".
5. **Short form for people, long form on request** (`fabsh explain <code>`, like `rustc --explain`), with one failing
   and one fixed line. The explain pages double as the examples in the prompt.
6. **Hash and internal ids only in the long form and the JSON.** (Conflict with flow-types.md, below.)
7. **One hint, one line, a statement, never a question.** It carries a flag in words: `safe to apply`, `check before
   applying` or `choose one`. If two fits are equal, list them. An agent applies only the first kind unread.
8. **The same facts as data**: code, severity, message, labels with places, hint with its flag. One mistake gives one
   diagnostic; later routes that depend on it become holes, not new errors.

```
error fabsh/route-does-not-fit: `c.red` gives no `notes`, and `b.fix` needs them
  line 1, column 41
  build --ticket 7 as b | ci.check as c { red -> b.fix }
                                          ^^^^^^^^^^^^ (1)
  (1) `c.red` gives { head, failed }. `b.fix` needs { head, notes }. Only `notes` is missing.
hint (check before applying): send notes on the route:  red -> b.fix { notes: ["CI is red"] }
more: fabsh explain fabsh/route-does-not-fit
```

**Measure each message.** Per code, the share of people (and of agents) whose next edit fixes the problem within one
try. Below 80% (a guess), rewrite the message, not the learner. The prototype already did this by hand: Sonnet fixed
`expected an answer name; found }` from the column and the text alone.

### P6. Agreements and conflicts with the earlier files

- **Agrees with [flow-types.md](./flow-types.md):** the error sits on the route and names both ends; hints carry
  applicability; one published JSON declaration per program is the contract. It adds that the `format` meaning words
  (`git.commit`) are vocabulary a learner can misread, so the message must print the word with the declaration's one-line
  description beside it (the teaching-language studies' vocabulary finding).
- **Conflicts with flow-types.md's sketch** in two small ways: it prints `sha256:4f1c...` in the short form (noise for
  a person, cut it from the short form), and it puts three unlabeled marks on one line (the highlight studies say
  readers guess what a mark means; number each).
- **Agrees with [flow-gates.md](./flow-gates.md):** words for gates (`N of (...)`) rather than more symbols; a round
  rule that drops late answers, if the trace *shows* each drop. It also says the multi-merge bug (two `changes ->
  b.fix` after a split) needs a checker error, since a reader cannot see it. Usability adds: the count gates go on page
  2, because each gate idea is minutes the first page cannot spare. The reference answer to prototype task T3 already
  has the multi-merge in it, so it is a live trap in our own tests.
- **Agrees with [flow-line-prior-art.md](./flow-line-prior-art.md):** its list of sketch mistakes (`?`, `|`, `.`) is
  the list of marks with more than one reader meaning; the read-back test turns each into a question. Its lesson 5, a
  cap in words people read, matches lesson 8.
- **Conflicts with the prototype README** on `{ spent }` and on `;` versus `|` (the owner's sketch uses `|`); both
  should be settled by the read-back test, not by taste.
- **Does not touch [effect-workflow.md](./effect-workflow.md):** that file is about program authors, whose learnability
  (a declaration, maybe in Python) has no test here. Add 3 tasks to P2: "write the JSON declaration for this program".

---

## What this cannot tell us

- **Whether anyone learns this language in 15 minutes.** No source tests a language with answers, routes, joins and
  caps. The Quorum trials show how to test; they do not give a pass mark. Our bars are guesses.
- **Whether our results will look like theirs.** The Quorum, Hedy and trigger-action studies are small, use students or
  paid online workers, and test first contact. A developer who knows a shell is a different learner.
- **How tokenization treats our marks.** I did not count tokens for `->`, `&`, `|` and `{ }` in any model's tokenizer.
  A mark that splits oddly may cost accuracy; the DOMINO paper shows tokenization matters for constraints, not for
  free text. Cheap to check once.
- **Whether a hosted model API can enforce our grammar.** I found a grammar option in OpenAI's custom tools only
  through search results, and nothing for the Claude API beyond strict JSON schemas.
- **Whether `|`, `&` and the map braces are the best spellings**, or whether messages that follow these rules beat plain
  ones. The evidence supports words and one-meaning marks, and is mixed on enhanced messages (lesson 6). The
  cognitive dimensions are a checklist, not a predictor. The tests above are how we find out.
- **Agent results move with each model release.** The papers on prompt formatting used older models; bigger models were
  steadier. Rerun P2 when the model set changes. I did not look for replications or rebuttals of Tam et al., the
  enhanced-message studies, or the CodeAct result.

### Sources I could not read, or read only through a summary

Read as raw text (PDF to text, page source or raw files): the Quorum syntax article (a hosted copy), the non-programmer
solutions paper (a hosted copy), the trigger-action paper, both teaching-language error papers, both Hedy papers, the
cognitive dimensions tutorial (partly: the list and two dimensions), PLIERS (abstract, introduction and method parts),
the type-constrained, grammar-prompting, tool-documentation, self-repair, CodeAct, DOMINO, grammar-aligned, XGrammar,
prompt-format and "Let Me Speak Freely" papers (abstracts and the parts cited; the full results of the last four not
read), the Outlines paper (abstract only), the GBNF README (partly), the Guidance README (partly), the rustc dev guide
(the parts cited), the Rust 2016 blog post, the two Elm posts (source files, whose example errors are images), and
Anthropic's "Define tools" page (the fetch tool returned what looked like the whole page).

Through a summarizing fetch, so quotes may be trimmed: the Anthropic engineering post on writing tools for agents; the
Microsoft Research page for the compiler-explanation study (abstract only; the paper itself not read); the review of the
working-group report on error messages (the report itself not read: the ITiCSE page only describes it, and a PDF I
fetched while looking for it was a different report, a Dagstuhl seminar on error-message human factors, which I skimmed
and do not cite); the Nielsen Norman Group article on 5 users (the 1993 paper behind it not read).

From the earlier files in this folder I read the answers and the parts cited (flow-types.md: answer, section 8 and part
(d); flow-gates.md: answer and a few examples; flow-line-prior-art.md: headings, lessons and the "sketch is wrong" list;
effect-workflow.md: the first answers). I did not read them whole, and I did not read the running index, which did not
exist yet when I started.

Seen only as search results, not opened: PLATEAU's history, the OpenAI custom tools and grammar option, the
enhanced-message studies' results (Becker 2016, Denny 2014), the learnability survey, and the 2022 Hedy journal paper.
The syntax-error figures from large student studies I cite only as quoted in the Hedy paper. Not read at all: the 1996
cognitive dimensions paper, work on how readable visual notations are (the live node graph needs its own pass), and the
Rust RFC for the default error format.
