# Can the same Tracker step close a code ticket and a print order?

Yes, in the flow prototype. Each script names its ticket when it starts. The flow chooses when to send
`@ticket.close`. Tracker reports what it saw. This is a throwaway experiment for
[What is Tracker's protocol as a program, with GitHub's issues as its first backend?](https://github.com/kamp-us/tea-fabrika/issues/3511).
The program names and events are proposals. This branch stays out of main.

Open [try.html](./try.html) locally. Choose a run and press **Next step** or **Play full run**.
Switch between the simulated issue and ledger to reset the run with the same script.
**Undo last step** rewinds the simulation, including the print shop.

## What the two flows say

| Script | Example start in fabsh | When it closes |
| --- | --- | --- |
| [land.fab](./land.fab) | `land --ticket 7 --builder forge --reviewer scout as t7` | Delivery reports a merge. |
| [meteor.fab](./meteor.fab) | `meteor --ticket 42 --judge noor as night` | The press confirms one copy or the shop finds the receipt. |

In both scripts `close --ticket $ticket as ticket` remembers the target. Delivery can keep reporting just a commit.
The shop can keep reporting just an order. The checker rejects a close input that needs the ticket from
`landed`. Adding unrelated events such as `assigned` to the step also fails. Each event needs a line in the file.

The observatory sells a flipbook of a meteor seen from two roofs. The cameras must agree on which meteor.
The choice program prepares the question. Tracker's `comment` posts it. The judge can confirm a view on the ticket
or in fabsh before 02:15. The first valid reply wins. A new question gets a new ID. The shop still sees one order
per ticket, so the old choice cannot authorize a second $8 print.

## Where the examples broke

- **Mid-write reopen.** A person closes and reopens the ticket between the last read and the write. The simulated
  ledger checks the opening as it appends, so `changed` leaves the ticket open. The issue accepts the write.
  `overwrote` tells the flow to stop with a closed ticket that needs attention. Reading first helps with lost replies
  but leaves this race. GitHub documents [reopens](https://docs.github.com/en/rest/using-the-rest-api/issue-event-types#reopened)
  and [issue updates](https://docs.github.com/en/rest/issues/issues#update-an-issue). Its
  [conditional request guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests)
  gives no guarantee that an issue update can check the old version and write in one action.
- **Two starts.** Two runs of the same ticket each spent $3 and sent a commit to Delivery. There was one close write.
  Assigning a person and preventing duplicate work are separate decisions. Two runs for different tickets also ran
  together. One finished and the other stopped on a reopen. A run name must be independent of the ticket ID.
  Using `JUL-7` in the process name failed because process names reject uppercase letters.
- **Two successful checks.** The original example's repeated CI success sent both a2 and a3 to Delivery.
  Both asked to close the same ticket. One write hid the extra work. A closed ticket alone cannot prove what merged.
  In another run the ticket was already closed and canceled CI still stopped the flow.
- **Blocked question.** A flow over budget holds every ordinary send. Applying that rule to the comment arrow in
  `meteor.fab` holds the question too. The working comparison uses the separate request from the budget check to post
  the question outside the paused work. A simulated reply then reaches the existing budget input.
- **Lost print reply.** A repeated camera report, comment and answer still led to just one print. After a lost reply
  the flow looked up the order. Without a receipt the flow stopped and left the charge unknown. With a receipt,
  reopening and choosing a different clip stopped at the shop.

## Reproduce

The [original flow experiment](../README.md) supplies the parser, checker, memory runner and four fake programs.
From the repo root after `pnpm install --frozen-lockfile`, run the following commands.

```sh
cd kalfa/program/prototype/flow-run/tracker
node demo.mjs
node assemble.mjs
```

[demo.mjs](./demo.mjs) runs 29 scenarios through the in-memory flow program on `@kalfa/program`.
[trace.txt](./trace.txt) keeps the output. It includes one deliberate crash after a send and two deliberately
invalid declarations. [assemble.mjs](./assemble.mjs) rebuilds the single-file demo. The browser uses the same parser,
routing logic and [simulated operations](./model.mjs). Buttons supply events. Restart in the page reloads a snapshot.

## What this cannot tell us

No live GitHub writes, ledger transactions, camera feeds, purchases or paid agent calls are part of these runs.
The issue history and comment markers are idealized. A provider may be unable to tell who changed what or when.
The ledger check assumes a conditional append. The shop assumes a durable order lookup within one project.
The clock, replies, identities and confirmations are supplied by the example. Real delivery, authentication,
handling a reply during publication and storage across a machine restart remain open. The quoted pack paths follow
the original parser, which resolves programs from the example's declarations. These scripts run in this prototype.
