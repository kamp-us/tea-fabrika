---
summary: How Erlang, Elm, Linux epoll, Discord, SCXML, SQLite and Temporal order independent results, handle busy readers and keep enough history for recovery.
---

# Which of two results goes first?

Read on 2026-12-21 from the systems' own manuals, specs and code for
[the flow event order question](https://github.com/kamp-us/tea-fabrika/issues/3788).

Two steps report to one flow. One passes and can start a paid review. The other cancels and sends the flow to
`stopped!`. Both results are saved, but the notification for the second arrives first. The precedents below
cover different parts of this problem.

## Independent results

- Erlang guarantees signal delivery order for a pair of sender and receiver. Ordinary received messages go to
  the tail of the receiving process's queue. `receive` takes the earliest matching queued message and tests
  its clauses in written order. OTP 28 added optional priority messages, which can move messages ahead of
  ordinary ones. See [Processes](https://www.erlang.org/doc/system/ref_man_processes.html) (Delivery of
  Signals, Adding Messages to the Message Queue) and [Receive](https://www.erlang.org/doc/system/expressions.html#receive).
  Two children are independent senders, so either result may reach the parent first. A quiet child does not
  hold up a matching message from the other. The language's ordering rules establish no saved order on restart.
- Elm core 1.0.5 hands the commands in a `Cmd.batch` to the runtime together and makes no promises about
  their results' order. See [the source of Cmd.batch](https://github.com/elm/core/blob/1.0.5/src/Platform/Cmd.elm#L52-L62).
  Listing the passing check first gains no guarantee that its result comes first. The command list alone
  supplies no evidence for how the parent routed results before it restarted.

## A busy reader

- On Linux, `epoll_wait` returns readiness for at most the requested number of file descriptors. If more are
  ready, successive calls rotate through them. The manual also shows that draining a busy stream without
  giving other streams a turn can still starve them. It advises keeping a ready list and taking turns.
  An already-ready descriptor can have additional wakeups ignored, and a cached event for a closed
  descriptor needs a closed marker. See [epoll_wait(2)](https://man7.org/linux/man-pages/man2/epoll_wait.2.html#NOTES)
  and [epoll(7)](https://man7.org/linux/man-pages/man7/epoll.7.html) (Possible pitfalls and ways to avoid them).
  A wave of room activity can keep a naive reader busy while a stop waits. A wakeup can prompt a bounded
  read and leave the source marked ready for another turn. A repeated wakeup can be redundant while two
  saved occurrences still need separate handling. These are lessons about scheduling reads. The interface
  supplies no durable event order or restart cursor.

## Replaying saved order

- Discord Gateway's Resume request includes the session ID and the last received event's sequence number.
  When resume succeeds, missed events arrive in sequence before the Resumed marker. Resume can also fail
  when the session expires. See [Resuming](https://docs.discord.com/developers/events/gateway#resuming).
  This is an example of recovering the order of a single stream even when a connection drops. A flow reader
  could use a saved position for a similar purpose. Discord's receive cursor gives no evidence that a
  local action started or completed. It gives no combined order for two independent sessions.
- SQLite allows one writer at a time for a database and normally isolates readers from uncommitted writes.
  In WAL mode an open read transaction retains its original snapshot even when another connection commits.
  A stale reader must begin a fresh transaction to see the new writes. See
  [Isolation in SQLite](https://sqlite.org/isolation.html).
  This supplies a place to give both children a common saved order if their results are appended in the
  same database. A reader that already holds an older snapshot can miss the newly saved cancellation until
  its next read. SQLite's writer lock alone tells us neither what positions the Ledger assigns nor which
  position a parent processes next.
- Temporal stores a sequence of events for each workflow execution. A workflow can record the result of a
  nondeterministic choice using its Side Effect API and recover that result during replay. The docs warn
  that a failing Side Effect function can run more than once. See
  [Events and Event History](https://docs.temporal.io/workflow-execution/event#event-loop) and
  [Side Effect](https://docs.temporal.io/workflow-execution/event#what-is-a-side-effect).
  This is a precedent for saving the parent's own chosen next occurrence when order can vary, and for
  keeping the choice distinct from performing paid work. It supplies no answer about which of our two
  results the parent ought to choose or whether a particular paid request completed.

## One occurrence, several routes

SCXML 1.0 processes an external event and the transitions it triggers before processing the next external
event. If transitions compete within the same state, the earliest eligible one in document order wins.
For parallel states it selects compatible transitions, with priority rules to resolve overlapping state
exits. It executes the chosen transition actions in document order and stops on reaching the top-level
final state. See [SCXML sections 3.13 and Appendix D](https://www.w3.org/TR/2015/REC-scxml-20150901/).

A rule that lets both the normal route and an ending route fire for one occurrence
([the flow's existing answer](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886))
has different semantics from SCXML's competing transitions. SCXML offers a precedent for finishing the
handling of one occurrence before another and for explicit tie rules when two endings compete. Its
event-selection algorithm leaves the lifetime of paid work in our flow outside its scope.

## What this cannot tell us

These were readings, without running any of the outside systems. They leave three calls for the flow's own
tests: whether a project Ledger position or the parent's saved choice sets the order of independent results,
how to keep one occurrence's routing and remembered progress together, and how much catch-up a busy reader
must do before seeing a stop. A saved result, an action saved to send, a paid turn already admitted and a
reply after the owner ends each need evidence of their own. The examples above supply no guarantees about
Fabrika's admission, billing or stop implementation.
