# The product's 266 guarantees, asked of the bridge

`guarantees.mjs` writes this page from `guarantees.tsv`. It stops when a guarantee is missing, or when a test named here is
not there. The guarantees are the ones that `lab/upstream/kalfa-today/GUARANTEES.md` lists.

- **Not built** says that this lab did not write it. It does not say that the engine is needed for it. In the product those rows
  are Kalfa's own code, over the Ledger's fact streams or beside them.
- **The page's own matter** is what an author types and what compiles. The runner has no part in it. This lab did not test it
  again: `lab/findings/reading/` did, for its page.
- **Settled another way** needs a person's eye. The last column says what differs.
- A test holds the part of a row that its name says. A row can say more than that.

| Concern | kept, free from the Ledger | kept, with owned lines | partly | settled another way | the page's own matter | lost with the engine | not built | all |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 Declaration and typing | 0 | 1 | 0 | 1 | 20 | 0 | 4 | 26 |
| 2 Step and state buffer | 0 | 12 | 2 | 4 | 2 | 0 | 5 | 25 |
| 3 Journal and recovery | 3 | 12 | 2 | 4 | 0 | 2 | 4 | 27 |
| 4 Inbox, delivery, events out | 2 | 4 | 1 | 1 | 0 | 0 | 15 | 23 |
| 5a Processes, names, pids | 0 | 1 | 1 | 1 | 0 | 0 | 33 | 36 |
| 5b Links, monitors, exit signals | 0 | 0 | 0 | 0 | 0 | 0 | 25 | 25 |
| 5c Supervisors and restart | 0 | 6 | 1 | 0 | 0 | 0 | 6 | 13 |
| 6 Timers | 0 | 5 | 1 | 1 | 0 | 0 | 7 | 14 |
| 7 Tools, quick and deferred | 0 | 12 | 1 | 1 | 1 | 0 | 4 | 19 |
| 8 Views, pages, MCP, stdio | 0 | 0 | 0 | 0 | 0 | 0 | 11 | 11 |
| 9 Takeover and ownership | 3 | 5 | 0 | 0 | 0 | 0 | 5 | 13 |
| 10 Permission refusals and blame | 0 | 1 | 0 | 0 | 0 | 0 | 10 | 11 |
| 11 Versions and service change | 0 | 0 | 0 | 1 | 0 | 0 | 5 | 6 |
| 12 Cloudflare runner | 0 | 0 | 0 | 0 | 0 | 0 | 17 | 17 |
| **Total** | **8** | **59** | **9** | **14** | **23** | **2** | **151** | **266** |

## 1 Declaration and typing

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G1.1 | A program's declaration can be inspected, and inspection shows only the declared public description. | the page's own matter |  |  |
| G1.2 | Every map and action list of a declaration must be complete, and `bind` checks the exact pair and every handler before any setup runs. | the page's own matter |  |  |
| G1.3 | A malformed start is refused before the journal, the input or any callback is touched. | the page's own matter |  |  |
| G1.4 | A bound entry runs only the selected input and keeps its delivery and host context. | the page's own matter |  |  |
| G1.5 | Shared field schemas hold: positive integers, non-blank text, an actor name as a record. (shape) | the page's own matter |  |  |
| G1.6 | Each optional member of a need is checked and shown as a contract, and the author's own contract is kept. | the page's own matter |  |  |
| G1.7 | `provides` is checked, frozen and described. A bad offer, a repeated operation and version, or a bad minimum is refused with its path. | the page's own matter |  |  |
| G1.8 | Author callbacks, service layers and the stream's type agree with the declaration. (type-level) | the page's own matter |  |  |
| G1.9 | A program run needs the journal and what its steps use, and nothing per state: a state is a requirement of the step only. (type-level) | the page's own matter |  |  |
| G1.10 | Two declarations of one state name with different types do not compile, in steps, across init and steps, or across a step and outputs. (type-level) | the page's own matter |  | two states of one key and two types: a defect at the first touch, not a compile error |
| G1.11 | Outputs can only read states: a write, another service or a typed failure inside outputs does not compile. (type-level) | the page's own matter |  |  |
| G1.12 | Args are typed by the args schema everywhere, and a program with no args takes none. (type-level) | the page's own matter |  |  |
| G1.13 | A program has one inputs, one outputs and one init, and a supervised program is final. (type-level) | the page's own matter |  |  |
| G1.14 | A state declaration's types: a read needs the declaration, a write adds `Write`, the value type is invariant, the name is a literal word, the schema needs no service. (type-level) | the page's own matter |  |  |
| G1.15 | A state has no reset and no delete: its own keys are exactly name, schema, first value, set and update. (shape) | settled another way | `evolution.test.ts`: (d) a removed state is written in no later step. Today: it is written again in every one | a state has no delete here either, but its last change stops being written |
| G1.16 | The stream's error is the input's and the init's alone, and a program's step errors are covariant. (type-level) | the page's own matter |  |  |
| G1.17 | A journal's place cannot be made by hand. (type-level) | the page's own matter |  |  |
| G1.18 | Only an input handler can read `Program.Step` or finish a step: init, outputs and outside code cannot. (type-level, plus one scenario) | the page's own matter |  |  |
| G1.19 | Deliveries are typed: a plain string id, a non-JSON metadata slot or another message's delivery does not compile. (type-level) | the page's own matter |  |  |
| G1.20 | A combinator handed something that is no program throws, naming `Program.make`. | the page's own matter |  |  |
| G1.21 | The root exports exactly Program, State, Journal, Supervisor, Tool and Process, and shows no name of the engine under it. (shape) | kept, with owned lines | `libraries.test.ts`: the kernel imports Effect and the Ledger's front door, and no engine | page |
| G1.22 | Each entry point holds exactly its modules and imports only what its rule allows (root, memory, ledger, view, cloudflare). (shape) | not built |  |  |
| G1.23 | The build copies no package in, and the package ships on no patch of the engine. (shape) | not built |  |  |
| G1.24 | Words on an event or on a waited output (`say`, `sayWait`) change no contract, and a reader gets the words or a plain "none, quiet or broken", never an error. | not built |  |  |
| G1.25 | A hacker's short program runs as written and imports only effect and the package. | the page's own matter |  |  |
| G1.26 | One step can be tested alone: it equals the same step inside a run, and needs no journal. | not built |  | no one-step test helper |

