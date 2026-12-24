# What the laws of `kalfa/program` pin down today

Source: the 670 test titles in `laws.tsv` (made by `titles.mjs` over `kalfa/program/src`), read in full. Bodies were
opened only where a title was cut short or vague. No test was run. File names below are under `kalfa/program/src/`,
without `.test.ts`; `(ts)` means a `.test-support.ts` file whose laws several test files run (for example once on
the memory journal and once on the ledger journal).

How to read the marks: **(type-level)** is a compile-time check only. **(shape)** pins an API, a record or the
packaging, not a behavior at run time. Everything else is behavior.

## Counts

- Titles read: 670, in 113 files.
- Guarantees after merging: 266. Of these 13 are type-level (or partly), 16 are shape, and 237 are behavior.

| Concern | Guarantees | Type-level | Shape | Behavior |
| --- | ---: | ---: | ---: | ---: |
| 1 declaration and typing | 26 | 11 | 5 | 10 |
| 2 step and state buffer | 25 | 0 | 0 | 25 |
| 3 journal and recovery | 27 | 0 | 2 | 25 |
| 4 inbox, delivery, events out | 23 | 0 | 2 | 21 |
| 5a processes, names, pids | 36 | 0 | 3 | 33 |
| 5b links, monitors, exit signals | 25 | 0 | 0 | 25 |
| 5c supervisors and restart | 13 | 0 | 1 | 12 |
| 6 timers | 14 | 1 | 0 | 13 |
| 7 tools, quick and deferred | 19 | 1 | 1 | 17 |
| 8 views, pages, MCP, stdio | 11 | 0 | 1 | 10 |
| 9 takeover and ownership | 13 | 0 | 0 | 13 |
| 10 permission refusals and blame | 11 | 0 | 0 | 11 |
| 11 versions and service change | 6 | 0 | 0 | 6 |
| 12 cloudflare runner | 17 | 0 | 1 | 16 |
| **Total** | 266 | 13 | 16 | 237 |

The "Laws" column gives the law ids from the titles (`J2`, `O1` and so on). Ids repeat across files, so read an id
together with its file.

## 1 Declaration and typing

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G1.1 | A program's declaration can be inspected, and inspection shows only the declared public description. | Declaration | D2 |
| G1.2 | Every map and action list of a declaration must be complete, and `bind` checks the exact pair and every handler before any setup runs. | Declaration, Consumer | D3, D4, C4 to C6 |
| G1.3 | A malformed start is refused before the journal, the input or any callback is touched. | Declaration | D5 |
| G1.4 | A bound entry runs only the selected input and keeps its delivery and host context. | Declaration | D6 |
| G1.5 | Shared field schemas hold: positive integers, non-blank text, an actor name as a record. (shape) | Declaration | D9 |
| G1.6 | Each optional member of a need is checked and shown as a contract, and the author's own contract is kept. | Declaration, Declaration.types | D10, D11 |
| G1.7 | `provides` is checked, frozen and described. A bad offer, a repeated operation and version, or a bad minimum is refused with its path. | Declaration.provides | P1, M1 |
| G1.8 | Author callbacks, service layers and the stream's type agree with the declaration. (type-level) | Declaration.types, Consumer | D1, D7, D9, C1 to C3, C7 |
| G1.9 | A program run needs the journal and what its steps use, and nothing per state: a state is a requirement of the step only. (type-level) | Program.types, Step.types | T1, T2, DT1 |
| G1.10 | Two declarations of one state name with different types do not compile, in steps, across init and steps, or across a step and outputs. (type-level) | Program.types, Init.types | T3, IT5 |
| G1.11 | Outputs can only read states: a write, another service or a typed failure inside outputs does not compile. (type-level) | Program.types | T4 |
| G1.12 | Args are typed by the args schema everywhere, and a program with no args takes none. (type-level) | Program.types, Init.types, Labelled.types, Process.types | T5, IT1, LB1, R14 |
| G1.13 | A program has one inputs, one outputs and one init, and a supervised program is final. (type-level) | Program.types, Init.types, Supervise.types | T7, IT2, ST2 |
| G1.14 | A state declaration's types: a read needs the declaration, a write adds `Write`, the value type is invariant, the name is a literal word, the schema needs no service. (type-level) | State.types | T6 |
| G1.15 | A state has no reset and no delete: its own keys are exactly name, schema, first value, set and update. (shape) | Program, State.types | R9, T6 |
| G1.16 | The stream's error is the input's and the init's alone, and a program's step errors are covariant. (type-level) | Program.types, Init.types, Supervise.types | T10, T11, IT3, IT6, T8, ST1 |
| G1.17 | A journal's place cannot be made by hand. (type-level) | Program.types | T9 |
| G1.18 | Only an input handler can read `Program.Step` or finish a step: init, outputs and outside code cannot. (type-level, plus one scenario) | Step.types, Stop | DT2, DT3, DT4, N1, N2 |
| G1.19 | Deliveries are typed: a plain string id, a non-JSON metadata slot or another message's delivery does not compile. (type-level) | Step.types, Process.types | DT5, I1 |
| G1.20 | A combinator handed something that is no program throws, naming `Program.make`. | Program | R12 |
| G1.21 | The root exports exactly Program, State, Journal, Supervisor, Tool and Process, and shows no name of the engine under it. (shape) | Package, Step.types | P2, DT6 |
| G1.22 | Each entry point holds exactly its modules and imports only what its rule allows (root, memory, ledger, view, cloudflare). (shape) | Package, ViewPackage, cloudflare/Package, JournalLedger.timers | P4, P5, P6, L15, V13, P1, P2 |
| G1.23 | The build copies no package in, and the package ships on no patch of the engine. (shape) | Build, Package | P8, P3 |
| G1.24 | Words on an event or on a waited output (`say`, `sayWait`) change no contract, and a reader gets the words or a plain "none, quiet or broken", never an error. | Words | W1, W2 |
| G1.25 | A hacker's short program runs as written and imports only effect and the package. | Hacker | R8 |
| G1.26 | One step can be tested alone: it equals the same step inside a run, and needs no journal. | ProgramTest, ProgramTest.types | A1, A2, T12 |

