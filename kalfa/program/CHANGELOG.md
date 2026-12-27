# @kalfa/program

## 0.3.0

### Minor Changes

- 6301b1c: `ProcessLedger.recover` no longer waits for what a restored process asks of others. It waits until everything of the process's own is read and checked, and goes on when the program's own code begins, whether that is a step that was cut or an `init`. So a host that is quiet or away holds up no open. A process may still finish its cut step after the open: `whereis` answers none until then, mail for it is kept, and a fault that ends it is saved on its record or reported. Saved requests of a deferred tool are checked before the cut step runs again. A saved state is still read when the program first asks for it. One that does not fit the program does not fail the open, stays as it was saved, and is now reported. For a saved state, or a saved tool answer, that does not fit the program, the report names the process and the state or the tool, and never the value.
- 7192bf1: An argument with the schema `Program.ActorName` takes the name of an actor, such as `@scribe` in fabsh.
- 4e931fe: The value of a `Program.ActorName` argument may hold `to`, the process that the name meant when the line was read: `{ name, id, computer, room }`. A `to` with a part missing does not fit.
- f041e22: Programs can use `Program.emit` to publish declared events in a successful step. Mark a final
  event with `{ final: true }` to finish in that step. Hosts can read saved events and the latest
  public outputs through `ProcessLedger.publications`.
- edc02f3: `Program.flow` takes `committed` as a function now, and calls it with the program's args. It also runs when the step
  that was found unfinished at an opening ends as refused.
- 072f406: A program can use `Program.Follow` to read a process and its permitted steps by id. The opening
  shows their current public picture. Later reads also return distinct events, first work and
  route changes since the last saved position.
- 42531c9: A process that ran out of restarts and is kept, such as an installed service, now takes mail that is addressed to that exact start. The mail waits in its inbox and is read once when the process gets another life. Mail without an address is still refused, and so is mail for an earlier start or for a process that was stopped or closed. A send through the stdio inbox to such a process now succeeds, where it failed with `NoProcess` before: the mail waits until the process gets another life, so success does not mean that anything has read it.
- cc70bce: `ProcessLedger.deliveryResults` reads and checks a process's history once and answers for as many deliveries as asked. `deliveryResult` still answers for one.
- 817a0e8: Use `ProcessLedger.readStepPosition` to find the saved answer of an applied step.
  Pass that position to `ProcessLedger.publications` to read only earlier events,
  including answers confirmed after the step.
- a15994a: Catch `Process.SendConflict` alongside `Process.NoProcess` when retrying a send with changed arguments.
  A registered reader takes only mail addressed to its own id. A host can bind registered sends to its
  own admission transaction with `ProcessLedger.recover`.
- b11e02e: A host can answer a program's calls itself. `ProcessLedger.acting` says who the running body acts for: its process, its delivery, the metadata of the sender whose access counts, and which of its equal requests this one is. An `init` acts for the sender whose message started it. `ProcessLedger.deny` refuses the running step from inside such a call: the step is interrupted, no catch or retry around the call sees the refusal, only its input is dropped, and the process goes on. A refused tool now refuses its step the same way, also when the program catches it, and `Program.retryWhile` drops the input in place of ending the process when its sender lost access between two tries. `ProcessLedger.finishing` says whether a process saved the step that finishes it, before its exit is saved. `ProcessLedger.endFlow` ends the script that a running step belongs to, from inside such a call and for the reason the host gives. A stop, a kill or an end that came first keeps its own reason, and the caller never goes on. Only the host's entry point has these: `@kalfa/program` itself exports none of them.
- a26b893: `ProcessLedger.acceptsInput` reserves a named deferred tool answer for the host. An ordinary
  send can no longer answer a pending use by copying its token. The host passes `true` as the
  fourth argument to check an answer against the named tool and its input schema.
- e12116a: A declared program whose events are all final can ask its provider with `Program.ask`. It asks an unavailable provider
  again for `Program.AskWait`, one minute by default. A refusal then ends the program on purpose, with a bare `ended` that is
  the same for every reason. The reason is saved for the sender alone, and `ProcessLedger.deliveryResult` gives it to a host.
  Any other typed error leaves the process open, as before. An older runner cannot read a job that ended this way.
- 40b48dd: A process that ran out of restarts and kept its registration can be given one more life. The host
  saves an approval that names the next pid, and the process goes on under that pid with its id,
  arguments, journal and children: the interrupted step runs first, and it has no automatic restart
  until that step is done. A host hears of each such process through the installation guard's
  `exhausted`. `ProcessLedger.isHeld`, `canBeHeld` and `settled` read its state.
- c6a008d: Use `Program.binding(program)` to check an installed executable's registration name and original declaration. A program made without a declaration returns only its name and an undefined declaration.
  Use the type `Program.Effect` to describe a service in a program without importing the host adapter.