## 2 Step and state buffer

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G2.1 | A run equals a plain fold of its messages: one output after each step that ended well, none before the first. | kept, with owned lines | `conformance/suite.ts`: C1 says what the reference says, with no kill | One message, one entry |
| G2.2 | A read inside a step sees that step's own writes. | kept, with owned lines | `rows.test.ts`: a read inside a step sees that step's own writes | Run a step on a draft |
| G2.3 | A step that fails with a typed error keeps none of its writes, shows no output, and the process goes on. | kept, with owned lines | `guarantees.test.ts`: a typed error keeps nothing, reaches the sender with its type, and is the answer for that id, after a restart too | Run a step on a draft |
| G2.4 | Each typed error of a step is reported exactly once (within one life), with that step's own delivery id and metadata. | settled another way | `guarantees.test.ts`: a typed error keeps nothing, reaches the sender with its type, and is the answer for that id, after a restart too | it goes to the sender with its type, not to a reporter |
| G2.5 | A defect ends the process. A typed error beside a defect becomes a defect too, and none of that step's writes is shown or saved. | kept, with owned lines | `guarantees.test.ts`: a defect keeps nothing and ends the life; the same step runs again in the next one, and what waited is done after it | Run a step on a draft |
| G2.6 | A step that interrupts itself is a defect, and nothing of it is saved. | kept, with owned lines | `guarantees.test.ts`: a step that interrupts itself is a defect, not a quiet drop | One message, one entry |
| G2.7 | A write its schema cannot encode is a defect, and a second declaration of a used state name dies at its first touch. | kept, with owned lines | `libraries.test.ts`: two libraries with one state name: loud when the second one touches it, and never mixed | Read a state |
| G2.8 | The saved Model is one record of encoded values, one key per state written so far. A step that changed nothing makes no save, and one that changed something makes exactly one. | settled another way | `guarantees.test.ts`: one id is one step, at once, later and after a restart, and each sender gets the first one's events | each message is one entry, also one that changed nothing: the cursor lives there |
| G2.9 | A read gives back the decoded value (a date written reads back as the same date). | kept, with owned lines | `evolution.test.ts`: (c) a list becomes a map with a codec that reads both. Today: holds | Read a state |
| G2.10 | Each process has its own values, also when two programs share the same state declarations. | kept, with owned lines | `conformance/suite.ts`: C5 a hundred saves at once are a hundred notes with a hundred ids, and two processes share nothing | a Ledger stream for each process |
| G2.11 | A generator step and a function that gives an Effect behave the same. | the page's own matter |  |  |
| G2.12 | Args reach init, every step and every outputs run, decoded, and a program with no args gets no args key. | kept, with owned lines | `guarantees.test.ts`: the arguments and the program a process was born with stand for its whole life | Take the process over |
| G2.13 | A program with no outputs emits nothing but still runs and saves. Several outputs are one struct. | settled another way |  | no outputs: a program says events, and anyone may query states |
| G2.14 | Outputs that write, past the types, end the stream as a defect naming the program and the state. | settled another way |  | the same |
| G2.15 | A state used outside any step or outputs run is a defect that says so. | the page's own matter |  | does not compile |
| G2.16 | Init runs once before the first step, sees its own writes, and leaves them for later reads, also on empty input. | not built |  | the page has no init. Building the handlers may run steps of its own |
| G2.17 | A failed init stops the start: no step runs, nothing is shown, nothing is saved past the empty Model. | not built |  | the page has no init. Building the handlers may run steps of its own |
| G2.18 | Each step reads its own delivery: a plain message gets a new unique id and no metadata, and a delivery handed in is carried untouched. | partly | `guarantees.test.ts`: one id is one step, at once, later and after a restart, and each sender gets the first one's events | a step knows its message id. There is no metadata |
| G2.19 | A bad delivery id or bad metadata ends the process as a defect naming what was wrong, and no step runs for it or after it. | not built |  | no metadata |
| G2.20 | Each output and each refusal says which step (delivery id) it answers. | kept, with owned lines | `guarantees.test.ts`: one id is one step, at once, later and after a restart, and each sender gets the first one's events | Tell how a message ended |
| G2.21 | A gentle stop: when the input ends, the process ends after its last step. | not built |  | a process has no end of input |
| G2.22 | A hard stop or a time limit saves nothing of the step in flight, keeps earlier saves, and runs the step's own `onInterrupt`. | kept, with owned lines | `guarantees.test.ts`: a copy closed %s its writes keeps nothing, and the next copy does the step once, with no sender | Run a step on a draft |
| G2.23 | A step can finish its process: the whole last step is kept, then no more input is taken. A failed step drops the finish. | not built |  | a program cannot finish its process |
| G2.24 | Only a successful handler publishes its events, as one frozen batch. The declaration owns the event's name and body. | kept, with owned lines | `guarantees.test.ts`: a typed error keeps nothing, reaches the sender with its type, and is the answer for that id, after a restart too | One message, one entry |
| G2.25 | Spans: one run span per process, one step span per message, one per state call, each recording how it ended, and no span holds a state value or metadata. | partly |  | two spans, with no test |

