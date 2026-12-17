# Can a flow use Program.outputs for a successful finish?

Yes in this experiment, if the run saves what it finished with. The screen sees the current state of the run.
The caller receives the selected fields in the existing `done` event. Both come from the same step. Neither needs
a later read of the ticket. Ticket 7 closed at entry 26, reopened, then closed at entry 28. A slow caller still heard
26, even after the screen for the ticket showed 28. Whoever wants to know if the ticket is still closed must check
again.

This is an open [Tracker question](https://github.com/kamp-us/tea-fabrika/issues/3511). The
[approved language](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/guidelines/programs/fabsh.md)
has no `outputs` line. [The rule for events and outputs](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)
keeps edges on events. [XState](https://stately.ai/docs/xstate/v5/invoke) also hands the parent the child's output on
completion. Our [Program.outputs](../../../../src/Program.ts) can already show a value as the work runs.

Start with [resolve.fab](resolve.fab) and [update.fab](update.fab) to see just the last step and its caller. They use
the third example below. Submit checked evidence to the caller and it reaches the same close program.

## Three complete examples

1. [land.fab](land.fab) and [ticket7.fab](ticket7.fab) use the existing spelling. The caller chooses which
   notification to send from the named events. The current output of the run can show that it finished. Nothing
   requires an event with a fact about the ticket on each success. Delete the line that publishes `remaining`. The
   script passes. Its caller catches the omission because it listens for that event. Guessing which event counts is
   ambiguous too. The same step can emit an audit event alongside `closed`.
2. [finish.fab](finish.fab) and [publish.fab](publish.fab) require the close. The draft line `outputs closure` names
   the field to save when the flow succeeds. Each event leading to `done!` must supply it. The checker takes its type
   from the source program. Only that field travels on `done`. A bare merge, a retry cap and the missing screenshot
   cannot supply it. A commit renamed to closure fails the caller's type check.
3. [decide.fab](decide.fab) and [notify.fab](notify.fab) use a second draft of Tracker's event data. Both events
   supply a field called `decision`. A recorded close carries the Ledger entry. Work remaining carries the ticket
   and count. The checker takes the two cases from their shared Tracker type. A receiver that only accepts a
   recorded close fails. Change the one line for `remaining` to `stopped!` and that same receiver passes. This
   moves the choice of notification into the receiving program. Use the first version to make that choice in fabsh.

The second and third examples try one rule. The script names the fields to keep. The same finished state gives
the screen its output and the caller its event. The spelling, the type check and carrying those fields on `done`
are proposals. A script with no declaration keeps today's empty `done`. It can still emit other public events.

## Check both directions

The first checker compared field types for equality. It rejected a run that only produces a close when the caller
could handle both a close and work remaining. The checker now accepts a case wherever the whole declared union
is accepted. It still refuses the reverse and a close sent to a receiver that only takes work remaining.

## What ran and what this cannot tell us

Run `node check.mjs` in this folder on the throwaway branch. [The trace](trace.txt) uses the real memory journal,
state, Program.outputs and the earlier flow prototype's interpreter and checker. The inputs are simulated. An array
stands in for event delivery. The replay restores the caller's saved state and hands it the same event twice. No
agent, GitHub edit or notification ran. This cannot prove delivery across a crash or that an entry came from a
trusted sender. The checker examines each success arrow, including cap fallbacks, without solving which arrows are
reachable. Only the two declared Tracker cases are joined here. It is not a general type checker.
