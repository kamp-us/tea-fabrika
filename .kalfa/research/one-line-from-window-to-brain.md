---
summary: One typed line traced from a person's window to the fabsh process and back through every kalfa package, read from the code at 5cd73a75e on 2026-12-16 with nothing run, each hop marked built, partly built or not built, with the places where the hops do not meet and three awkward cases; read it before a call on how nodes reach each other or on what the first run still has to build.
---

# One message, window to brain and back

The message: Ada is in room `land-7`. Her window shows a `fabsh` prompt. She types `@t7 fix` and presses Enter.
`fabsh` must get `{ _tag: "submitted", line: "@t7 fix" }` as its one input. What `fabsh` shows must come back to her window.

Read against main at `5cd73a75e`. Nothing was run. Every `path:line` below was opened and read. A line marked
(inferred) was not read in code.

## How to read the tags

- `BUILT`: code exists, and a test or law names it. It does not mean deployed or run end to end.
- `PARTLY`: some of the hop exists. The line says which part.
- `NOT BUILT`: only decided or planned. The line names the decision, plan or issue, or says "nothing on record".

Path names are repo-relative. `kalfa/...` is kalfa. A fact from `fabrika/` or `fabrikalfa/` says so.

## The short answer

The path is real from the page's `ledger.append` down to a `shown` entry. The two ends are not built. There is no
window and no `fabsh` program in `kalfa/`. And no code anywhere calls the middle.

A thing the question expected is not there. **No part routes a message to a process by name.** The name is just the
stream name `inbox/<process name>`. The Ledger keeps the entry. A runner that sleeps is woken by the Ledger and reads
it. No kernel sits between the gateway and the process. The gateway hands every frame to the Ledger, not to a program.