## 3 Journal and recovery

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G3.1 | Only the unfinished step runs again: a process cut inside step k and started again runs step k's body once more and no earlier body. | kept, with owned lines | `conformance/suite.ts`: C2 a stop after any step is the same run as no stop | the cursor in each entry |
| G3.2 | A confirmed step never runs again, and its typed error is not reported again. | kept, with owned lines | `guarantees.test.ts`: one id is one step, at once, later and after a restart, and each sender gets the first one's events | the cursor in each entry |
| G3.3 | A recovered step reads the values as they were after the step before it. | kept, with owned lines | `guarantees.test.ts`: a copy closed %s its writes keeps nothing, and the next copy does the step once, with no sender | Read the states back |
| G3.4 | A step run again reads its first delivery: the same id and metadata. | partly | `guarantees.test.ts`: a stop before the answer is kept asks again with the same key, and a tool used outside a step dies | the same message id and keys. No metadata |
| G3.5 | A defect leaves its step unconfirmed, so the next life runs it again first. | kept, with owned lines | `guarantees.test.ts`: a defect keeps nothing and ends the life; the same step runs again in the next one, and what waited is done after it | Lives and restarts |
| G3.6 | A step whose answer was kept but whose confirmation was lost runs its body once more, and none of that second run's writes are folded in. | settled another way | `guarantees.test.ts`: a commit that fails once (commit %i, kept anyway: %s) costs a restart of the life and no message | cannot happen: the answer and its confirmation are one entry |
| G3.7 | A typed error is reported at least once across a stop right after its confirmation. | kept, with owned lines | `guarantees.test.ts`: a typed error keeps nothing, reaches the sender with its type, and is the answer for that id, after a restart too | Tell how a message ended |
| G3.8 | An init that did not end well runs again in the next life. One that ended well never does. | not built |  | no init |
| G3.9 | A saved value that no longer fits its state's schema is a defect at its first read, not at boot. | kept, with owned lines | `evolution.test.ts`: (a) a required field is loud at the first read, and can be taken back with no input lost. Today: the same | Read a state |
| G3.10 | A record in a shape the machine never wrote is a defect at start, and boot checks every record, not only those after the newest checkpoint. | lost with the engine | `guarantees.test.ts`: an entry that is no step is loud when the process opens, and nothing runs | only the first entry, the last and those since the snapshot are checked at an open. A bad one before it is met by whoever reads events |
| G3.11 | Places do not mix: two processes on two places of one journal never see each other's state or reruns. | kept, with owned lines | `connections.test.ts`: two senders of one program, and one event into two inputs, are kept apart | a Ledger stream for each process |
| G3.12 | A recovered step's or init's span says it was recovered. | lost with the engine |  | no entry says a step began, so nobody can tell that it runs again |
| G3.13 | On the ledger, one process name is one stream `journal/<name>`, and each entry's id is its record's key and kind. (shape) | settled another way |  | other streams, other ids |
| G3.14 | A save is one entry, appended with the revision just read, and earlier entries never change. | kept, free from the Ledger | `guarantees.test.ts`: two copies that open in turn, many times, on one file: every confirmed message is one step | expected revision |
| G3.15 | A resent append gets the first answer: each id is on the stream once and revisions have no gap. | kept, free from the Ledger | `guarantees.test.ts`: a commit that fails once (commit %i, kept anyway: %s) costs a restart of the life and no message | entry ids |
| G3.16 | A revision conflict is read again, decided again, and bounded. A conflict the journal's own write won writes nothing more. | settled another way | `guarantees.test.ts`: two copies that open in turn, many times, on one file: every confirmed message is one step | a conflict means a newer copy, so nothing is tried again but the open |
| G3.17 | A Ledger failure ends the life as `ProgramUnavailable` holding that failure, with no more Ledger calls, and a later life recovers. | kept, with owned lines | `guarantees.test.ts`: a commit that fails once (commit %i, kept anyway: %s) costs a restart of the life and no message | Append one step |
| G3.18 | A Ledger refusal (a state too big) is a defect of the program, and nothing of that save is kept. | kept, with owned lines | `guarantees.test.ts`: a step too big for one entry is refused, its sender is told, and the process goes on. Today it ends the job for good | better: that one step is refused, and the process goes on |
| G3.19 | A foreign or forged entry on a journal stream is found at boot and ends the life before its first step. | partly | `guarantees.test.ts`: an entry that is no step is loud when the process opens, and nothing runs | as G3.10 |
| G3.20 | The memory journal and the ledger journal are swapped by one line, with the same behavior and the same type. | kept, free from the Ledger | `rows.test.ts`: the same program on the memory ledger says the same | the Ledger's own memory provider |
| G3.21 | A message costs the same number of reads however long the log is. | kept, with owned lines | `rows.test.ts`: a step costs the store the same number of calls at the 10th message and at the 400th | the cursor in each entry |
| G3.22 | The journal's cached view changes nothing a caller sees, across lives, checkpoints and takeovers. | settled another way |  | there is no cached view: the states in memory are the view |
| G3.23 | A checkpoint that does not fit is skipped and tried again later, with no change to what is shown or kept. | kept, with owned lines | `guarantees.test.ts`: a stop between any two writes of a snapshot changes nothing | Take a snapshot |
| G3.24 | The inbox cursor (largest revision taken) is saved with each move and read back by the next life. | kept, with owned lines | `conformance/suite.ts`: C2 a stop after any step is the same run as no stop | the cursor in each entry |
| G3.25 | A reused process name starts with nothing: a new start is a new journal key, a restart keeps the key. | not built |  | needs the registry's start id in the stream's name, as today |
| G3.26 | Journal settings are checked when the layer is built. (shape) | not built |  |  |
| G3.27 | Journal calls make spans on the app's tracer and touch no stream but the journal's. | not built |  |  |

