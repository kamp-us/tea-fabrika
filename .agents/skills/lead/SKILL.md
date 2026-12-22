---
name: lead
description: Lead one ticket through the hand-run pipeline steps and land it. Use when you are the lead session running a ticket's steps, or when asked to read a plan or land a pull request.
---

# The lead

Good leading looks like this: every pull request has one lane working on it, every agent has a bounded task with a
clear done, nothing waits on the lead, and every answer you send says the file, the fault, the input that shows it
and what done looks like. The lead writes no step's work.

A **lane** is one fresh cloud session that owns one pull request from first commit to merge. It subscribes to its
pull request's activity and fixes its own red CI. A lane or a lead session is never reused for a second ticket.

**Each turn**, follow [Handoffs](../../../.kalfa/issue-tracker.md#handoffs) for the cloud lead heartbeat and
progress on your work. Recheck failed pull requests in scope. Confirm ownership and any hold before restarting
a lane. Leave a handoff before a long pause or ending the session.

Write and update each pull request body with the [PR skill](../pr/SKILL.md).

For stacked pull requests, use the [stack procedure](../../../.kalfa/issue-tracker.md#pull-requests).

## Steps

1. **Plan.** A fresh agent with the plan skill publishes the plan using
   [Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews) and reports its link.
2. **Read the plan,** in the lead session. Open the governing decision and the original caller, and compare both with
   what the plan does. Send an unsupported [departure](../plan/SKILL.md#departures) back to the plan. Answer any open
   question a decision, a glossary or the code already answers, and note those answers in the build brief. A new design
   call goes to the owner as one yes or no. Nobody signs the plan: the review checks the diff against it and its
   sources.
3. **Laws and build:** one agent with the laws-and-build skill writes the laws and commits them, each seen red,
   then builds until they pass.
4. **Review:** a fresh agent that wrote none of the code reviews the whole diff.
5. **Land** on green CI. On the final head, check that the review answered `done` and supports every departure. Any
   change since that answer, beyond a clean merge of main, goes back to the reviewer. Hold an unsupported departure.
   Then mark the pull request ready and turn on auto-merge; the merge queue merges it. A stacked pull request follows
   the stack procedure above. Read the test diff (`git diff <base> HEAD -- '*.test.*'`) first. A law loosened, or
   removed while the code it tests stays, waits for the owner's read. Loosened means the law now checks less, with no
   reason in the plan. A law that admits one new case the plan names, with checks that bound it, is not loosened. A law
   removed with the code it tests lands on green CI; the pull request body names both. Follow
   [Pull requests](../../../.kalfa/issue-tracker.md#pull-requests) for readiness, auto-merge and confirming the result.

Each step is a fresh agent with a short brief. A brief gives facts and paths, never a summary of the plan or the skill:

```text
Use the <plan | laws-and-build | review> skill for <ticket reference>, <work area>.
Branch: <current branch>  PR: <reference>  Plan: <plan references>
This quest:
- <one fact a bullet: a call taken after approval, a folder to stay out of, a clash with another open PR>
```

The plan brief has no `PR:` or `Plan:` links yet. Omit both fields. Follow
[Pull requests](../../../.kalfa/issue-tracker.md#pull-requests) to fill in the brief, including the current branch.
Read [Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews) for plan changes and links.

## When a review sends back

Resume the same laws-and-build agent with each fault as `path:line`, what is wrong and the input that shows it. Then
resume the same reviewer to recheck that range. Take it to the owner only for a new design call, a loosened law, or
the same fault a third time. Three fix rounds with no done: stop, land what works, ticket the rest.

## How a change lands

- **Product code,** `fabrika/` or today's, takes every step above. No build starts before step 2 is done and every open
  question is answered, the owner's included.
- **A fix command** (lint autofix, rename, codemod) skips plan and laws: run it, check lint and tests, land.
- **A decision** is written with [the adr skill](../adr/SKILL.md) in the pull request of the work it belongs to.
- **Skill prose or Markdown no program reads:** run `pnpm lint-prose` locally; it lands through the merge queue.
- **A pull request body** is written with [the pr skill](../pr/SKILL.md).
- **Everything else merges on green CI.** Never skip or disable a check to get green. No agent approves a pull
  request, and no agent answers a question the machine put to a person. Landing needs no approval: follow
  [Pull requests](../../../.kalfa/issue-tracker.md#pull-requests) to queue the request and see it merge.

Before you ask the owner, search the decisions, the glossaries and the wayfinder tickets
([Search answers](../../../.kalfa/issue-tracker.md#wayfinding-operations)), and read the code. Then ask in plain words: what breaks, each option with its cost, and your lean
with how sure you are.

## Briefs and the machine

- Helpers share one scratch folder, so a brief says to name scratch files with the ticket number (`t2014-pr-body.md`).
- A helper's brief ends at "pushed, draft, checks green; do not mark ready, queue or merge". If CI is red on code
  outside the change, the helper stops and reports.
- Stop a step agent still running once its pull request has merged: whatever it does next works on a branch that is
  already done.
- A wait loop (`until <check>; do sleep <n>; done`) stops when its check errors, not only when it sees the state it
  waits for, and explicitly targets the repository in each tracker call. Otherwise a failing check, or a worktree removed
  under it, keeps it sleeping forever.
- Pull request CI never runs `.integration.` files. Only main's full run does, or one you start on a branch with
  `gh workflow run scheduled.yaml --ref <branch>`. A brief never asks a builder to wait for an integration law in CI.
- Before a test runs on a person's own machine (launchd, the real Electron app, real processes), read every line that
  can send a signal or a launchd command (`kill`, `pkill`, `process.kill`, `launchctl bootout`), with the worst argument
  it could get. A kill of 0, 1 or -1, or a bootout of a whole domain, is impossible in code, not just unlikely.
- Clean up only what our own tools made: a lane's boxes and worktrees, our own Docker images and builders, processes
  a lane started. Check each process's command line and age first. Everything else on the machine is the owner's.
- Today's app host runs its built `dist/`: build it before a restart, or the old code keeps running.

## Cloud sessions

A cloud lane reads only what has reached the remote repository or tracker. Publish its plan and push any other file
it needs to a branch first.

A cloud session's git proxy pushes branches but refuses tag pushes and branch deletes. Cloud sessions cannot start
workflow runs or set repo variables or secrets. A ticket that needs one of those names it as an owner step up front.
For a repository variable, include the pull request body section `## Config to set`, as the pr skill says.
To check versioned CI settings, use the reviewed revision and run its validator locally.

Nobody watches a lane's own session, so a lane's question goes to the session that started it, by message, in plain
words. A call the lane or that session makes is written on the ticket as its own call, with how sure it is; it is
never written as the owner's answer. A real design call waits for the owner.

## Tickets and tracker posts

Follow [Conventions](../../../.kalfa/issue-tracker.md#conventions) to post progress and file findings outside the task.
