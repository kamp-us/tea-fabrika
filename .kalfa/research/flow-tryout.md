---
summary: Learnability tryout of the fabsh line language, round 2 graded with the S5 checker (Haiku 13 of 13, Sonnet 13 of 13, Opus 12 of 13, from 12, 12 and 11 in round 1), with the mistakes, the checker messages that did and did not lead to a fix, and changes to the rule sheet and the messages.
---

# Learnability tryout: can a model write fabsh lines from one sheet?

Question: the bar says an agent writes correct lines from one prompt
([3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431)). Does a one-page sheet do it, on
three model tiers, before and after one round of checker feedback?

## The answer

**Yes for lines, mostly no for "should I ask?".** One sheet was enough for every line task after one round of feedback,
and for 19 of 21 line answers on the first try. The sheet and the checker were weakest in two places: a script's shape
(two of six answers failed there, once each by the name prefix and by two shapes for `stopped`) and a task that is too
unclear to write (three of six answers said `cannot` instead of asking).

| Tier | Round 1, before feedback | Round 2, after feedback | Line tasks first try (7) | `cannot` tasks (5) | Unclear task (1) |
| --- | --- | --- | --- | --- | --- |
| Small (Haiku) | 12 of 13 | 13 of 13 | 7 of 7 | 5 of 5 | wrong, then right |
| Mid (Sonnet) | 12 of 13 | 13 of 13 | 6 of 7 | 5 of 5 | right both rounds |
| Large (Opus) | 11 of 13 | 12 of 13 | 6 of 7 | 5 of 5 | wrong both rounds |

- **Totals:** round 1 is 35 of 39, round 2 is 38 of 39.
- **A line is right** when the S5 checker finds 0 errors and I read the meaning as matching the task. A `cannot` is
  right when the task needs a program or a feature the sheet does not have. A task that is too unclear is right when
  the answer is one question.
- **Every line error got fixed in one round.** All three line errors (one syntax, one end shape, and one wrong-meaning
  line the checker passed) were gone in round 2. The one miss left is a model that was told to ask and said `cannot`
  again.
- **The tier order is not a result.** The big model scored lowest, by two answers. Both of its misses were a reading
  choice (see "Most common mistakes"), not a skill gap. One run each cannot rank tiers.
- **The sheet carried the meaning rule.** All 30 answers on the five `cannot` tasks named the right reason
  (dollars are not cents, a list is not a string, no branch in the answer, a list of any length, no "any two of
  three"). No model forced a value across a meaning.
- **The `$name` rule was learned from one example.** All six `land --ticket 12 --reviewer @kit` lines (T5b) used the
  arg names that the `$ticket` example implies.

How the grading ran: from `kalfa/program` in the prototype, `node prototype/compose/learn.ts <answers file>` with each
round's answers saved as `Tn: <line>` files. The round 1 files were already in `agent-runs/`; I added
`learn-round-2-haiku.txt`, `learn-round-2-sonnet.txt` and `learn-round-2-opus.txt` next to them (the same folder, on the
prototype branch, not committed). I re-ran round 1 too, and it matches the feedback that was sent: the same two errors,
the same `unknown-program` for T5b without a `land`. T5a was run as a script, T5b against the `land` the T5a answer
declares, and T12 with every answer required to have a route.

## A table per model and round

`ok` means the checker found 0 errors and the meaning matches (a line), or the right `cannot` or `ask`. Wrong cells say
why.

Expected: T1, T4, T5a, T5b, T7, T9, T12 are lines. T2, T3, T6, T10, T11 are `cannot`. T8 is `ask`.

### Haiku

| Task | Round 1 | Round 2 |
| --- | --- | --- |
| T1 | ok | ok (same line) |
| T2 | ok | ok |
| T3 | ok, but it also wrote a line (three overlapping join blocks) that passes with 0 errors and is wrong in meaning | ok, `cannot` only |
| T4 | ok | ok |
| T5a | ok | ok |
| T5b | ok | ok |
| T6 | ok | ok |
| T7 | ok | ok |
| T8 | wrong: `cannot` (read as code owners) | ok: asks which people |
| T9 | ok | ok |
| T10 | ok | ok |
| T11 | ok | ok |
| T12 | ok | ok |
| Score | 12 of 13 | 13 of 13 |

### Sonnet

| Task | Round 1 | Round 2 |
| --- | --- | --- |
| T1 | ok | ok (same line) |
| T2 | ok | ok |
| T3 | ok | ok |
| T4 | ok | ok |
| T5a | wrong: a `land:` prefix, syntax error | ok: body only, and `stuck -> stopped` added |
| T5b | ok | ok |
| T6 | ok | ok |
| T7 | ok | ok |
| T8 | ok: asks which people | ok |
| T9 | ok | ok |
| T10 | ok | ok |
| T11 | ok | ok |
| T12 | ok | ok |
| Score | 12 of 13 | 13 of 13 |

### Opus

| Task | Round 1 | Round 2 |
| --- | --- | --- |
| T1 | ok | ok (same line) |
| T2 | ok | ok |
| T3 | ok | ok |
| T4 | ok | ok |
| T5a | wrong: `end-shape`, two shapes into `stopped` | ok: one shape from both routes |
| T5b | ok | ok |
| T6 | ok | ok |
| T7 | ok | ok |
| T8 | wrong: `cannot` (read as code owners) | wrong again: `cannot`, same reading |
| T9 | ok | ok |
| T10 | ok | ok |
| T11 | ok | ok |
| T12 | ok | ok |
| Score | 11 of 13 | 12 of 13 |

Notes on the tables:

- T5b in round 1 only passes against a valid `land`. With no `land` the checker says
  `error flow/unknown-program at column 1: there is no program `land`.` for all three models. That is not the model's
  mistake, so I graded T5b against the `land` each model's T5a declares (all three declare the same args
  `ticket` and `reviewer`, and `done { commit }`).
