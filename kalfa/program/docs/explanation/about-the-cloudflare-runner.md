# About the Cloudflare runner

A process on the memory or Ledger layers is a running fiber: it waits on its inbox and sleeps until its next timer. A
Durable Object cannot hold a fiber that long. The platform evicts an idle object, and it may reset a busy one. So the
runner turns the process inside out: nothing waits in memory, and each piece of work is a short wake.

## A wake, not a life

On the other layers, one life of a process runs from its start to its end. On the runner, each wake builds a life,
runs what is due, and drops it. The journal on the Ledger holds everything the next wake needs: the states, the timers,
the step that was running when a wake was cut, and how far the process read its inbox.

That last one is new. A process on the Ledger layers reads its inbox as a stream and remembers its place in the
stream's reader. The runner has no reader that outlives a wake, so each message's inbox revision goes into the journal
with the message, and the Model keeps the largest one. The next wake reads the inbox past it. A plain run never writes
it, so a log written before the runner reads the same as before.

## Why each wake opens the same journal

A journal on the Ledger counts its opens, and the newest open owns it. If each wake opened the journal anew, each wake
would take over the one before. So the runner keeps one open id per process, in the process's row, and opens with it.
An id the journal already holds appends nothing: the wake is that same open again. A real takeover, by an open with
another id, still ends this copy at its next save, and the runner then writes a `taken_over` fact, in place of `exited`, and drops the row.

## Three ways to wake

- A start runs the init, keeps one `started` fact, and serves every row.
- The Ledger's Waker calls `woken` after an append to a stream the runner asked about. The runner hands the call to its
  reader before it waits on its lock, so a step that waits on the Ledger inside a wake still hears it.
- The alarm. The runner keeps exactly one: the earliest timer of any process, or the recheck, or now when work is
  left. Every wake serves every row, so a lost wake costs at most one recheck.

Each wake first sets a guard alarm a short time ahead. If the platform resets the object in the middle of a wake, the
guard alarm runs it again, and the step that was cut runs once more, as recovery does on every other layer.

## Why the memory is a hint

The row of a process keeps the inbox revision it reached and its earliest timer. They let the runner ask the Ledger one
cheap question per process instead of opening every journal on every wake. They are hints only: a wake reads the true
cursor and the true timers from the journal, so a cut between the journal's save and the row's write loses nothing.

## Why an output is caught up, not resent

A step's journal save and its output entry are two calls to the Ledger, so a wake can be cut, or the Ledger can fail,
between them. The step is kept and never runs again, so its end is gone. The row's cursor is the mark: it is put after
each step's end is on the stream. At boot, every inbox entry the journal took past it is a step whose end may be
missing, and the runner appends one `shown` of the outputs as they stand, listing them all. This is how a read model
catches up from a checkpoint. Each step has one id, `end:<delivery id>`, whether it ends as a `shown` or a `refused`, and
the catch-up's entry goes under the last of those steps'. So a resend of the same entry gets the first answer, and
`IdReused` means the step's entry was written already, whatever it was: a `refused` the Ledger kept, whose answer was
lost, stays the step's one entry. Only a `refused` the Ledger never kept reads as answered: the step was kept, its writes
dropped, and the page draws the last good output.

## What it cannot do yet

The runner gives a step `send`, `whereis` and timers. Supervision, child processes, links and monitors need a process
to answer while another is running, which the wake model does not have yet: see
[#3343](https://github.com/kamp-us/tea-fabrika/issues/3343), [#3344](https://github.com/kamp-us/tea-fabrika/issues/3344)
and [#3345](https://github.com/kamp-us/tea-fabrika/issues/3345). Each wake replays a journal from its start, which grows
with the process's life; a checkpoint comes with [#3346](https://github.com/kamp-us/tea-fabrika/issues/3346).
