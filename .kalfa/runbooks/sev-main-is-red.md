---
summary: A sev1 on a red main, shown by a ci-scheduled issue "Scheduled CI is red on main"; find each cause, land each fix on its own, and let main's next green full run close it
---

# A sev1: scheduled CI is red on main

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout.

## Trigger

An open `ci-scheduled` issue titled "Scheduled CI is red on main", which main's full run opens by itself, or main
looks red and no issue is open.

## Roles

- Incident commander: the lead session or the sev commander. It finds each cause, orders the fixes, lands them and
  tells the owner.
- Fix owner: one agent per cause, on its own branch, until its fix lands.
- The owner: told, and the only one who can raise it to a sev0.

## Steps

- [ ] `sev.ts status`. With no issue open and main looking red, start the full run once
  (`gh api -X POST repos/kamp-us/tea-fabrika/actions/workflows/scheduled.yaml/dispatches -f ref=main`) so the check
  opens its own issue.
- [ ] Read the full run's report job and its red legs. One red leg can hide a second cause behind it, so look past
  the first.
- [ ] Ticket each cause the same day, and start one fix owner per cause, through the lead skill's steps.
- [ ] When a fix's steps passed, `sev.ts fix <branch>` names it, then `sev.ts land <pr> <sha>` at its owner's
  `ready` line. Every other pull request stays on the merge queue.
- [ ] A fix is proven by main's next full run, not its own green run.
- [ ] A fix that goes red: `sev-a-fix-is-red.md`. A second fix ready: `sev-two-fixes-at-once.md`. Nothing can land:
  tell the owner a sev0 may fit.

## Exit

The issue closes itself on a green full run, and `sev.ts status` reads none. Then `sev-close-and-walk.md`.

## Comms

One line to the owner when it starts (the issue, the cause if known) and when it ends (what fixed it).