## 2 Step and state buffer

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G2.1 | A run equals a plain fold of its messages: one output after each step that ended well, none before the first. | Program | R1 |
| G2.2 | A read inside a step sees that step's own writes. | Program, Init | R1, I1 |
| G2.3 | A step that fails with a typed error keeps none of its writes, shows no output, and the process goes on. | Program | E1 |
| G2.4 | Each typed error of a step is reported exactly once (within one life), with that step's own delivery id and metadata. | Program, Step | E1, D4 |
| G2.5 | A defect ends the process. A typed error beside a defect becomes a defect too, and none of that step's writes is shown or saved. | Program | E2, E4, R2 |
| G2.6 | A step that interrupts itself is a defect, and nothing of it is saved. | Program | E3 |
| G2.7 | A write its schema cannot encode is a defect, and a second declaration of a used state name dies at its first touch. | Program | R2 |
| G2.8 | The saved Model is one record of encoded values, one key per state written so far. A step that changed nothing makes no save, and one that changed something makes exactly one. | Program | R3 |
| G2.9 | A read gives back the decoded value (a date written reads back as the same date). | Program, laws/journal(ts) | R3, J4 |
| G2.10 | Each process has its own values, also when two programs share the same state declarations. | Program, Init | R4, I3 |
| G2.11 | A generator step and a function that gives an Effect behave the same. | Program, Init | R5, I4 |
| G2.12 | Args reach init, every step and every outputs run, decoded, and a program with no args gets no args key. | Program, Init, JournalLedger.life | R6, I5, LB2 |
| G2.13 | A program with no outputs emits nothing but still runs and saves. Several outputs are one struct. | Program | R10, R7 |
| G2.14 | Outputs that write, past the types, end the stream as a defect naming the program and the state. | Program | R11 |
| G2.15 | A state used outside any step or outputs run is a defect that says so. | Program | R13 |
| G2.16 | Init runs once before the first step, sees its own writes, and leaves them for later reads, also on empty input. | Init | I1 |
| G2.17 | A failed init stops the start: no step runs, nothing is shown, nothing is saved past the empty Model. | Init | I2, I6 |
| G2.18 | Each step reads its own delivery: a plain message gets a new unique id and no metadata, and a delivery handed in is carried untouched. | Step | D1, D2, D3 |
| G2.19 | A bad delivery id or bad metadata ends the process as a defect naming what was wrong, and no step runs for it or after it. | Step | D6, D7 |
| G2.20 | Each output and each refusal says which step (delivery id) it answers. | Step | D5 |
| G2.21 | A gentle stop: when the input ends, the process ends after its last step. | Stop | G1 |
| G2.22 | A hard stop or a time limit saves nothing of the step in flight, keeps earlier saves, and runs the step's own `onInterrupt`. | Stop | G2, G3 |
| G2.23 | A step can finish its process: the whole last step is kept, then no more input is taken. A failed step drops the finish. | Stop | N3, N4, N7 |
| G2.24 | Only a successful handler publishes its events, as one frozen batch. The declaration owns the event's name and body. | Events | S5 |
| G2.25 | Spans: one run span per process, one step span per message, one per state call, each recording how it ended, and no span holds a state value or metadata. | Spans, Step, Init | S1, S2, D8, IS1 |

