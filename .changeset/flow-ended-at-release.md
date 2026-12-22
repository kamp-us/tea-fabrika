---
"@kalfa/program": patch
---

`ProcessLedger.publications` and `ProcessLedger.hostedPublications` now tell a `role: "flow"` process as ended at its
`released` row, no longer at the row where its own run ended. A flow's own final event and any other process are told
as before.

- On the local registry that row comes after everything the flow started has ended. The hosted runner does not end a
  flow's steps yet, so there it can still come before they end.
- A room's shared flow, one whose name starts with `rooms/`, can come back after its last restart. It is not told as
  ended while it is held, only at its release after a stop. `held` changes nothing for it.
- If your host holds any other flow after its last restart (`holdOnExhaustion`), pass `held: true` with that source. The
  flow is then told when its restarts run out. Without it, it is told at its release.
- If you saved a flow's `ended` occurrence, its position and revision no longer match. You hear that `ended` again.
- A late `released` row of an earlier process with the same name no longer hides the end of the next one.
