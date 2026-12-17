# Ticket 7 needs a footer fix and a screenshot

Start with [land.fab](land.fab) and [the flow that calls it](ticket7.fab). The caller supplies the ticket and the
two agents. The merge meets one criterion. The screenshot decides which successful result the caller hears.

| What was already on ticket 7 | What `land` reports | What the caller does |
| --- | --- | --- |
| No screenshot | `remaining { ticket: 7, count: 1 }`, then `done` | Requests a reminder and waits for it to go out |
| Screenshot already accepted | `closed { closure: ticket/7/entry/26 }`, then `done` | Announces the recorded close and waits for publication |
| Someone reopened the criterion while the work was in flight | `stopped` | Stops without either notification |

The only proposed language addition here is the `results` line. It borrows event types from imported programs,
as `args` borrows argument types. A script that declares results must publish one of them on each successful exit.
Two arrows on the same event fire together. One tells the caller which result it got and carries its fields. The
other ends the flow. The caller can handle `done` without needing the record of a close. Publishing needs that record.

A script with no `results` line still has the ordinary endings. That is enough for the outer flow here.
[meteor.fab](meteor.fab) makes a stricter promise. Only a recorded close counts as success for the order.

## Try it

Run `node check.mjs` here on the prototype branch after installing dependencies. [The trace](trace.txt) includes
the three paths, repeated deliveries and three edits the checker rejects. Try these lines when reading the room example.

```text
from . use ticket7
ticket7 as footer
```

If the reviewer asks for another fix after the two automatic fixes, a person can send
`@footer fix --notes "Restore the footer link"`. The two `inputs` lines carry the notes to the builder.

## Limits

These are sketches for the [Tracker discussion](https://github.com/kamp-us/tea-fabrika/issues/3511).
The experiment reads `results` from the files and uses the [earlier checker](../outcomes/check.mjs) with a
stand-in for public events. It checks direct successful exits. It supplies the step events by hand. GitHub,
the agents, the Ledger and notification programs do no work here. The print script is checked only.
The [current language page](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/guidelines/programs/fabsh.md)
has no `results` line.