## 4 Inbox, delivery, events out

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G4.1 | A sent message arrives once, in order per sender, and a repeat of the same id adds nothing. | kept, free from the Ledger | `guarantees.test.ts`: one id is one step, at once, later and after a restart, and each sender gets the first one's events | entry ids and revisions |
| G4.2 | A repeat of an id with another body is a conflict, also after a refusal. | kept, free from the Ledger | `guarantees.test.ts`: one id with another message is an error at the sender | entry ids |
| G4.3 | A step run again after a stop sends nothing twice. | partly | `connections.test.ts`: what was said while the receiver was down is heard when it is back, in order, once | for connections. There is no send inside a step |
| G4.4 | An in-step send is one inbox entry under the sender and the tool key, also for very long sender names. (shape) | not built |  |  |
| G4.5 | A message is kept while a restart is owed, and the next life reads it after the step it ran again. | kept, with owned lines | `guarantees.test.ts`: an input that was accepted needs no sender: the copy dies at any commit after it, and the next one does it by itself | the cursor in each entry |
| G4.6 | A send to any name that is not live or owed fails `NoProcess` and keeps nothing. | not built |  | the registry |
| G4.7 | A repeat of a refused send keeps its first answer. | not built |  | the registry |
| G4.8 | A new process under an ended name reads none of the old one's messages, and a sender's kept answers are forgotten when its name starts again. | not built |  | the registry |
| G4.9 | A restart reads what is unread: the step that died first, then the unread entries in order. | kept, with owned lines | `guarantees.test.ts`: a defect keeps nothing and ends the life; the same step runs again in the next one, and what waited is done after it | the cursor in each entry |
| G4.10 | The message is not checked at the send. A misfit kills the receiving life before its journal saves it, and the next life reads the next entry. | settled another way | `guarantees.test.ts`: a message this code cannot read is refused on record, its sender is told, and the next one is handled | better: refused on record, its sender told, no life lost |
| G4.11 | A delivery cannot be forged by sending a delivery value as a message. | not built |  |  |
| G4.12 | The live-name admission holds for any writer: a direct append to `inbox/<name>` is kept only for a live or owed name, also past the first page of facts. | not built |  |  |
| G4.13 | A dropped wake is caught by the recheck, and the entry is handled once. | kept, with owned lines | `real/real.test.ts`: two live copies on one file: every save either was told is done is there once, and no id is given twice | Find the end of a stream |
| G4.14 | The reader pulls only when asked: no read ahead while a step holds. | not built |  | pages of the inbox are read ahead |
| G4.15 | Every entry a step writes carries the step's stamp (process, delivery, time). Entries written outside a step carry none. | not built |  |  |
| G4.16 | A step's span links to the writer's span when the entry carries a well-formed trace slot. | not built |  |  |
| G4.17 | A Ledger fault on a send or on the reader is `ProgramUnavailable`. A transient one is retried, and a bad row ends the process. | kept, with owned lines | `guarantees.test.ts`: a commit that fails once (commit %i, kept anyway: %s) costs a restart of the life and no message | Lives and restarts |
| G4.18 | Inbox settings are duration text checked at build. (shape) | not built |  |  |
| G4.19 | An old reader and a resumed reader advance past each other's addressed mail, and a kept name takes only mail addressed to its own start. | not built |  |  |
| G4.20 | A process's end is published once: only the first permanent outcome of the exact registration wins, and a late release never hides the next job's end. | not built |  |  |
| G4.21 | A flow is told as ended once, at its release, after everything under it, and never while anything under it holds its name. | not built |  |  |
| G4.22 | "Finishing" is read from the last answered step alone, from the journal's end backwards. | not built |  |  |
| G4.23 | A saved timer's step that names no asker gives an event of nobody. | not built |  |  |

