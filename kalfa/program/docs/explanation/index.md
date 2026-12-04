# Explanation

These pages are about the package's ideas: why it is shaped the way it is, and what it chose not to do. Read them away
from a task. For steps, see the [how-to guides](../how-to/index.md); for exact rules, the
[reference](../reference/index.md).

- [About programs as streams](./about-programs-as-streams.md): the central idea. A program is a function from a stream
  of messages to a stream of outputs, each step is written down before and after it runs, and a confirmed step never
  runs again.
- [About recovery](./about-recovery.md): why a step can run twice, and how tools, their keys and ids made by the sender
  make that safe.
- [About processes](./about-processes.md): names and pids, a supervisor that decides nothing, links and monitors, and
  places that share one ledger.
- [About views](./about-views.md): outputs as entries, presses as inbox entries, a page's fold, and why a view holds no
  state of its own.

## Not on main yet

Takeover ([#2142](https://github.com/kamp-us/tea-fabrika/issues/2142)) adds a section to
[About processes](./about-processes.md). The inbox on the ledger
([#2143](https://github.com/kamp-us/tea-fabrika/issues/2143)) and the Cloudflare runner
([#2146](https://github.com/kamp-us/tea-fabrika/issues/2146)) add a page, about a process that sleeps between wakes.
