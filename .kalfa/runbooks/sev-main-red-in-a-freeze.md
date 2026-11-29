---
summary: Main goes red while a sev0 freeze runs; main's own check run is kept, so read it and land the fix as one more fix
---

# Main goes red during a sev0

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout.

## Trigger

In a sev0, main's `check` run on a push is red, or a pull request that merged main turns red on something it never
touched.

## Roles

- Incident commander: the lead session or the sev commander. It reads main's run and starts the fix.
- Fix owner: one agent for this red, on its own branch.

## Steps

- [ ] Read main's newest push `check` run (`gh run list --workflow check --branch main --event push`) and which
  merge turned it red. Ticket the cause.
- [ ] Start a fix owner. Its fix goes in front of the sweeps and the rest, and lands like any other fix.
- [ ] A pull request red only because it merged the red main is not red for its own change.

## Exit

Main's next push `check` run is green. Back to `sev-nothing-lands.md`.

## Comms

One line to the owner: which merge turned main red, and which fix is on it.
