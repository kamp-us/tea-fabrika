---
summary: Where each of the eleven missing kernel pieces lands in `kalfa/program`, with what is there today, the tests, the open issue and a size in files and lines for each, and the outside review's code citations checked.
---

# Where each missing kernel piece lands in kalfa/program, and how large it is

This answers the ticket "Where does each missing kernel piece land in kalfa/program, and how large is it?"
(https://github.com/kamp-us/tea-fabrika/issues/3600). The pieces are the ten under "The kernel's gaps found by the
prototype" in the folder tree answer (https://github.com/kamp-us/tea-fabrika/issues/3571#issuecomment-7691006706), plus
the save-together rule of decision 0130.

**How it was read.** The repo at main `abe562913` (2026-12-14). Two helper agents read the code, five and six pieces
each. A checker then opened the lines behind each piece's "Today" facts, every cited issue, and the claims listed under
"Who checked what". Nothing was run: no test, no type check, no build.

**Paths.** `src/` means `kalfa/program/src/`, `docs/` means `kalfa/program/docs/`, and a bare `GLOSSARY.md` is
`kalfa/program/GLOSSARY.md`. Every other path starts at the repo root. A bare file name is short for a file named in
full nearby: `registry.ts`, `machine.ts`, `step.ts`, `process.ts` and the like are under `src/internal/`, and
`runner.ts`, `hosted.ts` and `outputs.ts` are under `src/cloudflare/internal/`. The prototype is the folder
`kalfa/program/prototype/flow-run/` on the branch `umut/prototype-program-entity` (commit `36f6ef706`). It is throwaway
code.

## The answer

| # | Piece | Where it lands | Open issue | Files | Lines |
| --- | --- | --- | --- | --- | --- |
| 1 | Events saved in order, with a bookmark and an id that never resets | A new `src/internal/events.ts`, `step.ts`, `machine.ts`, `process.ts`, the runner | none | 10 to 14 | 650 to 1,300 |
| 2 | A flow hears its steps' events | `src/Process.ts` (`ChildSpec`), `registry.ts`, a new `src/internal/hear.ts`, `ledgerInbox.ts` | none | 12 to 20 | 950 to 2,100 |
| 3 | A sender on every message, inside `kalfa/program` only | `step.ts`, `process.ts`, `timers.ts`, `machine.ts`, `registry.ts`, `src/InboxLedger.ts` | 3509 is the question, 2119 and 3428 are next to it; none asks for the carrying inside Program | 8 to 14 | 400 to 1,000 |
| 4 | A down message that says whether a restart follows | `schemas.ts`, `registry.ts`, `monitors.ts` | none | 8 to 11 | 110 to 275 |
| 5 | A step that ends its own process normally | `step.ts`, `machine.ts`, `process.ts`, the runner, one new public call | 3293 | 12 to 16 | 230 to 520 |
| 6 | Saved state kept under the same name after a kill and a fresh start | `registry.ts` (`journalKey`, `launch`), the runner's `startOne`, seven laws, eight doc pages | none | 16 to 22 | 130 to 440 |
| 7 | A flow's steps end when the flow is ended from outside | `registry.ts` (`settle`) | none | 8 to 10 | 130 to 340 |
| 8 | The loader | `fabrika/packages/libfabrika/src/cloudflare/index.ts`, and a new home in `src/cloudflare/` | none | 8 to 12 if only the glue is shared, 55 to 65 if all of it moves | 250 to 600, or 1,100 to 1,750 |
| 9 | A process addressed by its id, never used again, all the way down | Every stream key, `facts.ts`, `ledgerInbox.ts`, `registry.ts`, the runner, the view side | none | 37 to 58 | 1,800 to 3,900 |
| 10 | A supervised program on the hosted runner | `src/cloudflare/RunnerObject.ts`, `hosted.ts`, `runner.ts` | 3343 | 15 to 20 | 780 to 1,670 |
| 11 | A step's states, events and sends saved together, then sent from the saved list (0130) | `step.ts`, `machine.ts`, `process.ts`, `src/Process.ts`, `ledgerInbox.ts`, the runner | none | 16 to 22 | 800 to 1,600 |

"Lines" is lines added plus lines deleted, with source, tests and docs together. Issue numbers are
`https://github.com/kamp-us/tea-fabrika/issues/<number>`, and each piece below gives the full link.

**The sum.** 6,200 to 13,700 lines if only the loader's glue is shared, and 7,100 to 14,900 if the whole loader moves.
Add 250 to 600 lines if the `events` declaration of decision 0131 is built with piece 1. For scale, `kalfa/program/src`
today is 51 source files with 7,885 lines and 95 test files with 29,804 lines. The file counts are not summed: the
pieces share files (`step.ts`, `machine.ts`, `process.ts`, `registry.ts`, `runner.ts`), so a sum would count them
several times.

**Not in the sum.** The hosted runner's part of pieces 2, 4 and 7, which waits on issues 3344 and 3345. Identity's and
Permissions' own work for piece 3. Agent hours: no measured hours exist for the pull requests the sizes lean on.

**Every size is a guess by analogy** with a past pull request that built the nearest part. No piece is designed to the
file level, so a different design moves a range a lot.

What changes a plan:

1. **Eight of the eleven pieces have no open issue.** Only pieces 3, 5 and 10 have one, and for piece 3 no issue asks
   for the part inside `kalfa/program`.
2. **Decision 0121's one new part is not in code.** A parent cannot ask to hear a child. `emit` does not exist, and no
   `flow` program exists. The glossary describes `emit` as if it does (`GLOSSARY.md:44-47`).
3. **"Saved together" can only mean one Ledger entry.** The Ledger a program reaches has no transaction
   (`kalfa/ledger/src/Ledger.ts:95-128`).
4. **Piece 9 is partly built.** Each start of a name already gets a random id, kept across restarts and never used
   again. It is written into every `started` fact, and no code reads it from there.
5. **Pieces 6, 7 and 9 cannot be built apart.** They pull against each other, and against decision 0137. See the next
   section.
6. **A link cannot give piece 7.** It would also end the steps when a supervised flow restarts, which law R6 forbids.
7. **The hosted runner has no children, links or monitors.** Piece 10 alone does not let a hosted root program
   supervise children. That also needs issues 3344 and 3345. Its hardest part is the restart policy's count: Effect
   gives no way to save a `Schedule`'s state.
8. **The outside review's "accepted becomes no process" holds, by reading the code, and no law covers it.** The cause
   is one line order in `sendOn` (trace in piece 11).

## Pieces that need one design

- **Pieces 6, 7 and 9, with decision 0137.** Piece 6 says saved state follows the name across a kill and a fresh
  start. Piece 9 and 0137 say a name is a label and the id is the address, and today's id is made new at every start
  (`src/internal/registry.ts:222-223`). So under 0137 a start by hand after a kill is a new id, and its state would be
  new. What keeps the state, the name or the id, is not settled. Piece 7 adds a second clash. An init runs only when a
  journal is born (`src/internal/machine.ts:157`). With piece 7 a flow's steps end with it. With piece 6 its journal
  is kept, so a flow started again has its old state and does not run its init again. In the prototype a flow starts
  its steps when it gets a first message (`flow.ts:208-213`), and that message would then meet old saved state.
- **Pieces 11, 1 and 2.** Events and sends both ride in the record piece 11 saves, and a flow can only hear what is
  saved. Piece 11 comes first.
- **Pieces 5 and 7.** A flow that traps `shutdown` reads it as a message, ends its own steps, and then has to end
  itself. Today it cannot (piece 5).
- **Pieces 3 and 11** share `step.ts`, `machine.ts` and `timers.ts`. Doing one right after the other saves a second
  pass over those files.
- **Pieces 2, 4, 7 and 10 on the hosted runner.** The runner's `Process` has `send` and `whereis` only
  (`src/cloudflare/internal/process.ts:36-46`). A hosted flow cannot start steps, hear them, watch them or end them
  until https://github.com/kamp-us/tea-fabrika/issues/3343, https://github.com/kamp-us/tea-fabrika/issues/3344 and
  https://github.com/kamp-us/tea-fabrika/issues/3345 are built.

## Facts several pieces lean on

- **There is no transaction over the remote Ledger.** `RemoteLedger` has append, read, wait, follow and streams, and
  its own comment says "no transaction" (`kalfa/ledger/src/Ledger.ts:95-128`). Only the local `Ledger` has
  `transaction` (`:135-146`). Program's source imports only `RemoteLedger` (`src/internal/ledger.ts:23`), and no
  file under `src/` outside the tests calls `.transaction(`. Today's journal adapter refuses two records in one call
  (`src/internal/ledger.ts:153-157`).
- **A step's end is already one record.** The step's answer is the machine message `step_ok` holding `Ended`, which
  has `writes` and `timers` only (`src/internal/machine.ts:102`, `:260-264`). The adapter reads just the record's tag
  and key (`src/internal/ledger.ts:53-61`), so a new optional key inside `Ended` needs no change to the adapter. An old
  log still reads, the way `timers` was added as an optional key (`machine.ts:47-52`).
- **One entry has a size limit.** The default is 2,000,000 bytes (`kalfa/ledger/src/Settings.ts:23-27`), checked at
  `kalfa/ledger/src/internal/checks.ts:325-326`. A step with very many events and sends could hit it.
- **The engine already keeps commands owed.** `@demlik/tea` 0.40.1 (pinned at `pnpm-workspace.yaml:44`) commits a new
  state together with its commands as one `applied` record and has a call that confirms each one (its type file
  `dist/runtime-types--iomgGP0.d.ts:781-825`, read in the installed package). Its own doc says a logged store "keeps
  committed State and the deliveries still owed" (`durability-model.md:92-97` under that package's `docs/explanation/`).
- **Program's layer imports nothing.** `layer-rules.json:681-685` gives `kalfa-program` layer 0 and no imports.
  Identity and Permissions are layer 2 (`layer-rules.json:598-601`). So the core cannot import the `Sender` schema. A
  sender has to travel there as plain JSON in metadata.
- **Nothing else in the repo depends on the package.** Only `kalfa/program/package.json` and
  `kalfa/effect-peers/4.2.0/package.json` name `@kalfa/program`. No file under `fabrika/` imports it. The blast radius
  stays inside `kalfa/program`.

## The size comparisons

Measured by the checker from `git show --numstat`, counting only files under `kalfa/program`. A file with "test" in
its name counts as a test, a `.md` as docs. Lines are added plus deleted. Both helpers' numbers match these.

| Pull request | What it did | Files | Source | Tests | Docs |
| --- | --- | --- | --- | --- | --- |
| 3253 (`7719bf998`) | `Program.supervise` and the Supervisor | 13 | 384 | 1,520 | 55 |
| 3272 (`6b1dfd696`) | A step's tool keeps its answer on the journal | 20 | 1,207 | 1,009 | 68 |
| 3274 (`50fdd2e1e`) | Child processes, each life with its own pid | 31 | 1,255 | 3,480 | 124 |
| 3290 (`23a17b7be`) | `Process.send` by name | 17 | 235 | 1,135 | 45 |
| 3299 (`660c2909a`) | Exit reasons, monitor and down message | 22 | 408 | 1,569 | 56 |
| 3300 (`e8eb9d5fa`) | Process facts and the registry on the Ledger | 25 | 548 | 1,743 | 71 |
| 3301 (`f55e9d1dc`) | Timers and the Timeout message | 18 | 1,092 | 1,162 | 61 |
| 3330 (`f06dbb769`) | Takeover by the newest open | 53 | 1,404 | 1,297 | 281 |
| 3335 (`6906087a6`) | Inbox on the Ledger, Program's metadata slot | 33 | 929 | 1,852 | 215 |
| 3347 (`1511e7923`) | The Cloudflare runner | 46 | 1,874 | 3,685 | 324 |
| 3356 (`12b36949b`) | The runner appends outputs and refusals | 24 | 231 | 1,097 | 77 |

Tests are larger than source in nine of the eleven. Each pull request is a property-law suite plus the code. Each one
also changed files outside `kalfa/program` that are not counted here: the whole commit of 3272 is 24 files and 3,001
lines, and of 3347 it is 51 files and 6,506 lines.

## The eleven pieces

### 1. Events saved in order, with a bookmark and an event id that never resets

- **Today**
  - No events exist in code. `src/Program.ts` exports `make`, `inputs`, `outputs`, `init` and `supervise` (`:175`,
    `:199`, `:236`, `:253`, `:324`). The word `emit` appears only in comments. The glossary describes `emit` and kept
    events as if they exist (`GLOSSARY.md:44-47`). Decision 0131 says how a flow hears events "is not built"
    (`.kalfa/decisions/0131-a-program-emits-events-and-a-flow-hears-each-one-in-order.md:37`) and that the `events`
    declaration "has never run" (`:33-35`).
  - The nearest working bookmark is the inbox cursor. The reader hands out the next entry past a cursor
    (`src/internal/ledgerInbox.ts:191-288`) with its Ledger revision (`:175-181`). The revision is saved in the same
    record as the message (`src/internal/machine.ts:63-74`). The Model keeps the highest one and never moves back
    (`machine.ts:47-52`, `:57`, `:160-161`). On the runner a row also holds a `cursor` hint
    (`src/cloudflare/internal/hosted.ts:32-40`).
  - The nearest "write from a list under a stable id" is the output stream. The runner appends one entry per step end,
    under `end:<delivery id>` (`src/cloudflare/internal/outputs.ts:61-96`, id at `:70`), and catches up after a cut
    (`:97-122`). It is one entry per step and carries the value, not events.
  - The Ledger already gives order and a number that never resets. A new entry's revision is `head + 1`
    (`kalfa/ledger/src/internal/checks.ts:371`). `RemoteLedger` has no delete (`kalfa/ledger/src/Ledger.ts:100-128`).
    `follow(stream, after)` resumes "from the revision of the last entry it got, and misses nothing" (`:119-124`).
  - What resets today is any count kept in a state. The prototype counted events in a state (`declare.ts:98` and
    `:146-148` in the prototype folder), and a name started again starts with nothing (law R16,
    `src/Process.test.ts:763`).
  - Where events could live: the journal stream is per start (`src/internal/ledger.ts:33`, key made at
    `src/internal/registry.ts:222-223`), but the engine owns its entries. The other four stream kinds are keyed by name
    (`docs/reference/streams.md:9-12`).
- **Changes**
  - New `src/internal/events.ts`: appends a step's events to a stream per process under ids like
    `event:<delivery id>:<n>`, and reads past a bookmark. Modeled on `cloudflare/internal/outputs.ts`.
  - Changed `src/internal/step.ts`: `StepBuffer` (`:58-137`) gets an event list, `Ended` (`:258-261`) an optional
    `events`, `runStep` (`:280-313`) returns them. A new `emit` call beside `state.set`.
  - Changed `src/internal/machine.ts`: `Ended` (`:102`) and `folded` (`:140-144`).
  - Changed `src/internal/process.ts`: after a confirmed step, hand the events on (`:257-312`; outputs run at
    `:400-405`).
  - Changed `src/cloudflare/internal/runner.ts` `lifeOnce` (`:197-243`): write events beside outputs.
  - Changed `src/internal/streams.ts` and `src/internal/ledgerFacts.ts:19-23`: a new prefix and a key function.
  - Changed `src/internal/parts.ts:6-17` and `src/Program.ts`: a place for event schemas. The declaration 0131 agreed
    in direction (`events` beside `args` and `inputs`) "rewrites a shipped API" (`0131:33-35`). Nine files name
    Program's type parameters: `src/Program.ts`, `src/Process.ts`, `src/ViewDefine.ts`,
    `src/cloudflare/RunnerObject.ts`, `src/Program.types.test.ts`, `src/Init.types.test.ts`,
    `src/Labelled.types.test.ts`, `src/internal/Labelled.test-support.ts` and `src/ProgramTest.test-support.ts`.
  - The `@kalfa/program/ledger` entry (`src/ledger.ts`, not opened) would export the reader.
  - Needs piece 11 (events must be saved with the step) and piece 9 (a stream keyed by name would mix the events of
    two starts of one name).
- **Tests** (none cover events)
  - `src/cloudflare/Runner.outputs.test.ts:309` O1, one entry per step in step order; `:447` O3, the id holds after a
    cut.
  - `src/InboxLedger.test.ts:62` I1 and I2, in order and once; `:195` I9, a restart reads what is unread.
  - `src/cloudflare/Runner.test.ts:473` R13, a backlog goes in order.
  - `src/JournalLedger.test.ts:261` L6, a save is one entry appended with the revision just read.
  - `kalfa/ledger/src/laws/follows.test-support.ts:1`, the follow laws U1 to U6.
- **Open issue**: none. A search of the titles and bodies of all 384 open issues for "event id", "bookmark", "emit",
  "saved in order", "never resets", "cursor", "replay" and "catch up" found only the map
  (https://github.com/kamp-us/tea-fabrika/issues/3464), which says the kernel pieces have no tickets. Nearby and not
  asking for it: https://github.com/kamp-us/tea-fabrika/issues/3346 (read a journal from its last checkpoint) and
  https://github.com/kamp-us/tea-fabrika/issues/3411 (a boot reads the whole stream once per engine read).
- **Size**: 10 to 14 files (source 6 to 8, tests 3 to 4, docs 1 to 2) and 650 to 1,300 lines (source 250 to 500,
  tests 350 to 700, docs 40 to 100). It rests on the runner's output writer (pull request 3356: 24 files, 231 source
  lines, 1,097 test lines), which is the same shape: append per step under a stable id, catch up after a cut. Add 9 to
  14 files and 250 to 600 lines if the `events` declaration rewrite is built here.

### 2. A way for a flow to hear its steps' events

- **Today.** How much of decision 0121 is code:

  | 0121 says | In code? | Where |
  | --- | --- | --- |
  | A flow starts its steps as children | Yes | `src/Process.ts:218-228` (`Process.startChild`), `src/internal/registry.ts:580-614` |
  | A child knows its parent | Yes | `registry.ts:99-100`; `parent` in the `started` fact, `src/internal/facts.ts:12-13` |
  | Children have outputs | Yes | `src/Program.ts:236-244`; `src/internal/process.ts:400-405`; the runner writes them (`outputs.ts:61-96`) |
  | A parent may ask, when it starts a child, to hear its outputs | No | `ChildSpec` is `name`, `program`, `args`, `shutdown` (`src/Process.ts:74-78`) |
  | Each new value comes as one message from the child | No | On the memory place a child's output stream is drained and dropped: `Stream.runDrain(run)` (`registry.ts:571`). On the runner it goes to `outputs/<name>` for pages, and no parent reads it |
  | The newest replaces one not yet taken | No | Nothing like it. The mailbox is made with no capacity (`registry.ts:356`). The feed holds one input event (`src/internal/feed.ts:27`), which is not newest-wins |
  | Pass a value on with a normal send | Yes, by name | `src/Process.ts:255-263` |
  | A `flow` program | No | `kalfa/fabsh` holds only `GLOSSARY.md`. No file under `kalfa` or `fabrikalfa` has `flow` in its name, and a search for `make("flow"` finds nothing |

  Rows 1, 2, 3 and 7 exist. The one new part of 0121, rows 4 to 6, does not.
  - 0121's rule is newest wins (`.kalfa/decisions/0121-flow-replaces-the-runtime-pipe.md:5-6`). 0131 says each event
    is kept and heard in order. They are two different things. Outputs stay as 0121 has them. Only the 0131 kind is
    what a flow needs.
  - The one thing a parent hears from a child today is its end: a `Down` message (`src/internal/schemas.ts:131-134`),
    with a law that it comes after every message the pid sent (M2, `src/Monitor.test.ts:162`).
  - The prototype stood in for this. A step was given its listener's name as a hidden arg, and `emit` did
    `Process.send` of a message to it (prototype `declare.ts:143-154`, its README under "Hearing events"). That send
    runs inside the step, before the step ends, which is piece 11's gap.
- **Changes**
  - Changed `src/Process.ts:74-78` (`ChildSpec`, an option to hear) and `:218-228`.
  - New `Heard` message schema in `src/internal/schemas.ts`, like `Down`. A program lists it among its inputs, as it
    lists `Process.Down` (`registry.ts:110-111`).
  - Changed `src/internal/registry.ts`: on the memory place, when a child's step ends, put its events into the
    parent's mailbox (today the child's output is dropped at `:571`). Remember who hears whom (`Entry`, `:97-120`).
  - New `src/internal/hear.ts`: on the Ledger, a reader that follows each child's event stream past a bookmark per
    child and hands each event in as a delivery whose id is the child's id plus the event number, so a restart handles
    it once.
  - Changed `src/internal/ledgerInbox.ts` `readerOn` (`:191-288`): merge those events with the inbox. Merging two
    streams needs an order rule. The outside review's finding 19 says none exists.
  - Changed `src/internal/machine.ts` Model (`:47-52`): one bookmark per heard child, as `inbox` is kept.
  - Changed `src/ProcessLedger.ts:131-157` to wire the reader.
  - Hosted runner: `processOn` refuses `startChild` today (`src/cloudflare/internal/process.ts:39`), so a hosted flow
    cannot start steps or hear them until https://github.com/kamp-us/tea-fabrika/issues/3345 and
    https://github.com/kamp-us/tea-fabrika/issues/3343 land. The runner part of this piece is left out of the size.
  - Needs pieces 1, 9 and 11.
