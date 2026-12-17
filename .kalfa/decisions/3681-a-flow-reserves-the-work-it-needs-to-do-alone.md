# A flow reserves the work it needs to do alone

Two flows could pay to land the same ticket while a third could safely translate it. We chose a reusable
`reserve` program in the fabrikalfa pack. Each flow names the work it needs to do alone, so Tracker can keep
one assignee without having to know which kinds of work can run together.

## Consequences

- For example, two flows try to reserve landing ticket 7 in the same project. One gets the reservation. The other
  stops before spending anything and can identify the first flow where permissions allow.
  Translating ticket 7 can start independently.
- A reservation belongs to the [flow's id](3609-a-process-is-its-id-saved-state-and-sends-follow-it-and-a-name-is-only-a-label.md).
  A restart, a budget wait or a question keeps it. It ends when the
  [flow ends for good](3610-a-persons-stop-or-kill-is-final-and-a-flow-that-is-gone-for-good-takes-its-steps-with-it.md).
  Even a killed flow that sends no last message must leave the work available again.
- Starting a step and starting its work are separate. The builder waits for the reservation. Accept a paid turn only
  while the flow holds that reservation. This includes fixes and turns held for a budget answer.
  This costs a saved reservation and a check on each turn. A reservation grants no permission to act.
- A release must match the current holder and the version it checked. An old receipt proves who got the
  reservation then. Another flow may hold it now.

In the [Ledger experiment](https://github.com/kamp-us/tea-fabrika/blob/81275ced71558d8d42094516b629689b01521ac9/kalfa/program/prototype/flow-run/tracker/reservation.txt),
a late release using the latest version cleared the next flow's reservation. Checking the holder prevented it.
The [flow experiment](https://github.com/kamp-us/tea-fabrika/blob/8554dc36d22029242669c0b3013a7d40aae87c90/kalfa/program/prototype/flow-run/tracker/choices/README.md#can-two-builders-start)
also showed that a fix can reach the builder early. It simulated the worker and cannot tell us when work already
sent to another machine has stopped.