Names I made up for the example: process `fabsh:1`, press id `7b0e…` (a UUID). Nothing on record names Ada's pane
process. The plan [`fabsh-v1-PLAN.md:235`](https://github.com/kamp-us/tea-fabrika/blob/54247f2a0abdc0151f1dd08df926632a4e0811f8/.kalfa/quests/fabsh-v1-PLAN.md#L235) shows the input as `{type: "submitted", line: "counter"}`,
an old plan with old names.

## The trip there

Top is Ada pressing Enter. Bottom is the handler.

1. **Window pane takes the Enter.** System: `kalfa/window`. `NOT BUILT`.
   - `kalfa/window/` holds `GLOSSARY.md` and nothing else. Its first lines say a word is "built in `fabrika/`
     under today's name unless the entry says **designed**". `kalfa/keys/` and `kalfa/fabos/` and `kalfa/fabsh/`
     also hold only a glossary.
   - Nothing on record plans the code beyond the glossaries and the guideline
     `.kalfa/guidelines/programs/fabsh-screen.md`. Issue https://github.com/kamp-us/tea-fabrika/issues/3641 (open)
     asks where a half-typed line lives.
   - From `fabrika/`: the window there is `fabrika/packages/libfabrika/src/client/WindowMachine.ts`. It imports
     libfabrika's own `transport/`, `runtime/` and `tezgah/`. No file in `fabrika/` imports `@kalfa/program`,
     `@kalfa/transport`, `@kalfa/ledger` or `@kalfa/window` (the only `@kalfa/` import is `@kalfa/quality/vitest`,
     plus `@kalfa/config` in package.json). So `fabrika/` is a parallel stack. It does not call kalfa's pieces.

2. **The page turns the line into a press.** System: `kalfa/program`, view side.
   `press(view, input)` at `kalfa/program/src/ViewPage.ts:55`. `PARTLY`.
   - In: the view, and `{ _tag: "submitted", line: "@t7 fix" }`.
   - Out: `Press { id: "7b0e…", input: {_tag:"submitted",line:"@t7 fix"}, body: {_tag:"submitted",line:"@t7 fix"} }`.
     The id is a random UUID made in the page (`mint`, `kalfa/program/src/internal/delivery.ts:16`). The body is the
     input run through the program's own input codec (`pressCodec`, `kalfa/program/src/ViewDefine.ts:166`).
   - It is a pure Effect and has tests. It is `PARTLY` because `fabsh` is not there (hop 12). A key row cannot make
     this press. `keyed` (`ViewDefine.ts:176`) only builds inputs with no data, and the doc says a data input is
     "the page's to wire" (`kalfa/program/docs/explanation/about-views.md`, "Keys only for inputs with no data").
   - Who sends it: nobody in code. `ViewPage` only builds the value. `sent(page, press)` (`ViewPage.ts:77`) adds it
     to `waiting` and clears the old refusal.

3. **The page appends the press to the inbox.** System: the page's own code over `RemoteLedger`. `PARTLY`.
   - In: the `Press`. Out: one call
     `ledger.append("inbox/fabsh:1", EntryId.make("7b0e…"), { type: "submitted", body: {…} })`.
   - `RemoteLedger.append` is built (hop 4). The glue "press then append then `sent`" exists only as a doc
     example (`kalfa/program/docs/how-to/run-a-page-loop.md`, "Send a press"). No function in `kalfa/` does it.
   - The doc example uses `type: input._tag`. `Process.send` uses `type: "message"`
     (`kalfa/program/src/internal/ledgerInbox.ts:138`). The runner reads inbox entries and never looks at `type`
     (`runner.ts:224-233`), so this is harmless.

4. **The call becomes a frame.** System: `kalfa/ledger/transport` (`Remote.layer`) and `kalfa/transport`. `BUILT`.
   - `layer(log)` at `kalfa/ledger/src/transport/Remote.ts:127` gives a `RemoteLedger` over a socket. It sends
     `Open` first, then each call with a `ref`.
   - Wire value for this message (schema at `kalfa/ledger/src/transport/internal/wire.ts`, `Append`):
     `{"_tag":"Append","ref":3,"stream":"inbox/fabsh:1","id":"7b0e…","entry":{"type":"submitted","body":{"_tag":"submitted","line":"@t7 fix"}}}`
   - Frame on the wire (`Transport.encode`, `kalfa/transport/src/Transport.ts:30`; JSON-RPC in
     `kalfa/transport/src/internal/jsonRpc.ts`, method word `value`):
     `{"jsonrpc":"2.0","method":"value","params":{"value":<the Append above>,"_meta":{"traceparent":"00-…"}}}`.
     `_meta` appears only when a trace rides along.
   - `Transport.socket` (`Transport.ts:94`) puts the frame on the socket.
   - Before this, the socket was opened and signed in: `Transport.connect` (`kalfa/transport/src/Hello.ts:132`)
     reads the challenge, sends the hello, reads the answer. Identity's `signIn`
     (`kalfa/identity/src/MembershipLedger.ts:338`) is the app's check. `BUILT`. Nobody outside tests calls
     `connect` (searched `kalfa/`, `fabrika/`, `fabrikalfa/`).

5. **The gateway reads the frame.** System: `kalfa/transport/cloudflare`, mounted in the Ledger's Durable Object.
   `BUILT`.
   - `webSocketMessage` at `kalfa/transport/src/cloudflare/Gateway.ts:405` reads the connection's note from the
     socket's attachment, counts the frame, and calls the app's `frame` handler.
   - The handler is `kalfa/ledger/src/cloudflare/internal/connections.ts:210`. Note `Opened` goes to `value`
     (`connections.ts:162`). `decide` (`kalfa/ledger/src/transport/internal/step.ts`) says `Run`. `run`
     (`connections.ts:93`) is called.
   - **It hands the call to the Ledger.** `connections.ts:111`:
     `Stream.runForEach(answer(yield* RemoteLedger, call), reply(connection))`. No program, no kernel, no router.
   - The class is `LedgerObject(settings, { admissions, waker, signIn })`
     (`kalfa/ledger/src/cloudflare/LedgerObject.ts`; gateway built at line 338, `fetch` and the socket slots at
     line 280).

6. **The call becomes a Ledger append.** `answer`, `kalfa/ledger/src/transport/internal/answer.ts:30`. `BUILT`.
   - Calls `ledger.append(call.stream, id, call.entry, options)` (line 41).
   - **No sender goes on the entry here.** Sign-in found Ada's sender, but the gateway only saved
     `{ _tag: "SignedIn" }` in the note (`connections.ts:157`) and sent the sender to the client in the answer
     (`connections.ts:144-153`). See "Where the hops do not meet", gap 4.

7. **The Ledger decides: resend, admissions, keep.** `enter`, `kalfa/ledger/src/internal/provider.ts:521`.
   `PARTLY`.
   - Order: id check and resend check first (`provider.ts:539`, `checks.ts:356`), then each admission in the app's
     order, then keep. A refusal keeps nothing.
   - Admissions that exist for this stream:
     - `InboxLedger.LiveNameAdmission` (`kalfa/program/src/InboxLedger.ts:51-87`). Keeps the entry only while the
       name is live or owed a restart. Reasons: `no process`, `down`. `BUILT`.
     - `ProgramView.InboxAdmission` (`kalfa/program/src/ViewAdmission.ts:58-84`). The body must decode with the
       inputs of the program that name runs. `BUILT`.
   - **An admission that asks "may Ada write to `t7`": `NOT BUILT`.** `kalfa/permissions` has only a memory store
     and no Ledger admission. Nothing in `kalfa/` imports it except `kalfa/secrets`. Described by decisions 3427,
     3617, 3630 and open issue https://github.com/kamp-us/tea-fabrika/issues/3428.
   - The header of `InboxLedger.ts` says it plainly: "Anyone may append to it."

8. **The Ledger wakes the runner.** `Waker`, `kalfa/ledger/src/cloudflare/Waker.ts:50`, to the runner's `woken`
   (`kalfa/program/src/cloudflare/RunnerObject.ts:187`). `BUILT` as a library, `NOT BUILT` as a deployed app.
   - After a kept entry, the Ledger object wakes each reader that parked a wait on `inbox/fabsh:1`. The reader's
     name is the runner's place. The app's Waker calls `env.RUNNERS.getByName(reader).woken(call)`
     (`kalfa/program/docs/how-to/run-programs-on-cloudflare.md`, "Wire the Ledger's Waker").
   - The test Worker wires it (`kalfa/program/src/cloudflare/runner-worker.test-support.ts`, header). From
     `fabrikalfa/`: its Worker uses the Ledger's `layer` with `Waker.layer(() => Effect.void)`
     ("reaches nobody", `fabrikalfa/app/src/worker.ts:61-62`). It deploys no runner.
   - A lost wake costs time only. The runner re-checks every inbox, by default every five minutes
     (`kalfa/program/src/cloudflare/internal/settings.ts`, `recheck: "5 minutes"`).

9. **A runner wake serves the process's row.** `makeRunner`, `kalfa/program/src/cloudflare/internal/runner.ts:159`.
   `BUILT`.
   - `serveLive` (`runner.ts:293`) asks `parked.wait(place, inbox/fabsh:1, cursor)` (line 299). On `Ready` it runs
     `lifeOnce` (line 197). `lifeOnce` reads the inbox past the cursor (line 224-226).
   - Laws C0 to C9 run on real workerd (`kalfa/program/src/cloudflare/Runner.integration.test.ts`). C9 (line 424-475)
     appends three presses through the Ledger and reads `shown`, `refused`, `shown`. That test appends by an object
     stub over HTTP, not by a WebSocket gateway (`send` at line 129; `remote` helper).
   - **Starting.** The row must exist first. `start(runner, {name, program})`
     (`RunnerObject.ts:227`, core `startOne` at `runner.ts:485`) is the only way. It writes `started`. It has no
     caller outside tests and docs (searched). `NOT BUILT`: anything that starts `fabsh:1` when a pane opens, or
     when a message arrives for a name with no process. A message for such a name is refused by hop 7
     (`no process`), never started. The window manager (`tezgah`) is the glossary's starter
     (`kalfa/window/GLOSSARY.md`, "Window manager"); it is not built in `kalfa/`.

10. **The entry becomes a delivery.** `deliveryOf`, `kalfa/program/src/internal/ledgerInbox.ts:175`, then
    `arriveEncoded`, `kalfa/program/src/internal/process.ts:443`. `BUILT`.
    - In: the inbox entry. Out: an encoded delivery `{ json: {_tag:"submitted",line:"@t7 fix"}, id: "7b0e…", inbox: <revision> }`.
    - `messages.read` decodes with the program's own input codec first. A body that does not fit ends the life
      (`process.ts:443-447`). Hop 7's `InboxAdmission` exists to stop that.

11. **Save, then step, then save, then show.** `life.handle`, `process.ts:450`. `BUILT`.
    Order, with proof:
    1. **Message saved before the step.** `live.dispatch(message)` (`process.ts:457`). The machine's `input` update
       (`kalfa/program/src/internal/machine.ts:160`) moves the inbox cursor and returns a `Step` command. The doc on
       `storeFor` says "a message is written before its step runs, and the step's answer and its confirmation after"
       (`kalfa/program/src/internal/journal.ts:84`). Each record is one entry on `journal/<process>#<start id>`
       (`kalfa/program/src/internal/ledger.ts`, `textOn`).
       Proof for "before the commands run" is the engine's doc, `@demlik/tea`
       `docs/explanation/durability-model.md` ("the engine saves before it starts that transition's commands").
       I read the doc, not the engine's code.
    2. **The step runs.** `runStep`, `kalfa/program/src/internal/step.ts:280`, decodes the message again
       (line 301) and calls the program's `Program.inputs` handler.
    3. **States saved.** `step_ok` folds the writes into the Model (`machine.ts:199`). A typed error is `step_err`
       and folds nothing (`machine.ts:201`).
    4. **Output computed.** `settle` (`process.ts:411`) then `outputs` (line 401) read the Model through the
       program's `Program.outputs` generator (`present`, line 384).
    5. **Output appended** (hop B1 below). The runner appends it and then puts its row cursor
       (`runner.ts:233-235`).

12. **The handler runs.** `Program.inputs`, `kalfa/program/src/Program.ts:199`. `PARTLY`.
    - The handler gets `{ _tag: "submitted", line: "@t7 fix" }`. For a made-up test program this works (C9's
      `shower` is the model). `fabsh` itself: **`NOT BUILT`.** Decision 3595 says "No fabsh code and no flow code is
      on main", and `grep -r '"submitted"'` over `kalfa/` and `fabrika/` finds no code with that input.
    - What `fabsh` does next is also not built. 3595: it checks the line and sends one input onward "as the line's
      sender". Sending is built (`Process.send`, `sendOn`, `ledgerInbox.ts:82`). The sender is not
      (gap 4). The flow `land-7` that owns `t7` is not (no flow program; `emit` appears only in the glossary,
      `kalfa/program/GLOSSARY.md:45`).

## The trip back

From the end of the step to pixels in Ada's window.

B1. **The runner appends the end of the step.** `outputsOn`, `kalfa/program/src/cloudflare/internal/outputs.ts:61`.
`BUILT`. - In: `{ _tag: "shown", answers: "7b0e…", value: <fabsh's output> }` (or `refused`). - Out: `ledger.append("outputs/fabsh:1", "end:7b0e…", { type: "shown", body: {"_tag":"shown","answers":["7b0e…"],"value":{…}} })`
(`outputs.ts:66-70`). The id is `end:<delivery id>` for `shown` and `refused` alike (line 56, 90-93). - A typed error gives `{ "_tag":"refused", "answers":"7b0e…", "error":"<error _tag>" }` (`readTag`, line 30). - `IdReused` counts as written (line 75), so a repeat adds nothing. - Stream name: `outputStream(name)` (`kalfa/program/src/internal/streams.ts:14`).

B2. **The Ledger pushes the new entry to the page.** `Following`, `kalfa/ledger/src/cloudflare/internal/following.ts`.
`BUILT`. - A follow is one SQLite row (reader, ref, stream, after). After a write, due rows are delivered in the
background. Each entry is pushed as `{"_tag":"Line","ref":4,"entry":{…}}` (`following.ts:157`). - `pushAnswer` (`connections.ts:41`) calls `gateway.push(Target.cases.connection.make({id}), Answer, answer)`.
`Gateway.push` is at `kalfa/transport/src/cloudflare/Gateway.ts:350`. - Precondition: the page sent a `Follow` for `outputs/fabsh:1` earlier. `RemoteLedger.follow` exists
(`Remote.ts:365`). The page code that follows is not in `kalfa/`. - Laws: S16 (follow through sleeps), S17, S20 (a page loses its connection and follows again from the last
revision), S25 (eviction) in `kalfa/ledger/src/cloudflare/Following.test.ts`. - Open bug: https://github.com/kamp-us/tea-fabrika/issues/3354 (a follow row of a gone connection is never
taken out).