- **Tests** (nearest, none cover hearing a child's events)
  - `src/Monitor.test.ts:162` M2, a down message comes after every message the pid sent the watcher; `:236` M1; `:505`
    M7, a monitor lives by the watcher's name.
  - `src/Facts.test.ts:284` F6, the `parent` of a `started` fact.
  - `src/Process.test.ts:162` R4 and `:257` R5, restarts and a step run again.
  - `src/cloudflare/Runner.outputs.test.ts:309` O1, outputs in order.
- **Open issue**: none. A search of titles and bodies for "hear", "listen", "subscribe", "0121", "0131", "parent
  hears" and "child's outputs" found only the map (https://github.com/kamp-us/tea-fabrika/issues/3464). Blocking, not
  asking: https://github.com/kamp-us/tea-fabrika/issues/3343, https://github.com/kamp-us/tea-fabrika/issues/3344 and
  https://github.com/kamp-us/tea-fabrika/issues/3345.
- **Size**: 12 to 20 files (source 7 to 11, tests 4 to 7, docs 1 to 2) and 950 to 2,100 lines (source 300 to 650,
  tests 600 to 1,300, docs 50 to 120). It rests on the monitor pull request (3299: 22 files, 408 source lines, 1,569
  test lines), which also added a one-way message between processes with an ordering law. The memory path and the
  Ledger path each need laws. The hosted runner part is not in the range.

### 3. A sender on every message

- **Today**
  - The `Sender` schema exists: window, hands, command and agent, each with the human it acts for
    (`kalfa/identity/src/Sender.ts:18-23`). Its header says it is a Schema so it can be written into a Ledger entry
    (`:6-8`). A `Proof` cannot travel: it "is never decoded, sent or kept" (`kalfa/permissions/src/Proof.ts:9`).
  - Nothing stamps that sender on a program message. `LedgerMiddleware` is used by the Ledger itself, by Program's
    stamp, by Telemetry and by fabrikalfa's build stamp (`fabrikalfa/app/src/LedgerWriter.ts:14`). Identity has none.
  - Program's own stamp writes a different thing: the reply link, the sending process name and the step's delivery
    id, plus the time (`src/InboxLedger.ts:97-136`). It is on only if the app installs it, and it never leaves the
    Ledger path. Law I15 checks it (`src/InboxLedger.test.ts:441`).
  - A step can read the metadata of the input it handles (`src/Step.ts:39-47`; `src/internal/process.ts:268`). The
    program reads none of it (`GLOSSARY.md:84-86`), and Program may not import Identity (layer 0, above).
  - The chain breaks in four places:
    1. The in-memory send hands the message over with empty metadata: `wrapped(message, {})`
       (`src/internal/registry.ts:807`).
    2. A timer's step starts with empty metadata: `metadata: {}` (`src/internal/machine.ts:196`). The `Timer` keeps
       only a span link (`src/internal/timers.ts:26`).
    3. A child does not inherit the step that started it: `withoutStep` drops the step, tool, self and span keys
       (`src/internal/step.ts:236-237`), used at `registry.ts:575`.
    4. A step that sends does not pass the input's sender on. The stamp reads only the step's own process name and
       delivery id (`src/InboxLedger.ts:120-136`).
  - The prototype's stand-in was a `by` field inside the message body (prototype `declare.ts:89`). Its README says
    anything that sends that message can claim to be anyone.
  - Decision 0133 says the same: "That the sender travels across a hand-off to a task is not verified in code, and the
    whole rule leans on it"
    (`.kalfa/decisions/0133-whatever-a-process-does-for-an-input-it-does-as-that-inputs-sender.md:28-29`).
- **Changes** (inside `kalfa/program` only)
  - Changed `src/internal/step.ts` `stepContext` (`:218-229`) and `withoutStep` (`:236-237`): provide the input's
    sender slot as a context key, and let a child start carry it on purpose.
  - Changed `src/internal/process.ts`: read the slot from the delivery's metadata (`:268`).
  - Changed `src/internal/timers.ts:26` and `src/internal/machine.ts:196`: a timer keeps the sender of the step that
    set it, and its step starts with it.
  - Changed `src/internal/registry.ts:807` and `:580-614`: the memory send and the child start carry it.
  - Changed `src/InboxLedger.ts:97-136` (or a new slot): the stamp copies it onto every entry a step writes.
  - Changed `src/internal/ledgerInbox.ts:82-161` only if the slot is passed through `CallOptions`.
  - Changed `src/Step.ts`: a public way to read it, if steps are to read it.
  - Outside `kalfa/program`, not sized here: Identity's stamp and its reader (issue 2119), Permissions' rule for who
    may send which input (issue 3428), and the check at arrival (`src/ViewAdmission.ts`, which would need a new import
    rule).
- **Tests**
  - `src/InboxLedger.test.ts:441` I15 (the stamp) and `:62` I1 and I2 (metadata whole).
  - `src/Step.test.ts:97` D1 (a plain message has no metadata) and `:139` D2 (a delivery's metadata is carried
    untouched).
  - `src/Process.test.ts:828` R18 (a child's init is not its parent's step), which covers `withoutStep`.
  - `kalfa/identity/src/Sender.test.ts`.
  - No test mentions metadata for a timer or for a memory send. A search of every test file for "metadata" finds none
    in `Timer.test.ts` or `Process.test.ts`.
- **Open issue**: yes, in pieces.
  - https://github.com/kamp-us/tea-fabrika/issues/3509, "How does every message carry its sender's identity?" (the
    question, open).
  - https://github.com/kamp-us/tea-fabrika/issues/2119, "Identity: the stamp writes the sender on every entry, stamped
    or direct".
  - https://github.com/kamp-us/tea-fabrika/issues/3428, "Permissions: who may send which input to a process".
  - Nearby: https://github.com/kamp-us/tea-fabrika/issues/2120 (the admission refuses writes from keys that left),
    https://github.com/kamp-us/tea-fabrika/issues/2149 (MCP tools, sender stamped by the opening side),
    https://github.com/kamp-us/tea-fabrika/issues/2216 (an agent's opened input, stamped as the agent).
  - None asks for the carrying inside Program across a timer, a child or a memory send.