- 9c75813: Declare a program with four named schema maps, its direct actions and its service requirements. Inspect the declaration before startup and bind its implementation to the existing callable program. The host supplies the declared operations through Effect.
- 334996b: A declared program can set its own timers: `Program.implement` takes an optional `timeout` handler, and each fired timer
  runs it as one step. `Program` also hands out effect's `Clock`, `DateTime` and `Duration`.
- 6157773: `Tool.deferred` hands work off so the step can finish. List the tool's `answer` among the program's inputs and use `Tool.succeed` or `Tool.fail` with its token to answer later. Each wake resends unanswered work with the same key and token. Older versions cannot read a journal once it records deferred work.
- dc31cf8: `ProcessLedger.endChildren(names)` lets a host end a step's own children, last first, without a tool of that step.
- e7e27cf: Add `ProcessLedger.ExitAdmission` to a Ledger's list and supply `ProcessLedger.exitAdmission(mayStop)`
  to check each exit against its exact live target and the app's current permissions inside the append.
- b2616ab: Use `yield* Process.finish` in an input handler to end a process after its last successful step. The process keeps the step's writes, emits its final output if declared, and takes no further input. A child that finishes on its own exits with `normal`.
- d6fdf26: A host that installs programs can now say what each one is given. With `contextOf` on the installation of `ProcessLedger.recoverOn`, a process starts, starts again and reopens with what that function answers for its own program and the runtime's own parts. The effects that write and read its arguments, inputs, state and outputs run with the same services, and so does what they leave to clean up. The plain checks of its schemas still run beside the services of their caller. An installation without `contextOf` works as before.

  `opened` on the installation is told, once the registry opens, what a program's outputs run with when they are read from outside: that answer, Effect's own settings and no `Process`, journal or supervisor from the runtime. A service that `contextOf` answers still does what it does. Pass it as `given` to `ProcessLedger.observation` or `ProcessLedger.publications`, and the outputs you read run with the program's services and not with yours.

- 6bfa7fb: An installation guard also gets the program a job runs, and for a due timer the timer's ref with the job's saved states, so a host can decide from its own record whether that timer may still run.
- 8e4b76d: An installed host can now check input, tool handoffs and child starts through the optional
  `ProcessLedger.recoverOn` guard. A process can wait during recovery without blocking the
  other processes it shares the ledger with.
- 5f87fdf: Supply `runners(env)` to let registered Cloudflare steps start installed children and recover a lost reply.
  Ownership follows the parent's process id. Links and monitor delivery follow the running pids.
  Use `ProcessLedger.hostedPublications` to read a flow's child events in Ledger order.
- 2308730: Use `RegisteredRunnerObject` and `startHosted` from `@kalfa/program/cloudflare` to give each process its own Durable Object. A restart keeps the process id, journal and unread mail. Retry a start with the same request to recover its original answer after the name changes hands.
- dad65f3: Use `supervise` from `@kalfa/program/cloudflare` to give a registered process a bounded restart schedule. An alarm resumes the interrupted delivery under a new pid. Choose whether exhaustion ends the process, holds it for one approved attempt, or retains the room's work for recovery.
- 8707e1f: An installed runner can finish a committed stop or kill for a registered job across a restart. It can check the journal for the outcome of one accepted delivery.
- aae2c8f: Use `ProcessLedger.restartAfter([0, 100, 500])` to give a versioned local root service three automatic restarts. Each number is a wait in milliseconds. Reopening the runner keeps the remaining waits and the deadline for any restart already owed. A successful step or a typed refusal restores the full allowance.
- bd16606: Use `@kalfa/program/mcp` to offer each declared input as an MCP tool. The host checks current permissions for every send and every read of the latest output.
- 781dbe5: An offer in `provides` can say how often the program checks at most: `minimum: { argument: "every" }` names one of the
  program's own duration arguments. `Program.inspect` shows it with the offer. A name that is not a duration argument refuses
  the declaration.
- c9cf51a: A need can list its service's optional members with `optional`, each by its own operation contract. `Program.make` does
  not compile when an optional member of the service is not listed, or has another contract. `Program.inspect` shows them.
- 8667309: A process on a project host that dies of its own code now ends on record, with the error's class as the reason. The same holds when its new state is too large to save. Its supervisor and its watchers are told. A restart policy still restarts it first. When the host is at fault, no end is saved and the step runs again at the next open: storage that fails, a provider that dies, or a saved step that cannot be read. What is held once its restarts ran out is the exception: a room's flow and an installed service. Once it was ready, it saves its end whoever is at fault, since its host or a member can give it another life from there. An installed service that ran before and meets a state too large to save before it is ready again stays as it is saved, and is tried at the next open. A host marks its own work for a program with `ProcessLedger.hostWork`.
- 1390efe: Hosts can register a checked declaration and implementation under a qualified name using
  `Program.bind(entry, { name })`. Program authors can use Effect's `Schema`, `Service` and `gen`
  through `Program`. The `Program.Setup` type describes the callbacks for a declaration.