## 5a Processes, names, pids

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G5a.1 | A process name fits one pattern (1 to 4 lower-case parts joined by `/`). (shape) | not built |  |  |
| G5a.2 | The process table follows a plain model for every run of starts, terminates and whereis calls. | not built |  |  |
| G5a.3 | A call repeated with the same caller and id gets the first answer and starts nothing. | not built |  |  |
| G5a.4 | A step run again after a stop gets the same `started` answer, and the child's init ran once. | not built |  |  |
| G5a.5 | Only the parent that started a child can end it. Any other caller gets `NotChild`. | not built |  |  |
| G5a.6 | A restart is a new pid under the same name. While a restart is owed, `whereis` is none and a start answers `already_present`. | not built |  |  |
| G5a.7 | A child outlives its parent's restart, and the parent's new pid may end it. | not built |  |  |
| G5a.8 | A start answers only once the child is ready, and a failed init answers `not_started` with the error's class, never its message. | not built |  |  |
| G5a.9 | `terminateChild` stops gently, then hard after the shutdown time, and answers only once the child has ended. | not built |  |  |
| G5a.10 | A kill during a restart wait ends the name for good: no new pid, no second life. | not built |  |  |
| G5a.11 | Two processes of one program run side by side, each with its own state and pid. | kept, with owned lines | `conformance/suite.ts`: C5 a hundred saves at once are a hundred notes with a hundred ids, and two processes share nothing | a Ledger stream for each process |
| G5a.12 | The place comes from the layer, and a step cannot read its own place. | not built |  |  |
| G5a.13 | A reused parent name gets no kept answer from the old parent. | not built |  |  |
| G5a.14 | A child's init is not its parent's step: process calls in init die as a tool used outside a step. | not built |  |  |
| G5a.15 | The facts record has a fixed shape: `started`, `exited`, `owed`, `ended`, with no time, sender or args. (shape) | not built |  |  |
| G5a.16 | Who is live is a fold of the facts: the newest `started` with no `exited`. | not built |  |  |
| G5a.17 | The registry writes one `started` per ready life and one `exited` per `started`, for every kind of end. | not built |  |  |
| G5a.18 | A child's `started` fact names its parent's name and pid at the call. | not built |  |  |
| G5a.19 | The memory registry and the ledger registry answer the same. | not built |  |  |
| G5a.20 | On the ledger, one stream per name, with ids made from the pid. (shape) | not built |  |  |
| G5a.21 | Two places on one ledger give the same answers, and one name has one live start across places, also after a lost reply. | not built |  |  |
| G5a.22 | A resent fact gets the first answer. | not built |  |  |
| G5a.23 | A failed Ledger on a fact is `ProgramUnavailable`, and a kept start recovers its pid. | not built |  |  |
| G5a.24 | A foreign entry under `processes/` is loud: the registry read dies naming it. | not built |  |  |
| G5a.25 | A registration made before init fixes the encoded args, the owner and the journal, and the first answer stands. | not built |  |  |
| G5a.26 | At an open, only live or unfinished work resumes. The journal resumes the admitted step and only the unread mail. | not built |  |  |
| G5a.27 | A flow starts its steps in order and ends only its own children, in reverse order, at every cut. | not built |  |  |
| G5a.28 | A project opens while a restored process still waits for its host, and that work goes on once, in order, when the host answers. | not built |  |  |
| G5a.29 | A restored process that dies by its host's trouble is saved no end and goes on at the next open. One that dies by its own fault ends once, on record. | not built |  |  |
| G5a.30 | A program whose own code dies ends on record with the error's class. A failed init saves "did not start" and frees the name. | not built |  |  |
| G5a.31 | A state too large to save ends that program on record, keeps nothing of the step, and leaves every other program running across reopens. | settled another way | `guarantees.test.ts`: a step too big for one entry is refused, its sender is told, and the process goes on. Today it ends the job for good | better: that one step is refused, and the process goes on |
| G5a.32 | A saved value that does not fit the program stays as saved, and its report names the process but never the value. | partly | `evolution.test.ts`: (a) a required field is loud at the first read, and can be taken back with no input lost. Today: the same | it stays as saved. The words of the report were not checked for values |
| G5a.33 | A process holds the services its installation gives its own program, whoever started it, and its arg, input and state code never runs with the starter's services. | not built |  |  |
| G5a.34 | Outputs read from outside find no part of a running process and save nothing. | not built |  |  |
| G5a.35 | A held job goes on under an approved pid, with its id, args, journal and children, and one approval gives exactly one life. | not built |  |  |
| G5a.36 | Each process call makes exactly one span, and a child's run span is a root linked to the call that started it. | not built |  |  |

## 5b Links, monitors, exit signals

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G5b.1 | The landing rule: `kill` always ends the receiver. Other signals are read as an Exit by a process that traps and end one that does not, and a partner's `normal` ends nobody. | not built |  |  |
| G5b.2 | Exit propagation over any link graph follows a plain model, one real exit per pid. | not built |  |  |
| G5b.3 | Trapping is listing: a process traps exits exactly when its inputs list the exit message. There is no trap flag. | not built |  |  |
| G5b.4 | A link to a name that is not live answers `noproc` and ties nothing. | not built |  |  |
| G5b.5 | A signal to a dead, old or never-made pid does nothing. | not built |  |  |
| G5b.6 | A link is a set, both ways: a second link gives one Exit, and `unlink` from either end stops it. | not built |  |  |
| G5b.7 | A restart drops the links, and the links fire before the restart wait. | not built |  |  |
| G5b.8 | A step run again sends no exit signal twice and re-links truly. | not built |  |  |
| G5b.9 | A name started again keeps no exit answer and no link of the old one. | not built |  |  |
| G5b.10 | The first ending signal's reason wins. | not built |  |  |
| G5b.11 | The exit reason follows one table: `normal`, `shutdown`, `killed`, or `defect` with the class, and no reason holds the error's message. | not built |  |  |
| G5b.12 | A monitor's ref is bound to the pid live at the call, and each ref fires once. | not built |  |  |
| G5b.13 | A down message comes after every message that pid sent the watcher. | not built |  |  |
| G5b.14 | A supervised pid's defect is told at the death, before the restart wait or the policy's answer. | not built |  |  |
| G5b.15 | A monitor on a name with no live process answers a ref and queues one `noproc` down message. | not built |  |  |
| G5b.16 | `demonitor` stops the down message, only for the caller's own live ref. | not built |  |  |
| G5b.17 | The watched process is not told and behaves the same with every monitor taken out. | not built |  |  |
| G5b.18 | The monitor table follows a plain model. | not built |  |  |
| G5b.19 | A step that runs again finds the same monitor: one ref, one down message. | not built |  |  |
| G5b.20 | A monitor lives by the watcher's name: it survives the watcher's restart, and a new process under that name holds none. | not built |  |  |
| G5b.21 | A watcher whose inputs do not list `Process.Down` dies at the `monitor` call, and no monitor is made. | not built |  |  |
| G5b.22 | Only a well-formed typed exit from the exact live pid and registration reaches the app's `mayStop`. | not built |  |  |
| G5b.23 | On the ledger, sender metadata alone identifies a signal, malformed rows never stop a life, and app ids cannot suppress a Down or an Exit. | not built |  |  |
| G5b.24 | Dropped wakes and transient failures retry one pending signal, and a permanent bad row is reported once. | not built |  |  |
| G5b.25 | Each link, unlink, exit, monitor and demonitor call makes exactly one span. | not built |  |  |