- **Size**: 8 to 14 files (source 5 to 8, tests 3 to 5, docs 1) and 400 to 1,000 lines (source 150 to 350, tests 220
  to 550, docs 30 to 100). It rests on `Process.send` (pull request 3290: 17 files, 235 source lines, 1,135 test
  lines) and the metadata slot (3335), since this adds one more slot to carry through the same hand-offs. It leaves
  out Identity's and Permissions' own work.

### 4. A down message that says whether a restart follows

- **Today**
  - The down message is `Process.Down`: `{ ref, process, pid, reason }`, or the same with `reason: noproc` and no pid
    (`src/internal/schemas.ts:131-134`). It has no field about a restart.
  - It fires inside `exited` (`src/internal/registry.ts:319-345`, the monitors on line 344). The `down` hook calls
    `exited` when a supervised life dies (`registry.ts:463-472`), before the restart policy is asked
    (`src/internal/supervise.ts:99-101`).
  - The policy answers right after, with no wait (`supervise.ts:128-160`). Its answer reaches the registry as the
    `decided` hook (`registry.ts:474-494`). So the answer exists, but the monitor has already fired.
  - The answer is kept as facts, `exited { down }` then `owed` or `ended` (`src/internal/facts.ts:25-41`), and as a
    `Restart` or `Stop` record (`src/Supervisor.ts:26-59`). A step can read none of these. That is the prototype's
    stand-in: look for a live pid under the name, and read the memory Supervisor's `stop` record (its README under
    "Restarted, or gone for good").
  - A monitor on a name that is owed a restart answers `noproc` at once (law M3, `src/Monitor.test.ts:279`), so a
    watcher cannot watch through the wait.
- **Changes**
  - `src/internal/schemas.ts` `Down` (`:131-134`): a change to an old part. A field on the pid variant, for example
    `restart: boolean`.
  - `src/internal/registry.ts`: changes to old parts. Split `exited` (`:319-345`) into links now and monitors later.
    In the `decided` hook (`:474-494`) fire the monitors with the answer. Keep the instant fire for an end with no
    supervision and for a life that dies before it is ready. Also `SAMPLES` (`:229-239`), since a program can read
    down messages only when its inputs take every sample (`readsDown`, `:242-243`).
  - `src/internal/monitors.ts` `fire` (`:54-66`): a change to an old part. It takes the answer.
  - No new part. Docs: `docs/reference/Process.md:174` (Monitors), `GLOSSARY.md:204` (Down message) and `:256`
    (Awaiting restart), `docs/how-to/link-and-monitor.md`.
  - Nothing to do on the hosted runner until it has monitors (`src/cloudflare/internal/process.ts:44`).
- **Tests**
  - `src/Monitor.test.ts`: X2 at `:144` (each end gives its reason in the down message), X3 at `:182` (a supervised
    pid's defect is written at the death; a kill in the wait gives no second down message), M1 at `:236` (a ref is
    bound to the pid), M2 at `:162`, M3 at `:279`, M9 at `:431`.
  - `src/Monitor.types.test.ts:60` (the type of `reason`), `src/Links.test.ts:378` (K6, a restart drops the links, and
    they fire before the wait), `src/Process.test.ts:428` (R9, a kill during a restart wait ends the name).
- **Open issue**: none asks for it. A search of titles and bodies for "restart follows", "whether a restart", "will
  restart", "restart owed" and "down message" found only look-alikes:
  https://github.com/kamp-us/tea-fabrika/issues/3012 and https://github.com/kamp-us/tea-fabrika/issues/3118 are about
  libfabrika's runtime, not kalfa. Nearby and not the same ask: https://github.com/kamp-us/tea-fabrika/issues/3304
  (gaps left after monitors), https://github.com/kamp-us/tea-fabrika/issues/3294 (a restarted process cannot link
  again) and https://github.com/kamp-us/tea-fabrika/issues/2145 (monitors across places).
- **Size**: 8 to 11 files and 110 to 275 lines (source 3 files and 30 to 60 lines, tests 3 to 5 files and 70 to 190
  lines, docs 2 to 3 files and 10 to 25 lines). The monitors pull request (3299) built the whole feature in 10 source
  files and 408 lines, and this changes one message and moves one call.
