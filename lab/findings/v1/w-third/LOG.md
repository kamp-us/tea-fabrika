# Log: the third design (`Pact`)

## The design, written before any code ran (06:47 UTC)

**Hypothesis.** A third design wins by taking one thing from each side and adding a third that neither has.
From candidate 2: the contract is a plain value (`Pact.contract`) with schemas only, so a caller imports it with no
code and a second program can satisfy it. From the rival: handlers are pure functions `(model, payload) -> next`, so
nothing is written before the answer is checked. New: a builder (`Pact.program(contract).model(...).use(lib)...`) that
types the model from the libraries' slices. So a library's slice is typed inside the library, the author's page can
read a library's slice with no cast (`model.audit.full`), a library says what it needs of the model (`Search` needs
`notes`), and a page without that key does not compile. Handlers, events and reads are typed from the contract, so an
undeclared handler, an undeclared event and a write from a read do not compile.

**Where I expect it to lose.** (1) Lines: the contract is written once more, apart from the handlers, so the Notes
page is longer than the rival's one object. (2) The builder is a chain, not one object. (3) It runs on the rival's
step function (`rival/Machine.ts`), so cost per step is the rival's: the whole model is marked at every step.
(4) Still one model, no keyed state of the kernel's own. (5) Undo is the rival's `Use`, adopted: its slice stays
untyped to the page.

**Decision, noted.** With 30 minutes, the runtime is the rival's `Machine.make`, reused, not rewritten. So recovery
results are the rival's by construction and are a control, not a finding. Jobs (outside work) is not built.

## Experiments

### E1. The control and the new claims (written before the first run)

**Hypothesis.** (a) Control: every case of `../test/rival.test.ts` for Notes and Bank passes unchanged on the third
design, since the step function is the same. (b) New: a contract file that imports no code; two programs with
different models satisfy it and give the same answers to the same messages; five mistakes do not compile (an
undeclared handler, a missing handler, a write from a read, an undeclared event, Search on a page with no `notes`),
and a handler cannot write a library's slice. (c) The page can let Audit's quota refuse a save, by reading the typed
slice, and only if the page says so.

**Smallest counterexample I look for.** A page that compiles and still breaks its contract. Candidates: a handler in
`notesIn` (the loose path the tests use for order) is unchecked by types; a library adopted from the rival may give an
answer the contract's schema refuses, which is then a failed message at run time, not a compile error.

**Result (first run).** 13 of 13 pass, and `tsc` is clean with eight `@ts-expect-error` lines, each one needed.
(a), (b) and (c) held. The control held as expected, so it shows only that the typed layer broke nothing.

### E2. The smallest counterexamples against the third design (written before the run)

**Hypothesis.** Three holes are real. (1) A contract is schemas, not behavior: the two Notes programs satisfy the
same contract and Audit's `trail` still differs, since it names the keys of the model (`next`, `notes` against
`notes`). So a library's read can leak the model through a contract. (2) An adopted library is trusted for its
answers: if it gives an answer the contract's schema refuses, that is a failed message at run time. (3) The names
given to `adopt` are trusted by the types: a wrong list compiles and is refused only when the program is made.
**Result.** 16 of 16 pass. All three holes are real, each is a test under "where the third design loses". None was
closed. What E2 cannot prove: that these are the only holes. The search was short, inside a 30 minute task.

**Not done.** Jobs. A native library with inputs. A step function of its own. Timing.