## 3 Journal and recovery

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G3.1 | Only the unfinished step runs again: a process cut inside step k and started again runs step k's body once more and no earlier body. | laws/journal(ts), JournalLedger | J1, L2 |
| G3.2 | A confirmed step never runs again, and its typed error is not reported again. | laws/journal(ts) | J2 |
| G3.3 | A recovered step reads the values as they were after the step before it. | laws/journal(ts) | J1 |
| G3.4 | A step run again reads its first delivery: the same id and metadata. | laws/journal(ts) | J12 |
| G3.5 | A defect leaves its step unconfirmed, so the next life runs it again first. | laws/journal(ts) | J3 |
| G3.6 | A step whose answer was kept but whose confirmation was lost runs its body once more, and none of that second run's writes are folded in. | internal/recovery | J7 |
| G3.7 | A typed error is reported at least once across a stop right after its confirmation. | internal/recovery | J9 |
| G3.8 | An init that did not end well runs again in the next life. One that ended well never does. | laws/journal(ts) | J10 |
| G3.9 | A saved value that no longer fits its state's schema is a defect at its first read, not at boot. | laws/journal(ts) | J4 |
| G3.10 | A record in a shape the machine never wrote is a defect at start, and boot checks every record, not only those after the newest checkpoint. | internal/journal, JournalLedger.view | J11, J17 |
| G3.11 | Places do not mix: two processes on two places of one journal never see each other's state or reruns. | laws/journal(ts) | J5 |
| G3.12 | A recovered step's or init's span says it was recovered. | laws/journal(ts) | J6, J10 |
| G3.13 | On the ledger, one process name is one stream `journal/<name>`, and each entry's id is its record's key and kind. (shape) | JournalLedger | L3, L4 |
| G3.14 | A save is one entry, appended with the revision just read, and earlier entries never change. | JournalLedger | L6 |
| G3.15 | A resent append gets the first answer: each id is on the stream once and revisions have no gap. | JournalLedger | L5 |
| G3.16 | A revision conflict is read again, decided again, and bounded. A conflict the journal's own write won writes nothing more. | JournalLedger | L7 |
| G3.17 | A Ledger failure ends the life as `ProgramUnavailable` holding that failure, with no more Ledger calls, and a later life recovers. | JournalLedger | L8 |
| G3.18 | A Ledger refusal (a state too big) is a defect of the program, and nothing of that save is kept. | JournalLedger | L9 |
| G3.19 | A foreign or forged entry on a journal stream is found at boot and ends the life before its first step. | JournalLedger | L10, O7 |
| G3.20 | The memory journal and the ledger journal are swapped by one line, with the same behavior and the same type. | JournalLedger, JournalLedger.types | L14, L13 |
| G3.21 | A message costs the same number of reads however long the log is. | JournalLedger.view | J13 |
| G3.22 | The journal's cached view changes nothing a caller sees, across lives, checkpoints and takeovers. | JournalLedger.view | J14, J16, J18 |
| G3.23 | A checkpoint that does not fit is skipped and tried again later, with no change to what is shown or kept. | JournalLedger.checkpoint | L18 |
| G3.24 | The inbox cursor (largest revision taken) is saved with each move and read back by the next life. | JournalLedger.life | M1, JO2 |
| G3.25 | A reused process name starts with nothing: a new start is a new journal key, a restart keeps the key. | JournalLedger.processes, Process, Facts | R16, R13, F5 |
| G3.26 | Journal settings are checked when the layer is built. (shape) | JournalLedger | L17 |
| G3.27 | Journal calls make spans on the app's tracer and touch no stream but the journal's. | JournalLedger | L12 |

## 4 Inbox, delivery, events out

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G4.1 | A sent message arrives once, in order per sender, and a repeat of the same id adds nothing. | Send, InboxLedger | D1, I1, I2 |
| G4.2 | A repeat of an id with another body is a conflict, also after a refusal. | Send, InboxLedger.send | D1, S3, I4 |
| G4.3 | A step run again after a stop sends nothing twice. | Send, InboxLedger.send, cloudflare/Runner.faults | D2, I3, R16 |
| G4.4 | An in-step send is one inbox entry under the sender and the tool key, also for very long sender names. (shape) | InboxLedger.send | I3, I19 |
| G4.5 | A message is kept while a restart is owed, and the next life reads it after the step it ran again. | Send, InboxLedger.send | D3, I6 |
| G4.6 | A send to any name that is not live or owed fails `NoProcess` and keeps nothing. | Send, InboxLedger.send | D4, D6, D11, D13, I5, I6 |
| G4.7 | A repeat of a refused send keeps its first answer. | Send | D12 |
| G4.8 | A new process under an ended name reads none of the old one's messages, and a sender's kept answers are forgotten when its name starts again. | Send, InboxLedger, cloudflare/Runner | D5, D10, I8, R14 |
| G4.9 | A restart reads what is unread: the step that died first, then the unread entries in order. | InboxLedger | I9 |
| G4.10 | The message is not checked at the send. A misfit kills the receiving life before its journal saves it, and the next life reads the next entry. | Send, InboxLedger | D7, I14 |
| G4.11 | A delivery cannot be forged by sending a delivery value as a message. | Send | D8 |
| G4.12 | The live-name admission holds for any writer: a direct append to `inbox/<name>` is kept only for a live or owed name, also past the first page of facts. | InboxLedger.send, ViewAdmission | I7, I20, V7, V8, V17 |
| G4.13 | A dropped wake is caught by the recheck, and the entry is handled once. | InboxLedger | I10 |
| G4.14 | The reader pulls only when asked: no read ahead while a step holds. | InboxLedger, Timer | I12, T9 |
| G4.15 | Every entry a step writes carries the step's stamp (process, delivery, time). Entries written outside a step carry none. | InboxLedger | I15, I18 |
| G4.16 | A step's span links to the writer's span when the entry carries a well-formed trace slot. | InboxLedger | I16 |
| G4.17 | A Ledger fault on a send or on the reader is `ProgramUnavailable`. A transient one is retried, and a bad row ends the process. | InboxLedger | I17 |
| G4.18 | Inbox settings are duration text checked at build. (shape) | InboxLedger | I11 |
| G4.19 | An old reader and a resumed reader advance past each other's addressed mail, and a kept name takes only mail addressed to its own start. | InboxLedger.addressed, ProcessLedger.recover, cloudflare/Runner.outputs | S8, S9, R3 |
| G4.20 | A process's end is published once: only the first permanent outcome of the exact registration wins, and a late release never hides the next job's end. | ProcessLedger.publications, ProcessLedger.held | S7 |
| G4.21 | A flow is told as ended once, at its release, after everything under it, and never while anything under it holds its name. | ProcessLedger.publications | PB1 |
| G4.22 | "Finishing" is read from the last answered step alone, from the journal's end backwards. | ProcessLedger.publications | PF1, PF2 |
| G4.23 | A saved timer's step that names no asker gives an event of nobody. | ProcessLedger.timerEvents | T2 |