- **Awkward case**: the answer is "a restart is owed", not "a restart will happen". A kill in the wait ends the name,
  and law X3 pins that no second down message follows. A watcher that was told "restart follows" then waits for a life
  that never comes, and it cannot monitor again during the wait (M3 answers `noproc`). So the field has to say what is
  known, and the end of the name in the wait needs its own signal.

### 5. A step that ends its own process normally

- **Today**
  - No registered process can end with `normal`. The reason is made in one place, for a run that ended well and
    nobody asked (`src/internal/exit.ts:17-20`). The only thing that ends a child's input is `terminateChild`
    (`src/internal/registry.ts:653-654`), which sets `asked`, so the reason is `shutdown`. It is the same finding as
    https://github.com/kamp-us/tea-fabrika/issues/3293.
  - A step has no call to end its process. A defect ends it, and a step that interrupts itself is a defect
    (`src/internal/process.ts:96-102`, `src/internal/step.ts:315-319`). A typed error keeps it going.
  - A step cannot name its own pid. The `Step` service holds a delivery id and metadata only (`src/Step.ts:39-47`).
    `Self` is internal (`src/internal/self.ts:5-14`) and only `callerOf` reads it (`src/Process.ts:327-331`).
    `Process.exit` takes a pid (`src/Process.ts:146-151`). A signal ends a process as `shutdown` or `killed`, never
    `normal`, and a process that traps exits reads `shutdown` as a message and carries on
    (`src/internal/signal.ts:22-34`).
  - On the hosted runner a life ends only by a fault: `ended` knows `cut`, `taken_over`, `unavailable` and `defect`
    (`src/cloudflare/internal/runner.ts:253-286`).
  - The nearest part is timers. A step's effect on its own process travels in the step's saved result,
    `Ended = { writes, timers? }` (`src/internal/machine.ts:102`), is folded into the Model (`machine.ts:140`), and is
    collected in a `StepBuffer` (`src/internal/step.ts:58`).
- **Changes**
  - `src/internal/step.ts` `StepBuffer` (`:58`): an old part, one flag.
  - `src/internal/machine.ts`: `Ended` (`:102`) and `Model` (`:47`) get an optional key, and `folded` (`:140`) sets it.
    The flag is saved with the step, so a cut between the save and the end is safe, as timers are.
  - `src/internal/process.ts`: `Life` (`:160-173`) shows the flag, `runLife` (`:529-575`) ends the stream after the
    step that set it, and `bootLife` (`:188`) ends at boot when the saved Model says so. Old parts.
  - A public call: new. It could sit in `src/Process.ts` or `src/Step.ts`. Its name and place are a design call.
  - `src/cloudflare/internal/runner.ts`: `lifeOnce` (`:197-243`) stops after that step, and a success path writes
    `exited { normal }` and drops the row. Old parts. Today `ended` (`:253-286`) handles faults only.
  - `src/internal/registry.ts` needs no change: `settle` (`:507-561`) already turns a good end nobody asked for into
    `normal`, and `src/internal/supervise.ts:95` already leaves an end with no defect alone, so a supervised process
    is not restarted.
  - Docs: `docs/reference/Process.md:131` (the `normal` row), `GLOSSARY.md:187` (Exit reason).
- **Tests**
  - `src/Exit.test.ts:78` (X1, the table of reasons: `shutdown` when a terminate asked and `normal` when not).
  - `src/Links.test.ts:90` (K1, a partner's `normal` changes nothing) and `:163` (K2). Today these test the pure rule
    only, which is what issue 3293 says.
  - `src/Monitor.test.ts:144` (X2), `src/Stop.test.ts:28` (G1, the gentle stop when a raw run's input ends),
    `src/cloudflare/Runner.test.ts:165` (R1).
  - `src/Timer.test.ts:367` (T7) and `:383` (T9) are the nearest laws for a flag a step saves on a journal.
- **Open issue**: https://github.com/kamp-us/tea-fabrika/issues/3293, "Program: no process can end with reason
  normal". It asks how a process ends well on its own, for example a step that answers "stop".
- **Size**: 12 to 16 files and 230 to 520 lines (source 5 to 6 files and 70 to 150 lines, tests 4 to 6 files and 150
  to 340 lines, docs 3 to 4 files and 10 to 30 lines). Timers are the nearest side channel from a step to its process
  and cost 11 source files and 1,092 lines (pull request 3301), and this is one bit with no clock, no schedule and no
  message.
- **Awkward case**: two ends race. A `shutdown` signal and a step's own stop can arrive in one step. The first reason
  wins for signals (law K17, `src/Links.test.ts:891`), and the same rule has to say which wins here.

### 6. Saved state kept under the same name after a kill and a fresh start

- **Today**
  - Every fresh start of a name gets a new journal key: the name, `#` and a random id
    (`src/internal/registry.ts:222-223`), made in `launch` (`:373`) and handed down as `hooks.journal` (`:422`). It is
    opened by `runProcess` (`src/internal/process.ts:144`) or `runSupervised` (`src/internal/supervise.ts:74`). On the
    hosted runner it is the process name, `#` and a new id (`src/cloudflare/internal/runner.ts:518` and `:525`).
  - A supervised restart keeps the key (`src/Journal.ts:48-51`, `docs/reference/Supervisor.md:63`). That is the only
    way state carries across lives today. After a kill the name is `ended`, and the next start is fresh
    (`registry.ts:594-605`).
  - It is on purpose: `docs/reference/Process.md:76` says a name started again "begins with nothing", and law R16
    pins it.
  - An init runs only when the journal is born (`src/internal/machine.ts:157`), so a kept journal would not run it
    again.
  - The journal holds a key and an open id, and no program name or args (`src/internal/journal.ts:20-46`). The start
    check at `registry.ts:594-598` answers `already_started` for a live name without comparing the program or the args
    it was asked for. Decision 0135 wants a different program under a held name refused
    (`.kalfa/decisions/0135-a-plain-root-program-owns-every-process-that-no-flow-owns.md:19`).
  - A new start skips mail placed before its first `started` fact (`src/internal/ledgerInbox.ts:207-226`, and
    `floorOf` at `runner.ts:336-343`). That still works with a kept journal, since `runner.ts:223` takes the larger of
    the journal's inbox cursor and the floor.
- **Changes**
  - `src/internal/registry.ts` `journalKey` (`:222-223`) and `launch` (`:373`): old parts. Use the name's key again.
    Memory can keep a map by name. On the Ledger the last `started` fact already holds the key
    (`src/internal/facts.ts:15-16`), and `startOne` already reads the name's facts (`runner.ts:508`).
  - `src/cloudflare/internal/runner.ts` `startOne` (`:518-527`): an old part, the same.
  - A new part, and a design call: a check that a kept journal belongs to the same program. A saved Model of one
    program read by another dies at its first read (`src/internal/process.ts:239`). About 20 to 60 lines.
  - Doc comments: `src/internal/self.ts:28`, `src/Journal.ts:48-51`, `src/internal/facts.ts:15`.
  - Docs: `docs/reference/Process.md:76` and `:222`, `docs/explanation/about-processes.md:13-14` and `:72`,
    `docs/how-to/move-a-process-to-another-app.md:82`, `docs/reference/Program.md:23`, `docs/reference/streams.md:14`,
    `docs/how-to/run-processes-on-the-ledger.md:80`, `GLOSSARY.md:308` (Journal key).
  - The `forget` lines (`registry.ts:599-603`) probably stay, since the new life's messages carry new delivery ids.
    Not checked.
- **Tests**: these laws pin today's behavior and flip.
  - `src/Process.test.ts:763` (R16, a name started again starts with nothing) and `:634` (R13, the journal key is the
    name, `#` and the start).
  - `src/JournalLedger.processes.test.ts:11` (R16 on the Ledger).
  - `src/Timer.test.ts:367` and `src/JournalLedger.timers.test.ts:19` (T7, a name started again gets no timeout).
  - `src/Facts.test.ts:205` and `src/ProcessLedger.test.ts:49` (F5, the key of each start).
  - `src/cloudflare/Runner.faults.test.ts:269` (R11, the `started` fact names the key).
  - These stay: `src/cloudflare/Runner.test.ts:511` (R14, mail from before a start is never handed to it), and
    probably `src/Process.test.ts:785` (R17) and `src/Links.test.ts:912` (K18).
- **Open issue**: none. A search of titles and bodies for "journal key", "begins with nothing", "starts with nothing",
  "stable id", "keeps the id" and "same name" found https://github.com/kamp-us/tea-fabrika/issues/3305 (a takeover
  keeps the pid in the new place, which is about places, not a kill) and
  https://github.com/kamp-us/tea-fabrika/issues/2215 (an Agents session opens again, which is the agents harness, not
  Program).
- **Size**: 16 to 22 files and 130 to 440 lines (source 3 to 5 files and 15 to 100 lines, tests 7 to 9 files and 100
  to 300 lines, docs 6 to 8 files and 15 to 40 lines). The key change is a few lines. The cost is the seven laws that
  pin the opposite and the eight docs that say it. The top of the range includes the "same program" check.
- **Awkward case**: a kept journal does not run the init again, and under 0137 a start by hand under a name may be a
  new id (see "Pieces that need one design"). A kept journal also ignores new args, since args are read by the init.

### 7. A flow's steps ending when the flow is ended from outside

- **Today**
  - A child is recorded under its parent's name and pid: `Entry.parent` (`src/internal/registry.ts:99-100`), set in
    `launch` from the caller (`:359`, `:604`), and written into the `started` fact when there is one (`:441`). A
    process the app starts has no parent.
  - Nothing ends children when a parent ends. `settle` (`registry.ts:507-561`) touches no child.
    `docs/reference/Process.md:97` says it plainly: "An unlinked child outlives its parent", and
    `docs/how-to/start-and-message-processes.md:87` says "A child is not ended when its parent ends".
  - A link does end children: a linked child goes with its parent as `shutdown` (law K11, `src/Links.test.ts:617`).
    But a link ties pids. When a supervised parent dies of a defect its links fire at the death, before the restart
    (K6, `src/Links.test.ts:378`), and a child that does not trap exits ends on that signal
    (`src/internal/signal.ts:33`). Law R6 pins the opposite: a child outlives its parent's restart
    (`src/Process.test.ts:282`). So a link cannot do it: a flow started again by its supervisor has to keep its steps.
  - `terminateChild` checks the parent's name (`registry.ts:647`). A caller who is not the parent gets `NotChild`. A
    signal has no such check (`registry.ts:710-725`).
  - On the hosted runner nothing here exists: `startChild` and `terminateChild` die
    (`src/cloudflare/internal/process.ts:39-40`), and the `started` record leaves out the parent
    (`src/cloudflare/internal/runner.ts:325-333`).
  - So decision 0135's "Not verified: that the runner can record the root as a parent" has an answer: the memory
    registry and `ProcessLedger` record a parent when a process starts the child, and the hosted runner records none.
