---
summary: Where each piece of work around a change runs, in a pipeline step, a queue or a schedule, and what every schedule says about itself.
---

**Approved 2026-12-06.** Carries the design approved on 2026-10-20 and 2026-11-11, in today's words.

Where each piece of work around a change runs: in a pipeline step, in a queue on its event, or on a schedule. Then
what every schedule says about itself, and why nothing set aside is silent. How the pipeline steps themselves run is
[pipeline](./pipeline.md). A schedule is the [Program](../../../kalfa/program/GLOSSARY.md) glossary's word, for what
the retired app called a scheduled job, and a scheduled program only files tickets
([decision 0030](../../decisions/0030-scheduled-jobs-only-file-tickets.md)). Each rule says **Built** when Kalfa has it, or **Designed** when it is decided with no code yet.

```text
where each piece of work goes, traced (designed)
the laws on this change               judges this change; review needs it          a pipeline step
a secret in the diff                  lasting harm                                  before the landing, every time
close the tickets a landing finished  one piece of work per landing; it can wait    a queue, on the landing
the laptop's disk filling up          shared; no event of ours reports it           a schedule, which files a ticket
main's full run failed                shared; the result comes from outside         the landing's run and a daily one; a failed run opens one ticket
```

## Principles

- **Two questions pick the home: what does the work judge, and does the next step need its answer?**
- **A check against harm a revert cannot undo runs before every landing.**
- **A schedule is for drift no event reports; work on our own event hangs on that event.**
- **Every schedule says when it last ran, and a quiet one shows as late.**
- **Nothing set aside is silent.**

## Rules

### Where a piece of work lives

- **Designed.** Two questions pick a piece of work's home: does it judge this one change, or something shared (main,
  the laptop, the tracker)? And must its answer exist before the next step starts? (decided 2026-11-11)

  | The answers                                               | Home                  | What it is                                       |
  | --------------------------------------------------------- | --------------------- | ------------------------------------------------ |
  | Judges this change, and the next step needs it            | a pipeline step       | part of every quest                              |
  | One piece of work per event, done once, can wait its turn | a queue, on its event | a worker takes each item in order                |
  | About shared state, safe to run twice                     | a schedule            | compares "should be" with "is" and files the gap |

- **Designed.** A schedule is for state that drifts from many causes that no event of ours reports: a disk fills
  from steps, sandboxes and Docker, and main's full run is GitHub's answer, from outside. A shared fact that only our
  own event changes hangs on that event instead: main moves only on a landing, so work about a new main hangs on the
  landing. A schedule that asks "did it change?" is the wrong home (decided 2026-11-11).
- **Designed.** A check that stops lasting harm never moves to a queue or a schedule after the landing, whatever it
  costs; if it gets slow, the check gets faster. Lasting means a revert cannot undo it: a secret on a public repo,
  work thrown away, a builder that loosened its own law (decided 2026-11-11). Today secret scanning and two lint rules
  hold the first line ([decision 2486](../../decisions/2486-the-leak-check-gives-way-to-secret-scanning-and-two-lint-rules.md)),
  and the lead's read of a loosened law holds the last
  ([lead skill](../../../.agents/skills/lead/SKILL.md#steps)).

### Every schedule says when it last ran

- **Designed.** Each start of a schedule writes one fact: when it started and ended, what it found or filed, and
  whether it failed. A reader can always answer "when did it last run?" (decided 2026-11-11).
- **Designed.** A schedule whose last start is older than two periods shows as late, so one that died quietly looks
  like a stop, not like silence (decided 2026-11-11). Prometheus's advice for a batch job, to allow at least two full
  runs before an alert, agrees ([research](../../research/pipeline-liveness-and-after-merge.md)).
- **Designed.** Two starts never overlap: a start due while the last one is still going is skipped, and the next start
  is one period after the last one ends ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/schedules/ScheduledJob.ts)). The retired implementation had no caller.
- **Designed.** `Program.schedule` keeps that default: skip a start while one is going (decided 2026-11-11).
  Its overlap and missed-start options are named in its build ticket
  ([issue 3375](https://github.com/kamp-us/tea-fabrika/issues/3375)).

### Nothing set aside is silent

- **Designed.** A message a process could not handle, and a process that stopped to wait for a person, reach a person
  with their reason, to send again or drop. Nothing is set aside quietly (decided 2026-10-20).
- **Built.** The parts Program already has: a step that fails with a typed error writes a refused entry naming the
  press and the error's tag, and a restart policy that runs out stops the process to wait for a person, with the stop
  in the restart log ([Program](../../../kalfa/program/GLOSSARY.md)). Where a person sees such a stop is the
  [inbox](../programs/inbox.md)'s stop row, which is designed.

## What this page cannot tell us

- Whether a schedule on the laptop stays alive through sleep. The late mark shows it within two periods.
- Whether main's watcher would be better hung on "main's run finished". It is a schedule because the result comes
  from outside and a level read catches a missed event at the next start; an event could come later, with the
  schedule as its backstop.
- Whether every state where work waits for someone is a queue that is only a view on the ledger. That idea was
  proposed on 2026-10-18 and never decided. A ticket's status is already a fold of its facts
  ([decision 0032](../../decisions/0032-status-is-a-fold.md)).
- Whether a queue may order by priority. The tracker had none on 2026-10-18; the [labels](../programs/labels.md) page
  leaves a priority fact to the tracker slice that adds it.
