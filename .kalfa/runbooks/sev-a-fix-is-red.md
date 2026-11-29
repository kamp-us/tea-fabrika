---
summary: A sev fix's ci-required or its review came back red; fix it on the same branch, keep one fix named, and stop the line in a sev0
---

# A sev fix is red

Written from 2026-11-15, when issue 1297 took four full runs for three causes, and from 2026-11-18, when reviews
found real faults in every CI fix but one and each landed after one fix round, two at most. Their field notes are
`field/notes/2026-11-14-ci-sev1-three-reds-the-schedule-alone-could-see.json` and
`field/notes/2026-11-18-ci-sev0-integration-and-visual-laws-left-the-merge-line.json`. `sev.ts` is
`node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout, and an admin merge is `sev.ts land <pr> <sha>`, the sev's one merge command: it refuses until every check holds (the head 0 behind main; `ci-required` and `changes` a success and `select` and `typecheck` a success or skipped at `<sha>`; the newest review comment naming `<sha>` answers done, unless every file is a decision, a doc or a field note; a branch the sev names; no other land in flight), then admin-merges pinned to `<sha>` and logs it. Never merge by hand with `gh api ... /merge`.

## Trigger

A sev fix's `ci-required` is not a success at its head, its review sent it back, or a check before its admin merge
failed. After a merge, main's next full run is red again on the same issue: that is a new cause, and it starts
from `sev-main-is-red.md`.

## Roles

- Incident commander: the lead session or the sev commander, in any session, laptop or cloud. It reads the refusal or the red job, decides whether to send the fix back,
  and tells the owner.
- Fix owner: the agent that owns the fix, which fixes it on the same branch.
- Reviewer: one review of the whole diff; the lead does not approve a pull request in its place.

## Steps

- [ ] Read why. Name the missing part: not the fix, `ci-required` not a success at
  the head, or a head behind origin/main.
- [ ] A red job: read its failing steps and test lines. A flaky law is fixed the day it is seen, never run again
  until green.
- [ ] A review that sent it back: one fix agent writes the law and the fix together. After the second sent-back review the lead decides a further
  round itself when the faults are narrow.
- [ ] Push the fix to the same branch, merge current main in if main moved, and wait for `ci-required` at the new head.
- [ ] In a sev0 a red required check on a fix stops the line: no later pull request starts until it is green, or
  the owner says what happens next. Fix it, or tell the owner what is red and ask.
- [ ] In a sev1 other pull requests keep landing on the merge queue. The fix stays named, so no second fix is named
  until it merged; `sev.ts fix --drop` lets it go when it is given up.
- [ ] A check that is not required and already known red elsewhere does not hold the merge; find its root
  cause and ticket it the same turn.

## Exit

The fix lands by admin merge, or it is dropped (`sev.ts fix --drop` in a sev1, the owner's word in a
sev0) and its work moves to a new fix.

## Comms

One line to the owner at each fix that goes red: which pull request, which check, and what happens next.
