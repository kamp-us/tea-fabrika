# About recovery

A process that stopped in the middle of a step starts again and runs that step a second time. This page is about why
that is safe for states, and how tools make it safe for work outside the process.

## Why a step runs again

The journal writes a step's end after the step. Between the writes being kept and the step being confirmed there is a
moment, and a process can stop in it: a defect, a deploy, a hard stop. The package does not try to close that moment,
because it cannot: no storage writes two things at once with the outside world. So it lets the step run again, and makes
running again harmless.

For states, the first run's writes stand and the second run's are not kept. The second run is there to finish the
step's other work, and to show its end once.

## Why outside work needs a tool

A step that posts a comment, run twice, posts two comments. Nothing in the process can take a comment back. So outside
work goes through a **tool**, which the journal knows about.

The first time a use runs, its answer, a success or a typed error the tool lists, is kept on the journal before the use
ends. A step that runs again gets each kept answer back, in the same order, and the tool's `execute` does not run. The
step's code does not change: it yields the tool like any Effect, and gets the same value both times.

A defect or an interrupt keeps nothing, because neither is an answer. That use runs again.

## Why a key

There is still a moment: after `execute` did the work and before its answer was kept. For that, each use gets a
**key**, the same every time that use runs and different for every other use in the process. Hand it to the outside
service as its key for a resend, or write under it, and a second try is a resend the service already knows.

The key is built from the step's delivery id and the use's number, so it is a Ledger entry id as it is. A tool that
writes to the Ledger can use it as the entry's id, and the Ledger's own resend rule does the rest.

## Why ids come from outside

A step's delivery id is the id its message was handed in with, through `deliver`, or a new one for a plain message.
In the design, the code that reads an inbox ([#2143](https://github.com/kamp-us/tea-fabrika/issues/2143), not on main
yet) hands each entry in with its own id, which a page made before it sent the press. Then the same press, sent again
after a dropped socket, is the same inbox entry, the same delivery id, and the same tool keys. Recovery and resends are one mechanism: an id the sender makes, kept by every layer.

## What it does not promise

- A typed error can be reported twice, never not at all.
- Two deliveries with one id are two steps. Telling a resend apart is the inbox reader's job.
- A step run again that uses another tool where its first run used a kept one is a defect: the step's code changed
  between lives, or it depends on something the journal does not keep.
