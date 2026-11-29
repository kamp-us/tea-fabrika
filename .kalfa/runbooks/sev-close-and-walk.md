---
summary: Every fix has merged, the owner called it off, or the issue closed; close the sev0, walk the pull requests the freeze canceled, and write the note
---

# Close a sev and walk

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout.

## Trigger

- A sev0: every fix has merged, or the owner calls it off. Never when CI "looks better".
- A sev1: its `ci-scheduled` issue closed after a green full run.

## Roles

- Incident commander: the lead session or the sev commander. It closes the sev0 and walks the list.
- The owner: calls it off, if it did not end by itself.

## Steps

- [ ] A sev0: `sev.ts close --by lead`, or `--by owner`. It stops the loop, starts main's full run, and prints the
  walk, the summary and the level now. A sev1 needs no close command.
- [ ] Walk the list `close` prints: rerun nothing, since a rerun tests old code. Each pull request's owner merges
  main in and pushes, so a fresh run tests today's main.
- [ ] Tell every agent that stopped that it may go on.
- [ ] Write the note the sev skill's "The write-up" describes, the same day.

## Exit

`sev.ts status` reads none, or the sev1 that follows is in its own runbook. The note is saved.

## Comms

One line to the owner at close: how many pull requests to walk, and the level now.