- **Changes**
  - `src/internal/registry.ts` `settle` (`:507-561`): an old part. When a name ends for good (not a restart, not a
    takeover), end every live entry whose `parent.name` is that name: close its mailbox as `terminate` does
    (`:652-655`) and wait its shutdown time, in reverse start order as OTP does. About 30 to 60 lines. A restart must
    not trigger it (R6).
  - `src/Process.ts` `ChildSpec` (`:74-78`): maybe one option for a child that outlives its parent. Decision 0135's
    `summon` hands a process to the root instead, which a new parent in `launch` already does.
  - `Where` (`src/internal/schemas.ts:28`) and `Registered` (`src/ProcessLedger.ts:81`) carry no parent, so a
    tree view such as `/proc` cannot be drawn from them. That is for the listing, not for this piece.
  - Docs: `docs/reference/Process.md:97`, `docs/how-to/start-and-message-processes.md:87`,
    `docs/how-to/link-and-monitor.md`, `GLOSSARY.md:241` (Child).
  - Hosted: needs https://github.com/kamp-us/tea-fabrika/issues/3344 and
    https://github.com/kamp-us/tea-fabrika/issues/3345 first.
- **Tests**
  - `src/Process.test.ts:282` (R6, a child outlives its parent's restart: stays), `:99` (R2, `terminateChild` by a
    caller that is not the parent fails `NotChild`: stays), `:84` (R1, the table follows the model).
  - `src/Links.test.ts:617` (K11, a linked child goes with its parent).
  - `src/Facts.test.ts:284` (F6, the child's `started.parent` is the parent's name and pid).
  - `src/Process.test.ts:379` (R8, `terminateChild` stops gently, then hard: the shutdown-time law the cascade uses
    again) and `:428` (R9).
- **Open issue**: none asks for it. A search of titles and bodies for "startChild", "outlives its parent", "parent
  ends", "orphan", "supervision tree" and "stop a flow" found nothing that asks. Nearby:
  https://github.com/kamp-us/tea-fabrika/issues/3295 (`terminateChild` sends a trapping child no exit message),
  https://github.com/kamp-us/tea-fabrika/issues/3294 (a restarted process cannot link again), and the hosted runner's
  tickets https://github.com/kamp-us/tea-fabrika/issues/3344 and https://github.com/kamp-us/tea-fabrika/issues/3345.
- **Size**: 8 to 10 files and 130 to 340 lines (source 1 to 2 files and 30 to 75 lines, tests 3 to 4 files and 90 to
  240 lines, docs 4 files and 10 to 25 lines). The cascade uses `terminate`'s stop and shutdown-time code again, and
  the children pull request (3274) built the whole table in 18 source files and 1,255 lines. Hosted work is not
  counted.
- **Awkward case**: the parent's own shutdown time is five seconds by default (`registry.ts:166`), and the children's
  waits run inside it. A flow with four steps that each take their full shutdown time is killed before it finishes
  ending them, so the children's wait has to be shorter than the parent's.

### 8. The loader

- **Today**
  - `kalfa/program` has no loader. A runner is built with the programs in hand: `RunnerObject({ programs, ledger })`
    (`src/cloudflare/RunnerObject.ts:202-204`) keeps them by name (`programsOf`, `:103-125`) and finds one at a start
    by name (`partsFor`, `src/cloudflare/internal/runner.ts:176-182`: "the runner has no program named"). Decision
    0120 has fabrikalfa's service run its pack "with no loading code"
    (`.kalfa/decisions/0120-kalfa-is-what-any-repo-uses-libfabrika-is-what-every-fabrika-writes-again.md:21`).
  - Libfabrika has two loaders, both in its own runtime:
    - `ProgramLoader`, an in-process service for Node and tests:
      `fabrika/packages/libfabrika/src/runtime/Entry.ts:117-176` (the `Loaded` type at `:91`). It decodes a program's
      declaration and gives its pure stepper.
    - `workerLoader`, for Cloudflare: `fabrika/packages/libfabrika/src/cloudflare/index.ts:85-149`. It takes a built
      program, `{ hash, source }`, found by name or by hash or through a `lookup`. It checks the hash against the text
      (`BuiltProgram`, `fabrika/packages/libfabrika/src/runtime/Built.ts:69`), loads the text as an isolate named
      `<hash>/<process>` with no outbound network and no env (`cloudflare/index.ts:123-131`), asks it `describe()`
      once per load (`:133-140`), and answers its `execution` over RPC (`workerExecution`,
      `fabrika/packages/libfabrika/src/runtime/Execution.ts:329`).
    - The code inside the isolate is `programBox` (`fabrika/packages/libfabrika/src/cloudflare/box.ts:26`, a file of
      108 lines). The build that makes `{ hash, source }` is under `fabrika/packages/libfabrika/src/node/build/`.
  - `fabrika/packages/libfabrika/src/cloudflare/runtime.ts` is 2,742 lines and calls the loader at ten places. In all,
    50 files under `fabrika/` name `ProgramLoader` or `workerLoader`, and 6 of them are not tests.
  - What it loads is libfabrika's own program model, a pure stepper (`fresh`, `update`, `audit` and more:
    `fabrika/packages/libfabrika/src/runtime/Execution.ts:144-175`, built on `runtime/Program.ts`, 967 lines). Kalfa's
    program is not that: its `Parts` are Effect functions for `init`, `step` and `output`
    (`src/internal/parts.ts:6-17`) that run on a journal.
  - There is no pack loader. `fabrika/packages/libfabrika/src/packs/` holds `ProgramName.ts` (24 lines), repository
    opening and trust. No code in libfabrika reads `pack.toml`. Decision 0114 says none of the pack design is built
    beyond the program name (`.kalfa/decisions/0114-a-pack-is-a-dependency-a-project-lists-pins-and-locks.md:44`).
  - The two sides cannot import each other. `boundary-rules.json:11-14` lets `fabrika-library` import only `design`,
    `fabrika-vitest` and `kalfa-config`, and `fabrika/packages/libfabrika/package.json:104` and `:114` list
    `@kalfa/config` and `@kalfa/quality` as its only kalfa packages.
- **Changes**: two readings, and the size depends on which.
  - Share only the Worker Loader glue (the isolate name, no network, `describe`, the hash check): a new part in
    `src/cloudflare/` (one or two files, about 60 to 120 lines) with an export in `kalfa/program/package.json`, and
    `fabrika/packages/libfabrika/src/cloudflare/index.ts` drops its 65 lines of `workerLoader` and imports the new
    part. Needs `kalfa-program` added to `fabrika-library`'s imports (`boundary-rules.json:12`) and a dependency in
    libfabrika's `package.json`.
  - Move the whole loader, so kalfa runs built programs by name: `ProgramLoader`, `workerLoader`, `box.ts`,
    `Execution.ts`, `Built.ts` and `ProgramName.ts`, about 900 lines, plus the 50 files that name them. It only fits if
    kalfa takes libfabrika's stepper model too (`runtime/Program.ts`, 967 lines), or if the isolate runs a kalfa
    program instead, which is new work: `kalfa/program` has no pure `fresh`, `update` or `fold` for the isolate's
    calls.
  - `layer-rules.json` has entries for libfabrika's folders (for example `:58`) that may need a new edge. Not read in
    full.
- **Tests**: none in `kalfa/program`, since it has no loader. In libfabrika:
  - `fabrika/packages/libfabrika/src/cloudflare/index.test.ts:17` (an unknown program is refused before the Worker
    Loader is called).
  - `fabrika/packages/libfabrika/src/cloudflare/error-cause.test.ts:159` (the worker loader keeps why a program did not
    load).
  - `fabrika/packages/libfabrika/src/cloudflare/tail.test.ts:59` and `:147` (each load, reload and successor carries
    its own tail).
  - `fabrika/packages/libfabrika/src/runtime/Program.test.ts:245`, `:415` and `:443` (the declaration is read from the
    machine and checked without running a command).
  - In all, 44 test and test-support files under `fabrika/` name one of the two loaders. These five were found by the
    helper and their line numbers were not opened again by the checker.
- **Open issue**: none. A search of titles and bodies for "loader", "Worker Loader", "ProgramLoader", "workerLoader",
  "isolate" and "pack loader" found nothing that asks for it. https://github.com/kamp-us/tea-fabrika/issues/3551 (the
  fabrikalfa pack package) says the pack has no loader yet, and the map only lists it.
