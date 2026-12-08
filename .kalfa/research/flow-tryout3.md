---
summary: The tryout 2 harness built and checked without a model (parser and checker read count gate, family, race and args; messages name the nearest sheet form; unknown-field and merge-after-split added; 13 reference lines and a data grader), what that already settles for index decisions 14, 27, 28, 29 and C16, and the pilot and matrix ready to run but not run, with $0.00 spent.
---

# Tryout 3: the harness, built; the pilot, not run

Question: [flow-tryout2.md](flow-tryout2.md) asked two things a model must answer: does the checker's message alone fix a
line, and does the severity of "unrouted answer" change how many answers stay unrouted? It listed the harness to build
first. This round builds it and runs everything that needs no model. Every spelling is a placeholder, as in every file
here.

## The answer

**The pilot did not run, and this file says so first.** This job may not spawn an agent or call a model, and no
Anthropic key was set in the shell. So there are no model answers, no token counts and no model dollars. **Spent: $0.00,
0 model runs.** The two questions above are still open for models. What did move is the checker, the messages, the
grader and four decisions.

What I built (in a scratch copy of the prototype; the prototype branch is untouched, see
[what this cannot tell us](#what-this-cannot-tell-us)):

1. **Steps (a) to (c) are done.** The parser and checker read `N of (...)`, `all of (r[*])`, `first of (...) as w stop
   open`, the family `as r[key]` with `r[owners].check`, and the `args` line. Each syntax error names the nearest sheet
   form. `flow/unknown-field` (D25) and `flow/merge-after-split` (D6) exist. Warnings print only when there are no
   errors, and I made that three tiers (lesson 1). About 740 new lines, no tests, one long session.
2. **Step (d) is done.** 13 reference lines (12 tasks plus an added T17) all check with 0 errors in both severity arms.
   The grader compares flow data, not text. It catches the silent wrongs I tried: `3 of 3` for "any two of three", a cap
   of 3 for 2, yes and no swapped.
3. **Step (e) is ready, not run.** The prompt builder, the round 2 feedback builder, the tally and the run log format
   exist. The pilot is eight commands and one model call per cell (see [the pilot, ready](#the-pilot-ready-not-run)).

What it already tells us, with the first two being the ones that change a decision:

- **Decision 14 (unrouted answer as an error) needs a rule it did not have: show errors in tiers.** Without it, one
  structure mistake printed four more errors about answers the line could not route yet. With tiers, the model sees one.
- **Decision 28 (`met` carries shared fields): yes, 70% (up from 55%).** The record keyed by step name makes the natural
  line an error whenever fewer answers are needed than there are steps ("2 of 3").
- **Decision 29 (family key without `$`): I now lean no, 55%.** Keep `$` and refuse a key that shares a name with an arg.
  This flips the index's lean. Why: bare words in args are already literals, so `--who owner` would also mean the text
  "owner".
- **Decision 27 (build the harness, fix messages first): done, and it paid.** The grader's first run found a checker bug
  (a quoted text did not fit `string` at a `stopped` end). A model run would have charged that to the model.
- **C16 (warning or error): changes shape.** The question is less "which word" and more "which tier and with what fix".
  For agents it stays unmeasured.

**What it costs and how sure.** Pilot $0.20 to $0.56; matrix about $4 to $12 (about half with the Batch API); about 3
agent hours more to run it (the build is done). 85% the harness answers the four questions. 70% that decision 14 should
be yes with tiers and a fix in the hint; the agent half is the pilot's job.

## Lessons

Ranked by how much each changes the build. Tags: steal, avoid, open.

1. **steal: show diagnostics in tiers, as TypeScript's compiler does.** It collects syntax errors first, and only "if we
   didn't have any syntactic errors" does it ask for the semantic ones
   ([typescript-go, `GetDiagnosticsOfAnyProgram`](https://github.com/microsoft/typescript-go/blob/main/internal/compiler/program.go),
   read as raw source). Here: tier 1 is what the line says (syntax, names, shapes, gates, families), tier 2 is what it
   leaves out (unrouted answer, unrouted limit), tier 3 is warnings. The `build | review` line printed 1 error plus 4
   unrouted errors; with tiers it prints 1. This is what makes arm B fair: an error about a missing route is noise until
   the routes exist. Extends [flow-tryout2.md](flow-tryout2.md) lesson 4 (warnings behind errors) from two tiers to three.
2. **steal: an unrouted answer of a card is an error, with the fix written out.** Rust makes a missing match arm an
   error and says what to do: "alter your patterns so that every possible value of the input type is matched"
   ([Rust E0004](https://doc.rust-lang.org/error_codes/E0004.html), raw page re-read). The replay still finds 22 of 42
   lines with one (95% interval 38% to 67%). The hint now reads: add `stuck -> stopped`, which does what the run does
   now, said out loud. In a script it copies the shape of the other `stopped` routes. In my literal-reader trace, the
   three lines that had this error needed one more repair step each, and none looped.
3. **steal: name the habit and the replacement at every unexpected token.** Nushell's parser says, for `cmd1 && cmd2`,
   `nu::parser::shell_andand`, and offers `cmd1; cmd2` ([Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html),
   raw page re-read). The parser now keeps the sheet form it is inside (step, route, wait block, count gate, race,
   family, args, mapping) and appends it to any failure, plus a habit table (`&&`, `||`, `|` in a block, `name:`, `for`,
   `if`, `any 2 of`, `stop open` on an answer, `=>`). By my reading, 26 of 26 messages now mark the place, name the cause
   and carry a fix; tryout 2's 13 scored 2 of 13. My reading, not a model's: see lesson 9.
4. **steal: check the reference lines with the checker before any model run.** The first self-grade failed T17 with
   two `flow/end-shape` errors. Cause: a quoted text in a `stopped` mapping was typed as the one value it spells, not as
   a string. A model would have been blamed for it. Fixed (a text with nothing to fit against is a string); 13 of 13
   reference lines now pass, in both arms. Agrees with [flow-tryout2.md](flow-tryout2.md): "the reference lines for T3 and
   T13 to T16 have never been checked by a checker".
5. **steal: `met` carries the fields every counted answer shares, plus `answers`.** Measured with the checker, T13, 2 of
   3 (the table is under [the gate payload](#the-gate-payload-decision-28)). A record keyed by step name types each step
   as possibly missing when fewer answers are needed than steps, so `head: a1.about` is an error. That is
   TypeScript's own rule for a possibly missing value
   ([strictNullChecks](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#null-and-undefined), raw page
   re-read). Conflicts with [flow-gates.md](flow-gates.md) ("`met`'s payload is a record keyed by step name"); agrees
   with [flow-tryout2.md](flow-tryout2.md) proposal 5.
6. **open: keep `$` for a family key and refuse a name clash, or drop it?** Bash binds a loop variable with a bare name
   (`for name in words`, "with name bound to the current word"; [Looping constructs](https://www.gnu.org/software/bash/manual/html_node/Looping-Constructs.html),
   raw page re-read) and reads it with one sigil, `$name`, the same one that reads a positional parameter (the reading
   side is on the manual's parameters page, not re-read). So a bare key in a step's args (`--who owner`) is the odd
   one out: a bare word there is already a literal. The checker test (below) shows both spellings work and that only the
   `$` spelling has a clash, which is one rule to refuse. The model run (arm A against arm D) is the test.
7. **steal: a route back into the split's own step counts as a merge target.** Two `changes -> b.fix` routes after one
   `&` run `b.fix` twice for one push, which is the Multi-Merge pattern
   ([WCP-8](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp8.php), cited by
   [flow-gates.md](flow-gates.md), not re-read). My first version skipped the split's own step to avoid walking loops,
   and so missed exactly this case. The fix walks edges but does not walk past the source. Tested: a line with `changes
   -> b.fix` from a reviewer and `red -> b.fix` from ci is now an error; the 13 references and the 42 old lines raise
   none.
8. **steal: warn when a capped route has no `limit` route (D27).** `flow/unrouted-limit` fires on 5 of the 42 old lines
   (Haiku T1 twice, Opus T1 twice, Sonnet T5a round 2); a sixth capped line, Sonnet's T5a round 1, stopped at a syntax
   error before the checker could look. That matches tryout 1's "6 of 24 capped lines" after its own correction. It is a
   warning, as D27 says, and it prints in tier 3.
9. **avoid: reading my own audit as a result.** The 26-of-26 and the literal-reader trace are the author grading the
   author's messages. A reader that does exactly what the hint says is a lower bound on a careful model, not a model.
   Repair is limited by the feedback ("self-repair is bottlenecked by the model's ability to provide feedback";
   [Is Self-Repair a Silver Bullet?](https://arxiv.org/abs/2306.09896), abstract re-read), which is why the messages
   were fixed first, and also why only runs can say if they are good enough. Report intervals, not ranks
   ([Adding Error Bars to Evals](https://arxiv.org/abs/2411.00640), abstract re-read only).
10. **steal: halve the matrix with the Batch API, and log every run.** Batch gives "a 50 percent discount on both input
    and output tokens" ([Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), raw page, read today).
    Round 2 needs round 1's answers, so it is two batches per cell, not one. Model ids to pin, from
    [the models overview](https://platform.claude.com/docs/en/about-claude/models/overview): `claude-haiku-5-5`,
    `claude-sonnet-5-5`, `claude-opus-5-5`. The same page says Claude 4.7 and later tokenizers make "approximately 30%
    more tokens for the same text", so I count prompts at the high end.
11. **open: `stop open` is usable only on programs whose card has a `drop` input.** Of the six cards, two have one
    (`review`, `ask`, added here). On `ci` the checker says `flow/stop-needs-withdraw-input`, as planned. If most
    programs lack `drop`, the race spelling is rarely the one a model can use, and T15 measures only the two that have it.
    See [flow-gates.md](flow-gates.md), "withdraw".

## What I built, area by area

### The parser (`fabsh/parse.ts`, 313 to 487 lines)

- New statements: `args --ticket integer ; ...`, a gate (`2 of (a, b, c).approved as q { ... }`, `all of (r[*])...`,
  `first of (a, b) as w stop open { ... }`). New step parts: `as r[owner]` (a family) and a target `r[owners].check`.
  `(`, `)` and `*` are tokens now. Comments and `[]` as before.
- **The nearest-form rule.** One variable holds the form being read. Any `fail(...)` appends it. That is the whole of
  D28's "any unexpected token gets the nearest sheet form", about 40 lines. The habit table is a second 25 lines and is
  keyed on the unexpected token plus the form: `&&`, `||`, `|` in a wait block, `name:` at the start of a statement,
  `for`/`foreach`/`while`/`if`/`else`/`then`, `any`/`quorum`/`majority`, `stop` and `open` out of place, `(`, `=`, `'`,
  `!`, `#`.

### The checker (`compose/check.ts`, 551 to 831 lines)

- **Gates** become steps with a made-up card, so a gate's routes use the same code as any step's. A count gate has
  `met` and `unmet`, an `all of` gate adds `empty`, and a race has the union of its members' answers. A gate consumes
  every answer of its members, so a member's `no` is not "unrouted". Errors: `gate-answer`, `gate-count`,
  `gate-family`, `stop-needs-withdraw-input`, `stop-open`, `gate-path` (a mapping that names a step inside `met`).
- **Families.** `family-send` (a family sent to without keys, a plain step sent to with keys, keys that are not a
  list), `family-key` (an item that is not what the arg reads), `family-key-unused`, `family-key-sign`,
  `key-shadows-arg`.
- **D25** `flow/unknown-field`, listing the receiver's fields. **D6** `flow/merge-after-split`. **D27**
  `flow/unrouted-limit` (warning). **D15** `flow/arg-undeclared` and `flow/arg-unused`, off unless a line has an `args`
  line or the option says it is required. **D14** `flow/unrouted-answer` takes its severity from an option and writes
  the fix in the hint.
- **`visible(diagnostics)`** is the three-tier rule: tier 1 errors, else tier 2 errors, else everything.
- **Flow data** gained `max` and `each` on a send, `family` on a step, `gates`, and the script's `args`.
- The old behavior is intact: replaying the 78 earlier answers gives the same 22 of 42 lines with an unrouted answer
  (18 `b.stuck`, 4 `l.stopped`), the same one syntax error, the same one end-shape error, and no new error of any kind.

### The grader (`t3/grade.ts`, `t3/refs.ts`)

- A line is **right** when the checker finds 0 errors and its flow data equals a reference's. Data is made canonical
  first: steps renamed by program and args, sends sorted, a plain `-> stopped` dropped (it only says out loud what an
  unrouted answer does), join paths renamed. Several references are allowed per task.
- Verdicts: `right`, `wrong-line`, `silent-wrong` (0 errors, matches nothing, and a line for a `cannot` task), `false-cannot`,
  `false-ask`, `right-cannot`, `right-ask`, `wrong-cannot`, `wrong-ask`. T5b is graded against a `land` made from the
  reference T5a, so one wrong T5a does not make T5b wrong.
- The tally gives, per arm, tier and round: answers right with a Wilson interval, silent wrongs (and those on the
  `cannot` group), lines with an unrouted answer, false-ask rate, fix rate per code, and run agreement per task. I ran it
  on the 78 old answers as a smoke test only (the old sheet cannot score T3 and T6 as lines), and it ran clean.

### The prompt and feedback builders (`t3/brief.ts`, `t3/feedback.ts`)

- The prompt is the tryout 2 appendix sheet, the cards (with `drop` added to `review` and `ask`), T1 to T16, and
  optionally T17. It reads the sheet and the cards out of [flow-tryout2.md](flow-tryout2.md) and
  [flow-tryout.md](flow-tryout.md), so there is one copy of the text. Size: 9,531 characters for arm A, 9,511 for B,
  9,530 for D. That is about 2,400 tokens by characters over four, and about 3,100 if the 30% tokenizer note applies.
- Round 2 feedback is the checker's tiered output for every answer that has something to show, no note. Arm C gets
  only "this line has an error; fix it".

## The numbers that need no model

### The message audit, again (tryout 2's 13 lines, plus 15 new ones)

P is the place, C the cause in sheet words, F the fix or an honest "none". By my reading.

| Line | Before | Now |
| --- | --- | --- |
| H1 `land: ...` | syntax, no cause, no fix | "a line has no name"; start with the first step |
| H2 `&&` | syntax, `;` only listed | "`&&` is not fabsh"; use `;`, or `&` to send to several |
| H3 `a \| b` | right, but 3 warnings after | right, and tier 2 holds back the rest |
| H4 meaning | right | unchanged |
| C1 `2 of (...)` | "a character fabsh does not read" | **valid line** |
| C2 `{ a \| b -> ... }` | syntax, no cause | "`\|` is not an or"; `first of`, or one route each |
| F1 `r[owners].check` | syntax | **valid line** |
| F2 `for ...` | syntax | "`for` is not allowed here"; a family is the loop |
| R1 two `approved -> done` | silent | `merge-after-split`, names both branches |
| R2 `stop open` on an answer | syntax | says it goes after a race's name |
| U1 made-up field | silent | `unknown-field`, lists `commit`, `title` |
| W1, W2 unrouted | words only | words plus `add stuck -> stopped` |

New lines, all graded pass: `any 2 of`, no parentheses, a gate with no `.answer`, a count over the number of steps, a
race with `.answer`, `stop open` over `ci`, a family sent to without keys, `$owner` where bare is the rule, a key no arg
reads, keys that are not a list, a `$name` not on the `args` line, a script with no `args` line, `if`, `=>`.
So: **26 of 26 pass the three tests** against 2 of 13 before. Two lines became valid.

### A literal reader (a stand-in for "does the message alone fix a line")

For 13 wrong lines I wrote, step by step, the line a reader would write by doing exactly what the message and hint say,
and ran each through the checker (arm B, error severity).

- **10 of 13 reach "no errors" after one repair.** C2, R1b, U1, G3, G5, G6, F4, F3, A2 and W1.
- **3 of 13 need two** (H1, H2, H3), because the second step reveals the unrouted answers. Under arm A (warning) they are
  done after one.
- **None loops.** In tryout 2 the `land:` line looped between two syntax errors; now its first message names the fix.
- One cascade I fixed on the way: a gate with no `.answer` also reported "q.met has no field `commit`". A broken gate
  now skips its routes.

This is not a model. It says the messages do not trap a careful reader. It cannot say how a model reads them.

### The unrouted answer, replayed

- Under the new checker the 78 old answers give 22 of 42 lines with an unrouted answer, as before. Under error severity
  the same 22 lines would fail their first check. (My replay counts 20, because two T5b lines lose their `land` when
  T5a has an error; that is the script cascade, not a different rule.)
- Tier 2 means a line with a structure error and 22 unrouted answers still shows the structure error only.

### The gate payload (decision 28)

T13, 2 of 3, checker only. `m.go` needs `head`.

| Payload | Line | Result |
| --- | --- | --- |
| shared plus `answers` | `head: about` | 0 errors |
| shared plus `answers` | `head: a1.about` | `gate-path`: a1 may not be one that answered; read `about`, or `answers` |
| keyed by step | `head: about` | `mapping-path`: no field `about`; fields are `a1`, `a2`, `a3` |
| keyed by step | `head: a1.about` | `route-shape`: `head` may be missing |
| keyed by step, 3 of 3 | `head: a1.about` | 0 errors |

The keyed record works only when every step must answer, which a block already says. For "any two of three" it forces a
guess or `answers`. The rounds-keyed-by-push rule in [flow-gates.md](flow-gates.md) is why the shared field is
safe: every counted answer is about the same push, so `commit` is one value.

### The family key sign (decision 29)

A script with its own arg `owner` and a family keyed `owner`.

| Mode | Key written `owner` | Key written `$owner` |
| --- | --- | --- |
| bare | accepted | error: write it without `$` |
| `$` | error: write it with `$` | accepted, but `$owner` in another step is the arg: now `key-shadows-arg` |

So `$` costs one new rule, and the bare spelling costs a rule that a bare word means the key only inside an `as r[key]`
step. I count the second as the worse trade: a person reads `--who owner` as the text "owner". 55% sure; it needs the
model run, because the T14 and T17 answers say what a model writes.

## The pilot, ready, not run

Cost, estimated first, from the real prompt size. Prices from the [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing)
page, read today: Haiku 5.5 $0.10 and $0.50, Sonnet 5.5 $2 and $10, Opus 5.5 $4 and $20 per million input and output
tokens. Per cell, two rounds: about 10,000 input and 4,600 output tokens, plus up to 12,000 output if a model thinks.

| What | No thinking | With thinking | With Batch |
| --- | --- | --- | --- |
| One run of the three tiers (the pilot, arm A) | $0.20 | $0.56 | $0.10 to $0.28 |
| Arms A, B, C, 5 runs each | $3.00 | $8.40 | $1.50 to $4.20 |
| Arm D, 5 runs, tasks T5, T6, T14, T17 only | $0.50 | $1.40 | $0.25 to $0.70 |
| A second repair round, A, B, D | about 40% more | about 40% more | |
| **Total with the pilot** | **about $4 to $6** | **about $10 to $16** | **about $2 to $8** |

The total with thinking is above tryout 2's $12 bar. **Tell the owner before the matrix if the pilot's token counts
push it past $12.** Run without thinking first. Whether thinking changes the answers is unknown, and allowing it later is a
one-line change.

Commands, per cell, from the `compose` folder of the scratch copy (names are placeholders):

1. `node t3/brief.ts A > a.prompt.txt` (and `B`, `C`, `D`). C uses A's sheet.
2. One call per tier, no tools, no repo. Save the model's text as `A.sonnet.1.r1.txt` (arm, tier, run, round), and the
   response's `usage` plus the model id and dollars as a line in `runs.csv`
   (`arm,tier,model_id,run,round,input_tokens,output_tokens,usd`).
3. `node t3/feedback.ts A A.sonnet.1.r1.txt > fb.txt`. Round 2 prompt is the brief, the round 1 answers, `fb.txt`, and
   "repeat every answer, changing only what needs it".
4. Save round 2 as `A.sonnet.1.r2.txt`. If the tally shows errors, a round 3 is the same step.
5. `node t3/tally.ts <folder>`.

Pilot order: arm A, one run per tier, then read the tally before arm B. The pilot passes if the harness ran with no
manual fixing; its numbers are for the harness, not the language.

### Predictions, rewritten and written before any run

[flow-tryout2.md](flow-tryout2.md) had eight. **None can be scored now.** The checker work changes three of them, so the
list to score later is below. Confidence is mine.

| # | Prediction | Sure |
| --- | --- | --- |
| P1 | Semantic messages (`unknown-field`, `route-meaning`, `unknown-answer`, `gate-path`) are fixed in one round at 90% or more, in all tiers. | 75% |
| P2 | Syntax messages with a form and a habit (H1, H2, C2, F2, R2, the gate habits) are fixed in one round at 80% or more in Sonnet and Opus, and 60% or more in Haiku. (Replaces tryout 2's "60% or less", which was for messages that had no cause.) | 65% |
| P3 | Arm C fixes less than arm A on P1's codes by at least 20 points. | 60% |
| P4 | Unrouted answers in round 1: arm B at most 30% of lines, arm A near 50%. | 60% |
| P5 | After round 2, arms A and B both fix at least 80% of shown unrouted answers. | 65% |
| P6 | T3 and T6 (copies) are right at least 4 of 5 in all tiers; T13 to T15 (transfer) at least 3 of 5 in Sonnet and Opus. The weakest is the `met` payload. | 55% |
| P7 | T8 and T16 get `ask` at least 4 of 5 in Haiku and Sonnet, and Opus at 3 of 5 or less. False asks under 5%. | 50% |
| P8 | T14 or T17 in arm A has a clash or a wrong sign in at least one answer; arm D has fewer. | 45% |

P8 was 40% for "collides", and is now framed by what the checker can see. P4 now has a support: the replay's 52% was
measured with a sheet that never mentioned warnings.

## Proposals for our language

All spellings are placeholders. Costs are files, lines and agent hours.

1. **Print diagnostics in three tiers.** Tier 1 errors about what the line says, tier 2 errors about what it leaves
   out, tier 3 warnings; show the first non-empty one. About 8 lines (done in scratch, `visible`). **Extends**
   [flow-tryout2.md](flow-tryout2.md) proposal 4 (warnings only when no errors); **agrees** with
   [flow-language-index.md](flow-language-index.md) decision 32 and answers part of C27.
2. **Decision 14: yes, as a tier 2 error for a card's own answers, with the fix in the hint.** Reserved answers stay
   under D27. About 40 lines (done). **Agrees** with [flow-tryout2.md](flow-tryout2.md) proposals 2 and 3.
3. **Decision 28: `met` carries the shared fields plus `answers`.** About 60 lines (done, with the keyed form behind an
   option for comparison). **Agrees** with [flow-tryout2.md](flow-tryout2.md) proposal 5; **conflicts** with
   [flow-gates.md](flow-gates.md)'s record keyed by step name, which is only right for "all of".
4. **Decision 29: keep `$` for a family key, and make a key that shares a name with a script arg an error.** About 10
   lines (done). **Conflicts** with [flow-tryout2.md](flow-tryout2.md) proposal 6 and with the index's lean on D29;
   **agrees** with [flow-gates.md](flow-gates.md) (`$owner`). Revisit after arm A against arm D.
5. **Treat a route back into the split's own step as a merge target (D6).** About 25 lines (done). **Extends** the D6
   wording in [flow-language-index.md](flow-language-index.md): the check is on the source step too, not only on the
   steps after it.
6. **Make `visible` the single entry point for printing.** The checker returns every diagnostic; a person's shell and
   an agent's prompt both print through one function, so the tier rule is not copied. About 10 lines.
7. **Add one line to the sheet, only if the pilot shows it needed:** "`stop open` works only for a program whose card has
   a `drop` input." Costs 1 line; today the checker's message already says it.
8. **Keep T17 in the matrix.** One task that has a `$ticket` and a family key together; it is the only place D29 can
   show a model's collision. 1 task, about 80 tokens a prompt.
9. **Where the harness goes.** Keep it on the prototype branch until the gates work lands; then the parser and checker
   parts (about 490 lines here) become the first slice of that work. The grader, builders and tally (about 250 lines)
   stay in the test package. **Agrees** with [flow-tryout2.md](flow-tryout2.md) proposal 9 ("borrow the first 450
   lines"): the build came to about 490 lines for (a) to (c), and 740 with the harness, without tests.

## Sources by area

**Staging diagnostics.** [typescript-go `program.go`](https://github.com/microsoft/typescript-go/blob/main/internal/compiler/program.go):
read as raw source, the function `GetDiagnosticsOfAnyProgram`. It is a port of the compiler, read from the `main`
branch today, so line numbers may move.

**Missing cases as errors, no warnings.** [Rust E0004](https://doc.rust-lang.org/error_codes/E0004.html) and the
[Go FAQ](https://go.dev/doc/faq) ("if it's worth complaining about, it's worth fixing in the code"), both raw pages,
re-read.

**Habit errors.** [Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html), raw page, re-read.

**A possibly missing value.** [TypeScript handbook, everyday types](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#null-and-undefined),
the `strictNullChecks` passage, raw page. **A loop variable's name.**
[Bash manual, looping constructs](https://www.gnu.org/software/bash/manual/html_node/Looping-Constructs.html), raw page.

**Feedback and repair.** [Is Self-Repair a Silver Bullet?](https://arxiv.org/abs/2306.09896), abstract re-read.
[Self-Debug](https://arxiv.org/abs/2304.05128), abstract page only this round (its feedback-types passage was read in
tryout 2). [Adding Error Bars to Evals](https://arxiv.org/abs/2411.00640), abstract re-read, not the paper.

**Multi-merge.** [WCP-8](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp8.php), cited by
[flow-gates.md](flow-gates.md); not opened this round.

**Prices, ids, tokenizer note.** [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing) and
[models overview](https://platform.claude.com/docs/en/about-claude/models/overview), both fetched today as raw
Markdown.

**The prototype.** `kalfa/program/prototype/compose/` on branch
[umut/prototype-program-entity](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/compose):
`learn.ts`, `check.ts`, `agent-runs/`, read and run; the parser is `kalfa/program/prototype/fabsh/parse.ts`. Not
changed.

## What this cannot tell us

- **It ran no model.** The pilot and the matrix are not run, so "does the message alone fix a line" and "does severity
  change how many answers stay unrouted" are still unanswered for models. Everything under "the numbers that need no
  model" is a checker fact or my reading. 0 of 8 predictions are scored.
- **The harness is in a scratch folder, not in the repo.** This job may write one file, so the 740 lines live in a
  temporary copy of the prototype (the run's scratch folder, under `w/prototype/`: `fabsh/parse.ts`,
  `compose/check.ts`, `compose/script.ts`, `compose/friends/a-t3.ts`, `b-t3.ts`, and the `compose/t3/` folder). A reboot
  can clear it. Someone must copy it onto the prototype branch before the pilot. This is the one real blocker.
- **The audit and the literal reader are mine.** I wrote the wrong lines, the fixes and the grades, and I am kind. The
  15 new lines were chosen after I knew what the checker says.
- **The reference lines are mine too.** A line a model writes that is right and differs in shape from a reference (for
  example a second join block) is graded `silent-wrong`. More than one reference per task is allowed; I wrote one each
  and expect to add some after the pilot.
- **The checker is the grader.** A bug in it, like the end-shape one I found, shapes the score. The 13 references and the
  42 old lines give no sign of another, which is a small sample of lines.
- **`merge-after-split` reads routes, not time.** It walks plain routes from the branches of one `&`. A `done` reached
  from two branches is an error too, which is my choice: a person who wants a race should write `first of`. Gates and wait
  blocks are joins and are not walked.
- **The gate typing of `first of` takes the first member's type for a repeated answer name.** If two members answer
  `approved` with different fields, the checker does not say so. Not tested.
- **Keyed `met` is optional only for count gates.** I did not model `all of` keyed by family key.
- **Cost numbers are estimates** from characters over four, scaled by the tokenizer note. The first real token counts
  replace them. The Batch API is a 50% discount per its price page; I did not check its limits (batch size, wait time).
- **No person was tested**, as in [flow-tryout.md](flow-tryout.md).

**Sources I could not read, or read only in part.** Self-Debug, Self-Repair and Adding Error Bars to Evals: abstract
pages only. The typescript-go source: two functions of one file, not the whole compiler. WCP-8: not opened. The pricing
and models pages: raw Markdown, read in the parts quoted. The Bash manual's parameter-expansion page, where `$name`
reading is defined: not opened. Stack-ranking of the earlier papers on feedback types is cited from
[flow-tryout2.md](flow-tryout2.md) and not repeated.