## 5a Processes, names, pids

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G5a.1 | A process name fits one pattern (1 to 4 lower-case parts joined by `/`). (shape) | Process | N1 |
| G5a.2 | The process table follows a plain model for every run of starts, terminates and whereis calls. | Process | R1 |
| G5a.3 | A call repeated with the same caller and id gets the first answer and starts nothing. | Process, cloudflare/Registered | R3, H1 |
| G5a.4 | A step run again after a stop gets the same `started` answer, and the child's init ran once. | Process | R5 |
| G5a.5 | Only the parent that started a child can end it. Any other caller gets `NotChild`. | Process, Links | R2, K20 |
| G5a.6 | A restart is a new pid under the same name. While a restart is owed, `whereis` is none and a start answers `already_present`. | Process | R4 |
| G5a.7 | A child outlives its parent's restart, and the parent's new pid may end it. | Process | R6 |
| G5a.8 | A start answers only once the child is ready, and a failed init answers `not_started` with the error's class, never its message. | Process | R7 |
| G5a.9 | `terminateChild` stops gently, then hard after the shutdown time, and answers only once the child has ended. | Process, Links | R8, R15, R19, K21, K22 |
| G5a.10 | A kill during a restart wait ends the name for good: no new pid, no second life. | Process, Links | R9, K16 |
| G5a.11 | Two processes of one program run side by side, each with its own state and pid. | Process | R10 |
| G5a.12 | The place comes from the layer, and a step cannot read its own place. | Process, Process.types | R11 |
| G5a.13 | A reused parent name gets no kept answer from the old parent. | Process | R17 |
| G5a.14 | A child's init is not its parent's step: process calls in init die as a tool used outside a step. | Process, Send | R18, D6 |
| G5a.15 | The facts record has a fixed shape: `started`, `exited`, `owed`, `ended`, with no time, sender or args. (shape) | Facts, InboxLedger | F1, F2, I18 |
| G5a.16 | Who is live is a fold of the facts: the newest `started` with no `exited`. | Facts | F3 |
| G5a.17 | The registry writes one `started` per ready life and one `exited` per `started`, for every kind of end. | Facts | F4, F15 |
| G5a.18 | A child's `started` fact names its parent's name and pid at the call. | Facts | F6 |
| G5a.19 | The memory registry and the ledger registry answer the same. | Process, ProcessLedger | F14 |
| G5a.20 | On the ledger, one stream per name, with ids made from the pid. (shape) | ProcessLedger | F7, F5 |
| G5a.21 | Two places on one ledger give the same answers, and one name has one live start across places, also after a lost reply. | ProcessLedger, ProcessLedger.restart, cloudflare/Runner.faults | F8, I3, R11 |
| G5a.22 | A resent fact gets the first answer. | ProcessLedger | F9 |
| G5a.23 | A failed Ledger on a fact is `ProgramUnavailable`, and a kept start recovers its pid. | ProcessLedger | F10 |
| G5a.24 | A foreign entry under `processes/` is loud: the registry read dies naming it. | ProcessLedger | F11 |
| G5a.25 | A registration made before init fixes the encoded args, the owner and the journal, and the first answer stands. | ProcessLedger.restart | I2 |
| G5a.26 | At an open, only live or unfinished work resumes. The journal resumes the admitted step and only the unread mail. | ProcessLedger.recover | R5, R6, N8 |
| G5a.27 | A flow starts its steps in order and ends only its own children, in reverse order, at every cut. | ProcessLedger.recover, ProcessLedger.restart, ProcessLedger | R4, I6, I7, I21, N5 |
| G5a.28 | A project opens while a restored process still waits for its host, and that work goes on once, in order, when the host answers. | ProcessLedger.openFirst | O1, O2, O3 |
| G5a.29 | A restored process that dies by its host's trouble is saved no end and goes on at the next open. One that dies by its own fault ends once, on record. | ProcessLedger.openFirst, ProcessLedger.fault | O5, O7, O9, O11, DE3, DE4, DE9, DE10, DE13, DE16, DE17, DE18, DE21 |
| G5a.30 | A program whose own code dies ends on record with the error's class. A failed init saves "did not start" and frees the name. | ProcessLedger.fault | DE1, DE2, DE11, DE15, DE22 |
| G5a.31 | A state too large to save ends that program on record, keeps nothing of the step, and leaves every other program running across reopens. | ProcessLedger.contain, ProcessLedger.fault | KC1 to KC7, DE7 |
| G5a.32 | A saved value that does not fit the program stays as saved, and its report names the process but never the value. | ProcessLedger.openFirst, ProcessLedger.fault | O10, DE8 |
| G5a.33 | A process holds the services its installation gives its own program, whoever started it, and its arg, input and state code never runs with the starter's services. | ProcessLedger.given | C5, C6, C7 |
| G5a.34 | Outputs read from outside find no part of a running process and save nothing. | ProcessLedger.given | C6 |
| G5a.35 | A held job goes on under an approved pid, with its id, args, journal and children, and one approval gives exactly one life. | ProcessLedger.approved, ProcessLedger.held, Facts | M8, M9, S7, F16, F17 |
| G5a.36 | Each process call makes exactly one span, and a child's run span is a root linked to the call that started it. | Spans | S3, S5 |

