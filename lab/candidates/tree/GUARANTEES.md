# Today's process guarantees, one by one

Written by `guarantees.mjs`, which fails when an id is missing or a named test is gone. The sentences are the audit's
(`lab/upstream/kalfa-today/GUARANTEES.md`). The marks are mine. The kernel facts are numbered as in `REPORT.md`.

## 5a Processes, names, pids

| id | Guarantee | Mark | Test | Different or missing |
| --- | --- | --- | --- | --- |
| G5a.1 | A process name fits one pattern (1 to 4 lower-case parts joined by `/`). (shape) | not reached |  | No rule on names. One schema check. |
| G5a.2 | The process table follows a plain model for every run of starts, terminates and whereis calls. | library | `test/table.test.ts`: names, lives, parents and monitors follow the model |  |
| G5a.3 | A call repeated with the same caller and id gets the first answer and starts nothing. | library | `test/laws.test.ts`: G5a.3 a start with an id used before |  |
| G5a.4 | A step run again after a stop gets the same `started` answer, and the child's init ran once. | library | `test/cut.test.ts`: start, monitor and send in one step | The child starts after the step, so the step reads no answer. A child whose host stopped has its setup run again, as today. |
| G5a.5 | Only the parent that started a child can end it. Any other caller gets `NotChild`. | library | `test/laws.test.ts`: G5a.5 G5a.7 only the parent ends a child | The app may end anybody's child. A process that may not gets a silent refusal, not `NotChild`. |
| G5a.6 | A restart is a new pid under the same name. While a restart is owed, `whereis` is none and a start answers `already_present`. | library | `test/laws.test.ts`: G5a.6 G5a.10 while a restart is owed | One answer, `taken`, for both of today's. |
| G5a.7 | A child outlives its parent's restart, and the parent's new pid may end it. | library | `test/laws.test.ts`: G5b.20 a monitor lasts through its watcher's restart |  |
| G5a.8 | A start answers only once the child is ready, and a failed init answers `not_started` with the error's class, never its message. | library | `test/laws.test.ts`: G5a.8 G5a.30 a failed init answers not_started | For a start from the app. A process hears `Ready` or `Down` as a message. |
| G5a.9 | `terminateChild` stops gently, then hard after the shutdown time, and answers only once the child has ended. | library | `test/laws.test.ts`: G5a.9 a stop lets work in hand |  |
| G5a.10 | A kill during a restart wait ends the name for good: no new pid, no second life. | library | `test/laws.test.ts`: G5a.6 G5a.10 while a restart is owed |  |
| G5a.11 | Two processes of one program run side by side, each with its own state and pid. | Effect gives it | `test/laws.test.ts`: G5a.11 G5a.13 two processes of one program | The audit's mark: an entity address gives it. Here the kernel's journal id does. |
| G5a.12 | The place comes from the layer, and a step cannot read its own place. | not reached |  | No places here: one host runs the tree. |
| G5a.13 | A reused parent name gets no kept answer from the old parent. | library | `test/laws.test.ts`: G5a.5 G5a.7 only the parent ends a child |  |
| G5a.14 | A child's init is not its parent's step: process calls in init die as a tool used outside a step. | library | `test/cut.test.ts`: supervisor: a restart keeps the state | Different: a setup may ask, and then it asks as the child itself, never as its parent. |
| G5a.15 | The facts record has a fixed shape: `started`, `exited`, `owed`, `ended`, with no time, sender or args. (shape) | not reached |  | A record's shape. The table's own steps are the record here. |
| G5a.16 | Who is live is a fold of the facts: the newest `started` with no `exited`. | library | `test/cut.test.ts`: supervisor: a restart keeps the state |  |
| G5a.17 | The registry writes one `started` per ready life and one `exited` per `started`, for every kind of end. | library | `test/graph.test.ts`: who ends, why, and who hears is what the model says |  |
| G5a.18 | A child's `started` fact names its parent's name and pid at the call. | library | `test/cut.test.ts`: supervisor: a restart keeps the state | The parent's key, not the pid of its life. |
| G5a.19 | The memory registry and the ledger registry answer the same. | library | `real/real.test.ts`: killed four times at drawn moments | One library for every store: memory, a test disk and real files. |
| G5a.20 | On the ledger, one stream per name, with ids made from the pid. (shape) | not reached |  | A record's shape. |
| G5a.21 | Two places on one ledger give the same answers, and one name has one live start across places, also after a lost reply. | not reached |  | A second host takes the tree over. Two hosts do not share one. |
| G5a.22 | A resent fact gets the first answer. | library | `test/table.test.ts`: names, lives, parents and monitors follow the model |  |
| G5a.23 | A failed Ledger on a fact is `ProgramUnavailable`, and a kept start recovers its pid. | library | `test/laws.test.ts`: G5a.23 G5a.29 a line that landed | The error is `JournalError`. |
| G5a.24 | A foreign entry under `processes/` is loud: the registry read dies naming it. | not reached |  | Not tested. |
| G5a.25 | A registration made before init fixes the encoded args, the owner and the journal, and the first answer stands. | library | `test/desk.test.ts`: Watch dies on a bug of its host and comes back |  |
| G5a.26 | At an open, only live or unfinished work resumes. The journal resumes the admitted step and only the unread mail. | library, with fact 3 | `test/laws.test.ts`: G5b.13 what a dead process said still arrives |  |
| G5a.27 | A flow starts its steps in order and ends only its own children, in reverse order, at every cut. | library | `test/cut.test.ts`: flow: when one cannot start |  |
| G5a.28 | A project opens while a restored process still waits for its host, and that work goes on once, in order, when the host answers. | not reached |  | A process whose program is missing waits, by the code. Not tested. |
| G5a.29 | A restored process that dies by its host's trouble is saved no end and goes on at the next open. One that dies by its own fault ends once, on record. | library | `test/laws.test.ts`: G5a.23 G5a.29 a line that landed |  |
| G5a.30 | A program whose own code dies ends on record with the error's class. A failed init saves "did not start" and frees the name. | library | `test/laws.test.ts`: G5a.8 G5a.30 a failed init answers not_started |  |
| G5a.31 | A state too large to save ends that program on record, keeps nothing of the step, and leaves every other program running across reopens. | not reached |  | The kernel has no size limit to hit. |
| G5a.32 | A saved value that does not fit the program stays as saved, and its report names the process but never the value. | not reached |  | Not tested. The kernel dies on such a value, which ends the life. |
| G5a.33 | A process holds the services its installation gives its own program, whoever started it, and its arg, input and state code never runs with the starter's services. | Effect gives it | `test/desk.test.ts`: Watch dies on a bug of its host and comes back | A program's `Layer` carries its own services: Desk starts Watch and never has Watch's `Worktree`. |
| G5a.34 | Outputs read from outside find no part of a running process and save nothing. | library, with fact 3 | `test/kernel.test.ts`: NOW: `Process.saved` needs no handler |  |
| G5a.35 | A held job goes on under an approved pid, with its id, args, journal and children, and one approval gives exactly one life. | not reached |  | No approvals. `revive` is the nearest: one more life for a child that was given up. |
| G5a.36 | Each process call makes exactly one span, and a child's run span is a root linked to the call that started it. | not reached |  | No spans on process calls. |

