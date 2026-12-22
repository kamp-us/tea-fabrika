---
summary: How the pipeline program will run one ticket's steps, whom it asks, how a stop resumes, when a finished step is skipped and how retries are bounded.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-05, 2026-11-01, 2026-11-09, 2026-11-10 and 2026-11-11, in today's words.

How the pipeline runs one ticket's steps once code runs them: whom it asks, what goes back on its own, how a stop
resumes, when a finished step is skipped, and how retries are bounded. Today the lead runs the steps by hand, as the
[lead skill](../../../.agents/skills/lead/SKILL.md) says, and this page does not repeat it: this is the design for the
program that will run them. Where work that is not a step runs (a queue, a schedule) is
[loops and queues](./loops-and-queues.md). The Pipeline glossary is not written yet; the
[glossary map](../../glossary/GLOSSARY-MAP.md) names it. Questions and picks are the
[Tracker](../../../kalfa/tracker/GLOSSARY.md) glossary's words, and processes are the
[Program](../../../kalfa/program/GLOSSARY.md) glossary's.

Two words here. A **pipeline step** is one of plan, laws and build, review, and land; it is not Program's step, which
handles one message. A **quest** is one ticket's way through the pipeline steps to one pull request. Each rule says
**Built** when Kalfa has it, or **Designed** when it awaits implementation. The retired pipeline program held only
the [merge queue](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/programs/pipeline/src/Queue.ts).

```text
one quest, traced (designed; the commits are made up)
laws and build, round 1 ends   code runs the checks at 315df8e6: failed, one law
send back                      round 2 gets that law's name and its first error lines
the place dies                 recovery reads the saved stop point: laws and build, round 2, same carry
                               plan and round 1 have done facts with their cache keys: they do not run again
main moves                     laws and build's cache key changes, so a code check runs first:
                               the laws pass on the rebased head, a new done fact, no agent paid
review ends                    done; the quest goes on to land
```

## Principles

- **A person is asked only for a judgment.**
- **What code can fix goes back on its own; what it cannot, stops and says where it goes on.**
- **Resume, never redo.**
- **A pipeline step whose reads did not change does not run again.**
- **A check that did not run never looks like one that passed.**
- **Every retry has one bound, at one level.**

## Rules

### Whom the quest asks

- **Designed.** The quest asks a person only for a call only a person can make. The kinds of question are a closed
  list, so a new kind is a reviewed change. Everything else is prevented, fixed by a send back, retried within its
  bound, or the quest stops itself and says why (decided 2026-11-01). Which calls are a person's today is in the lead
  skill's [When a review sends back](../../../.agents/skills/lead/SKILL.md#when-a-review-sends-back); today nobody
  signs a plan and no person merges.
- **Designed.** Prevent first, then fix, then stop. Every place the quest can stop is preventable (a guard makes the
  state impossible, such as code formatting a file before its commit), fixable (a bounded route fixes it), or a
  judgment. A stop is what is left when code could neither fix it nor ask a narrower question. Each preventable stop
  has a law that its state is never reached from the start (decided 2026-11-01).

### What goes back on its own

- **Designed.** Failed checks after laws and build go back to the same laws-and-build agent with the failing names
  and their first error lines: a send back, never a stop or a question. A law fault the review finds goes back the
  same way ([decision 0096](../../decisions/0096-one-agent-writes-the-laws-and-the-build.md)). This is on by default,
  and a repository setting turns it off (decided 2026-11-01).
- **Designed.** A person may speak unasked, with a plain comment on the ticket. The running pipeline step reads it at
  its next turn, or the next step does when none is running. A comment never cuts a turn off, and its fact records
  which run was live when it was written (decided 2026-11-01).
- **Designed.** A stuck pipeline step says whose fault it is: `tool` or `work`. A tool fault files a finding and
  draws on one tool budget that all quests share; it does not count against the quest (decided 2026-11-11).

### Resume, never redo

- **Built.** A quest that runs as a kalfa process gets recovery: after a crash it runs again only what had not
  finished, and a tool use that runs again gets its saved answer instead of doing the work again
  (`kalfa/program/src/laws/journal.test-support.ts`, `kalfa/program/src/Tool.ts`).
- **Designed.** A stuck or crashed quest goes on from the pipeline step that broke, with the carry it had, and keeps
  every step that ended done. Only two cases cannot restart: a ticket that is not this repository's (`not_yours`) and
  a change merged elsewhere (`merged_elsewhere`). A new stop reason can restart by default (decided 2026-11-01).
- **Designed.** A person's stop is a saved pause, not an end: the same quest goes on later from the step that was
  stopped. A quest ends for good only when its ticket closes (decided 2026-11-01).