B3. **The client half gives each entry once, in order.** `Remote.ts:360-378`. `BUILT`.

B4. **The page reads the entry.** `decodeEntry(view)(entry.body)`, `kalfa/program/src/ViewEntry.ts:40`.
`BUILT` (pure). Out: `Heard`, `{ _tag: "shown", answers: ["7b0e…"], value }`.

B5. **The page folds it.** `heard(page, entry)`, `ViewPage.ts:90`. `BUILT` (pure). - A `shown` sets `data` and removes every waiting press it lists. Her press `7b0e…` stops waiting. - Hearing an entry twice gives what hearing once gave.

B6. **The page makes props and renders.** `props(view, page, press)`, `ViewDefine.ts:199`, then `view.render`.
`BUILT` (pure). Out: whatever `render` returns (`Node`). `props` gives none until the first `shown`.

B7. **The window draws the node.** `NOT BUILT` in `kalfa/`. `kalfa/window` is a glossary. Nothing on record beyond
the fabsh screen guideline. `fabrika/` has its own drawing and window code that does not use kalfa's view
(not opened beyond imports).

## Where the hops do not meet

Each one is a place where hop N's output is not what hop N+1 takes, or where no code calls the next hop.

1. **Nothing calls the view side.** `press`, `sent`, `heard`, `props`, `keyed` and `define` have tests. A search
   of `kalfa/`, `fabrika/` and `fabrikalfa/` finds no non-test caller outside `kalfa/program` itself. Only
   `kalfa/program/docs/how-to/run-a-page-loop.md` shows them used together, and that example writes the answers by
   hand.

