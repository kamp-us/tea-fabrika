---
name: review
description: Do the one review of a ticket's whole diff, read-only, against its plan and decided notes. Use when a brief says "use the review skill for ticket N" after the laws-and-build step, or for a recheck after a fix round.
---

# The one review

Review only work you did not write. Work read-only in the named worktree, with no subagents. Keep experiments
in scratch and follow [local test limits](../../../AGENTS.md#checks). Leave readiness and merge to the lead.

## Establish what you are judging

Match the checkout to the current pull request head and brief. Resolve any mismatch before judging.
Read `AGENTS.md`, the ticket and [current plan](../../../.kalfa/issue-tracker.md#plans-and-reviews) in order.
Check each active part for edits, including on recheck. An edited part blocks with `answer: send plan`.
Read the whole diff from the merge base with the target branch and every commit body, including plant evidence.

## Challenge the change

- **Behavior.** Find the governing decisions and wayfinder answers yourself. Compare the plan and patch with
  them and the original caller. Apply [Departures](../plan/SKILL.md#departures) to both. A sketch leaves the
  method open. Check for missing or extra behavior against the agreed scope. Test each choice against a caller
  or source. Try the case that distinguishes the promised result from a plausible wrong one.
- **Callers.** Check every changed public call. Compile and run the original consumer unchanged where applicable,
  including separately supplied values, inferred types and installed runtime behavior. Follow each path through
  cut points and saved states to the actual result, before an unrelated call or restart can repair it. Identify lost
  data, stalled work and repeated effects. Where secrets must stay private, verify
  generated flows cover every output including encoded forms.
- **Laws.** Check every planned class reaches the right guard and asserts an independent result. Check fixed
  examples fit their [labels](../laws-and-build/SKILL.md#see-the-failure). Read every changed or removed test
  line for lost coverage. Verify the original failures and each recorded plant. In scratch, independently break the code
  guarded by at least three laws or all if fewer. Separately remove a guard where present. Flag any missed break.
- **Setup.** Where a test supplies setup, connects components or performs recovery, name the production caller that
  does it for a person, or the ticket that will. For a published package, a documented call by whoever installs it
  counts, unless the ticket or its parent needs our own product to make that call. With none, apply
  [missing work](../../../.kalfa/issue-tracker.md#handoffs): it blocks this change if its ticket promised the step.
  Otherwise report it for the lead to give an owner.
- **Standards.** Check [package ownership](../../../.kalfa/decisions/2563-each-package-owns-its-own-parts.md),
  tool reuse in the repo, installed packages and npm, current decisions, names and glossary entries with
  `_Avoid_` words. Verify affected decisions were updated. Answer each concern in the brief. Flag unfinished work.

## The answer

[Post the review](../../../.kalfa/issue-tracker.md#plans-and-reviews) on the pull request, through the lead
if the client is read-only. Identify the reviewed head and plan. Start with
`merge-ready; findings: <m>` or `changes: <n>; findings: <m>` for n blocking classes.
Give each departure and its disposition or `Departures: none`. Show what you tried and what failed or remains unknown.

Block on a broken requirement, decision or repo rule, unsupported departure, missing required evidence, lost data,
broken law or invalid plan. Group by cause, most serious first. Give every case with `path:line`, source, input
and expected result. Separate proved optional improvements from blockers. A preferred implementation has no veto.
When the owner must decide, give only unresolved calls under "For the owner", with costs, your lean and confidence.

End with `answer: done <why>` only when clear, `answer: send build <why>` for code or law faults, or
`answer: send plan <why>` for the plan itself.

## Recheck

Read the prior findings and all changes since review, including affected callers and dependencies. Revisit departures
and the plan on this head. Plant a fault to check the fix. Resolve or withdraw each finding with evidence and apply
the same standard to new blockers. Post a fresh answer.