- **Designed.** A change that points the wrong way is redone on a fresh branch, not resumed (decided 2026-11-10).
  When the fix rounds run out, the quest does what the lead skill's
  [When a review sends back](../../../.agents/skills/lead/SKILL.md#when-a-review-sends-back) has the lead do by hand.
- **Designed.** A person's answer never restarts a quest. It goes on from the earliest pipeline step the answer makes
  stale and keeps everything before it. Each pick names the step it goes on from, so a question with a pick that
  names none is not a value, and a law holds that no answer goes on from a step before its pick's (decided
  2026-11-01). The [inbox](../programs/inbox.md) shows where a stop goes on.
- **Designed.** Code routes on the pick, never on an agent's reading of free text. Text rides along as the pick's
  note, and a reply with no pick leaves the question open (decided 2026-11-01).
- **Designed.** Before a stop is written, the quest saves where it goes on: the pipeline step, the carry (plan, base,
  head, round) and the evidence, such as the failing names, their first error lines and what could not run. Evidence
  exists only at the moment of the run, so it is saved then or lost (decided 2026-11-01).
- **Designed.** Once its work is saved, the pipeline removes every workspace its steps ran in (a sandbox, a worktree,
  a container) when the quest lands, and frees disk itself before it refuses a step. It never asks a person to clean
  up (decided 2026-11-09).

### A pipeline step's cache key

- **Designed.** Every pipeline step can run twice safely and can resume. Its done fact carries a cache key: a hash of
  everything the step read, so the same reads always give the same key and a change to any one gives another. A step
  with a done fact for its key does not run again (decided 2026-11-01).
- **Designed.** A code step's cache key is the hash of its recorded reads. Effect's requirements list the services
  it may call, and each read's answer is recorded, so no read can be left out. An agent picks its own files, so an
  agent step keeps a hand list of what its brief named: ticket, plan, base, head, brief, harness, model, effort and
  settings (decided 2026-11-01, at 65%).
- **Designed.** A changed key first runs the cheapest check that can tell whether the old answer still holds, a code
  check before an agent, such as the laws on the rebased head. Only a failing check runs the step again: what build
  systems call early cutoff (decided 2026-11-01).
- **Designed.** A property test holds the key: changing any one read changes it. The key says "this was done, do not
  pay again", never "this would come out the same", since an agent step can draft differently on the same reads.
- **Designed.** Each pipeline step lists the fact kinds it writes, and a law checks that every step's needs are some
  earlier step's writes, so where a quest resumes is a lookup (decided 2026-11-01, at 60%).
- **Designed.** A cache key is not a tool's key. A tool's key is built from the delivery id and the use's number, so
  the outside side can tell a repeat ([Program](../../../kalfa/program/GLOSSARY.md)); a cache key is built from what a
  pipeline step read, so the quest can skip a finished step.

The [retired pipeline's cache key](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/packages/pipeline/src/stages/pipeline/key.ts)
was built from a hand list. The pipeline wrote the key on each ended fact. The rule for skipping finished steps is
still designed.

### Retries

- **Designed.** Three kinds of retry, each with its own bound, each a constant in code with its source beside it. A
  read or write of the ledger or the code host is retried by the service that owns it, never by the quest. A pipeline
  step that could not run (a crash, a sandbox that would not start) gets one more try on the same key, then a stop.
  Send backs share one round count over the quest, the lead skill's (decided 2026-11-01, at 65%).
- **Designed.** No pipeline step retries what the quest already retries.

### Checks

- **Designed.** A check has three results: passed, failed, or no verdict. No verdict never counts as done, a check
  skipped on purpose writes that it skipped and why, and the step after laws and build takes only a pass for that
  exact head. A builder's own report decides nothing (decided 2026-10-05). CI's builds hold the same for themselves:
  a build with no verdict never counts as either ([CI](../../../kalfa/ci/GLOSSARY.md)).

### What is counted

- **Designed.** Every pipeline step's dollars and every question are recorded, so questions per quest and minutes from
  question to pick are a view. A restart writes what it kept and what it ran again, so the money a resume saved is a
  view too (decided 2026-11-01). The inbox counts a person's attention and [agent hours](./agent-hours.md) counts
  time; this page adds only the restart's record.
- **Designed.** A question nobody answers gets at most two nudges, then shows as waiting (decided 2026-11-01, at
  60%).

## What this page cannot tell us

- No quest has resumed from a saved stop with real agents. The resume rules come from reading and from kill tests on
  fake agents.
- Whether a cache key saves real money. That needs restarts that write what they kept to count.
- Whether the bound on send backs fits. Quests that often reach it will say the bound or the brief is wrong.
- The Pipeline glossary is not written, so "quest" and "pipeline step" may change, and "step" still means another
  thing in Program.
- What a quest does when a gate is not perfect (fix forward, stop the line, ship dark, roll back) was proposed on
  2026-11-05 and never decided, so it is not here.
- How Linear's agents behave inside, past their public pages, which were read on 2026-11-01.