## 5c Supervisors and restart

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G5c.1 | A restart recovers: each message's step is confirmed once, none is lost, and states go on from the last confirmed step. | kept, with owned lines | `conformance/suite.ts`: C2 a stop after any step is the same run as no stop | Lives and restarts |
| G5c.2 | The restart Schedule ends: after m restarts there is one stop, the stream fails with the last life's Cause, and nothing runs again later. | kept, with owned lines | `guarantees.test.ts`: new code that dies stops the process and loses no input: the old code opens it and answers the very message the new code choked on | Lives and restarts |
| G5c.3 | One process's restarts are counted alone. | kept, with owned lines | `rows.test.ts`: a life starts no sooner than the schedule says, and one process's restarts are not another's | Lives and restarts |
| G5c.4 | A typed error, an input error and a hard stop never restart. | kept, with owned lines | `guarantees.test.ts`: a typed error keeps nothing, reaches the sender with its type, and is the answer for that id, after a restart too | Lives and restarts |
| G5c.5 | The next life starts no sooner than the Schedule's delay. | kept, with owned lines | `rows.test.ts`: a life starts no sooner than the schedule says, and one process's restarts are not another's | Lives and restarts |
| G5c.6 | The restart count resets only when a step is confirmed. | kept, with owned lines | `guarantees.test.ts`: the restarts are counted from the last step that was kept | Lives and restarts |
| G5c.7 | Supervisor records name the program, process, pid, restart number, delay and the defect's class, never its message. (shape) | not built |  |  |
| G5c.8 | Each restart makes one span linked to the last body of the life before, holding no message and no state value. | not built |  |  |
| G5c.9 | Spent restarts survive repeated opens, and an owed restart resumes once at its original deadline unless stopped. | not built |  | restarts are counted in memory, so each open starts at none |
| G5c.10 | An uncertain restart decision parks, a lost reply keeps one successor, and inconsistent records prevent recovery. | not built |  |  |
| G5c.11 | A taken-over or stopped wait cannot run, and a takeover spends no restart. | partly | `guarantees.test.ts`: a copy frozen in the middle of a step wakes after its replacement did that step: it writes nothing, and still answers its sender truly | a takeover spends no restart. The wait before a restart was not tried |
| G5c.12 | Each stop has its own deadline, and neither cleanup nor a pending restart starts another life. | not built |  |  |
| G5c.13 | A sleeping root leaves its child available, and a reused name gets new waits. | not built |  |  |

## 6 Timers

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G6.1 | A timer's point is fixed once at the start, and a step run again gets the same ref and point. | kept, with owned lines | `guarantees.test.ts`: a timer is kept with the step that set it, comes once at its time, also after a restart, and a failed step sets none | the Later library |
| G6.2 | A timer never fires early, and fires exactly once, carrying its point and its ref. | kept, with owned lines | `guarantees.test.ts`: a timer is kept with the step that set it, comes once at its time, also after a restart, and a failed step sets none | the Later library |
| G6.3 | Many timers fire in order of point and then of start, none replaced, none repeated. | kept, with owned lines | `rows.test.ts`: many timers come in the order of their times, each once, also two with one time after a restart | the Later library |
| G6.4 | A cancel of a live ref means it never fires, and a cancel of anything else does nothing. | not built |  | Later has no cancel |
| G6.5 | A step that fails typed drops the timers it started and keeps the ones it canceled. | partly | `guarantees.test.ts`: a timer is kept with the step that set it, comes once at its time, also after a restart, and a failed step sets none | a failed step sets none. No cancel |
| G6.6 | A timer set in init fires as a step, and an init run again leaves one timer, not two. | not built |  | no init |
| G6.7 | A timer that fell due while the process was down fires once, late, as the first step of the next life, with its original point. | kept, with owned lines | `guarantees.test.ts`: a timer is kept with the step that set it, comes once at its time, also after a restart, and a failed step sets none | the Later library |
| G6.8 | A new start under a name gets none of the old start's timers, and a restart keeps them. | not built |  | the registry |
| G6.9 | No message is lost to a timer: after a timeout step dies and restarts, every later message still runs once, in order. | settled another way | `rows.test.ts`: a timeout's step that dies loses no message, and comes again at the next start | no message is lost, but the timer comes again only at the next start |
| G6.10 | A bad length is a defect, and a timer set outside a step or init dies. | not built |  |  |
| G6.11 | A program can set a timer only if it lists `Process.Timeout` (or has a `timeout` handler). (type-level) | not built |  |  |
| G6.12 | Tied timers keep their own ids across a reopen. | kept, with owned lines | `rows.test.ts`: many timers come in the order of their times, each once, also two with one time after a restart | the Later library |
| G6.13 | A timeout's step span links to the span of the step that set the timer, also in a later life. | not built |  |  |
| G6.14 | Outsiders cannot forge a timeout: inbox entries with the `timer:` id prefix are refused. | not built |  |  |