- 6bfa7fb: A declaration can list what the program serves with `provides`: each offer has an operation, a version, its input,
  answer and events. `Program.inspect` describes the offers. An absent list serves nothing.
- 406c12a: Use `ProcessLedger.recover` on an exclusively owned Ledger to resume registered processes with new pids. A restart preserves each process's id, journal, unread mail, pending tasks and timer deadlines. A deferred tool can read `ProcessLedger.Recipient` to identify the process that requested the work.
- c98fb06: Pass `"history"` as the fourth argument to `ProcessLedger.observation` to read saved events and turns without running the program's output callbacks. The returned `outputs` object is empty in this mode. Existing calls still compute outputs.
- 3bda840: A local start assigns a stable `Process.Id` before init. A restart keeps that id, the journal and owned children. Use `Process.startChildren` for ordered flow steps, `monitor({ name, pid })` to watch one life and `terminateChild({ name, id })` to stop only the observed child.
- c56a925: A program can say in its own words what one of its events means to a person in the room: `Program.say(event, words)`. An event can also be quiet. The event's type, saved data and description stay the same. A host reads the words with `Program.wordsFrom`.
- e517a6f: Processes in running places on one Ledger can monitor and link to each other and send exit signals. Install `InboxLedger.LiveNameAdmission` on the Ledger so a delayed Down or Exit cannot reach a replacement.
- 13da43d: Use `@kalfa/program/stdio` to serve MCP tools over one private connection on Node.
  The host stamps each accepted message with the full sender list and gives it a fresh delivery id.
- 9110edc: Use `terminateChild` with `signal: "kill"` for an immediate end under the same owner and process checks as graceful shutdown. Supply the original `startRequest` with an exact target to confirm its release after recovery. Set `retryOnPending` on a plain `startChild` call to recheck a pending name when the caller retries.
- 0a78489: Keep several versions of a program installed together. A host can select the exact executable
  for recovery and inbox admission, inspect saved registrations with `ProcessLedger.registrationsOn`,
  and read `ProcessLedger.writerBuild` when it stamps a Ledger write.
- 2caf388: Pass a writer rule to Program's view admissions to check writes and require a live name or an owed restart.
  Ledger admissions can now read the committed stream revision. Program uses it to read only new process facts.
- cb3f980: A program can say what it waits for, in its own words. `Program.sayWait` puts them on an output, and the project's job list shows
  each one after "Waiting for" while the process waits. A host reads them with `Program.waitsFrom`. They are no part of the
  program's contract.
- 7fbadf3: The trusted project runner can switch a shared service between messages. The process keeps
  its id, inbox and journal. If it has saved state, the pack build must identify each key's
  schema and the replacement must read and write those values unchanged. A private schema,
  duplicate key or unsupported declaration keeps the current version running.
- a2bfbb7: Program declarations can share `Program.PositiveInt` for safe integers greater than zero and
  `Program.NonBlankString` for text containing a non-whitespace character.

  Use `Program.retryWhile` to wait for an idempotent request to settle without consuming restarts.

### Patch Changes

- 22bb625: Comments and docs cite decisions by their new numbers: each decision is now named by the pull request that added it. No behavior changes.
- e14bd1e: `ProcessLedger.publications` and `ProcessLedger.hostedPublications` now tell a `role: "flow"` process as ended at its
  `released` row, no longer at the row where its own run ended. A flow's own final event and any other process are told
  as before.

  - On the local registry that row comes after everything the flow started has ended. The hosted runner does not end a
    flow's steps yet, so there it can still come before they end.
  - A room's shared flow, one whose name starts with `rooms/`, can come back after its last restart. It is not told as
    ended while it is held, only at its release after a stop. `held` changes nothing for it.
  - If your host holds any other flow after its last restart (`holdOnExhaustion`), pass `held: true` with that source. The
    flow is then told when its restarts run out. Without it, it is told at its release.
  - If you saved a flow's `ended` occurrence, its position and revision no longer match. You hear that `ended` again.
  - A late `released` row of an earlier process with the same name no longer hides the end of the next one.

- 59bb556: Comments only: disable comments that named lint rules which no longer run are gone, and the docs no longer say this repo's lint refuses the memory host outside tests. No behavior changes.
- 76d6633: A checkpoint that does not fit in one Ledger entry is skipped, and the next record tries again. The record itself is
  kept, and the process goes on.