## 5b Links, monitors, exit signals

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G5b.1 | The landing rule: `kill` always ends the receiver. Other signals are read as an Exit by a process that traps and end one that does not, and a partner's `normal` ends nobody. | Links, ProcessLedger.signals, cloudflare/Registered.signals | K1, K5, S4, S5, C5 |
| G5b.2 | Exit propagation over any link graph follows a plain model, one real exit per pid. | Links, ProcessLedger.signals | K2, S4 |
| G5b.3 | Trapping is listing: a process traps exits exactly when its inputs list the exit message. There is no trap flag. | Links, Package, Process.types | K10, K13, K23 |
| G5b.4 | A link to a name that is not live answers `noproc` and ties nothing. | Links, ProcessLedger.monitors | K3, S1 |
| G5b.5 | A signal to a dead, old or never-made pid does nothing. | Links, ProcessLedger.signals | K4, N6, S5 |
| G5b.6 | A link is a set, both ways: a second link gives one Exit, and `unlink` from either end stops it. | Links, ProcessLedger.signals | K8, K19, S4 |
| G5b.7 | A restart drops the links, and the links fire before the restart wait. | Links, ProcessLedger.monitors | K6, S3 |
| G5b.8 | A step run again sends no exit signal twice and re-links truly. | Links | K7, K9 |
| G5b.9 | A name started again keeps no exit answer and no link of the old one. | Links | K11, K18 |
| G5b.10 | The first ending signal's reason wins. | Links | K17 |
| G5b.11 | The exit reason follows one table: `normal`, `shutdown`, `killed`, or `defect` with the class, and no reason holds the error's message. | Exit, Monitor | X1, X2 |
| G5b.12 | A monitor's ref is bound to the pid live at the call, and each ref fires once. | Monitor, ProcessLedger.monitors, ProcessLedger.restart, cloudflare/Registered.signals | M1, S1, I5, C4 |
| G5b.13 | A down message comes after every message that pid sent the watcher. | Monitor, ProcessLedger.monitors | M2, S2, N5 |
| G5b.14 | A supervised pid's defect is told at the death, before the restart wait or the policy's answer. | Monitor, ProcessLedger.monitors | X3, S1 |
| G5b.15 | A monitor on a name with no live process answers a ref and queues one `noproc` down message. | Monitor | M3 |
| G5b.16 | `demonitor` stops the down message, only for the caller's own live ref. | Monitor | M4, M12 |
| G5b.17 | The watched process is not told and behaves the same with every monitor taken out. | Monitor | M5 |
| G5b.18 | The monitor table follows a plain model. | Monitor | M9 |
| G5b.19 | A step that runs again finds the same monitor: one ref, one down message. | Monitor, ProcessLedger.monitors | M6, S1 |
| G5b.20 | A monitor lives by the watcher's name: it survives the watcher's restart, and a new process under that name holds none. | Monitor, ProcessLedger.monitors | M7, S3 |
| G5b.21 | A watcher whose inputs do not list `Process.Down` dies at the `monitor` call, and no monitor is made. | Monitor, Monitor.types | M8, M11 |
| G5b.22 | Only a well-formed typed exit from the exact live pid and registration reaches the app's `mayStop`. | ProcessLedger.exitAdmission | X1, X2, X9 |
| G5b.23 | On the ledger, sender metadata alone identifies a signal, malformed rows never stop a life, and app ids cannot suppress a Down or an Exit. | ProcessLedger.signals | S6, S8 |
| G5b.24 | Dropped wakes and transient failures retry one pending signal, and a permanent bad row is reported once. | ProcessLedger.signals | S8 |
| G5b.25 | Each link, unlink, exit, monitor and demonitor call makes exactly one span. | Spans | S4, S11 |

## 5c Supervisors and restart

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G5c.1 | A restart recovers: each message's step is confirmed once, none is lost, and states go on from the last confirmed step. | Supervise, ProcessLedger.restart | S1, I4 |
| G5c.2 | The restart Schedule ends: after m restarts there is one stop, the stream fails with the last life's Cause, and nothing runs again later. | Supervise | S2, S5, S10 |
| G5c.3 | One process's restarts are counted alone. | Supervise | S3 |
| G5c.4 | A typed error, an input error and a hard stop never restart. | Supervise | S4 |
| G5c.5 | The next life starts no sooner than the Schedule's delay. | Supervise | S8 |
| G5c.6 | The restart count resets only when a step is confirmed. | Supervise, cloudflare/Registered.supervision, ProcessLedger.local | S9, A4, L3 |
| G5c.7 | Supervisor records name the program, process, pid, restart number, delay and the defect's class, never its message. (shape) | Supervise, SupervisorLedger, Supervise.types | S6, V1, F12, F13, O11 |
| G5c.8 | Each restart makes one span linked to the last body of the life before, holding no message and no state value. | Supervise | S7 |
| G5c.9 | Spent restarts survive repeated opens, and an owed restart resumes once at its original deadline unless stopped. | ProcessLedger.local, cloudflare/Registered.supervision | L2, L4, A3, A13 |
| G5c.10 | An uncertain restart decision parks, a lost reply keeps one successor, and inconsistent records prevent recovery. | ProcessLedger.local, cloudflare/Registered.supervision | L4, L6, A3, A8 |
| G5c.11 | A taken-over or stopped wait cannot run, and a takeover spends no restart. | ProcessLedger.local, cloudflare/Registered.supervision | L4, A8 |
| G5c.12 | Each stop has its own deadline, and neither cleanup nor a pending restart starts another life. | ProcessLedger.restart | I7, I8 |
| G5c.13 | A sleeping root leaves its child available, and a reused name gets new waits. | ProcessLedger.local | L5 |