- **Size**: share only the glue: 8 to 12 files and 250 to 600 lines. The glue is 65 lines in `index.ts` plus about 40
  in `box.ts`, and the rest is the new home, a dependency, a boundary rule, two call sites and three tests. Move all of
  it: 55 to 65 files and 1,100 to 1,750 lines (about 900 lines of source moved, 100 to 250 edited, plus 100 to 600 for
  a model on kalfa's side if one is needed). 50 files name the two loaders, and 44 of them are tests that change an
  import. The second number is a guess with a wide range, since the model question is open.

### 9. A process addressed by its id, never used again, all the way down

- **Today.** Every address is a name, and the name is shared between starts.
  - Four of five stream kinds are keyed by name: `processes/`, `inbox/`, `outputs/` and `supervisor/`
    (`docs/reference/streams.md:9-12`). In code: `src/internal/streams.ts:1-14`, `src/internal/ledgerFacts.ts:19-23`,
    `src/SupervisorLedger.ts:22`. The journal is the exception: per start (`src/internal/ledger.ts:33`).
  - The send reads the name's facts (`src/internal/ledgerInbox.ts:92-95`, `:120-129`) and then appends to
    `inbox/<name>` (`:138`). Between the two, nothing pins which process it means.
  - The admission folds the name's facts inside the append and passes if the name is live or owed
    (`src/InboxLedger.ts:54-87`). The fold takes the newest `started` as owner (`src/internal/facts.ts:90-109`) and
    does not look at which start it was.
  - A new start only skips older mail: its reader drops entries placed at or before its first `started` fact
    (`ledgerInbox.ts:207-226`), and the runner computes a `floor` the same way
    (`src/cloudflare/internal/runner.ts:336-343`, used at `:398-403`).
  - The memory place keys its table by name (`src/internal/registry.ts:280`), and forgets a name's caches when the
    name starts again (`:599-603`). A memory send runs under the table's lock (`:789-814`), so the race is on the
    Ledger path.
  - Ids that exist: a pid is one life, made per life (`src/internal/schemas.ts:13-16`, `src/internal/process.ts:65`,
    `src/internal/supervise.ts:82`). The journal key is `<name>#<random uuid>`, made once per start, kept across
    restarts, new for a new start (`registry.ts:222-223`; runner `:518-525`; law F5, `src/Facts.test.ts:205`). The
    glossary calls the uuid "its start's id" (`GLOSSARY.md:308-312`). It is stored in each `started` fact
    (`facts.ts:15-16`, written at `registry.ts:443` and `runner.ts:332`) and in each runner row
    (`src/cloudflare/internal/hosted.ts:17-20`). The key is read only to open the journal (`supervise.ts:74`,
    `process.ts:144`, `runner.ts:203`, `:357`). No code reads it from a fact, and no fold uses it.
  - So 0137's "id" is close to today's journal uuid, and 0137's "lifetime" is today's pid. 0137 says "a stable id is
    new work" (`.kalfa/decisions/0137-a-name-is-a-label-an-id-is-made-once-and-a-restart-keeps-the-id.md:25`) and
    leaves the words open (`:23-24`).
  - Trace of the gap, from reading the code (no run):

    ```text
    t0  A runs as t:7 (pid a1, journal t:7#j1). Sender S reads the facts of t:7: live.
    t1  A ends normal: exited(a1).
    t2  t:7 is started again for another ticket: B (pid b1, journal t:7#j2). started(b1) lands at position p.
    t3  S appends to inbox/t:7. The admission folds the facts: newest started is b1, live. Entry kept, after p.
    t4  B's reader skips entries at or before p, takes this one. B handles a message meant for A.
    ```

    The suite accepts t2 on purpose in one case. Law I5 appends a `started` of `p-new` with `journal: "k"` between the
    read and the append and expects the send kept (`src/InboxLedger.send.test.ts:231-243`, the "restartBetween" arm,
    and `:253-258`). The fold cannot tell that from a fresh start, since it does not read `journal`.
- **Changes**
  - Changed `src/internal/schemas.ts`: an id schema (the journal uuid, or a new brand), and the pid becomes the
    lifetime.
  - Changed `src/internal/facts.ts`, `src/internal/ledgerFacts.ts` and `src/internal/streams.ts`: facts, inbox and
    outputs streams by id (`processes/<id>`, `inbox/<id>`, `outputs/<id>`), the fold by id, `startOnce` by id
    (`ledgerFacts.ts:104-150`).
  - New `src/internal/names.ts`: a name to id binding, read once when a line is read, with the `released` event of
    0137 (`:16`). A send by name looks the id up once, then uses the id for facts, admission and append.
  - Changed `src/internal/ledgerInbox.ts`: `sendOn` takes an id after the lookup, `entryIdOf` (`:43-62`) uses the
    sender's id, `readerOn` (`:191-288`) no longer needs the `since` filter.
  - Changed `src/InboxLedger.ts:51-89`: admission by id. `Slot.reply.process` (`:97-100`) names an id.
  - Changed `src/internal/registry.ts` (860 lines): the table, `starts`, `ends`, `sends`, `signals`, `watches`
    (`:599-603`), `link`, `monitor` and `whereis` go from name to id. It is the largest single change.
  - Changed `src/internal/process.ts`, `src/internal/supervise.ts`, `src/internal/self.ts:5-8`,
    `src/internal/monitors.ts`: what a pid means, and where the id sits in `Self` and `Hooks` (`self.ts:26-42`).
  - Changed `src/ProcessLedger.ts:119-187` (`whereis`, `readRegistry`, which lists streams by name),
    `src/SupervisorLedger.ts`, `src/Supervisor.ts`.
  - Changed `src/cloudflare/internal/runner.ts` (rows; `floorOf` goes away), `src/cloudflare/internal/hosted.ts:61-63`
    (rows keyed by name), `src/cloudflare/internal/outputs.ts`, `src/cloudflare/internal/process.ts`.
  - Changed the view side: `src/ViewAdmission.ts:39` and `:61-65`, and `src/view.ts:72` (`outputStream`), since pages
    address `inbox/<name>` and `outputs/<name>`.
  - Changed `src/Process.ts`: `StartAnswer` hands back the id, `send` takes a name or an id, docs.
  - Docs: `GLOSSARY.md` (Process name, Pid, Journal key, Inbox stream, Facts stream, Output stream, Send),
    `kalfa/program/README.md`, `docs/reference/streams.md`, `docs/reference/Process.md` and the how-to pages that name
    streams.
  - Not in this piece: `as t7 until done`, `release t7` and the rules of the `released` event (0137, `:16-18`), which
    are the flow's and fabsh's.
- **Tests.** Today's laws lock in the behavior keyed by name. They would be written again or kept with an id:
  - `src/InboxLedger.send.test.ts:188` I5, a process that ends during a send; `:273` I6; `:371` I7.
  - `src/Send.test.ts:333` D5, a new process under an ended name reads none of the old one's messages; `:549` D10, a
    sender's answers are forgotten when its name starts again.
  - `src/InboxLedger.test.ts:120` I8, a new start reads none of the old one's messages.
  - `src/cloudflare/Runner.test.ts:511` R14, mail before this start's `started` fact is never handed to it.
  - `src/Facts.test.ts:205` F5, the journal key; `src/Process.test.ts:162` R4, a restart is a new pid under the same
    name; `:763` R16, a name started again starts with nothing; `:785` R17.
  - `src/Monitor.test.ts:236` M1, a ref is bound to the pid; `:505` M7.
  - The missing law is the trace above: read before A exits, append after a distinct B starts. No law does it.
  - Reach: 13 to 19 test files name a stream helper or a stream prefix, depending on the search (6,174 to 9,156
    lines), and 33 name a pid (15,109 lines).
- **Open issue**: none asks for it. A search of titles and bodies for "never reused", "addressed by its id", "0137",
  "stable id" and "process id" found nothing that asks. Nearby: https://github.com/kamp-us/tea-fabrika/issues/3305 (a
  takeover keeps the pid in the new place), https://github.com/kamp-us/tea-fabrika/issues/3334 (guard the processes
  stream and inbox writers), https://github.com/kamp-us/tea-fabrika/issues/3294 (a restarted process cannot link
  again), https://github.com/kamp-us/tea-fabrika/issues/3288 (rename the registry's mailbox) and
  https://github.com/kamp-us/tea-fabrika/issues/3538 (an inbox entry id can start with `timer:`).
- **Size**: 37 to 58 files (source 14 to 20, tests 18 to 30, docs 5 to 8) and 1,800 to 3,900 lines (source 600 to
  1,100, tests 1,000 to 2,400, docs 150 to 350). It rests on the two pull requests that built the parts keyed by name,
  the facts and registry (3300: 25 files, 2,362 lines) and the inbox (3335: 33 files, 2,996 lines). This one edits
  those parts in place and changes every stream key, so the helper put it at about two thirds to all of their 58
  files, and a third to three quarters of their 5,358 lines. It is the least certain range here.

### 10. A supervised program on the hosted runner

- **Today**
  - `src/cloudflare/RunnerObject.ts:109-113` throws when a program has a restart policy ("supervised programs do not
    run on the Cloudflare runner yet", pointing at https://github.com/kamp-us/tea-fabrika/issues/3343). The type says
    the same: `AnyProgram = Program.Plain` (`RunnerObject.ts:24`).
  - The runner's `Process` has `send` and `whereis` only. `startChild`, `terminateChild`, `link`, `unlink`, `exit`,
    `monitor` and `demonitor` die naming their ticket (`src/cloudflare/internal/process.ts:13-46`).
  - A hosted life that dies of a defect writes one `exited` fact and loses its row
    (`src/cloudflare/internal/runner.ts:283-284`, through `endWith` at `:259-272`). Nothing restarts it. The row has
    two states, `starting` and `live` (`src/cloudflare/internal/hosted.ts:32-40`), and the one alarm is the earliest
    timer or the recheck (`runner.ts:246`, `:469`).
  - The memory side does all of it: `runSupervised` (`src/internal/supervise.ts:64-178`) opens one journal for all
    lives (`:74`), makes a new pid per life (`:82`), asks the policy with a `Schedule` step held in memory (`:77`,
    `:129`), writes a `Restart` or `Stop` record (`:134-145`, `:166-169`), sleeps the wait in memory (`:158`), and
    resets the count after a life gets past the step it ran again (`:120-123`). A signal or a typed error leaves it
    alone (`:95-97`).
  - The Ledger side is ready: `exited { down }`, `owed` and `ended` facts (`src/internal/facts.ts:25-41`), records on
    the Ledger with ids that make a resend safe (`src/SupervisorLedger.ts:24-33`), `sendOn` that waits on a down name
    and keeps mail for an owed one (`src/internal/ledgerInbox.ts:82-161`), and the live-name admission.
    `ProcessLedger` writes each life's `started` with plain `appendFact` (`src/ProcessLedger.ts:145-148`), where the
    runner uses `startOnce`, which refuses a name that is owed (`src/internal/ledgerFacts.ts:125-129`).
  - Libfabrika's own runner restarts on an alarm with a backoff, in a different program model
    (`fabrika/packages/libfabrika/src/runtime/Runner.ts`, found by search, not read).
- **Changes**
  - `src/cloudflare/RunnerObject.ts`: `AnyProgram` (`:24`) and `Needs` (`:37`) widen to any program, `programsOf`
    (`:103-125`) stops throwing and keeps each program's policy, and `built` (`:146-191`) gives the runner a
    `Supervisor`, for example `SupervisorLedger.layer` over the stub it already builds. Old parts.
  - `src/cloudflare/internal/hosted.ts` `Row` (`:32-40`): an old part. A third state, "down", with the dead pid, the
    restart count and the time the restart is due.
  - `src/cloudflare/internal/runner.ts`: old parts. `ended` (`:253-286`) writes `exited { down }`, asks the policy,
    writes `owed` or `ended`, records `Restart` or `Stop`, and keeps a "down" row. `pointsOf` (`:246`) adds the due
    time to the alarm. `serveLive` (`:293-323`) restarts a due row on the same open with a new pid and writes that
    pid's `started` with `appendFact`. `startedOf` (`:325-333`) is per life. `makeRunner` (`:159`) takes programs with
    their policies.
  - A new part, the hard one: the restart policy's state. `Schedule.toStep` gives back a function whose state lives in
    closures (`supervise.ts:77-78`), and the runner's own doc says "nothing waits in memory, and each piece of work is
    a short wake" (`docs/explanation/about-the-cloudflare-runner.md:3-5`). Effect 4.2.1, the version the package
    resolves, exports no way to read a schedule's state out or put it back (`Schedule.ts:358-368` in the `effect`
    package: `toStep` returns only the step function). So either the row keeps the count and a wake steps a fresh
    schedule that many times, or the records are read back. A shared function taken out of `restartAfter`
    (`supervise.ts:118-174`) would let both sides use one rule. One or two new files, 40 to 90 lines.
  - Also: the progress rule ("a life got past the step it ran again", `supervise.ts:120-123`) needs a hosted version,
    probably the row's cursor moving past the step that died.
  - Docs: `docs/reference/cloudflare.md:21` and `:31`, `docs/explanation/about-the-cloudflare-runner.md:56`,
    `docs/how-to/run-programs-on-cloudflare.md:113`, `docs/reference/Supervisor.md`,
    `docs/how-to/supervise-a-program.md`.
