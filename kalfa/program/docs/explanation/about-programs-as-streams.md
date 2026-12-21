# About programs as streams

A program is a function from a stream of messages to a stream of outputs, and every step it takes is written down
before and after it runs. Most of the package follows from those two choices.

## A program is a stream function

`counter()` is not an object you start and stop. It is a function that takes an Effect `Stream` of messages and gives a
`Stream` of outputs. So everything Effect already does to a stream works on a process: `Stream.take`, `Effect.timeout`
around the run, interrupting the fiber, merging inputs from two places. The caller can end the input or interrupt
the fiber. A handler that knows its work is complete can [finish its own process](../reference/Process.md#finish).
The stream then ends after the last successful step, even if the caller still has messages to send.

This is also why a program's requirements are plain Effect requirements. A step that calls `HttpClient` makes the run
need `HttpClient`, and the type says so. A state is its own requirement too, as a `Context.Service` key is, and the run
takes it out, because the run provides each process its own place for its states. So a program lists no states, and
the app provides nothing per state.

## One message, one step

A process takes one message at a time, and each message is one step. A step reads states, writes states, and may fail.
Its writes are kept together when it ends well, and all dropped when it fails. After a step that ended well, the
outputs run, and show one value.

The outputs can only read. A write in an output does not compile, because only a step and an init provide the right
to write. So what a page sees is always a function of the states a step left, never a side effect of drawing.

## Two kinds of failure

A step can fail in two ways, and they mean different things.

A **typed error** is a step saying no to one message: the message was fine to receive, but the work cannot be done.
The process goes on, and the next message starts from the values before. The error goes to Effect's `ErrorReporter`,
not into the stream, because the stream's error is the input's: a refused message must not end the stream that
carries the next one.

A **defect** is a bug, or a world the program does not expect. The process ends, and a supervisor may start it again.
A typed error beside a defect is a defect too, so a step's outcome is always one or the other, never both.

## Every step is written down

A process keeps a journal. A message is written before its step runs, and the step's end after it. A step whose end the
journal holds is **confirmed**, and never runs again.

That one rule is what lets a process start again on its journal and go on. It gets the last kept values, and runs again
only the step that has no end: one cut off by a hard stop, or one that died. Nothing is replayed from the start, so a
long-lived process starts again as fast as a new one.

The cost is that a step can run twice. If the process stops after the writes were kept but before the step was
confirmed, the step runs again. The package makes this safe in two ways: the writes of the first run stand, and outside
work goes through a tool, which keeps its answer. See [About recovery](./about-recovery.md).

## The journal is a service

`Journal` has no default. A program run without one does not compile, so where a process's steps live is always the
app's choice, made in one line: `Journal.layerMemory` for a test or a short-lived tool, `JournalLedger.layer()` to
keep them on the Ledger, where a process outlives the app. The program does not change between the two.

The journal on the Ledger asks only for the `RemoteLedger`, so a process runs the same over a connection as next to the
Ledger. Each save is one append with the revision the journal just read: the Ledger's read, decide, append, done once
per save.

## What it chose not to do

- **No separate stop call for the stream caller.** The caller controls the input stream and the fiber. Only a step can use `Process.finish`.
- **No reset or delete of a state.** A state is what the steps left; a program that needs a fresh value writes one.
- **No list of states on the program.** A clash of two states with one name is found by the types when their value
  types differ, and at run time when they do not.
- **No engine in view.** The package runs on `@demlik/tea`, but no name of it is exported, so the engine can change
  without a program changing.