2. **No glue from a press to an append, or from a follow to `heard`.** Both are doc examples. `press` makes a
   value. The append is the page's own job. So is following `outputs/<name>`, decoding and folding.

3. **No window, and the other window does not use kalfa.** `kalfa/window` is a glossary.
   `fabrika/packages/libfabrika/src/client/WindowMachine.ts` is a different stack with its own transport, ledger
   (`LedgerRemote`) and runtime. Nobody on record plans the join.

4. **The sender is lost at the gateway.** Identity finds Ada's sender at sign-in (`SignIn.check`, answered as
   `{ _tag: "SignedIn", sender }`, `MembershipLedger.ts:316-345`). The Ledger's gateway sends it to the client and
   saves only `{ _tag: "SignedIn" }` (`connections.ts:144-157`). The Ledger knows no sender
   (`kalfa/ledger/src/transport/SignIn.ts:2`). The stamp that would put it on each entry is open:
   https://github.com/kamp-us/tea-fabrika/issues/2119. Program's own stamp (`InboxLedger.ts:111`) only fills a slot
   `program` for entries a step writes, with a reply link. So `@t7 fix` lands in `inbox/fabsh:1` with no mark of
   Ada. The view doc says so: "Nothing checks who wrote an inbox entry yet"
   (`about-views.md`, https://github.com/kamp-us/tea-fabrika/issues/3334). Decisions 3595, 3616 and 3617 need a
   sender on every message. The map comment at issue 3600 lists it as kernel piece 3. Not built.

5. **No permission check at the door.** Hop 7 has two shape checks and no "may Ada" check. `kalfa/permissions`
   has no Ledger admission (it says a Ledger store "is a later ticket",
   https://github.com/kamp-us/tea-fabrika/issues/2097). The vocabulary for "may send this input to this process"
   does not exist yet (https://github.com/kamp-us/tea-fabrika/issues/3428).

6. **Nothing starts the process.** `start` has no caller outside tests and docs. A press for a name that was
   never started is refused (`no process`). Nothing on record routes "a message for a name that is not running" to
   a starter. The window manager (`tezgah`) and the root program are decided (decisions 3592, 3646; the 3510
   comment). Neither is in `kalfa/`.

7. **No hosted flow or root program.** The runner dies on `startChild`, `terminateChild`, `link` and `monitor`
   (`kalfa/program/src/cloudflare/internal/process.ts:38-45`) and refuses a supervised program
   (`RunnerObject.ts:109-113`). Issues https://github.com/kamp-us/tea-fabrika/issues/3343,
   https://github.com/kamp-us/tea-fabrika/issues/3344 and https://github.com/kamp-us/tea-fabrika/issues/3345 (all
   open). So `fabsh` could be hosted alone, but not the room flow `land-7` or the root program that owns `t7`.

8. **Name, not id.** The page appends to `inbox/<name>`. Decision 3609 says a send means one id. The small door
   check is open: https://github.com/kamp-us/tea-fabrika/issues/3644. Decision 3647 (first receipt for an exact
   retry) is also not in `Process.send`: `ledgerInbox.ts:131-136` checks the name is live before it appends.

9. **`fabsh` has no one to send to.** `Process.send` works. The thing it would send to (`t7`) is a flow's step,
   which needs kernel pieces 1, 2, 4, 5, 7 and 11 (events kept in order, a flow hears them, a down message says
   whether a restart follows, a step ends its own process, a flow's steps end with it, save states and sends
   together). The glossary says `emit`; the code has no `emit` outside comments (searched `kalfa/program/src`).

10. **Output stream has no writer guard.** The doc says "kalfa checks no writer there; your app's Ledger
    admissions decide who may append where" (`run-programs-on-cloudflare.md`, "Read a pane's outputs"). So what a
    page shows rests on the app's admissions, and those are not built (gap 5).

11. **A refused append has no fold in the page.** `Page.refusal` is set only by a `refused` entry
    (`ViewPage.ts:102-110`). An admission refusal comes back as the append's own failure. The page type has no
    input for it.

12. **No deployed app hosts this path.** `fabrikalfa/app` binds the Ledger with `layer` (no gateway, no sign-in)
    and a Waker that reaches nobody (`fabrikalfa/app/src/worker.ts:18, 61-62`). No gateway-over-Ledger plus runner
    pair appears in any app. The pieces are joined only in test workers
    (`runner-worker.test-support.ts`, `ledger-worker.test-support.ts`).

13. **No test joins socket, Ledger and runner.** C9 appends by a stub and reads by a stub. S-laws in
    `Connections.test.ts` and `Following.test.ts` use their own Ledger world. I found no law in which a frame from
    a client reaches a runner and the answer comes back as a pushed `Line`. The two halves are each tested; the join
    is not.

## Three awkward cases

### (a) The socket drops after Enter, before any answer. Her window sends the same line with the same id.

What the code does:

- **The id is minted once.** `press` is called once (`ViewPage.ts:55`). The window keeps the `Press`. It is in
  `waiting` until a `shown` or `refused` names its id (`ViewPage.ts:90`).
- **The dead connection fails.** After the connection is gone, every call fails `Unreachable` at once
  (`Remote.ts:249-258`, the doc at 112-116). The same layer never reopens. `Transport.connect` "never dials again"
  (`Hello.ts:128`). The window must open a new connection and sign in again. **Not handled in `kalfa/`**
  (`kalfa/window`, the owner of Reconnect, is a glossary).
- **The resend is one entry.** On the new connection the window repeats the append with the same stream, id, type
  and body. The Ledger answers `Resent` with the first `Placed` before any admission, "whatever the expected
  revision" (`kalfa/ledger/src/internal/checks.ts:356-361`, `provider.ts:539`). So even if `fabsh:1` ended
  meanwhile, a direct page append gets its first receipt. `BUILT`. A different body under the same id is
  `IdReused` (`checks.ts:358-360`). If the first frame never arrived, the repeat is a fresh append and goes through
  admissions.
- **The step runs once.** One inbox entry is one revision. The runner reads each revision once, and the journal
  keys a message by its id (`journal.ts`, `ledger.ts` `idOf`). The output id is `end:<id>`, so a repeat adds nothing
  (`outputs.ts:56, 75`).
- **She hears the answer.** On the new connection the page sends `Follow` from the last revision it heard and
  gets what it missed (law S20, `Following.test.ts:494`). `heard` folds a `shown` that lists her id and clears
  `waiting`.
- **The hole is next door, not here.** The first-receipt rule that 3647 asks for is missing from `Process.send`
  (`ledgerInbox.ts:131-136`: the name check comes first). That hits `fabsh` sending onward to `t7`, not Ada's
  direct append. Not handled.
- Also not handled: typing `@t7 fix` a second time. That is a new press, a new id and a second step. That is the
  decision (3647, "a new send").

### (b) The message is refused. Ada may not write to `t7`.

There are three places a no can come from. Only the first is built.

1. **At the door, for shape or a dead name.** `InboxAdmission` (`ViewAdmission.ts:58-84`) and `LiveNameAdmission`
   (`InboxLedger.ts:54-87`) run inside the append (`provider.ts:521`). The append fails with
   `AdmissionRefused { admission, reason }`. The reply is `{ "_tag":"Appended","ref":3,"exit":<failure> }`
   (`wire.ts`, `Appended`). The gateway sends it down her own connection only (`reply(connection)`,
   `connections.ts:111`). Nothing is kept and no step runs. So only she learns it. `BUILT`, law S6
   (`Connections.test.ts:318`). The page does not call `sent` when the append fails (the doc example), so the
   press never waits. But `Page` has no field for this failure (gap 11).
2. **"Ada may not write to `t7`" as a permission.** `NOT BUILT`. No relation, no admission, no sender on the entry
   (gaps 4 and 5). Decisions 3427, 3617, 3618, 3630 and issue 3428. The check would run "at the gateway for a
   window's press" (issue 3428's wording), which is not a hop in the code today. Today such an append would pass if
   the shape fits.