## 5b Links, monitors, exit signals

| id | Guarantee | Mark | Test | Different or missing |
| --- | --- | --- | --- | --- |
| G5b.1 | The landing rule: `kill` always ends the receiver. Other signals are read as an Exit by a process that traps and end one that does not, and a partner's `normal` ends nobody. | library | `test/laws.test.ts`: G5b.1 G5b.12 a signal to a pid |  |
| G5b.2 | Exit propagation over any link graph follows a plain model, one real exit per pid. | library | `test/graph.test.ts`: who ends, why, and who hears is what the model says |  |
| G5b.3 | Trapping is listing: a process traps exits exactly when its inputs list the exit message. There is no trap flag. | library | `test/laws.test.ts`: G5b.1 G5b.12 a signal to a pid |  |
| G5b.4 | A link to a name that is not live answers `noproc` and ties nothing. | library | `test/laws.test.ts`: G5b.4 G5b.9 a link to nobody | Different on purpose: a child that is still starting is tied, not refused. |
| G5b.5 | A signal to a dead, old or never-made pid does nothing. | library | `test/laws.test.ts`: G5b.5 a signal to an old pid |  |
| G5b.6 | A link is a set, both ways: a second link gives one Exit, and `unlink` from either end stops it. | library | `test/laws.test.ts`: G5b.6 unlink from either end |  |
| G5b.7 | A restart drops the links, and the links fire before the restart wait. | library | `test/laws.test.ts`: G5b.7 G5b.14 links and monitors fire at the death |  |
| G5b.8 | A step run again sends no exit signal twice and re-links truly. | library | `test/graph.test.ts`: who ends, why, and who hears is what the model says |  |
| G5b.9 | A name started again keeps no exit answer and no link of the old one. | library | `test/laws.test.ts`: G5b.4 G5b.9 a link to nobody |  |
| G5b.10 | The first ending signal's reason wins. | library | `test/laws.test.ts`: G5b.10 G5b.11 the first reason stands |  |
| G5b.11 | The exit reason follows one table: `normal`, `shutdown`, `killed`, or `defect` with the class, and no reason holds the error's message. | library | `test/laws.test.ts`: G5b.10 G5b.11 the first reason stands |  |
| G5b.12 | A monitor's ref is bound to the pid live at the call, and each ref fires once. | library | `test/table.test.ts`: names, lives, parents and monitors follow the model |  |
| G5b.13 | A down message comes after every message that pid sent the watcher. | library, with fact 3 | `test/laws.test.ts`: G5b.13 what a dead process said still arrives |  |
| G5b.14 | A supervised pid's defect is told at the death, before the restart wait or the policy's answer. | library | `test/laws.test.ts`: G5b.7 G5b.14 links and monitors fire at the death |  |
| G5b.15 | A monitor on a name with no live process answers a ref and queues one `noproc` down message. | library | `test/laws.test.ts`: G5b.15 G5b.16 a name with no life gives noproc | Different on purpose: a child that is still starting is watched. |
| G5b.16 | `demonitor` stops the down message, only for the caller's own live ref. | library | `test/laws.test.ts`: G5b.15 G5b.16 a name with no life gives noproc | Another watcher's ref does nothing. Today it is a defect. |
| G5b.17 | The watched process is not told and behaves the same with every monitor taken out. | library | `test/laws.test.ts`: G5b.15 G5b.16 a name with no life gives noproc |  |
| G5b.18 | The monitor table follows a plain model. | library | `test/table.test.ts`: names, lives, parents and monitors follow the model |  |
| G5b.19 | A step that runs again finds the same monitor: one ref, one down message. | library | `test/cut.test.ts`: monitor: one down message, with the pid and the class |  |
| G5b.20 | A monitor lives by the watcher's name: it survives the watcher's restart, and a new process under that name holds none. | library | `test/laws.test.ts`: G5b.20 a monitor lasts through its watcher's restart |  |
| G5b.21 | A watcher whose inputs do not list `Process.Down` dies at the `monitor` call, and no monitor is made. | library | `test/laws.test.ts`: G5b.21 a watcher that does not list a down message | Caught by the compiler, not at the call. An input with no fields slips through. |
| G5b.22 | Only a well-formed typed exit from the exact live pid and registration reaches the app's `mayStop`. | not reached |  | No permissions here. |
| G5b.23 | On the ledger, sender metadata alone identifies a signal, malformed rows never stop a life, and app ids cannot suppress a Down or an Exit. | not reached |  | The host stamps who asks, by the code. Malformed and forged rows are not tested. |
| G5b.24 | Dropped wakes and transient failures retry one pending signal, and a permanent bad row is reported once. | not reached |  | A cut is retried. A permanent bad row is not tested. |
| G5b.25 | Each link, unlink, exit, monitor and demonitor call makes exactly one span. | not reached |  | No spans on process calls. |