## 6 Timers

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G6.1 | A timer's point is fixed once at the start, and a step run again gets the same ref and point. | Timer | T1 |
| G6.2 | A timer never fires early, and fires exactly once, carrying its point and its ref. | Timer | T2 |
| G6.3 | Many timers fire in order of point and then of start, none replaced, none repeated. | Timer | T4 |
| G6.4 | A cancel of a live ref means it never fires, and a cancel of anything else does nothing. | Timer | T5 |
| G6.5 | A step that fails typed drops the timers it started and keeps the ones it canceled. | Timer | T8 |
| G6.6 | A timer set in init fires as a step, and an init run again leaves one timer, not two. | Timer, Timer.declared | T6, DT1 |
| G6.7 | A timer that fell due while the process was down fires once, late, as the first step of the next life, with its original point. | laws/timers(ts), Timer.declared, cloudflare/Runner | T3, DT1, R4 |
| G6.8 | A new start under a name gets none of the old start's timers, and a restart keeps them. | Timer, JournalLedger.timers | T7 |
| G6.9 | No message is lost to a timer: after a timeout step dies and restarts, every later message still runs once, in order. | Timer | T9 |
| G6.10 | A bad length is a defect, and a timer set outside a step or init dies. | Timer | T11 |
| G6.11 | A program can set a timer only if it lists `Process.Timeout` (or has a `timeout` handler). (type-level) | Timer.types, Timer.declared.types, Timer.declared | T10, DT2, DT3, DT4 |
| G6.12 | Tied timers keep their own ids across a reopen. | ProcessLedger.recover | R8 |
| G6.13 | A timeout's step span links to the span of the step that set the timer, also in a later life. | Timer, JournalLedger.timers | S4 |
| G6.14 | Outsiders cannot forge a timeout: inbox entries with the `timer:` id prefix are refused. | ViewAdmission, Timer.declared | V18, DT4 |

## 7 Tools, quick and deferred

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G7.1 | A saved answer is given back, not done again: `execute` runs exactly once per key across all lives once its answer is kept. | laws/journal(ts), internal/recovery | U1, U14 |
| G7.2 | A tool's typed error is saved and given back the same way. | laws/journal(ts) | U2 |
| G7.3 | A tool whose `execute` died or was interrupted saves nothing, so the next run executes it again with the same key (at least once, with a stable key). | Tool | U3, U18 |
| G7.4 | The key is the same for the same use in every life, differs for every other use, and is a valid Ledger entry id. | Tool | U4, U5 |
| G7.5 | A tool that writes outside under its key gets exactly one entry per use (the outside dedupes by key). | Tool | U6 |
| G7.6 | Parameters that cannot be encoded are a defect before any outside work. | Tool | U17 |
| G7.7 | A tool used outside a step dies. | Tool | U10 |
| G7.8 | A rerun that uses another tool at a saved use is a defect, and a saved answer that no longer fits its schema is a defect at its use. | Tool | U11, U12 |
| G7.9 | A saved answer names its tool and holds its encoded parameters. (shape) | laws/journal(ts) | U16 |
| G7.10 | Answers are dropped from the Model once a later step answers, and the engine keeps an answer before the step goes on. | internal/answers | U13, U15 |
| G7.11 | A test fakes a tool by providing the service its `execute` requires. | Tool, Tool.types | U7, U9 |
| G7.12 | Each tool use makes one span named for the tool, inside its step's span. | Tool | U8 |
| G7.13 | A deferred use keeps its key and token across wakes, also for parallel uses. | laws/deferred(ts), ProcessLedger.recover, ProcessLedger.openFirst | D2, R7, O2 |
| G7.14 | A deferred answer settles only its own hand-off: only the first matching answer runs, and an unissued token never reaches the handler. | Deferred, Deferred.declaration | D4, D5 |
| G7.15 | A deferred answer runs as a separate step linked to the requesting step, across lives. | Deferred, laws/deferred(ts) | D6, D3 |
| G7.16 | Recovery at any cut keeps one job and stops resends once the answer is admitted. | laws/deferred(ts), cloudflare/Registered.flow | D4, C6 |
| G7.17 | A hand-off sent again in a later life runs with the delivery and sender of the step that made it. | ProcessLedger.resend | D10 |
| G7.18 | A deferred tool must be declared with its receiver, and a bad declaration stops the use before outside work. (partly type-level) | Deferred, Deferred.declaration, Deferred.types | D1, D7 |
| G7.19 | Each confirmed output arrives before a local answer dies. | laws/deferred(ts), cloudflare/Runner.outputs | D3 |

## 8 Views, pages, MCP, stdio

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G8.1 | A page's state is a fold of the output stream: `data` is the newest `shown`, `waiting` is its unsettled presses, and `refusal` is the newest refusal of one of its own waiting presses. Hearing an entry twice changes nothing. | ViewPage | V10, V11, V12, V16 |
| G8.2 | A press's id is a UUID from the platform's random bytes, and its body is the input's JSON form. | ViewPage | V15 |
| G8.3 | An inbox append is admitted only when it fits the inputs of the program of the newest `started` for that name. | ViewAdmission | V7, V8, V17 |
| G8.4 | Two different programs with one name refuse at build. | ViewAdmission | V9 |
| G8.5 | A view's key rows are checked at `define`: one key bound to two inputs dies. | ViewDefine, View.types | V14, V1 to V5 |
| G8.6 | An output entry decodes to `shown` or `refused`, and anything else is refused. (shape) | ViewEntry, ViewPackage | V6, O8 |
| G8.7 | A view writer reuses only committed facts across pages, restarts and refused deliveries, and forgets discarded writes. | ViewWriters | V19, V20 |
| G8.8 | The MCP front lists exactly the program's inputs (and an output read), validates the declaration and its JSON Schemas, and hands off the decoded message. | mcp/Server, mcp/Server.types | M1 to M5 |
| G8.9 | The MCP front rechecks live authority before every send and read, and a final admission can still deny. | mcp/Server | M6, M7 |
| G8.10 | MCP and stdio traces and refusals hold no private values. | mcp/Server, stdio/Relay | M8, S7 |
| G8.11 | The stdio front admits a connection only on one complete token, commits one stamped input before success, and closes each reader once. | stdio/Serve, stdio/Inbox, stdio/Relay, stdio/Pipe.integration, stdio/Serve.types | S1 to S8 |

