# Explanation

These pages are about the package's ideas: why it is shaped the way it is, and what it chose not to do. Read them away
from a task. For steps, see the [how-to guides](../how-to/index.md); for exact rules, the
[reference](../reference/index.md).

- [About the log](./about-the-log.md): the central idea. One append-only log of named streams, an id the writer makes so
  a lost answer is safe to send again, a revision against a position, and a refusal against a failure.
- [About read, decide, append](./about-read-decide-append.md): why a program on Cloudflare reads, decides and appends
  once with an expected revision, and why the `RemoteLedger` has no transaction.
- [About parked waits](./about-parked-waits.md): why a wait in the Ledger object holds nothing running, why a wake is
  only a hint, and what only a real deploy shows.
- [About stamps and admissions](./about-stamps-and-admissions.md): the caller's side against inside the append, and why
  a slot belongs to its stamp.
- [About one core](./about-one-core.md): why every provider shares one core, and is only a view of its storage.
