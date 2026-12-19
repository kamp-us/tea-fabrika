# A flow's `done` event carries its declared outputs

A caller can hear a flow succeed and still have no way to tell what it accomplished. We decided that a script can
name its outputs and that every `done!` must supply them to the existing `done` event. This gives callers the
[same four parts as any program](3654-a-programs-declaration-is-four-maps-from-a-name-to-a-plain-schema.md)
and lets the checker catch a missing field before anyone starts the flow.

## Consequences

- [Outputs show what is true now. Events tell what happened.](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)
  The finished flow keeps the values it gave `done`. A caller gets them in that event, even if the ticket has since
  changed. A script with no `outputs` line still emits `done` with no fields. A `stopped` ending promises none.
- The checker takes each output's type from all events that can lead to `done!`, including a cap's last arrow.
  Adding a way to succeed can break a caller that only handles the old case.
- For example, a flow may succeed when Tracker records a close or reports work remaining. A caller that requires
  a recorded close cannot use that flow's decision. If work remaining leads to `stopped!`, the caller can rely on
  the close. [The ticket may since have reopened](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813).

## Considered options

A separate `results` line would give scripts a second way to say what they produce. Guessing from other events
would also be ambiguous. A flow can emit two events as it finishes, or none besides `done`.

The [language guide](../guidelines/programs/fabsh.md#a-caller-that-uses-the-commit) shows a caller using a commit. The
[Tracker experiment](https://github.com/kamp-us/tea-fabrika/blob/0b5c067d9009313386e8fba30b39ef05930117c9/kalfa/program/prototype/flow-run/tracker/outputs/trace.txt#L23-L28)
checked both directions with two cases. It used simulated delivery and cannot prove recovery after a crash.