## 9 Takeover and ownership

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G9.1 | The newest open of a journal owns it: the older copy's next save is refused with `TakenOver`, wherever the newer open lands. | laws/takeover(ts), JournalLedger, JournalLedger.life | O1, L11, JO1 |
| G9.2 | A refused save writes nothing and its body's effects on state are not kept. | laws/takeover(ts), JournalLedger | O1, O5 |
| G9.3 | A stale copy waking cannot take the journal back, and runs no body. | laws/takeover(ts) | O2 |
| G9.4 | Opens are counted on the journal, 1 to n, and two opens at once still get different counts, also after a lost answer. | laws/takeover(ts), JournalLedger | O3, O6 |
| G9.5 | A write is fenced on the engine's own head: an append lands only when its head is the one last seen. | internal/owned | O13, O15 |
| G9.6 | A copy taken over between the record that owes a step and the step never runs a step the newer owner finished. | JournalLedger.view | J15 |
| G9.7 | Two processes, also with names that are prefixes of each other, never take each other over. | laws/takeover(ts), Takeover(ts) | O4 |
| G9.8 | A timer moves with the journal: it fires once, on the newer open's life, never on the older copy. | laws/takeover(ts) | O10 |
| G9.9 | A taken-over pid ends in its old place with reason `taken_over`: no watcher gets a down message, no link fires, no restart is spent, and the name is not live there. | Takeover(ts), ProcessLedger.takeover, ProcessLedger.signals, SupervisorLedger | O8, O14, S7, F13 |
| G9.10 | A start taken over before it was ready answers `not_started` with `TakenOver`. | Takeover(ts) | O9 |
| G9.11 | A host never ends what another host opened since, or what another registry's process started. | ProcessLedger.fault, ProcessLedger.endFlow | DE20, PE13 |
| G9.12 | A registry with a root takes back only its own starts, and a parent and child split over two places refuse to open. | ProcessLedger.owner | W1, W2, W3 |
| G9.13 | A release after a takeover settles each input once, and a takeover retries only the old registration's release. | ProcessLedger.held, cloudflare/Registered | S7, H5 |

## 10 Permission refusals and blame

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G10.1 | A guard piped onto any process call (start, send, link, exit, monitor) refuses with its own error before anything is written, and the same call later with no guard is a first call. | Process, Send, Links, Monitor, ProcessLedger.signals, Process.types, Monitor.types | R12, D9, K12, M10, S9 |
| G10.2 | Only a refusal ends a program, and only one that answers once. Any other typed error leaves it open. | Refused, ProcessLedger.publications | RF1, S7 |
| G10.3 | The end and its reason are saved together, and the first saved answer stands across a crash. | Refused | RF2, RF8 |
| G10.4 | A provider is asked again only while it is unavailable and no longer than the limit (one minute by default). | Refused, ProcessLedger.openFirst | RF3, RF4, O3 |
| G10.5 | An asker who loses access between two tries is refused as denied. | Refused | RF6 |
| G10.6 | A program that catches the refusal keeps its writes and goes on. (`ask` takes the refusal out of the result type.) | Refused | RF7, RF5 |
| G10.7 | A step acts for the sender of its own delivery, as its own process, and its requests are numbered per kind. An init acts for whoever started it, and nobody acts in outputs. | ProcessLedger.acting | PA1, PA2, PA3 |
| G10.8 | A refusal drops that one input, keeps no answer for it, and the process takes the next one, also after a reopen. | ProcessLedger.acting, cloudflare/Registered.recovery, cloudflare/Registered.supervision | PD1, PD2, PD6, C8, A15 |
| G10.9 | Every call of the process service and every provider call sits behind the host's border, and the border changes no answer, typed error or interrupt. | ProcessLedger.fault | DE5, DE6, DE14, DE19 |
| G10.10 | A program has no way to end a script or refuse a step from the entry point it imports, and its own time limit does not take back an end it asked for. | ProcessLedger.endFlow | PE8, PE12 |
| G10.11 | A program's own send goes through its host's check, as itself. | ProcessLedger.given | C5 |

## 11 Versions and service change

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G11.1 | A new version of a program that changes only its words, or only what it says it waits for, is selected. | ProcessLedger.versions | C1, C2, C3, C5 |
| G11.2 | A new version that changes what an event is stays refused. | ProcessLedger.versions | C4 |
| G11.3 | A child whose version is no longer installed can still be ended by its starter, with its waiting children, and its name is then free. | ProcessLedger.versions | C6 |
| G11.4 | A saved request whose tool changed fails the open before the cut step runs, and the version that made it goes on. | ProcessLedger.openFirst, ProcessLedger.fault | O6, DE12 |
| G11.5 | A version change asked for while a restored service still waits for its host is answered once. | ProcessLedger.openFirst | O8 |
| G11.6 | One saved selection of a version precedes dispatch, and only a matching registration and installed selection can work. | cloudflare/Registered, cloudflare/Registered.children | H1, H2, C2 |

## 12 Cloudflare runner