## 5c Supervisors and restart

| id | Guarantee | Mark | Test | Different or missing |
| --- | --- | --- | --- | --- |
| G5c.1 | A restart recovers: each message's step is confirmed once, none is lost, and states go on from the last confirmed step. | library | `test/cut.test.ts`: supervisor: a restart keeps the state |  |
| G5c.2 | The restart Schedule ends: after m restarts there is one stop, the stream fails with the last life's Cause, and nothing runs again later. | library | `test/cut.test.ts`: supervisor: the schedule ends after the same number | The level above hears `RestartsSpent`, not the last life's whole Cause. |
| G5c.3 | One process's restarts are counted alone. | library | `test/laws.test.ts`: G5c.3 one child's restarts are its own |  |
| G5c.4 | A typed error, an input error and a hard stop never restart. | library | `test/laws.test.ts`: G5c.4 a stop and a normal end never restart |  |
| G5c.5 | The next life starts no sooner than the Schedule's delay. | library | `test/laws.test.ts`: G5b.7 G5b.14 links and monitors fire at the death |  |
| G5c.6 | The restart count resets only when a step is confirmed. | library, with fact 3 | `test/laws.test.ts`: G5c.6 the count starts from zero once a life handled a message |  |
| G5c.7 | Supervisor records name the program, process, pid, restart number, delay and the defect's class, never its message. (shape) | not reached |  | A record's shape. The supervisor's own events carry the same facts, without program and pid. |
| G5c.8 | Each restart makes one span linked to the last body of the life before, holding no message and no state value. | not reached |  | No spans on restarts. |
| G5c.9 | Spent restarts survive repeated opens, and an owed restart resumes once at its original deadline unless stopped. | library | `test/desk.test.ts`: Watch dies on a bug of its host and comes back |  |
| G5c.10 | An uncertain restart decision parks, a lost reply keeps one successor, and inconsistent records prevent recovery. | library | `test/cut.test.ts`: supervisor: the schedule ends after the same number | Nothing parks: a decision is a kept step or it was not made. |
| G5c.11 | A taken-over or stopped wait cannot run, and a takeover spends no restart. | library, with fact 2 | `test/laws.test.ts`: G5a.21 G5c.11 two hosts on one store |  |
| G5c.12 | Each stop has its own deadline, and neither cleanup nor a pending restart starts another life. | library | `test/laws.test.ts`: G5a.9 a stop lets work in hand |  |
| G5c.13 | A sleeping root leaves its child available, and a reused name gets new waits. | not reached |  | No sleeping root. |

## Counts

| Group | Guarantees | Effect gives it | A library keeps it | A library, given a kernel fact | Not reached |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5a Processes, names, pids | 36 | 2 | 21 | 2 | 11 |
| 5b Links, monitors, exit signals | 25 | 0 | 20 | 1 | 4 |
| 5c Supervisors and restart | 13 | 0 | 8 | 2 | 3 |
| **All** | 74 | 2 | 49 | 5 | 18 |
| Of these, the audit's 63 with no upstream match | 63 | 1 | 46 | 5 | 11 |
