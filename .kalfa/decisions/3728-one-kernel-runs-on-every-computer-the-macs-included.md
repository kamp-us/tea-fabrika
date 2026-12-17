# One kernel runs on every computer, the Mac's included

The first run needs the Mac only for fabsh, the prompt, git and the agents' sessions (3682), and `@kalfa/program` has
a runner for Cloudflare and one in memory, so a smaller runner for the Mac alone would be the quick way. We decided
that the same `@kalfa/kernel` (processes, the tree, rooms and the door, 3688) runs on every computer from the first
build: on Cloudflare, and on the Mac as a Node.js process with its ledger in a SQLite file and no workerd. We chose
this because a person alone runs only their Mac (3688), so a room, its flow and the door have to work there one day,
and a smaller runner would be thrown away on that day.

## Considered Options

- A smaller runner for the Mac that carries only processes: rejected. It is less work before the first run, and it
  would be written again when a person alone makes a room on their Mac.
- workerd on the Mac, so one runner serves both: already dropped by 3682 and 3688. A person alone runs only their Mac.

## Consequences

- **The kernel calls no platform.** Each kind of computer gets a runner under it, and both are kalfa's (3549).
- **The Mac's side has a door too,** since the kernel does not start without one (3688).
- **More work before the first run.** The kernel's code is inside `@kalfa/program` today and moves out first (3688).
  No runner for Node.js exists: `@kalfa/program` has entries for `cloudflare`, `ledger` and `memory` only. The Ledger
  already has a SQLite backend.
- **Not exercised by the first run.** Its rooms live on the team's computer (3682), so nobody makes a room on the Mac
  in that run.
- What that runner must do when the link drops or the Mac restarts is open in [What must the runner on a Mac do when
  the link drops, the Mac restarts or a name is taken?](https://github.com/kamp-us/tea-fabrika/issues/3683).

The full answer is in [Where does the first run happen, now that the system is one install and Fabrika is a
pack?](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958)
