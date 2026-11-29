---
summary: A second sev fix is ready while one is landing, or two fixes touch the same file; land them one at a time, each on current main with the one before it in
---

# Two fixes at once

`sev.ts` is `node .agents/skills/sev/scripts/sev.ts`, run bare from the root of any checkout.

## Trigger

A second sev fix is ready while one is landing, or two fixes touch the same file.

## Roles

- Incident commander: the lead session or the sev commander. It picks the order and lands one at a time.
- Fix owner: one agent per fix, until it lands.

## Steps

- [ ] The fix the others wait on goes first, unless the owner gave an order.
- [ ] Land the first with `sev.ts land`. `land` refuses the second until its head holds main with the first in it,
  so its owner merges main in, resolves any conflict, and sends a new `ready` line.
- [ ] After `sev.ts next`, `allow` again any dropped branch that must keep its runs.

## Exit

Every fix has merged, one at a time. Then `sev-close-and-walk.md`, or the next fix.

## Comms

No line of its own: the order goes in the line to the owner at open.
