# Can a caller mistake a successful flow for a closed ticket?

Yes, if it acts on `done` alone. The caller in [the room](room.fab) requires the record of a close. The
[land](land.fab) and [meteor](meteor.fab) drafts try different promises with the same Tracker step. These are
throwaway proposals for the [Tracker discussion](https://github.com/kamp-us/tea-fabrika/issues/3511).

In the proposed declarations, `verify_merge` and `verify_print` turn a landed commit or a shop receipt into evidence
for the relevant criterion. The evidence and the close each have their own type. A close identifies a fact on a
particular ticket at a particular revision. A remaining count tells the caller why that evidence alone did not
finish the ticket. The programs and the event fields are sketches.

| What Tracker reports | land.fab | meteor.fab |
| --- | --- | --- |
| The evidence completed the ticket | Reports the close and succeeds | Reports the close and succeeds |
| One criterion is still open | Reports the count and succeeds | Reports the count and stops with an error |
| The work belongs to an earlier opening | Stops with an error | Stops with an error |

## What ran

Run `node check.mjs` here after installing the workspace. The [trace](trace.txt) is from that command.

1. The old checker checks the fields an input needs. Connecting `done` to `publish` fails because a close is
   missing. Renaming a commit or ticket id to fill that field also fails. If the publisher takes no fields,
   the same unsafe `done` connection passes.
2. The old checker accepts a script that still handles `remaining` with `done!` after we remove the line telling
   the caller what remained. It checks coverage of the step's events. It has no promise to check on success.
3. The extra check in this experiment gives each script a set of allowed results. For each direct `done!` it
   looks for one result from that same step and event with the required fields and types. The change above fails.
   Letting the print order succeed with work remaining fails too. The set lives in this experiment. No new fabsh
   syntax is assumed.
4. Feeding the last events to the earlier handler produced the outcomes in the table. Replaying the same close
   event at the room produced no second send. The listener belongs to the room and outlives the child flow.

## Limits

The [language](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/guidelines/programs/fabsh.md)
and [flow ruling](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886) allow a bare
event and an ending on the same trigger. The old parser only accepts quoted paths and lacks bare event targets.
The experiment quotes paths and models each public event as a send to a stand-in listener. It copies the
source field's kind across that boundary. The checker compares kinds, with no runtime proof of who issued a value.

The extra check covers these direct, unconditional successes. It does not prove that every graph terminates,
that a program tells the truth, or that a ticket is still closed. It assumes one source per exported event.
The room lines are for a prompt, where an unhandled event is a notice. Only the final branches are driven by
hand. No delivery, charge, print, provider update or application code runs. The
[separate Ledger experiment](../questions/README.md) checks a close that was followed by a reopen.
