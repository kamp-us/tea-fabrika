# Before the first release, a saved-shape change wipes the data

Until fabrika's first release, v0.0.0, a change to a shape `next/` saves (state, ledger rows, messages) deletes the old
data and starts fresh. No migration step, no read-time upgrade, no conversion helper. Nobody holds data worth keeping
yet, and a migration written now would guard data that does not exist while slowing every shape change. A quick check
that no real deploy holds data before a wipe is fine. The rule for after the first release is not decided here; it
comes up when a release is near.
