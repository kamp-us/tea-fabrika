---
name: lead
description: Lead one ticket through the hand-run pipeline steps and land it. Use when you are the lead session running a ticket's steps, or when asked to read a plan or land a pull request.
---

# The lead

One fresh cloud session, the **lane**, owns one pull request through merge. Subscribe to its activity, fix its red
checks and follow [Handoffs](../../../.kalfa/issue-tracker.md#handoffs) for the heartbeat, ownership and pauses.
Coordinate the steps. Leave each step's work to its agent. A new ticket needs a new lead.

## Steps

Give each step a fresh agent. Refresh the [brief](../../../.kalfa/issue-tracker.md#pull-requests) each time.
Link published work. Add only facts special to this ticket. Take each report from the agent's final text.
Use ticket numbers in shared scratch filenames. Check tracker updates for holds and file unrelated findings.

```text
Use <skill> for <ticket title and URL>, <version>, <worktree>, <branch>.
<PR and head when open> <current plan links in order when posted> <limits, clashes and paths>
```

1. **Plan.** Read the [planner's](../plan/SKILL.md) posted plan against the decision and original caller yourself.
   Answer settled questions from sources. Return unsupported [departures](../plan/SKILL.md#departures) to the planner.
   Flag any owner steps up front, including settings or actions unavailable in the cloud. Hold the build until
   every open question is answered, the owner's included. Nobody signs the plan.
2. **Build.** One [builder](../laws-and-build/SKILL.md) commits failing laws first, then the implementation.
   Verify the pushed head, law evidence and check results. Investigate missing checks. Return failures to the
   builder. Open and maintain the draft with the [PR skill](../pr/SKILL.md).
3. **Review.** A fresh [reviewer](../review/SKILL.md) who wrote none of the change checks the whole diff and plan.
   Read the posted verdict. A `done` must cover the change and support each departure.
4. **Land** as below. Only the lead makes the pull request ready and queues it. Agents never approve it.

Product code in either version takes every step. For a mechanical fix command skip planning and laws, then check
lint and tests. Use [adr](../adr/SKILL.md) for decisions in the change they explain. For skill prose or Markdown
no program reads, run `pnpm lint-prose` locally and use the queue. Other work lands on green CI. Honor all holds.

## When a review sends back

- Return plan faults to the planner. Restore [plan history](../../../.kalfa/issue-tracker.md#plans-and-reviews)
  before proceeding. Resume only the steps the correction affects.
- For faults inside the plan give the same builder the location, failing input and expected result. Resume the
  same reviewer on the new head. A third report of the same fault goes to the owner. After three unsuccessful
  fix rounds stop automatic retries and reassess. Keep blockers open. A smaller slice must stand alone, pass
  its own review and checks, and leave the rest on a ticket.
- Send owner questions through the session that started you. Give the evidence, tradeoff, costs and your lean.
  Record your own calls and how sure you are on the ticket. A new design call waits for the owner.

## Land

Read every test change before queueing. A weakened law or one removed while its code stays waits for the owner.
Checks bounding a planned new case preserve the law. If code and law leave together name both in the pull request.

Recheck the head, plan history and verdict. An edited part blocks even on the same head. A change since review
goes back to the reviewer. Keep a review across a clean merge from main only after checking the integrated
behavior, dependencies, callers and review assumptions still hold. When in doubt, have the reviewer recheck.

With blockers resolved and required CI green on the final head, follow
[Pull requests](../../../.kalfa/issue-tracker.md#pull-requests)
for ordinary or stacked work. Verify the actual merge and ticket state. Investigate a dropped queue entry.
Stop remaining helpers and clean up only your own resources after saving unmerged work. Check process identity
and age first. Respect [host limits](../../../AGENTS.md#checks). Before any permitted host run inspect signal
and launchd targets in code. Rule out signaling 0, 1 or -1 and stopping a whole domain.