## 7 Tools, quick and deferred

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G7.1 | A saved answer is given back, not done again: `execute` runs exactly once per key across all lives once its answer is kept. | kept, with owned lines | `guarantees.test.ts`: a step cut after the answer gets the kept answer: success or typed error, known by what was asked and not by its place | Keep a tool's answer |
| G7.2 | A tool's typed error is saved and given back the same way. | kept, with owned lines | `guarantees.test.ts`: a step cut after the answer gets the kept answer: success or typed error, known by what was asked and not by its place | Keep a tool's answer |
| G7.3 | A tool whose `execute` died or was interrupted saves nothing, so the next run executes it again with the same key (at least once, with a stable key). | kept, with owned lines | `guarantees.test.ts`: a stop before the answer is kept asks again with the same key, and a tool used outside a step dies | Keep a tool's answer |
| G7.4 | The key is the same for the same use in every life, differs for every other use, and is a valid Ledger entry id. | kept, with owned lines | `guarantees.test.ts`: a stop before the answer is kept asks again with the same key, and a tool used outside a step dies | Keep a tool's answer |
| G7.5 | A tool that writes outside under its key gets exactly one entry per use (the outside dedupes by key). | kept, with owned lines | `guarantees.test.ts`: a tool's answer that was kept while its confirmation was lost: the program cannot go on past it, and the outside work is done once | Keep a tool's answer |
| G7.6 | Parameters that cannot be encoded are a defect before any outside work. | kept, with owned lines | `rows.test.ts`: what a tool is asked must fit before any outside work, and a kept answer is for its own step alone | Keep a tool's answer |
| G7.7 | A tool used outside a step dies. | kept, with owned lines | `guarantees.test.ts`: a stop before the answer is kept asks again with the same key, and a tool used outside a step dies | Keep a tool's answer |
| G7.8 | A rerun that uses another tool at a saved use is a defect, and a saved answer that no longer fits its schema is a defect at its use. | settled another way | `guarantees.test.ts`: a step cut after the answer gets the kept answer: success or typed error, known by what was asked and not by its place | a use is known by what it asks, so a changed step asks anew and is no defect |
| G7.9 | A saved answer names its tool and holds its encoded parameters. (shape) | kept, with owned lines | `guarantees.test.ts`: a step cut after the answer gets the kept answer: success or typed error, known by what was asked and not by its place | Keep a tool's answer |
| G7.10 | Answers are dropped from the Model once a later step answers, and the engine keeps an answer before the step goes on. | kept, with owned lines | `rows.test.ts`: what a tool is asked must fit before any outside work, and a kept answer is for its own step alone | Keep a tool's answer |
| G7.11 | A test fakes a tool by providing the service its `execute` requires. | the page's own matter |  |  |
| G7.12 | Each tool use makes one span named for the tool, inside its step's span. | not built |  |  |
| G7.13 | A deferred use keeps its key and token across wakes, also for parallel uses. | kept, with owned lines | `guarantees.test.ts`: work that does not hold the process: others run meanwhile, a restart asks again with the same key, and the answer is one step | the Later library |
| G7.14 | A deferred answer settles only its own hand-off: only the first matching answer runs, and an unissued token never reaches the handler. | partly | `guarantees.test.ts`: work that does not hold the process: others run meanwhile, a restart asks again with the same key, and the answer is one step | one answer for each question. An answer from outside comes as the program's own input, with no token checked |
| G7.15 | A deferred answer runs as a separate step linked to the requesting step, across lives. | kept, with owned lines | `guarantees.test.ts`: work that does not hold the process: others run meanwhile, a restart asks again with the same key, and the answer is one step | the Later library |
| G7.16 | Recovery at any cut keeps one job and stops resends once the answer is admitted. | kept, with owned lines | `guarantees.test.ts`: work that does not hold the process: others run meanwhile, a restart asks again with the same key, and the answer is one step | the Later library |
| G7.17 | A hand-off sent again in a later life runs with the delivery and sender of the step that made it. | not built |  |  |
| G7.18 | A deferred tool must be declared with its receiver, and a bad declaration stops the use before outside work. (partly type-level) | not built |  |  |
| G7.19 | Each confirmed output arrives before a local answer dies. | not built |  |  |

## 8 Views, pages, MCP, stdio

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G8.1 | A page's state is a fold of the output stream: `data` is the newest `shown`, `waiting` is its unsettled presses, and `refusal` is the newest refusal of one of its own waiting presses. Hearing an entry twice changes nothing. | not built |  |  |
| G8.2 | A press's id is a UUID from the platform's random bytes, and its body is the input's JSON form. | not built |  |  |
| G8.3 | An inbox append is admitted only when it fits the inputs of the program of the newest `started` for that name. | not built |  |  |
| G8.4 | Two different programs with one name refuse at build. | not built |  |  |
| G8.5 | A view's key rows are checked at `define`: one key bound to two inputs dies. | not built |  |  |
| G8.6 | An output entry decodes to `shown` or `refused`, and anything else is refused. (shape) | not built |  |  |
| G8.7 | A view writer reuses only committed facts across pages, restarts and refused deliveries, and forgets discarded writes. | not built |  |  |
| G8.8 | The MCP front lists exactly the program's inputs (and an output read), validates the declaration and its JSON Schemas, and hands off the decoded message. | not built |  |  |
| G8.9 | The MCP front rechecks live authority before every send and read, and a final admission can still deny. | not built |  |  |
| G8.10 | MCP and stdio traces and refusals hold no private values. | not built |  |  |
| G8.11 | The stdio front admits a connection only on one complete token, commits one stamped input before success, and closes each reader once. | not built |  |  |

## 9 Takeover and ownership

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G9.1 | The newest open of a journal owns it: the older copy's next save is refused with `TakenOver`, wherever the newer open lands. | kept, free from the Ledger | `real/real.test.ts`: two live copies on one file: every save either was told is done is there once, and no id is given twice | expected revision |
| G9.2 | A refused save writes nothing and its body's effects on state are not kept. | kept, free from the Ledger | `guarantees.test.ts`: a copy frozen in the middle of a step wakes after its replacement did that step: it writes nothing, and still answers its sender truly | expected revision |
| G9.3 | A stale copy waking cannot take the journal back, and runs no body. | kept, with owned lines | `guarantees.test.ts`: a copy frozen in the middle of a step wakes after its replacement did that step: it writes nothing, and still answers its sender truly | Append one step |
| G9.4 | Opens are counted on the journal, 1 to n, and two opens at once still get different counts, also after a lost answer. | kept, with owned lines | `guarantees.test.ts`: two copies that open in turn, many times, on one file: every confirmed message is one step | Take the process over. An entry for each open, with no count in it |
| G9.5 | A write is fenced on the engine's own head: an append lands only when its head is the one last seen. | kept, free from the Ledger | `guarantees.test.ts`: two copies that open in turn, many times, on one file: every confirmed message is one step | expected revision |
| G9.6 | A copy taken over between the record that owes a step and the step never runs a step the newer owner finished. | kept, with owned lines | `guarantees.test.ts`: a copy frozen in the middle of a step wakes after its replacement did that step: it writes nothing, and still answers its sender truly | Append one step |
| G9.7 | Two processes, also with names that are prefixes of each other, never take each other over. | kept, with owned lines | `rows.test.ts`: a life starts no sooner than the schedule says, and one process's restarts are not another's | a Ledger stream for each process |
| G9.8 | A timer moves with the journal: it fires once, on the newer open's life, never on the older copy. | kept, with owned lines | `rows.test.ts`: a timer moves with the process: with two live copies it comes once, from the newer one | the Later library |
| G9.9 | A taken-over pid ends in its old place with reason `taken_over`: no watcher gets a down message, no link fires, no restart is spent, and the name is not live there. | not built |  |  |
| G9.10 | A start taken over before it was ready answers `not_started` with `TakenOver`. | not built |  |  |
| G9.11 | A host never ends what another host opened since, or what another registry's process started. | not built |  |  |
| G9.12 | A registry with a root takes back only its own starts, and a parent and child split over two places refuse to open. | not built |  |  |
| G9.13 | A release after a takeover settles each input once, and a takeover retries only the old registration's release. | not built |  |  |

