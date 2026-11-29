---
summary: The owner called a sev0 because nothing lands; open it, land each fix and each ready pull request one at a time by admin merge, then close
---

# A sev0: nothing lands

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout, laptop or cloud.

## Trigger

The owner says "sev0". Nothing else opens one.

## Roles

- Incident commander: the lead session or the sev commander. It orders the work, lands every fix and every ready
  pull request itself, one at a time, and tells the owner.
- The owner: calls it, empties the merge queue, decides a loosened law.
- Fix owner: one agent per fix, until it lands. It never merges: when its review answered done and `ci-required` is
  green, it marks the pull request ready and sends `ready <pr> <full head sha>`.

## Steps

- [ ] `sev.ts open 0 --reason "<why>" --allow <first fix>`, in the background. It runs the cancel loop until the
  close. If the session running it may go away, `sev.ts loop` in one that stays.
- [ ] Tell every agent not on a fix to save where it is and stop.
- [ ] Ask the owner to empty the merge queue.
- [ ] Order the work: sev fixes first, the fix the others wait on before the rest, then the format and code-quality
  sweeps, then other ready pull requests in the order they became ready.
- [ ] For each, `sev.ts next <branch>` (a fix) or `sev.ts allow <branch>` (another ready pull request), then
  `sev.ts land <pr> <sha>` at its owner's `ready` line. Read its answer before the next.
- [ ] Decision and docs pull requests land at once.
- [ ] A fix that goes red: `sev-a-fix-is-red.md`. Two at once: `sev-two-fixes-at-once.md`. Main goes red:
  `sev-main-red-in-a-freeze.md`. GitHub's limit runs out: `sev-rate-limit-runs-out.md`.

## Exit

Every fix has merged, or the owner calls it off. Then `sev-close-and-walk.md`.

## Comms

One line to the owner at open (the fixes, in order), at each fix that goes red, and at close.
