---
summary: What an agent hour is, how a ticket's size is estimated in them, and how the real size is worked out.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-01 and 2026-11-11, in today's words.

What an agent hour is, how a ticket's size is estimated in them, and how the real size is worked out. The root map
says to size work in files, lines and agent hours; this page says what the unit means. The words are the
[Tracker](../../../kalfa/tracker/GLOSSARY.md) glossary's, and "run" means an agent run only. Each rule says **Built**
when `fabrika/` has it, or **Designed** when it is decided with no `fabrika/` code yet. `fabrika/` has no tracker yet, so every
rule here is designed.

```text
one ticket, traced (designed; numbers made up)
plan v1         estimate: 1 agent hour; 300 product and 300 test lines at 602 lines an hour; 70% sure
laws and build  two runs, 41 and 33 minutes
review          one run, 12 minutes; it sends one fix back
fix round       one run, 9 minutes
spent           1.6 agent hours over 4 runs, worked out from their start and end facts; nobody typed it
```

## Principles

- **An agent hour is one agent's wall clock, summed,** as a person-hour is.
- **The estimate is written before the build and never overwritten.**
- **The real size is worked out from the runs, never typed.**
- **Hours are the size; lines only check it.**

## Rules

### The unit

- **Designed.** An agent hour is one agent's wall clock from a run's start to its end. Runs add up: two agents for one
  hour spend two agent hours (decided 2026-11-01).
- **Designed.** Every run on the work counts, a failed one or one sent back too. A run that only drives others and
  waits on them never counts, since its clock covers theirs.
- **Designed.** Waits inside a run, such as on CI or a merge queue, count for now. A run that can say how long its
  model or tools were working records that too, as active time beside the wall time, and the window shows both.
  A wait on a person's yes is no agent hour: no agent runs then.

### The estimate

- **Designed.** An estimate is one step of a doubling scale: 0.25, 0.5, 1, 2, 4 or 8 agent hours, nothing between.
  8 is only the scale's top step: a ticket over it is not forced to split, and the plan cuts work by what lands whole
  (decided 2026-11-11).
- **Designed.** The planner writes the estimate with each plan version, before the build: the hours, the lines it
  expects by kind (product, test, docs), the rate it used and how sure it is. A person may write a new one. Nothing
  overwrites an old one, and the window shows the latest.
- **Designed.** The rate is lines per agent hour over the last ten merged tickets that had both an estimate and a real
  size, one rate per model. Until a model has ten, its rate starts at 602, and says so. An unestimated ticket shows as
  unestimated and stays out of the rate, so a missing number never looks like a small one.
- **Designed.** Lines check an estimate; they are not the size. "300 product and 300 test lines at 602 an hour is
  about 1" is how a planner gets there and how a person checks it.

### The real size

- **Designed.** A ticket's spent hours are never a field anyone writes. They are worked out from the ticket's run
  start and end facts: hours, runs, failed runs, and hours per step. A run that started and never ended shows as open,
  never as zero.

### What a run records

- **Designed.** Each run records its ticket and its pull request as two fields, its start and its end on the writer's
  clock, and the run that started it, or none. A hand-run session logs a run of its own.

## What this page cannot tell us

- How good a planner's estimates will be. The first ten tickets with both numbers tell.
- Whether 602 lines an hour holds. It came from eleven whole runs on one library and one pull request here.
- Whether wall time or active time is the better unit. Once runs record active time, the gap between the two shows.
- How a mix of models changes the rate, and whether a quarter hour is too coarse for the smallest tickets.