3. **`fabsh` or `t7` turns the line down in a step.** A typed error in a step gives a `refused` entry on
   `outputs/<name>` with only the error's tag (`outputs.ts:30-34, 90-93`). Another page ignores it because
   `heard` changes nothing for a `refused` that names no press of its own (`ViewPage.ts:102-110`). So "only the
   loser sees it" holds by the page's rule, not by access. The stream is readable by any signed-in client that is
   not `hands`: decision 1878 says "Every signed-in client that is not `hands` may read every stream; the Ledger
   has no read check". `PARTLY`.

### (c) The gateway's Durable Object went to sleep between her connecting and her Enter.

Two objects could sleep. Both are built for it.

- **The gateway (the Ledger object).** It keeps nothing of the connection in memory. The note (`Opened`, the
  log) lives in the socket's attachment (`connections.ts` header; `about-a-gateway-that-sleeps.md`). Her Enter
  wakes the object. The platform builds the class again (`LedgerObject.ts:301`, `started`).
  `webSocketMessage` (`Gateway.ts:405`) reads the note, and the frame runs from `Opened` (`connections.ts:210`).
  Laws: S4 (sleeps between open and hello), S8 (a parked wait across sleeps), S16 and S25 (follows across sleeps
  and eviction). I found no law named for "a sleep between `Open` and an `Append`" (inferred safe from the note
  design and S4/S8). The platform answers ping frames itself, awake or asleep (`Gateway.ts:169`). The follow row
  for `outputs/fabsh:1` is a SQLite row, so pushes go on after the sleep (`following.ts` header, law S25).