## 10 Permission refusals and blame

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G10.1 | A guard piped onto any process call (start, send, link, exit, monitor) refuses with its own error before anything is written, and the same call later with no guard is a first call. | not built |  | no process calls to guard. A host can refuse any request of a step: G10.8 |
| G10.2 | Only a refusal ends a program, and only one that answers once. Any other typed error leaves it open. | not built |  |  |
| G10.3 | The end and its reason are saved together, and the first saved answer stands across a crash. | not built |  |  |
| G10.4 | A provider is asked again only while it is unavailable and no longer than the limit (one minute by default). | not built |  |  |
| G10.5 | An asker who loses access between two tries is refused as denied. | not built |  |  |
| G10.6 | A program that catches the refusal keeps its writes and goes on. (`ask` takes the refusal out of the result type.) | not built |  |  |
| G10.7 | A step acts for the sender of its own delivery, as its own process, and its requests are numbered per kind. An init acts for whoever started it, and nobody acts in outputs. | not built |  |  |
| G10.8 | A refusal drops that one input, keeps no answer for it, and the process takes the next one, also after a reopen. | kept, with owned lines | `guarantees.test.ts`: nothing is kept, no catch or retry in the program sees it, and the next input is taken (%s) | Run a step on a draft |
| G10.9 | Every call of the process service and every provider call sits behind the host's border, and the border changes no answer, typed error or interrupt. | not built |  |  |
| G10.10 | A program has no way to end a script or refuse a step from the entry point it imports, and its own time limit does not take back an end it asked for. | not built |  |  |
| G10.11 | A program's own send goes through its host's check, as itself. | not built |  |  |

## 11 Versions and service change

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G11.1 | A new version of a program that changes only its words, or only what it says it waits for, is selected. | not built |  |  |
| G11.2 | A new version that changes what an event is stays refused. | not built |  |  |
| G11.3 | A child whose version is no longer installed can still be ended by its starter, with its waiting children, and its name is then free. | not built |  |  |
| G11.4 | A saved request whose tool changed fails the open before the cut step runs, and the version that made it goes on. | settled another way | `guarantees.test.ts`: new code that dies stops the process and loses no input: the old code opens it and answers the very message the new code choked on | any new code that dies can be taken back with no input lost |
| G11.5 | A version change asked for while a restored service still waits for its host is answered once. | not built |  |  |
| G11.6 | One saved selection of a version precedes dispatch, and only a matching registration and installed selection can work. | not built |  |  |

## 12 Cloudflare runner

| id | What the product keeps | On the bridge | Test | By what, or what differs |
| --- | --- | --- | --- | --- |
| G12.1 | For any script of appends, lost wakes, clock moves and resets, each process's states equal the plain fold of its messages and timeouts, and each step body ran once per delivery id. | not built |  |  |
| G12.2 | A wake cut inside a step sets a guard alarm first, and the next wake of any cause runs that step once more. | not built |  |  |
| G12.3 | After each wake the alarm is the earliest of every timer, the recheck and "now" for a backlog, and with no hosted process there is no alarm. | not built |  |  |
| G12.4 | No sleep, fiber or timer handle outlives a wake. | not built |  |  |
| G12.5 | An entry whose wake was lost is handled at the next wake of any cause. | not built |  |  |
| G12.6 | A Ledger failure at any call of a wake ends the wake without failing, is reported, and is retried, and the other processes are served. | not built |  |  |
| G12.7 | A defect or a refused output append ends the pid with one `exited` fact and deletes its row. A takeover writes one `taken_over` fact and no `exited`. | not built |  |  |
| G12.8 | A start is never left as a live name with no row here, whatever call the Ledger fails. | not built |  |  |
| G12.9 | Args are checked at the door on both sides, and bad args leave no row and no fact. | not built |  |  |
| G12.10 | The output stream holds one entry per step in step order, `shown` or `refused`, each answering its press, under every fault and lost answer. | not built |  |  |
| G12.11 | The final output is kept before the normal exit, across cuts and lost replies. | not built |  |  |
| G12.12 | Child starts keep their first result and order across lost replies, and termination waits for release. | not built |  |  |
| G12.13 | Eviction keeps one life per parked reader, and only this id consumes its own inbox, without starvation. | not built |  |  |
| G12.14 | Only a fixed, valid restart policy survives eviction, and a due alarm replays the unfinished timer or local answer before queued mail. | not built |  |  |
| G12.15 | The runner object checks its programs and settings in its constructor, and loads in plain Node. (shape) | not built |  |  |
| G12.16 | In real workerd, storage, alarms, conflicts, takeover, timers and cross-object sends behave as in memory. | not built |  |  |
| G12.17 | Each wake is one span with its cause, place and counts. | not built |  |  |
