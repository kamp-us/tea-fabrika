# Log: the doors to a stopped process (worker w-doors)

Times are UTC by `date -u`. Each hypothesis is written before its experiment runs.

## 06:45 Hypotheses, before any test

Read: `Process.ts` (`runStep`, `died`, `recordFor`, `handle`, `decode`, `encode`), `Step.ts`, `Store.ts` records, the Q2 wiring.

**H1 (doors).** On the kernel as it is, every defect inside `recordFor` stops the process, because `handle` has no catch
and `life` turns any cause into `Stopped`. So I expect these to stop it: a handler that dies; a handler that waits; an
event that does not fit; a state value that does not fit (handler or watcher); a reply or a typed error that does not fit;
a watcher that dies; `onSuccess` that dies or writes a bad value; an outside answer whose saved form cannot be read.
I expect these NOT to stop it: a step too big (already `refused: too big`); a view that dies (a defect for the reader
only); a payload that does not fit at the front door (a defect for the sender, nothing kept); a command's `run` that
gives a value that does not fit (the work "dies", is tried again, then the request is stuck).
I expect a migration that throws to be `NotOpened`, not a stop: it is on the way in, not in a step.
A handler that loops forever without waiting cannot be tested (it would hang the test) and no kernel rule can end it.

**H2 (one rule).** One catch around `recordFor` in `handle` closes every door of H1's first list: the defect becomes a
`refused` record with the reason `died: ...`, made by the same `refusal` that `too big` uses, so an answer from outside
stays with its request as `stuck`. I expect under 10 changed lines, no new record kind, and the kernel's own suite to
change only where a test pins "a step that dies stops the process".
A watcher's death: I choose the same failed message, not the watcher set aside. A watcher is a guard (a budget, a
permission). A guard that is broken must fail closed. Set aside, a step would be kept that the guard never judged.

**H3 (cost).** With the rule, a bug that fails every message leaves the process open and quiet: `ended` never fires.
The cheapest sign needs no kernel line: the records are already in the steps stream, so a host counts `refused` records
by reason. I expect a count by reason to tell "every message dies" from "one message died".

**H4 (replay).** The old id must keep its old answer, or two callers of one id see two answers. So a replay is a NEW
message, asked for by a person, that names the old one and runs its input again at a new place. The old id still
answers `refused`. It is allowed only for a message whose record is `refused` with `died:`, since nothing of it was kept.

## 06:47 Experiment 1 and 2: results

`doors.test.ts`, both kernels. H1 held for every row. H2 held: the patch is 13 changed lines in `handle`, no new record kind.
The kernel's own suite on the copy: two tests change (see REPORT). First run of `suite.sh` had a wrong import depth for
`lab/conformance`; fixed with a `sed` in the script, and run again.

## 06:49 Experiment 3 and 4: hypotheses, before the run

**H3a.** After the rule, five messages into a handler that always dies: five `refused` records, `ended` does not fire,
and the count by reason reads 5 under one reason. Before the rule: `ended` fires `Stopped` after the first.
**H3b (recovery).** After the mend, the old id still answers `refused` and a new id runs. A request that is stuck with its
answer (its `onSuccess` died) is taken again by `retry`, and its outside work does not run again.
**H3c (repetition).** The same bad id sent twice makes one record and gives the same refusal.
**H4a.** `replay(place)` after the mend runs the input once at a new place. The old id still answers `refused`. Asked
twice, the replay runs once. A replay of a message that was kept is refused with `nothing to replay`.
**H5 (migration).** A migration that throws is `NotOpened` on both kernels, and old code still opens the process.

## 06:51 Experiment 3, 4 and 5: results

`cost.test.ts`: all hypotheses held on the first run (H3a, H3b, H3c, H4a, H5). The replay is 22 changed lines on top of the
rule (`replay.patch`). `suite.sh` on the copy: 153 pass, 2 fail, 2 skipped, against 155 pass, 2 skipped on the kernel as
it is. Both failures pin the old stop (see REPORT). `npx tsc --noEmit -p findings/v1` is clean with the copy in place, so
the folder needs no `tsconfig.json` of its own.