- a2fdb5a: A Cloudflare start now answers `not_started` with a `ProgramUnavailable` defect when the Ledger returns `BadRow` while claiming the name or reading the inbox floor. The runner closes a saved start and retries only unfinished cleanup after a temporary outage.
- a90110a: `Process.terminateChild` ends a child whose version is not installed any more, with the children that wait with it. Before, it answered `NotChild`, so whoever started it could not free its name after an update.
- 0090df8: `ProcessLedger.recover` and `recoverOn` no longer refuse a Ledger that holds the starts of another registry. They take back only the starts of their own place and, with a `root`, only those that lead to a parent. Every other start keeps its rows as they are. `ProcessLedger.foreignStarts` names those starts.
- 55c2e77: The inbox admission now refuses entry ids starting with `timer:` so an inbox message cannot share a timer's delivery id.
- 7ba7fea: A program that wakes on the Ledger reads its journal history once. Later reads fetch only new entries, so a newer open still takes over.
- 3b9643a: `@kalfa/program/cloudflare` loads in plain Node, so a deploy tool such as Alchemy can load a Worker that uses it. A runner
  object still runs only in a Worker: making one where `cloudflare:workers` does not load throws, with the load's failure as
  the error's cause.
- f53ccbc: A message costs the same however long its process has lived. Each step used to read and decode the process's whole journal again. A copy whose journal was taken over just before a step now always ends `taken_over`, where the newer copy finishing that step first could end it with a defect.
- 6bfa7fb: A deferred hand-off that is sent again after a restart runs with the delivery it belongs to, so a service it calls can read `Program.Step` and the sender, as on the first try.
- 6bfa7fb: A due timer that an installation guard held stays set when the clock was set back in the meantime, and fires when its time comes again.
- 86b3fb6: An event that a step publishes when its timer fires names whoever asked for the timer, as a send and a child from that step already do. Before, it named nobody, so whoever waited for it could not tell whose right to use, and refused. Events saved before this fix are read the same way.
- b5a7991: `terminateChild` now queues one shutdown message for a live child that traps exits before closing its input. Cleanup shares the existing shutdown time with earlier work.
- 333884e: Under an installation guard, a step that handles another process's end acts for the person its process was working for when it began to watch. The guard's `input` may answer `{ metadata }`: the step is allowed, and acts for that metadata.

  A guard's `consume` may give the last message of a job it ends its own metadata. When that metadata holds a `signal`, the guard's `input` is asked before the step, and when it refuses, the step does not run and the job still ends.

- a9ec978: A program that says something in the room can move to its next version again. Its words are no part of an event's contract, so a
  version change no longer compares them.
- Updated dependencies [cc70bce]
- Updated dependencies [22bb625]
- Updated dependencies [60c19de]
- Updated dependencies [25b97c9]
- Updated dependencies [59bb556]
- Updated dependencies [2caf388]
  - @kalfa/ledger@0.3.0

## 0.2.0

### Minor Changes

- 7f46f4b: Each step's output entry is kept under one id, `end:<delivery id>`, a `shown` and a `refused` alike (they were `shown:<delivery id>` and `refused:<delivery id>`). So a `refused` whose answer was lost is no longer followed by a `shown` for the same step. A page reads the entry's body, not its id, so a page that does needs no change.

## 0.1.2

### Patch Changes

- 03496d1: Program's admissions read a process's facts a page at a time, as the Ledger's step read now answers. No API changes.
- Updated dependencies [03496d1]
  - @kalfa/ledger@0.2.0
  - @kalfa/transport@0.1.2

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/transport@0.1.1
  - @kalfa/ledger@0.1.1

## 0.1.0

### Minor Changes

- fc52e92: First release: a program with named states, run as a stream of messages on a journal, with Effect. Programs, states
  and tools; each step's delivery id and metadata; the Journal, Process and Supervisor services with their memory layers;
  processes with names, messages sent by name, links, monitors, timers and supervision; takeover, where the newest open
  of a process's journal owns it and an older copy ends `taken_over`; the journal, processes and Supervisor records on
  the Ledger, with each process's inbox read from the Ledger and checked on every append (`/ledger`); the Supervisor's
  records in memory (`/memory`); a page's view of a process with the inbox admission (`/view`); and a runner that hosts
  processes in Cloudflare Durable Objects that sleep between wakes, woken by a start, the Ledger's Waker and one alarm,
  keeping nothing in memory, where a step's `send`, `whereis` and timers run, and each step's output or refusal is
  appended to the process's output stream; supervised programs and the other Process calls do not run there yet
  (`/cloudflare`).

  A process log written by a build of this package from before this release, stopped in the middle of a step that used
  tools, keeps each of that step's saved answers once more when it runs again, under the engine's new answer id; no tool
  runs again.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [0a21a82]
- Updated dependencies [6b9d119]
- Updated dependencies [ee63b05]
- Updated dependencies [0a7b354]
- Updated dependencies [3c253bd]
- Updated dependencies [f900094]
- Updated dependencies [11a404b]
  - @kalfa/ledger@0.1.0
  - @kalfa/transport@0.1.0