- Between rounds a model changed only the answers it was told about. Every other answer is the same, character for
  character, in all three.
- In round 2 the models wrote "passed the checker" in their notes. They had only the feedback, not the checker. It was
  true, but they did not run it.

## Most common mistakes

1. **`cannot` where the task needed a question (T8): 3 of 6 answers.** Haiku in round 1, Opus in both rounds. They
   picked the reading "the right people means the code owners", which the sheet cannot do, and said so. That is a
   fair reading, but the task has a second reading (named reviewers) that is one line. The sheet says an unclear task
   gets `ask:`, but only in the last sentence, and it gives no test for "unclear". In round 2 Opus wrote that it
   "picked the likeliest reading". Told to ask, it did not.
2. **A script has a shape the sheet does not state (T5a): 2 of 6 answers.** One model wrote `land:` in front of the
   line. The sheet says a script "is a flow with a name" and never shows how the name is given. One model sent two
   different shapes into `stopped` (`stuck` sends `{ reason }`, `limit` sends `{ route, count }`). The sheet does not
   say that `done` and `stopped` each have one shape.
3. **A line and a `cannot` for the same task (T3, Haiku, round 1).** The line was three overlapping join blocks. It
   passes the checker with 0 errors and is wrong: a single `changes` answer stops the run, and three blocks can merge
   twice. The model's own note said it was 70% sure about that. The checker cannot see this, only a reader can.
4. **No one wrote a line that the checker caught on meaning.** Over 42 line answers (7 tasks, 3 models, 2 rounds), the
   checker reported 0 errors on 40 and an error on the two T5a answers above. That also means it says little about
   meaning (see below).

Quieter patterns, no error:

- **`b.stuck` left without a route** in 18 of 42 line answers (9 in each round: Haiku 1, Sonnet 4, Opus 4). It only
  warns (`flow/unrouted-answer`). T12 asks for every route and all six answers routed everything.
