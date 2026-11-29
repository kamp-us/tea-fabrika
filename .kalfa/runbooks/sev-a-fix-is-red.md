---
summary: A sev fix's ci-required or its review came back red; fix it on the same branch, keep one fix named, and stop the line in a sev0
---

# A sev fix is red

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout.

## Trigger

A sev fix's `ci-required` is red at its head, its review sent it back, or `sev.ts land` refused it.

## Roles

- Incident commander: the lead session or the sev commander. It reads why and decides what happens next.
- Fix owner: the agent that owns the fix, which fixes it on the same branch.
- Reviewer: one review of the whole diff.

## Steps

- [ ] Read why: the failing job's steps, the review's faults, or `land`'s named reasons.
- [ ] A review that sent it back gets a fix round, as the lead skill's "When a review sends back" says.
- [ ] The fix owner pushes to the same branch and sends a new `ready` line when it is green.
- [ ] In a sev0 a red fix stops the line: nothing after it lands until it is green or the owner says otherwise.
- [ ] In a sev1 other pull requests keep landing on the queue; `sev.ts fix --drop` lets a given-up fix go.

## Exit

The fix lands, or it is dropped and its work moves to a new fix.

## Comms

One line to the owner at each fix that goes red: which pull request, which check, and what happens next.