| id | Guarantee | Test file(s) | Laws |
| --- | --- | --- | --- |
| G12.1 | For any script of appends, lost wakes, clock moves and resets, each process's states equal the plain fold of its messages and timeouts, and each step body ran once per delivery id. | cloudflare/Runner, cloudflare/Runner.integration | R1, C3 |
| G12.2 | A wake cut inside a step sets a guard alarm first, and the next wake of any cause runs that step once more. | cloudflare/Runner | R2 |
| G12.3 | After each wake the alarm is the earliest of every timer, the recheck and "now" for a backlog, and with no hosted process there is no alarm. | cloudflare/Runner, cloudflare/Registered.supervision | R3, R13, A10 |
| G12.4 | No sleep, fiber or timer handle outlives a wake. | cloudflare/Runner, cloudflare/Runner.integration, cloudflare/Package | R5, C5, R5b |
| G12.5 | An entry whose wake was lost is handled at the next wake of any cause. | cloudflare/Runner, cloudflare/Runner.integration | R6, C6, C7 |
| G12.6 | A Ledger failure at any call of a wake ends the wake without failing, is reported, and is retried, and the other processes are served. | cloudflare/Runner.faults | R7, R8, R25, R26 |
| G12.7 | A defect or a refused output append ends the pid with one `exited` fact and deletes its row. A takeover writes one `taken_over` fact and no `exited`. | cloudflare/Runner.faults, cloudflare/Runner.outputs | R9, R10, O4, R23, R24 |
| G12.8 | A start is never left as a live name with no row here, whatever call the Ledger fails. | cloudflare/Runner.faults | R21, R22 |
| G12.9 | Args are checked at the door on both sides, and bad args leave no row and no fact. | cloudflare/Runner.faults, cloudflare/Declaration | R12, R20, D5 |
| G12.10 | The output stream holds one entry per step in step order, `shown` or `refused`, each answering its press, under every fault and lost answer. | cloudflare/Runner.outputs, cloudflare/outputs, cloudflare/Runner.integration | O1, O2, O3, O6, O7, O5, C9 |
| G12.11 | The final output is kept before the normal exit, across cuts and lost replies. | cloudflare/Runner.outputs, cloudflare/Runner.faults | N10, N11 |
| G12.12 | Child starts keep their first result and order across lost replies, and termination waits for release. | cloudflare/Registered.children, cloudflare/Registered.recovery | C1, C3, C7 |
| G12.13 | Eviction keeps one life per parked reader, and only this id consumes its own inbox, without starvation. | cloudflare/Registered | H3, H4, H5 |
| G12.14 | Only a fixed, valid restart policy survives eviction, and a due alarm replays the unfinished timer or local answer before queued mail. | cloudflare/Registered.supervision | A2, A5, A6, A7, A9, A11, A12 |
| G12.15 | The runner object checks its programs and settings in its constructor, and loads in plain Node. (shape) | cloudflare/RunnerObject, cloudflare/RunnerObject.types, cloudflare/Outputs.types | R18, R27, R17, H7, A1, C8, O9 |
| G12.16 | In real workerd, storage, alarms, conflicts, takeover, timers and cross-object sends behave as in memory. | cloudflare/Runner.integration | C0, C2, C4, C8 |
| G12.17 | Each wake is one span with its cause, place and counts. | cloudflare/Runner | R15 |

## Things I expected a law for and found none

- **A state's schema changes, with a way forward.** The only law is the failure: a saved value that no longer fits is
  a defect at its first read (G3.9, `laws/journal` J4), or stays as saved and is reported (G5a.32). No law pins a
  migration, an upcast, a default for a new field or a versioned schema for a state.
- **A state is renamed.** No law. By G2.8 the Model is keyed by state name, so a rename reads the first value and
  the old key stays in the record. Nothing tests either half.
- **A state is removed.** No law says what happens to its saved key. G1.15 says a state has no reset and no delete.
- **A program is renamed, or its data moves to a new program.** No law. A reused process name starts with nothing
  (G3.25) and the journal key is new per start, so nothing carries over, and no law covers carrying it by hand.
- **Program versions as code change.** The six laws in `ProcessLedger.versions` and the `cloudflare/Registered` H
  laws cover which version is selected and that a changed event is refused. No law covers a step's code changing
  between a cut and its rerun, except tools: another tool at a saved use is a defect (G7.8).
- **Undo, history or time travel of state.** No law. Nothing reads an earlier Model.
- **A library that holds its own state inside a step.** No law about composing two libraries' states, about a
  library declaring a state its caller did not list, or about name clashes between libraries, beyond "a second
  declaration of a used name dies at first touch" (G2.7) and the compile error for two types under one name (G1.10).
- **Reading another process's state.** Only the negative: outputs read from outside find no part of a running
  process (G5a.34).
- **Transactions across two states or two processes.** A step's writes are all kept or all dropped (G2.3, G2.5),
  but no law spans two processes: a send and the sender's state save are not pinned as one atomic act, only as
  "not sent twice on rerun" (G4.3).
- **Exactly-once reporting of typed errors across lives.** The law is at least once (G3.7).
- **Ordering between two different senders** to one inbox. Only per-sender order and ledger revision order are
  pinned (G4.1).

## What this list cannot tell us

- It is built from titles. I opened bodies only for cut-off or vague titles, so a title that claims more than its
  body checks would be over-counted here.
- `titles.mjs` finds 670 titles with a regex. A law whose title is built by a helper or a loop variable counts once,
  though it may run for several kinds (journal kinds, supervised or not).
- Merging is a judgment call. Another reader could reasonably get 150 or 260 guarantees from the same titles.
- The files under `laws/` run on more than one journal, which this list shows as one guarantee.
