# One question, two places to answer

Open [the offline demo](./replies.html) in a browser. Choose a story and press the four numbered buttons.
Try a different order or write your own comment. Nothing leaves the page. These are proposals for a first run.

## Two examples

In a room containing the scripts, start either flow.

```text
from . use land, meteor
land --ticket 7 --builder @forge --reviewer @scout as t7
meteor --ticket 42 --judge @noor as night
```

### A fix that arrives one commit late

[land.fab](./land.fab) is the [guide's script](https://github.com/kamp-us/tea-fabrika/blob/2d98b31277c798719eec3d6131450591e880c433/.kalfa/guidelines/programs/fabsh.md#the-land-script).
The third request for changes hits the question in `@reviewer: changes -> @builder.fix max 2 then -> ?`.

- **Fabrika on ticket 7** · Ada or Noor, Help still leads to a missing page on c11. The two automatic fixes are used.
  A new fix can spend money. If checks and review pass, it can lead to a merge. So far $2.10 of $20 is reported.
  The review cost is unknown. Reply with `/fix q57` followed by your note.
- **Ada starts typing** · `/fix q57 Keep the label Help and link it to /support. Add a mobile screenshot.`
- **Noor answers in fabsh first** · She asks the builder to link to /contact. The flow records her answer to q57.
  The builder pushes c12. The reviewer wants a new screenshot. The bot asks again on q58.
- **Ada posts her draft** · Her reply says q57. It cannot answer q58. The person can see who answered q57
  if allowed. No extra work starts.
- **Ada** · `/fix q58 Retake the screenshot at 375px.` That text supplies the single `notes` field of `fix`.
  It grants no extra permission. The fix does not refill the two automatic attempts.

### A view for one print

[meteor.fab](./meteor.fab) asks right away at `@sky: pair -> ?`. The two clips are safe to share on this ticket.
The $8 print is funded already. Picking an angle cannot authorize a new charge.

- **Fabrika on ticket 42** · Noor, the east camera caught the full trail of M17. The west camera caught the flash
  over the ridge. Which view goes in the flipbook? Reply before 02:15 UTC with one of these lines.
  `/pick q42 east` or `/pick q42 west`.
- **Noor** · I like east. Is west brighter? This is discussion. Ada cannot pick even with the exact words.
- **Noor** · `/pick q42 east`. The flow records her pick and sends `pick` with the field `side` set to `east`.
  It can now request the print. An edit to west, a second delivery of the first comment and a later west pick
  from fabsh all leave that answer alone.
- **The shop loses its reply** · The script looks up the original order. If the shop cannot confirm it,
  the flow stops and the ticket stays open. The script never blindly prints again.
- **A new order** · A later run asks about M18 as q43. A delayed q42 reply leaves it alone.

The draft uses one new comment for one answer. Only the input offered by that question is available.
A note is text. It never runs as a shell line. The draft covers a single text field and a choice.
It assumes the person, ticket, run, facts and permission can be checked at acceptance.
The app still needs to verify the delivery and account. The examples assume a question safe to share.

## What can a caller verify?

```text
from . use settle
settle --ticket 7 --builder @forge --reviewer @scout as t7
```

[settle.fab](./settle.fab) calls land and checks the commit before asking Tracker to close the ticket.
Every successful path of land must supply a commit. Every successful path of settle must supply a decision.
That decision can still say there is work left. In meteor, work remaining stops the flow.

Run `node check.mjs` from this directory with the workspace dependencies installed.
The [trace](./trace.txt) shows the checks and where they stop. Landing ticket 8 while verifying ticket 7
still type checks. Ending on a replacement commit also type checks. Both produce commits.
The receiver still needs to verify the actual merge, the ticket and its current opening before counting it.
The draft checker uses the earlier parser, stand-in declarations and a local check for output fields.
It checks the child first, then gives the caller that declaration. It cannot prove an outside fact or that a run ends.

## Can two builders start?

[reserved.fab](./reserved.fab) changes the contract in the guide. In the old runner all steps start and the builder
works immediately. In this variant a builder waits for `start`. An early `fix` can still reach it. Each turn must
check the current holder before it starts. A reply to a previous reservation cannot let an old run spend again.

A landing holds the work for one project and ticket. A translation may run alongside it. Pausing for an answer,
waiting on a budget and restarting keep the same holder. When the run ends for good, the proposal retires its
rights to act and releases the reservation. Recovery must handle a killed run that never sent a last message.
A delayed release must check the holder and version together. See the [memory Ledger race](../reservation.txt).
Only landing is covered here. A caller that continues after land ends still has to check the ticket on close.

The trace uses real flow input and event handling, then simulates a worker admitting a turn in one step.
Its dollar amounts are invented. A real handoff still needs a stable turn id and a check at the point work is
accepted. A worker already outside our control may still be running. The demo does not solve that.

## Limits

The demo simulates question ids, members, costs, time and delivery. The old flow handler can forward a direct
answer and still leave the question open. The [separate Ledger experiment](../questions/README.md) tries
both orders of saving an answer. Neither experiment tests a real provider, live permissions or recovery of a
print after a crash. No new language syntax or production program is installed here.
