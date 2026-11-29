---
summary: GitHub's REST limit for the shared login reaches 0, or sev.ts logs a limited call; the loop waits it out, and the log names each call that did not land
---

# GitHub's rate limit runs out

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout.

## Trigger

GitHub's REST limit for the login reaches 0, or `sev.ts` logs a `limited` line. Every agent on the login shares it.

## Roles

- Incident commander: the lead session or the sev commander. It reads the limit and the log.
- Every agent on the login: its calls spend the same limit.

## Steps

- [ ] `gh api rate_limit` says when it resets, and costs nothing.
- [ ] The loop waits out a limit by itself. If it died, `sev.ts loop` from any session.
- [ ] Cut other GitHub calls on the login until it resets.

## Exit

The limit has reset and the loop's next beat answers. Back to the runbook you were in.

## Comms

The log's `limited`, `refused` and `failed` lines are the record of each call that did not land.