- **Tests**: these flip or get new neighbors.
  - `src/cloudflare/RunnerObject.test.ts:70` (R18, the constructor throws for a supervised program) flips.
  - `src/cloudflare/RunnerObject.types.test.ts:42` (R17, a supervised program is refused, with the `@ts-expect-error`
    at `:64`) flips.
  - Near it: `src/cloudflare/Runner.faults.test.ts:223` (R10, a defect at step k gives one `exited` fact and drops the
    row: stays for a plain program), `:269` (R11), `:371` (R16, each other Process call dies naming itself), and
    `src/cloudflare/Runner.test.ts:165` (R1) and `:262` (R3, the alarm is the earliest of the timers and the recheck).
  - The laws to copy onto the runner: `src/Supervise.test.ts` S1 at `:69` (a restart recovers), S2 at `:129` (the
    Schedule ends), S8 at `:481` (the wait), S9 at `:511` (the reset), V1 at `:585` (the records);
    `src/Facts.test.ts:399` (F15, the facts of a supervised life); `src/SupervisorLedger.test.ts:38` (F12);
    `src/InboxLedger.send.test.ts:273` (I6, a send follows the name's fate); `src/ProcessLedger.test.ts:380` (F1,
    `readRegistry` lists the live one only).
  - Support: `src/cloudflare/Runner.test-support.ts` and `src/cloudflare/Runner.integration.test.ts` (runs in
    workerd).
- **Open issue**: https://github.com/kamp-us/tea-fabrika/issues/3343, "Program: supervised programs on the Cloudflare
  runner". Related: https://github.com/kamp-us/tea-fabrika/issues/3344,
  https://github.com/kamp-us/tea-fabrika/issues/3345, and https://github.com/kamp-us/tea-fabrika/issues/3510 (what the
  runner needs to run the root program, deployed).
- **Size**: 15 to 20 files and 780 to 1,670 lines (source 6 to 8 files and 250 to 500 lines, tests 5 to 7 files and
  500 to 1,100 lines, docs 4 to 5 files and 30 to 70 lines). Supervision on memory cost 7 source files and 384 lines
  and 4 test files and 1,520 lines (pull request 3253), and the hosted runner needs the same laws again with a
  sleeping object, plus the policy-state problem. It does not include children on the runner (issues 3344 and 3345),
  which a root program that supervises children also needs.
- **Awkward case**: a wake cut after the policy said yes and before the `Restart` record is kept. The record ids are
  `restart:<pid>.<count>` (`src/SupervisorLedger.ts:24-33`), so a resend is safe, but the count has to be the same on
  the second try. If the count is rebuilt by stepping a schedule again, the schedule has to give the same answer
  twice, and a schedule that reads the clock may not.

### 11. The kernel saves a step's states, events and sends together, then sends from the saved list

- **Today.** A send runs inside the step, and its answer is saved apart from the step's states.
  - `Process.send` is a tool: `Tool.make("program.send", ...)` (`src/Process.ts:255-263`).
  - A tool use runs `execute` first and keeps its answer after (`src/internal/tool.ts:160-172`). Its own comment says
    "a defect or an interrupt keeps nothing" (`:126-130`). Each kept answer is one journal append
    (`src/internal/process.ts:247`, `answers.save`).
  - A step's end folds only `writes` and `timers` (`src/internal/machine.ts:140-144`, `:199-204`). A typed error
    folds nothing (`:201`) and is reported before the step is confirmed (`src/internal/process.ts:300-306`). Sends
    that already left stay sent.
  - The journal adapter writes one record per call (`src/internal/ledger.ts:150-168`, the one-record rule at
    `:153-157`).
  - The nearest "send from a saved list" is the runner's output writer: `outputs.write` after each step, `catchUp` at
    boot (`src/cloudflare/internal/runner.ts:215-217`, `:233`). It rebuilds from the inbox cursor, not from a list.
  - Decision 0130 names the gap
    (`.kalfa/decisions/0130-the-kernel-saves-a-steps-states-events-and-sends-together.md:4-6`) and says no run shows
    it yet (`:13`). The laws below show the same cut but keep the target live.
  - Trace of the gap, from reading the code (no run). A step that sends and then fails with a typed error:

    ```text
    m1 arrives at s. Step: send b "hello" (use 1), then set total = 5, then fail with Busy (typed).
    use 1: execute -> inbox/b gets the entry. uses.keep saves the answer. (tool.ts:160-172)
    step ends: typed error -> machine.step_err folds nothing (machine.ts:201). total stays 4.
    b has acted on "hello". s has no record of it, and s's state says nothing was sent.
    ```

  - The retry flip, from reading the code (no run). One cut, one ended target:

    ```text
    run 1: sendOn reads t:7's facts: live. append kept under id send:<s>:tool-1:m1. s is cut before uses.keep.
    t:7 reads the entry, finishes, ends normal.
    run 2: no saved answer for use 1, so execute runs again. sendOn reads the facts: gone.
           It fails NoProcess at ledgerInbox.ts:134-136 and never reaches the append.
           The Ledger would have answered "resent": a resend is answered before any admission
           (kalfa/ledger/src/internal/provider.ts:516-541, decide at kalfa/ledger/src/internal/checks.ts:351-372).
    NoProcess is a listed typed error, so it is saved as the answer (tool.ts:107-117, :163-172).
    t:7 did the work once. s is told "no process", and the saved answer says so on every later run.
    ```

    The same flip happens when the policy's answer does not come within `answer` (`ledgerInbox.ts:128`, `:134`). With
    this piece, the delivery loop sends the same id again after a cut, so the flip would then sit in the new loop.
- **Changes**
  - Changed `src/internal/step.ts`: `StepBuffer` (`:58-137`) gets `events` and `sends`; `Ended` (`:258-261`) gets
    optional `events` and `sends`; `runStep` (`:280-313`) returns them.
  - Changed `src/internal/machine.ts`: `Ended` (`:102`); `folded` (`:140-144`); `update.step_ok` (`:199`) returns the
    delivery commands with the new Model; a new `Deliver` command beside `Step` and `Init` (`:104-115`, listed at
    `:155`); the log readers (`:260-264`).
  - Changed `src/internal/process.ts`: `interpret` gets `deliver` (`:359`); boot runs deliveries still owed
    (`bootLife`, `:188-343`); the `settle` bookkeeping (`:411-428`).
  - Changed `src/Process.ts:255-263`: `Process.send` in a step stops being a tool and queues. Its type loses
    `NoProcess`, since the send happens after the step. That is a public API change.
  - Changed `src/internal/ledgerInbox.ts:131-160`: try the append first, so a resend answers "resent". It keeps I5's
    behavior, since the admission still refuses a new entry for a gone name. A different body under the same id still
    dies (`:145-147`).
  - Changed `src/cloudflare/internal/runner.ts` `lifeOnce` (`:197-243`): deliver after each step and at boot, as
    `outputs.write` does.
  - Unchanged: `src/internal/ledger.ts:150-168`, if the list rides inside the answer record. That also keeps the
    entry size limit (2,000,000 bytes) as the only new limit.
  - Docs: `GLOSSARY.md` (Step, Send, Tool), `docs/how-to/use-a-tool.md`,
    `docs/how-to/start-and-message-processes.md`, `docs/reference/Process.md`.
  - Related and separate: https://github.com/kamp-us/tea-fabrika/issues/3412 changes how `usesFor`
    (`process.ts:223-249`) reads saved answers.
- **Tests**
  - `src/Tool.test.ts:75` U3, a defect saves nothing: the `execute` runs again with the same key. `:111` U18; `:307`
    U6, a tool that writes under its key gets a resend.
  - `src/Send.test.ts:83` D1, `:133` D2 (a step run again after a stop sends nothing twice, including the cut after
    the service answered and before the tool kept it), `:317` D4, `:384` D6 and `:655` D12 (all three read `NoProcess`
    inside a step, which this piece removes).
  - `src/InboxLedger.send.test.ts:40` I3, an in-step send is one entry under the sender and the key.
  - `src/internal/recovery.test.ts:67` J7, a kept answer is kept once; `:160` U14.
  - `src/cloudflare/Runner.faults.test.ts:371` R16, a step sent again after a Ledger failure appends nothing more.
  - `src/JournalLedger.test.ts:261` L6 and `:431` L9 (an entry that is too big ends the life).
  - By their titles, no send law ends the target between a kept append and a lost answer, and none sends before a step
    that then fails with a typed error.
- **Open issue**: none asks for it. A search of titles and bodies for "0130", "saved together", "outbox", "atomic" and
  "transaction" found only the ticket this answers and the map. Nearby:
  https://github.com/kamp-us/tea-fabrika/issues/3412 (read a step's saved answers with `kept(part)`) and
  https://github.com/kamp-us/tea-fabrika/issues/2134 (a deferred tool whose answer comes later as a message).
- **Size**: 16 to 22 files (source 7 to 9, tests 6 to 9, docs 3 to 4) and 800 to 1,600 lines (source 250 to 500, tests
  500 to 950, docs 60 to 120). It rests on the pull request that put tool answers on the journal (3272: 20 files,
  1,207 source lines, 1,009 test lines), which touched the same three files. This piece uses its command path and the
  runner's output writer again, so the helper put its source below that pull request's. The tests are the larger
  part: a cut at every point between save and delivery, and four of thirteen `Send.test.ts` laws change meaning.

## A build order the files suggest

1. Piece 11 first. Events and sends both ride in its saved record.
2. Piece 9 next, or with 11, and with pieces 6 and 7 in one design. Piece 1's stream key and piece 2's "hear this
   child" both want the id.
