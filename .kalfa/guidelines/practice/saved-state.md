---
summary: How a process's saved state is kept honest, from the law every program passes and what a replay may run to what is written when two copies part.
---

**Approved 2026-12-06.** Carries the design approved on 2026-11-01 and 2026-11-08, in today's words.

How a process's saved state is kept honest: the law every program passes, what a replay may run, what a saved state
carries, what happens when code meets a shape it does not know, and what is written when two copies part. How code
swaps under a running process is [hot reload](../patterns/hot-reload.md). The words are the
[Program](../../../kalfa/program/GLOSSARY.md) and [Ledger](../../../kalfa/ledger/GLOSSARY.md) glossaries'. Each rule
says **Built** when Kalfa has it, or **Designed** when it awaits implementation.

```text
one process, cut and started again (retired app and @kalfa/program)
counter-1 takes "inc" four times        each step's writes are kept together, and the journal confirms each step
the place dies during the fourth        on start, recovery reads the saved states and runs only the fourth again
the sync test, at every cut             saved through JSON text, started from it: the rest of the run is the same
a tool use in the fourth step           it runs again with the same key and gets the saved answer, not new work
a saved state says v 4; the code knows 1 to 3    code.refused (newer): the process stops, nothing is rewritten
```

## Principles

- **A stop at any step is the same run as no stop.** Every program proves it with one law.
- **A replay runs code again, never an agent.** What only an agent, a person or the outside world can make is
  recorded once.
- **Fail loudly, never drop data.** Code that cannot read a state stops; it never guesses and never rewrites.
- **When two copies part, write down the first place.**

## Rules

### The sync test

- **Designed.** Every program passes the sync test: for any list of messages, with a fixed seed, stop at each message,
  save the state through text, start from it, and the rest of the run matches the run that never stopped
  ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/Testing.ts), `syncTest`). In `@kalfa/program` the journal laws hold the same, a
  process cut off and started again runs each step once (`kalfa/program/src/laws/journal.test-support.ts`).
- **Designed.** A program leaves the sync test only by name, with a reason. A state that holds a function, a `Date`
  or a cache fails it, rightly.

### A replay

- **Built.** A replay runs code again, never an agent. A tool use's answer is saved, so a step that runs again gets
  the saved answer instead of doing the work again (`kalfa/program/src/Tool.ts`).
- **Designed.** An agent's draft, a person's words and a check's result are recorded inputs. A replay that meets a
  call with no record fails and says so, and one whose content a person had deleted stops and says so.

### What a saved state carries

- **Designed.** A saved state carries the build that saved it, so its shape can be found later from the code kept by
  hash ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/runtime/ProcessStore.ts), `Checkpoint`).
- **Designed.** Code that meets a state saved by a newer fabrika stops that process. Nothing is deleted or rewritten, the
  pane says "Saved by a newer fabrika." and offers Restart after an update. There is no downgrade (decided
  2026-11-08; `code.refused` with reason `newer`).
- **Designed.** Before the first release, a change to a saved shape wipes the old data and starts fresh, with no
  upgrade step ([decision 3154](../../decisions/3154-before-the-first-release-a-saved-shape-change-wipes-the-data.md)).
  The retired library held a numbered chain of named upgrades ([retired source](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/packages/libfabrika/src/runtime/Program.ts)).

### When two copies part

- **Designed.** When two folds that should agree part, such as a fold of the facts and a saved state, one `diverged`
  fact names the case, the field's path, both values and the revision that last set that field. Only the first place
  they part is written, since it is the one that matters.
- **Designed.** At a live restart, both copies are written before the restart replaces the saved one. The same report
  is a law's failure message in a test.

## What this page cannot tell us

- Whether every program written for the new host will pass the sync test.
- How often a fold and a saved state will part on real work. If never, the `diverged` fact is insurance.
- The rule for a shape change after the first release is not decided; it comes up when a release is near.
- A writer's place in the log, once kept on every entry as `seen`, is not carried: the Ledger dropped it, and a
  writer that must write only while a stream holds what it read uses a transaction or an expected revision.