- **The runner.** It also sleeps. The Ledger wakes it through the Waker (hop 8). If that wake is lost, the
  alarm or the recheck finds the entry. Default recheck is five minutes (`settings.ts`), so a lost wake costs
  latency, never the entry (`about-the-cloudflare-runner.md`; law C6, a place that is never woken). A cut wake
  runs the cut step again with `kalfa.program.recovered` (`process.ts` header on `bootLife`).
- **What would be lost:** the sender, if it were kept in the gateway's memory. Issue 2905 plans to keep it in the
  gateway. Today nothing keeps it (gap 4), so nothing is lost by sleep.

## What I could not find or check

- **I ran nothing.** No test, type check or build. Status tags come from reading code and test names.
- **Where S-laws run.** I did not open the world file behind `Connections.test.ts` and `Following.test.ts`, so I
  cannot say which laws run on the stand-in and which on workerd. C-laws on workerd are named by
  `Runner.integration.test.ts`.
- **The demlik engine.** "The message is saved before the step starts" is from `@demlik/tea`'s doc and the
  `storeFor` comment, not from the engine's code.
- **Not opened:** `kalfa/program/src/internal/registry.ts` (the memory runner that routes by name inside one
  process), `kalfa/ledger/src/cloudflare/internal/parking.ts`, `Stub.ts`, and `fabrika/`'s window, tuval and runtime
  beyond imports and headers. The wake chain Ledger to Waker to runner is from the doc, the Waker and Reader files,
  and the test Worker's header.
- **The kernel comment.** Eleven pieces come from the comment at issue 3600, read at main `abe562913`. Main moved.
  I re-checked three against the code today: the sender (not there), `emit` (comment and glossary only), and the
  id (a random `pid` and a journal key `<name>#<uuid>` exist, `runner.ts:524-525`). The other eight I took from the
  comment.
- **`fabsh`'s process name and the `submitted` shape.** The name is mine. The shape is from the old plan at
  [`fabsh-v1-PLAN.md:235`](https://github.com/kamp-us/tea-fabrika/blob/54247f2a0abdc0151f1dd08df926632a4e0811f8/.kalfa/quests/fabsh-v1-PLAN.md#L235) and from the task's wording, not from code.
- **Keystrokes.** Mid-line keys and local echo (decision 0036) are another path, not saved. I did not trace it.
- **Copies.** `.claude/worktrees/*` hold stale copies of the repo. I did not use them. `frozen/` was ignored.
