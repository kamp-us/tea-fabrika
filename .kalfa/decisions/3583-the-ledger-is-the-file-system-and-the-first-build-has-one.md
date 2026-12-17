# The Ledger is the file system, and the first build has one for the whole project

The rooms of kalfa's tree (3578, and 3688; this line said fabOS's) hold messages and files, and something has to store them. We decided that the Ledger,
an append-only log with one order across every stream, is the file system, and that the first build has one Ledger for
the whole project. Decision 0014, which says the Ledger is never sharded by stream, stands untouched. We chose one
Ledger to start as simple as possible.

## Consequences

- Since 3682 the one Ledger is the team's, and each computer keeps a ledger of its own beside it. Where this record says
  the whole project, read the team's computer.
- A child room's path is its entry in its parent. Its store is the one Ledger, in streams named by the child's own id,
  so there is nothing to mount: in the first build a child has neither a store of its own nor its parent's as a separate
  object.
- A small mounts table tells which store holds which path. That it exists was decided with the flow language. What its
  rows are is not decided.
- One object does one thing at a time, so many busy rooms queue behind it. A measurement of that is what would ask for a
  cut, and a later cut is real work.
- Still open: how a file that can be overwritten or removed sits in a log that never changes. 0037 keeps a message's
  words in a row that can be deleted, keyed by id, outside the log entry, and that is the likely model.

The full answer, with its traces, is in [What is fabsh's folder tree, and how does a bare name resolve at the
prompt?](https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706).
