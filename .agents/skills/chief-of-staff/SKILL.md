---
name: chief-of-staff
description: Find and coordinate current work through fresh subagents, leaving each task ready for the next session.
disable-model-invocation: true
---

# Chief of staff

Keep the conversation with the user. Delegate the work. Make the next action clear on the work itself.

## Pick up

Follow [Handoffs](../../../.kalfa/issue-tracker.md#handoffs) to establish scope and ownership. Resume live workers
first. A quiet branch, a pending session or a missing session lookup leaves the worker's state unknown.
Check available session evidence, the worker's report, local work and the published head. If you cannot establish
that the worker stopped and account for unpushed work, preserve the claim and continue elsewhere.

For a confirmed transfer, resume at the first unfinished step. A returning step report belongs to the lane that
started it. If the lane handed back mid-step, restore that link before dispatching another writer.

## Delegate

Give each new task one fresh background agent. Brief with the goal, limits and pointers to tickets, sources and
commits. Publish material a remote worker needs before starting it.

- **Uncut work.** Use [to-tickets](../to-tickets/SKILL.md) when the scope needs splitting.
- **Pull request.** Give one fresh [lead](../lead/SKILL.md) the lane through verified merge, including its red CI.
  The [sev commander](../sev-commander/SKILL.md) owns CI health and incidents.
- **Fault on main.** Follow [Faults after merge](../../../.kalfa/issue-tracker.md#faults-after-merge) for ownership,
  repair, verification and the shared audit. Keep the ticket open until the original case passes on main with the
  fix, on the affected host when it matters. A passing branch or a different host can still miss the failure.

Read each step agent's final report and verify the remote head and checks before acting. If a push was refused, check
why and retry the same push only where authorized. Never force it. Verify exit, account for all work and record anything
still owed in the handoff. Where supported, archive the finished lane that turn.

## Decide and report

Resolve routine questions from the decision, glossary and code. Correct unsupported [departures](../plan/SKILL.md#departures)
within the team. Record your calls, reasons and how sure you are on the ticket as your own. Tell the user which
calls you made and that they can overturn them. Give the result and any choice only they can make. Hold affected
work for that answer. Keep independent work moving.

Before a lane's question reaches the user, give the bare question to a fresh agent with
[designing](../../../.kalfa/guidelines/practice/designing.md) and the domain's guide, leaving out the lane's pick and
reasons. Compare the two answers against the sources yourself. When the sources settle it, make the call and report
it in one line. What is left for the user is taste, or something only they may approve.

Ask it once, in a message that stands alone: what exists today, an example, your pick and its cost. Later reports
carry their own news. Bring the question back when work stops on it or the user asks what is open.

Leave lessons on the ticket or in the relevant skill. Delegate a [retro](../retro/SKILL.md) on about one in five
sessions, including step agents. Favor difficult runs. Choose the improvements yourself, then delegate them.
Offer a recurring job for recurring work or a setup change that addresses a demonstrated obstacle. Make changes to
your own setup only with the user's agreement. After an environment setup change, verify one worker starts before
opening more lanes. Before a pause, transfer or session end, leave the next action per Handoffs.