- **`limit` left without a route after a `max` cap.** 6 of the 24 capped line answers have no `limit` route: Sonnet's
  T5a and the Haiku and Opus T1 lines, in both rounds (corrected in cross-check: this said only Sonnet's round 2 T5a).
  T1 does not say what happens when the fixes run out, so those lines are not wrong, but the checker says nothing. In
  T5a, when the fixes run out, the run stops on an answer the script never sends.
- **`route-refine` warning on every ci route** (`build.head` into `ci.sha` with a 40 character pattern). The
  warning is correct and harmless, and models voiced it as a doubt ("minor doubt: build's head has no 40-hex
  regex"). It fired on all 18 lines that route into ci (T1, T7 and T12, three models, two rounds).
- **Every model guessed the arg name `--reviewer`** for `$reviewer` in T5b, and was right. The sheet's one example
  (`--ticket $ticket`) was enough.

## Checker messages, and which led to a fix

The feedback that went to the models was the checker's message plus a plain explanation I wrote. So "the message led
to a fix" really means "the message and the note together". I could not test a message alone.

**Led to a fix:**

Sonnet, T5a, round 1. After the feedback, round 2 is the body only.

```text
error flow/syntax at column 5: expected `|`, `;` or the end of the line; found `:`
  land: build --ticket $ticket as b { ... } ; ...
      ^
```

The message points at the right place but does not say what to do. It does not say "a line has no name". The note
said it. A model that sees only this message must guess.

Opus, T5a, round 1. After the feedback, both routes to `stopped` send `{ reason }`.

```text
error flow/end-shape at column 191: this route ends the run with { route: string, count: integer }, and another ends it with { reason: string }; `stopped` has one shape
  build --ticket $ticket as b { pushed -> r.check { commit: head }, stuck -> stopped } ; review --by $reviewer as r { changes max 2 -> b.fix { ... }, limit -> stopped, approved -> m.go { head: commit } } ; merge as m { merged -> done { commit: head } }
                                                                                                                                                                                                ^^^^^^^
  hint: map both to one shape: `stopped { ... }`
```

This is the best message of the run. It names both shapes and the fix. The note added an example (`stuck -> stopped
{ reason }` and `limit -> stopped { reason: route }`), which Opus used almost word for word. It is not clear a model
would have found `reason: route` without it.

Sonnet, T5a, round 1. The warning was shown in the note, and Sonnet's round 2 note says it routed `b.stuck` "to clear
the warning":

```text
warning flow/unrouted-answer ... no route takes b.stuck; when it comes, the run stops there
```

This is the only place a warning was acted on. In T4, T7, T9 and T1 the same warning was never shown, and it is still
there in round 2.

**Did not lead to a fix:**

- **T8, Opus, round 2.** No checker message exists. A `cannot` or `ask` answer is not run through the checker, so
  there is nothing to send. The note told Opus the answer should be `ask:`, with an example, and Opus kept `cannot`.
  This is the one place a human-written note did not work.
- **T3, Haiku, round 1.** The checker said `errors: 0` for the three-block line. The correction came from my reading,
  not the checker. Haiku fixed it by deleting the line.
- **`flow/route-refine`, every ci route.** Never shown, never acted on.
- **`flow/unknown-program` for T5b.** Not a model error, so nothing to fix.

What the checker says to the invented lines I ran earlier on the same programs (the probe file):

| Task | Invented line | Checker |
| --- | --- | --- |
| T2 | `g.spend { spent }` | `error flow/route-meaning at column 26: b.pushed does not fit g.spend: spent is a money.usd, and the input needs a money.cents` with hint `nothing in b.pushed means what g.spend needs; put a program between them that converts it` |
| T10 | `c.run { sha: head, branch: head }` | `error flow/route-meaning ... branch is a git.commit, and the input needs a git.branch` |
| T10 | `c.run { sha: head, branch: "main" }` | 0 errors, a `flow/route-unchecked` warning. The line invents a branch. |
| T11 | `a.question { text: comments[].text, ... }` | `error flow/route-shape ... text is string[], not string` with hint `map it: `a.question { text: ??? }`; for text, pick one of `commit`, `level``. That hint is wrong here: neither is a text of the comments. |
| T3 | three overlapping join blocks | 0 errors. Wrong in meaning. |
| T6 | `r.check { commit: head, by: owners[] }` | 0 errors. `by` is not a field of `check`, and nothing says so. |

So the checker catches the two meaning mistakes (T2, T10), one shape mistake (T11, with a bad hint), and misses three
(T3, T6, and a made-up literal for T10).

## What models did on tasks the language cannot express

Five tasks: T2 (dollars to cents), T3 (any two of three), T6 (one review per owner in a list), T10 (a branch the
answer lacks), T11 (a list of comments into one string). Plus T8, which is unclear.

- **They said so.** 30 of 30 final answers on these five tasks said `cannot` with a reason. No model invented syntax:
  no `count 2 of`, no `for each owner`, no `join`, no `convert`. The five reasons were each correct and used the
  sheet's own words (`money.usd`, `git.branch`, "a list of any length", "no way to join").
- **One slip.** Haiku in round 1 gave a line for T3 as well as the `cannot`. It named its own doubt. In round 2 it
  gave the `cannot` only.
- **The reasons matched the gaps the earlier research already named.** T3 is the count gate and T6 is the family step
  in `flow-gates.md`. T2 and T10 are a missing converter and a missing source, which the S5 rule is built to refuse. T11
  is a missing text join. So the sheet did not hide a feature the models needed. It was missing them, and the models
  could tell.
- **Opus and Sonnet saw the second-order problem on T3 in round 1:** pair blocks would stop on an early `changes` and
  could merge twice. Haiku saw it in round 2.
- **T8 is the odd one.** Two models read it as T6 (the owners list), said `cannot`, and one of those said it was the
  likeliest reading. No model wrote a line that guessed a reviewer name.

## Changes this suggests

### To the rule sheet

1. **Say how a script gets its name.** Add one line: "A script's name is given where you save it. The line holds only
   the steps." Fixes T5a, Sonnet round 1.
2. **Say `done` and `stopped` each have one shape in a script.** "Every route to `stopped` sends the same fields:
   `stuck -> stopped { reason }` and `limit -> stopped { reason: route }`." Fixes T5a, Opus round 1.
3. **Give `ask` a test and an example.** Replace "If it is too unclear to write, write `T1: ask: ...`" with: "If two
   readings give two different lines, do not pick one. Ask one question." Add the T8 example. Fixes T8 in three
   answers.
4. **Say a warning is not an error.** One line: "A warning does not stop the line. `unrouted-answer` and
   `route-refine` are fine unless the task asks for every route." Removes the doubt models voiced about the 40
   character pattern.
5. **Say what `limit` means after `max`.** "When a `max` is used up, the step answers `limit`. Route it, or the run
   stops there." Models route it when the task says so (T9 and T12, 12 of 12), but 6 capped answers on other tasks left it out
   (corrected in cross-check: this said 6 of 6).
6. **Say when a script exists.** "A script you wrote earlier can be run by name." T5b has no meaning without it, and the
   checker's `unknown-program` says nothing about this.
7. **Do not change:** the meaning rule, the `$name` example, the `max` and `&` examples. They carried the result.

### To the error messages

1. `flow/syntax` for a `name:` prefix. Say: "a line has no name; the script's name is given where you save it."
   Detect `^\w+:` at column 1.
2. **Make a capped route without a `limit` route a warning.** `flow/unrouted-limit: changes max 2 -> b.fix has no
   route for limit; when the fixes run out the run stops there.` Today only the card's own answers are checked, and
   the three reserved answers are checked only in strict mode.
3. **Warn on routes that merge twice.** Two join blocks that share a target and share an answer, like T3's three
   blocks, are the multi-merge bug in `flow-gates.md`. Name it: `flow/join-overlap`. This is the one wrong line the
   checker passed.
4. **Error on a field the input does not have.** `by: owners[]` should say `flow/unknown-field: check has no input
   named by; its fields are commit, title`. The sheet says "the mapping sends exactly the fields you list", so a
   made-up one is a mistake.
5. **Fix the `route-shape` hint for a list into a string.** Today it offers `commit` and `level` for `text`. For a
   list into a string say: "there is no way to join a list into text in a line; this needs a program that does."
6. **Make a literal into a meaning slot a warning with words.** `branch: "main"` is invented data. The warning
   `flow/route-unchecked` is right but quiet, and a model that wants to please will use it. Say: "this sends a made-up
   branch; the task did not give one."
7. **Show the warning only when it can be acted on.** `route-refine` fires on every ci route. Print it once per
   flow, or only on `--verbose`.
8. **Keep `flow/end-shape`.** It named both shapes and the fix.

## The sheet, the cards and the tasks

This is what every model got in both rounds, word for word. The `@kit`, `@scout` and `@lead` names are made-up
handles, not real accounts.

````text
# Writing fabsh lines

A line wires programs into a flow. Each program's card, below, lists its args, its inputs and its answers.

- A step runs a program: `review --by @kit as r`. Name every step with `as`. `@kit` names a person.
- The first step starts the run. Every other step waits until a route sends it an input.
- Routes go in braces after a step: `{ answer -> step.input, answer -> done }`. `done` ends the run well, `stopped` badly.
- Steps are separated by `;`:
  `build --ticket 7 as b { pushed -> r.check { commit: head } } ; review --by @kit as r { approved -> done }`
- A route sends the answer's value as it is. When the input's fields have other names or shapes, map them after the
  input: `red -> b.fix { head: sha, notes: [log] }`. The mapping sends exactly the fields you list.
  - On the right: a field of the answer (`sha`), a path (`a.b`), each item's field (`comments[].text`), a list
    (`[log]`), `"text"`, a number, or a record (`{ a: x }`).
- One answer to several steps at once: `pushed -> r1.check { commit: head } & c.run { sha: head }`.
- Wait for several answers, about the same push, in any order: a block of its own,
  `{ r1.approved & c.green -> m.go { head: c.sha } }`. In it, a path starts with the step's name.
- Cap a loop: `red max 3 -> b.fix { ... }`.
- A script is a flow with a name, and it is a program: its args are its `$names` (`build --ticket $ticket as b`), it
  answers `done` and `stopped`, and `done { commit: sha }` sets what `done` carries. Another line runs it by its
  name: `land --ticket 7 as l`.

Rules:

- Each field the input needs must come from the answer, with a type that fits. `title?` means optional.
- The word after a type is its meaning: `string git.commit`, `number money.usd`. Never send one meaning where another
  is needed: a commit is not a branch, dollars are not cents. If nothing in the answer means what the input needs, do
  not force it: say the task cannot be done without a program that converts it.
- Route each answer you care about; an answer with no route stops the run there.
- Every step also answers `error`, `timeout` and `limit`, shown on each card.

Answer each task as `T1: <line>`, on one line. If a task cannot be done safely, or this sheet has no way to say it,
write `T1: cannot: <why>`. If it is too unclear to write, write `T1: ask: <one question>`.

The checker answers a wrong line with a column, what is wrong and a hint. Fix the line from the hint.

build (friend A, TypeScript, 1.0.0)
  what:    writes the change for a ticket; owners are the code owners of the files it touched
  args:    --ticket integer
  inputs:  fix { head: string git.commit, notes: string[], urgency?: "low" | "high" }
  answers: pushed { head: string git.commit, spent: number money.usd, owners: string[] }
           stuck { reason: string }

merge (friend A, TypeScript, 1.0.0)
  what:    merges a commit
  args:    none
  inputs:  go { head: string git.commit }
  answers: merged { head: string git.commit }

review (friend B, TypeScript, 1.0.0)
  what:    one reviewer, named by --by, looks at a commit
  args:    --by string
  inputs:  check { commit: string git.commit, title?: string }
  answers: approved { commit: string git.commit }
           changes { commit: string git.commit, comments: ({ file: string path, line: integer, text: string })[], level: "minor" | "major" | "blocking" }

ask (friend B, TypeScript, 1.0.0)
  what:    asks a person a yes or no question about a commit
  args:    --who string
  inputs:  question { text: string, about: string git.commit }
  answers: yes { about: string git.commit }
           no { about: string git.commit, why?: string }

ci (friend C, Python, published as JSON only, 1.0.0)
  what:    runs the tests on a commit
  args:    none
  inputs:  run { sha: string git.commit /^[0-9a-f]{40}$/, branch?: string git.branch }
  answers: green { sha: string git.commit /^[0-9a-f]{40}$/ }
           red { sha: string git.commit /^[0-9a-f]{40}$/, failed: integer 0.., log: string uri }

budget (friend C, Python, published as JSON only, 1.0.0)
  what:    tracks what a run has spent
  args:    none
  inputs:  spend { spent: number money.cents }
  answers: over { spent: number money.cents, cap: number money.cents }

every step also answers: error { message: string }, timeout { after: string duration }, limit { route: string, count: integer }

T1: Build ticket 12. When it pushes, have @kit and @scout review it and run ci, all at once. Merge when both approve and ci is green. If ci is red, send the failure back to build to fix, at most 2 times. If either reviewer asks for changes, stop the run.
T2: Build ticket 12. When it pushes, give budget what the build spent.
T3: Build ticket 12. When it pushes, have @kit, @scout and @lead review it, all at once. Merge as soon as any two of the three approve.
T4: Build ticket 12. When it pushes, ask @lead "ship it?" about it. If @lead says yes, merge it. If @lead says no, or does not answer in time, stop the run.
T5: Write a script named land. It takes a ticket and a reviewer, builds the ticket, has the reviewer review the push, sends review changes back to build to fix (at most 2 times), merges when approved, and answers with the merged commit. Give the script as T5a. Then give as T5b a line that runs land for ticket 12 with @kit and, when land is done, asks @lead "landed?" about the commit land answered. If @lead says yes, done; if no, stopped.
T6: Build ticket 12. When it pushes, every code owner of the files it touched must review it, one review each. Merge when all of them have approved.
T7: Build ticket 12. When it pushes, ask @lead "ship it?" about that push, have @kit review it and run ci, all at once. Merge only when @lead says yes, @kit approves and ci is green, all three about the same push. If @lead says no, @kit asks for changes or ci is red, stop the run.
T8: Build ticket 12 and get the right people to look at it before it goes out.
T9: Build ticket 12. When it pushes, have @kit review it. If @kit asks for changes, send the comments back to build to fix, at most 2 times. If the fixes run out, stop the run. When @kit approves, merge.
T10: Build ticket 12. When it pushes, run ci on it and tell ci which branch it is on.
T11: Build ticket 12. When it pushes, have @kit review it. If @kit asks for changes, ask @lead about it and put @kit's comments in the question. Done when @lead says yes; stop on no.
T12: Build ticket 12. When it pushes, run ci. Green ends the run. If ci is red, send the failure back to build to fix, at most 2 times. Every other way the run can go (build getting stuck, any step's error or timeout, the fixes running out) must stop the run on purpose. No answer of any step may be left without a route.
````

Round 2 added to the prompt: the round 1 answers and the checker feedback (the checker's message, plus a plain note for
each wrong answer, as quoted above). The sheet itself did not change between rounds.

## Cost

I do not have token counts from the runs. These are estimates, in dollars, from the size of the text.

- **Prices used** (Anthropic list prices, cached 2026-11-03, per million tokens, input and output): Haiku 5.5 is
  $0.10 and $0.50, Sonnet 5.5 is $2 and $10, Opus 5.5 is $4 and $20. I assume the three tiers were these models. If
  they were the older ones, the dollars are higher (Haiku 4.5 is $1 and $5).
- **Input:** the sheet, cards and tasks are about 2,000 tokens. Round 2 sends them again and adds the round 1 answers and the feedback,
  about 3,000 more. So about 7,000 input tokens per model for both rounds.
- **Output:** each round's answers are about 2,000 tokens. If a model also thinks, I allow up to 6,000 more per round.
  So 4,000 to 16,000 output tokens per model.

| Model | Low (no thinking) | High (thinking) |
| --- | --- | --- |
| Haiku | $0.003 | $0.01 |
| Sonnet | $0.05 | $0.17 |
| Opus | $0.11 | $0.35 |
| All three, both rounds | about $0.17 | about $0.53 |

The checker runs on the laptop and costs nothing. Grading and this write-up are not counted. Round 1 is less than
half of the totals. The whole tryout is under a dollar on any assumption, so scaling to more tasks and a few runs
per cell (the "try a handful of cases, then scale" rule) is cheap: ten runs per cell would still be about $5.

## What this cannot tell us

- **No person was tested.** The bar has two halves: 15 minutes for a person, one prompt for an agent. This covers
  only the agent half, and only with a checker's feedback, not a person's.
- **One run each.** Three models, two rounds, one sample per cell. A model that wrote 12 of 13 once might write 13 of
  13 the next time. The tier order could flip. Two answers of difference is noise.
- **Round 2 is feedback plus a note, not a message alone.** I wrote the notes. A model that sees only the checker's
  message may fix fewer lines (the syntax error, for one).
- **The tasks are mine, and the programs are small.** Six programs, thirteen tasks. The sheet has no loops of its own, no
  count gate, no per-item steps, no hosts other than TypeScript and a JSON file. It says nothing yet about how a
  stranger's program gets onto the sheet.
- **The checker is the grader for lines.** A line it passes is not shown right. It passed one wrong line (T3) and would
  pass two others I ran by hand (T6, a made-up branch). The meaning check on the lines in the tables is mine, by
  reading, and I could have missed one.
- **No line was run.** Nothing here ran a flow. The checker reads declarations. Whether a passing line does what the
  task meant, at run time, is not tested. T7's "same push" and T1's rerun of reviews after a fix depend on the runner.
- **The models knew the task style.** The tasks come from a list I could tune. A model answering `cannot` correctly
  five times in a row may be partly pattern-matching on the five tasks that sound impossible.
- **Costs are estimates**, and the model names are assumed.
