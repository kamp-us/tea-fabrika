# The root program's children outlive its crashes

If the root program crashes, healthy children keep running, even when the root program runs out of automatic retries.
The root program chooses and owns its direct children (0135) and sets their restart policies. On Cloudflare,
fabrikalfa will give each hosted process its own Durable Object. The kernel will remember each child's parent by id
and carry out each restart policy independently.

## Considered options

An OTP supervisor that [exceeds its restart limit](https://www.erlang.org/doc/system/sup_princ.html#maximum-restart-intensity)
shuts down its children. Applying that rule to the root program would cut off healthy room flows and agents during
a crash. Work that needs the root program can wait while other work carries on.

## Consequences

- fabrikalfa uses one Durable Object class for every hosted process, including the root program. Two builders run in
  two objects. A crash restart gives the process a new pid and keeps its id, object and journal (0140). The processes
  share one project Ledger (0128), so a Ledger outage can still block both builders. This costs calls between objects
  and a saved record of who owns each child. Other apps can still put several processes in one runner.
- Today's in-memory runner lets a new process with the same name take ownership of an unlinked child, even though it
  gets fresh answers to child calls. The hosted design binds ownership to the parent's id. Reusing the name alone
  gives a fresh process no claim on those children.
  [Process](../../kalfa/program/docs/reference/Process.md), [K11](../../kalfa/program/src/Links.test.ts#L613),
  [R17](../../kalfa/program/src/Process.test.ts#L778)
- A script starts its steps one at a time. It waits for all of them before sending the first work input.
  If `reviewer` fails to start, `merger` never starts and the flow stops `ci`, then `builder`.
- A person's `stop` or `kill` ends that process for good. A flow that is gone for good still ends its steps (0141).
- If the root program runs out of automatic retries, work that needs it, such as starting another direct child, waits
  for a person to recover it. [Open question on recovery](https://github.com/kamp-us/tea-fabrika/issues/3645)
- The Cloudflare runner still refuses supervised programs today.
  [Hosted supervision](https://github.com/kamp-us/tea-fabrika/issues/3343)

## Example

1. The root program owns the room flow for `/public/land-7` and the summoned `scout`. The room flow owns `t7`,
   which owns `builder`, `ci`, `reviewer` and `merger`.
2. The root program crashes while `ci` is checking a commit. The check and the other healthy processes keep running.
   If the root program runs out of retries, starting another direct child waits for a person to recover it.
3. A person stops `t7`, ending its four steps. The room flow and `scout` keep running. A fresh start named `t7`
   gets a new id, starts with fresh state and creates its own steps.

The full answer is in [What does the Cloudflare runner need to run fabrikalfa's root program,
deployed?](https://github.com/kamp-us/tea-fabrika/issues/3510#issuecomment-7795680063).