3. Piece 1, then piece 2. A flow can only hear what is saved.
4. Piece 3 any time. Right after 11 saves a second pass over `step.ts`, `machine.ts` and `timers.ts`.
5. Pieces 4 and 5 are small and stand alone on the memory and Ledger places.
6. Piece 10 with issues 3344 and 3345, since a hosted flow needs all three.
7. Piece 8 waits on a design call: share the glue, or move the loader and its program model.

This order is what the shared files suggest. It is not a plan, and no ticket exists for it.

## The outside review's code citations

The review is `.kalfa/research/flow-outside-review/review.md` on the branch `research/flow-outside-review`. Its
summary on main is `.kalfa/research/flow-design-outside-review.md`. The ticket asked which code citations of findings
7, 8, 9, 14 and 15 were wrong.

**None pointed at the wrong code.** Every claim below was read against main `abe562913`. Several ranges are loose at
their edges, and two stop before their function ends.

| Finding | Citation | Verdict |
| --- | --- | --- |
| 7 | `src/internal/step.ts:287-319` | Holds. `runStep` is `:280-313` and `isTyped` is `:319`. `Ended` carries writes and timers only (`:258-261`). |
| 7 | `src/internal/machine.ts:199-204` | Holds, exact. |
| 7, 8 | `src/internal/tool.ts:131-174` | Holds. `runUse` runs to `:183`. Execute first, keep after, is `:160-172`. |
| 8 | `src/Process.ts:251-263` | Holds, exact. |
| 8 | `src/internal/tool.ts:71-86` | Holds. The key function ends at `:87`. |
| 8 | `src/internal/ledgerInbox.ts:39-62,120-159` | Holds. The loop that reads the facts first is `:116-160`. The flip is made at `:131-136`, before the Ledger is called. |
| 8 | `kalfa/ledger/src/internal/checks.ts:338-371` | Holds, but it shows only half. It says a resend gets its first answer (`:351-372`). That a resend is answered before any admission is `kalfa/ledger/src/internal/provider.ts:516-541`, which the review cites in its section 3 and not in this finding. |
| 8 | `src/cloudflare/Runner.faults.test.ts:369-407`, `src/Tool.test.ts:73-102`, `src/Tool.ts:6-10,18-20` | Hold. R16 keeps the target live, U3 runs the same `execute` twice under one key, and the key is bound to one process. |
| 9 | `src/internal/streams.ts:1-5`, `src/internal/ledgerFacts.ts:19-23`, `src/InboxLedger.ts:51-89` | Hold, exact. |
| 9 | `src/internal/ledgerInbox.ts:92-95,120-139` | Holds. |
| 9 | `src/cloudflare/internal/runner.ts:325-343` | Holds. `startedOf` is `:325-333`, `floorOf` is `:335-343`. |
| 9 | `src/internal/facts.ts:7-17` | Holds. A `started` fact tells two starts apart through `journal`. The review does not say that no code reads the field from a fact. |
| 9 | `src/InboxLedger.send.test.ts:178-188,217-263`, `src/InboxLedger.test.ts:117-125,167-189` | Hold. I5 keeps a send across a restart and refuses one to a dead target. I8 keeps old mail from a new start. |
| 14 | `src/internal/registry.ts:433-444` | Holds. The parent is written at `:441`. The hook is `:431-460`, so the range covers 12 of its 30 lines. |
| 14 | `src/internal/registry.ts:580-607` | Holds. `start` is `:580-614`, and the check at `:594-598` compares no program and no args. |
| 14 | `src/internal/registry.ts:632-654` | Holds. `terminate` is `:632-663`, and the parent's name is checked at `:647`. |
| 15 | `src/cloudflare/RunnerObject.ts:102-121` | Holds. `programsOf` is `:103-125` and the throw is `:109-113`. |
| 15 | `src/cloudflare/internal/process.ts:32-46` | Holds, exact. `send` and `whereis` are real, and seven calls die. |
| 15 | `src/ProcessLedger.ts:162-185`, `src/internal/facts.ts:76-116` | Hold. `readRegistry` is `:167-187` and lists live names only. `fateOf` is `:90-109`, `whereisFrom` `:112-118`. |
| 15 | `src/Process.ts:146-151` | Holds, exact. |
| 15 | `src/internal/supervise.ts:54-62,90-102,118-160` | Holds. `restartAfter` is `:118-174`, so the range stops 14 lines early. Journal at `:74`, wait at `:158`, reset at `:120-123`, an outside stop left alone at `:95-97`. |
| 15 | `src/internal/facts.ts:7-47` | Holds. `Started` with its optional parent `:8-17`, `Exited` with `down` `:25-29`, `Owed` `:34`, `Ended` `:39`, `TakenOver` `:47`. |
| 15 | `src/cloudflare/internal/runner.ts:190-218,248-285,325-333` | Holds. `lifeOnce` is `:197-243`, `ended` is `:253-286`, and `startedOf` leaves out the parent. |
| 15 | Decisions `0118:23-30`, `0120:21-27` | Hold. The service runs the pack through kalfa's Cloudflare runner, with no loading code. |

Two citations outside those five findings were also read:

- Finding 5 says a timer step starts with `{}` and a child does not inherit the step that made it, and puts
  `src/internal/step.ts:231-237` after both. Those lines hold only the child half (`withoutStep`). The timer half is
  `src/internal/machine.ts:196`, which the same finding cites in its first line (`machine.ts:159-168,180-196`). So the
  sentence is loose and the finding's citations hold. `src/ViewAdmission.ts:61-82` holds too.
- The review's section 3 says several remote appends are not one transaction, with `kalfa/ledger/src/Ledger.ts` and
  `src/internal/ledger.ts:150-168`. Both hold.

Not checked: the review's own outside sources and its ten hostile cases, which it says are from memory, and its
citations of the prototype's files (`P/` in its text).

## Who checked what

- **Two helper agents** read the code at main `abe562913`, one for pieces 1, 2, 3, 9 and 11 and one for pieces 4, 5,
  6, 7, 8 and 10. They wrote every "Today", "Changes", "Tests" and "Size" line here, searched the 384 open issues, and
  measured the size comparisons. They ran nothing.
- **A checker** read both halves and then, for every piece, printed the lines behind its "Today" facts and compared
  them with the sentences. It printed the title of every law cited, opened all 29 cited issues (all open, titles as
  given), searched the open issues again with its own words, and measured the eleven pull requests again from git
  (same numbers).
- The checker read the code again for each claim that would change a plan. All held:
  - Decision 0121's new part is not in code, `emit` and a `flow` program do not exist, and the glossary describes
    `emit` as present.
  - The remote Ledger has no transaction, and Program uses only the remote one.
  - `Started.journal` tells two starts apart, and no code reads it from a fact.
  - There is no pack loader, libfabrika imports nothing from `@kalfa/program`, and `boundary-rules.json:12` would need
    a new edge.
  - An init runs only when a journal is born, so kept state and a cascade clash if built apart.
  - A link fires at a supervised parent's death and R6 forbids ending the children then; X3 and M3 say what the
    helper says about the down message.
  - The restart count and the schedule's step live in memory (`src/internal/supervise.ts:77-78`).
  - `src/internal/step.ts:231-237`, `src/internal/machine.ts:196`, `kalfa/ledger/src/internal/checks.ts:338-372`,
    `src/internal/ledgerInbox.ts:131-136` and `kalfa/ledger/src/internal/provider.ts:516-541` say what the helper
    says.
- **What the checker changed from the halves.**
  - `emit` appears only in comments, not in test titles.
  - `LedgerMiddleware` has a fourth user, fabrikalfa's build stamp.
  - The count of test files that name a stream is 13 to 19 by search, where a helper gave 18.
  - Decision 0120's "no loading code" is about fabrikalfa's service, not about `kalfa/program`.
  - No code reads the `journal` field from a `started` fact. A helper said the runner's `startOne` reads it there.
    `startOne` reads the name's facts (`src/cloudflare/internal/runner.ts:508`), and the last `started` fact holds
    the key.
  - The review's finding 5 citation is loose, not wrong (above).
  - Two points a helper left open are now closed: Effect 4.2.1 exports no way to save a `Schedule`'s state, and the
    engine's `applied` record holds a state and its commands together (read in the installed package).
- **Not opened again by the checker**: the libfabrika test lines in piece 8, the doc pages listed under "Docs" in
  pieces 9 and 11, and the "Changes" lists as designs. A "Changes" list says where a change would land. It is a
  helper's reading, not a plan anyone agreed.

## What this cannot tell us

- Nothing was run. No test, no type check, no build, in memory or in workerd. The three traces (a send before a failed
  step, the retry flip, and a name changing hands) come from reading the code. None was reproduced, and a run could
  show a guard that the reading missed.
- The sizes are guesses by analogy. The comparisons are real and measured, but each past pull request built a whole
  feature and each piece here is a fraction of one, by one helper's reading. This repo's laws are long, so test lines
  may run above the ranges. There are no agent hours here.
- No piece is designed. Events inside the step's answer record or on their own stream, a `Deliver` command or a list
  in the Model, the id as today's journal uuid or a new one: none is chosen here, and each choice moves a range.
- Piece 9 is the least certain range. It depends on whether the id is the journal uuid that exists, and on how the
  words pid, id and lifetime end up, which decision 0137 leaves open.
- Piece 8 is a design call between two program models. The build under `fabrika/packages/libfabrika/src/node/build/`
  was not read, and by the folder tree answer's own word the loader has never run on real Cloudflare.
- Piece 10's hardest part has no design. Stepping a fresh schedule again to rebuild a count gives the same answer
  only if the schedule does not read the clock, and nobody checked which schedules the programs use.
- What keeps saved state, the name or the id, is a design question this file only raises (pieces 6, 7 and 9, decision
  0137).
- Whether the engine runs an owed command again after a wake was read from its types, its doc and this repo's law
  titles (R5, U14), not from the engine's source.
- The open-issue search covers the 384 open issues on 2026-12-14, titles and bodies. Closed issues and comments were
  not searched, and an issue that asks for a piece in other words could be missed.
- The hosted runner's part of pieces 2, 4 and 7 is not sized. Identity's and Permissions' work for piece 3 is not
  sized.
- The prototype is throwaway code. Its README's list of stand-ins was taken as its own account, not as a test of the
  package.
- Names for new calls and fields (`restart`, `Heard`, `Deliver`, `events.ts`, `hear.ts`, `names.ts`) are placeholders.
  Nothing here picks one.
