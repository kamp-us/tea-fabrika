# About processes

The package borrows its words for running many processes from Erlang and OTP: names, pids, links, monitors, exit
signals and a supervisor. This page is about what that borrowing keeps, what it changes, and why.

## A name and a pid

A **process name** is how the rest of the app finds a process: `tracker:1`, `ada/scout`. A **pid** is one life of it.
A restart under the same name is a new pid. Most calls take a name, because a name outlives a defect. The calls that
take a pid, `exit` and `unlink`, are about one life on purpose: a signal meant for a life that already ended must not hit
the next one.

A name started again begins with nothing: a new journal key, so no old state and no old answers. A supervised restart
is different: it keeps the journal key, so the new life goes on from the old one's states and timers.

## A supervisor that decides nothing

In OTP, a supervisor is a process with a strategy. Here the decision is a `Schedule`, given to `Program.supervise`:
when to restart, and when to stop and wait for a person. The `Supervisor` service only records. That keeps the restart
rule a plain value the program carries, testable with Effect's own clock, and lets the app pick where the records go,
memory or the Ledger, without touching the rule.

Only a defect restarts. A typed error is a refused message, not a broken process, and a stop from outside is somebody's
choice. Restarting on either would undo a decision.

## Links and monitors

A **link** is shared fate: two pids that end together. A **monitor** is one-way news: the watcher hears, once, and the
watched never knows. Both are kept on the pid or the name they belong to, so they behave across restarts the way the
words say: a link dies with its pid, a monitor lasts with its watcher's name.

A process that wants to outlive a linked partner **traps exits** by listing `Process.Exit` among its inputs. There is no
trap flag. The same rule covers monitors and timers: a message that comes back later is a message the program must
list, and the types check it. A program that would get a message it cannot read does not compile.

## Calls inside a step are tools

Starting a child, sending a message or setting a monitor from a step is outside work: it changes the world beyond the
step. So those calls are tools, and a step run again gets their first answers and does nothing twice. `link` and
`unlink` are plain calls, because a link belongs to the pid, and a step run again on a new pid must link that pid.

## Places

A **place** is where a process runs: one app, one tab, one Durable Object. `Process.layerMemory()` is one place that
knows only itself. `ProcessLedger.layer({ place })` writes each life's facts on the Ledger, so every place on one ledger
answers `whereis` alike. The place is required, so two apps never share one by accident.

The facts are the only shared table. There is no registry service to keep in step: a place reads a name's facts stream
when it asks, and the Ledger's order settles who came last.

## Not yet

- **Takeover.** Two places that start one name both run it today, and a place that stops without ending its processes
  leaves them live on the ledger. Takeover, [#2142](https://github.com/kamp-us/tea-fabrika/issues/2142), adds a
  section here when it lands.
- **Links and monitors across places**, [#2145](https://github.com/kamp-us/tea-fabrika/issues/2145).
- **Nothing checks who may start, end, signal or watch a process.** A guard pipes onto the call.
