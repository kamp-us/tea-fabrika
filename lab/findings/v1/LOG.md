# Research log, Program v1

Each entry is written before its experiment runs: the question, what I expect, and the control. What was found is in
[`REPORT.md`](./REPORT.md). Times are UTC, 25 December 2026. The window is 05:41 to 07:41.

## 05:44. Q1, one complete Notes program

- **Question.** Can the author API (an `RpcGroup`, a Layer that returns handlers and outputs) and the checked Undo (a
  button sends the edit it was shown) be one realistic Notes program, with no cast on the author's page?
- **I expect** yes for the page, with three things missing: Redo by the edit's identity, which the Undo library does not
  have yet. A way for a library to hand the program its outputs and replies as schemas, so the author does not retype
  them. And the library's own deep import of the kernel's `Patch`, which is not on the kernel's index.
- **Control.** The fifteenth findings' page compiles and runs, and the sixteenth's three button cases pass.
- **Smallest counterexample I will look for.** A line on the page that needs `as`, or a declared type the author must
  copy by hand from a library.

## 05:50. Q1, found

The page compiles with no cast and its three tests pass. Written down in the report. One thing I did not expect: no
handler needs its payload typed by hand, not even inside `Effect.fnUntraced(function* ...)`. The declaration types it
through the generator's return. The fifteenth findings' page annotates four payloads that it need not.

## 05:52. Q2, an answer that cannot be saved

- **Question.** A handler returns an answer of the right type and a wrong value. Today the process stops at every open.
  Which recovery keeps the most of: the writes that did succeed, one answer for one message id, and the order of
  messages?
- **Three strategies, all in the stand-in, with no kernel change.**
  - `stop`: today. Nothing is kept, the process stops, the message runs again at each open.
  - `refuse`: the answer is checked inside the step. A bad one becomes a typed failure, `Unanswerable`. Nothing of the step is kept.
  - `keep`: the step's writes and events are kept, and the answer on record is `Unanswerable` in place of the bad value.
- **I expect:** `stop` is the only one where the first message id ends with a right answer, after the code is mended,
  and it costs every other caller the notebook until then. `refuse` keeps the notebook open and loses nothing, and the
  caller must send a new message after the mend. `keep` keeps the write, and a caller who sends again after the mend
  saves the note twice.
- **Control.** A good answer behaves the same in all three. A typed failure behaves the same in all three.
- **Also tried:** a handler that dies. I expect `keep` cannot keep it, since nobody knows how far the handler got.
