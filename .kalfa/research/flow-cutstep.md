---
summary: Whether a real Program hub step that sends twice, appends heard:<delivery id> to runs/<id> and confirms keeps the record and States within one step after every crash cut (X0 to X5), what the cuts showed that the trace did not, and whether init may use a tool.
---

# Cutting a real hub step at every crash window

Question: does record-first plus Program's rerun keep the run record and States within one step after every cut? This
moves Dec 72 and Dec 80, settles C63's mechanism, and touches the takeover topic, in
[flow-language-index.md](flow-language-index.md). It tests the trace in [flow-recordtxn.md](flow-recordtxn.md).

Read and run on 2026-12-08, at commit `8ebecbdc0`. I built the smallest hub step on `@kalfa/program` in a scratch copy of
`kalfa/` (a clone with the repo's `node_modules` linked; nothing in the repo changed, nothing touched `launchctl` or
Electron). **128 tests ran, all green, on the memory Ledger and again, with identical output, on the SQLite Ledger
(`node:sqlite`, in memory).** Cost: $0.00, no model. Every spelling below is a placeholder. Earlier files are named by
file name.

## The answer first

**Yes, with three changes to what [flow-recordtxn.md](flow-recordtxn.md) proposed.** After every cut I made, the record
had exactly one entry per hearing, no send went out twice, States were never ahead of the record, and the record was
ahead by at most one step. But the trace as written (sends, then append, a saved tool answer, an expected revision from
States) has three holes. The tests found each one.

1. **The record write must be a defect, never a typed error.** A typed error confirms the step as dropped. The hub then
   drops every later step too, keeps acting, and writes nothing. (Lesson 2.)
2. **Write the record entry before the sends, not after.** The "free drift alarm" is not free when the append is a
   tool: a saved tool answer hides a changed move. With the entry first, and a plain append or a digest in the tool's
   answer, a changed move stops before any new send. With sends first, an upgrade mid-step sent r1 the old text and r2
   the new text, with no error. (Lessons 3 and 4.)
3. **Do not fence the record append with States' revision.** It never fired on a takeover. It poisons the hub the
   moment anything else writes to `runs/<id>`: three lives in a row failed the same way. (Lesson 6.)

Also answered: **init may not use a tool** (a defect, `tool Send was used outside a step`), **but init may append
plainly**, so `started` can be an init append. (Lesson 7.)

Cost to ship: the tests as written are 815 lines in 3 scratch files; a repo-ready version is about 350 lines in 2 files
and 5 to 7 agent hours. The three design changes are about 40 lines and make the hub smaller, not bigger. Measured
cost per step: 9 journal appends for a two-send step. A plain record append adds 1 append (11%). A tool adds 3 (33%).

How sure: **95%** that record-first plus rerun keeps the record and States within one step (was 75%), on this Program
and these two Ledgers. **80%** on the changed order and the plain append. **65%** still on "the record wins" (a design
call the tests cannot make; they only show the two cannot disagree except by a drift or a dropped step). Not run: the
Cloudflare runner, a supervised restart loop, the one-read boot check.

## What ran

The hub step, in the repo's current `Program.make(name).pipe(Program.inputs(...))` shape (the Entity-shaped
`Program.make(name, { args, inputs, outputs })` is not in this commit; the journal, tool and step code under it is the
same). Placeholder names; both orders and four record modes were tests of one body:

```ts
const move = moveOf(message, memory, salt);          // pure: message + memory before it, no clock
const send1 = Send({ to: "r1", text: move.sends[0] });   // a Tool: keyed, answer kept on the journal
const send2 = Send({ to: "r2", text: move.sends[1] });
const record = append(`runs/r1`, `heard:${id}`, move);   // tool, plain, checked (digest in answer), or typed
const actions = order === "recordFirst" ? [record, send1, send2] : [send1, send2, record];
for (const a of actions) yield* a;                       // a hold point sits after each one
yield* Memory.set({ hearings: memory.hearings + 1, last: id, move: digestOf(move) });
yield* Recorded.set({ id: `heard:${id}`, rev });         // the pointer from flow-recordtxn lesson 7
```

The Ledger was wrapped so every `append` is noted in one global order across `journal/hub` and `runs/r1`, and so a
test can hold the caller after (or lose) a chosen write. A "cut" stops the life at a hold point or loses the next
write; a crashed life writes nothing more. The invariants are read from that one order:

- **States never ahead:** no journal entry carries a `recorded.rev` greater than the record entries kept so far.
- **Record ahead by at most one step:** kept record entries minus the newest `recorded.rev` in the journal stays at 1
  or less.
- **One entry per hearing:** `runs/r1` equals `heard:d1` to `heard:d5`, in order, no repeats.
- **No send twice:** the outside world (keyed, with the Ledger's resend rule) holds 10 keys and 0 conflicts.

The method follows the package's own cut laws
([recovery.test.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/recovery.test.ts),
laws J7, J9, U14) and its takeover laws
([Takeover.test-support.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Takeover.test-support.ts),
O4, O8, O9), lifted from a text journal up to a `RemoteLedger` over `JournalLedger`.

## The trace, measured

Send-first order (the trace's order). `tool` and `plain` are the two ways to append; `checked` is the tool with a digest.
All three ended with the same record and States. Body runs of d4 is how often the step body began.

| Cut | Record at the cut | d4 body runs | The rerun's record call |
| --- | --- | --- | --- |
| X0 before any tool | 3 | 2 | kept |
| X1 after send 1 | 3 | 2 | kept |
| X1b inside send 1 (done outside, answer not kept) | 3 | 2 | kept; `execute` of that send ran twice, the world kept it once |
| X1c after send 2, before the append | 3 | 2 | kept |
| X2a inside the record tool (entry kept, answer not kept) | 4 | 2 | resend |
| X2 after append and its answer | 4 | 2 | tool: no call at all (saved answer). plain: resend |
| X2 three times (each rerun cut too) | 4 | 4 | tool: one kept. plain: three resends |
| X2b step_ok kept, confirm lost | 4 | 2 | same as X2 |
| X2c step_ok kept, then crash | 4 | 2 | same as X2 |
| X3 after confirm | 4 | 1 | none: a confirmed step never reruns |

Record-first order gave the same table shifted (R0, R1, R1a, R2, R2b). Every row ended with
`{ hearings: 5, last: d5, recorded: 5 }`, the record `d1` to `d5`, 10 world keys, 0 conflicts, 0 States-ahead, at most
1 record-ahead. One new fact the trace missed: **after `step_ok` is kept the rerun still runs the body**, but its
writes are not folded ("the first answer stands", J7), so States match the record there.

X4 (changed move) and X5 (two copies) are in lessons 3, 4 and 5.

## Ranked lessons

### 1. steal: record-first plus Program's rerun holds after every cut

52 cut cases (2 orders by 3 record modes by about 9 cut points) plus three repeated cuts, on both Ledgers, passed the
four invariants above. The mechanism is exactly the package's: a confirmed step "never runs again", a cut one "runs
again", a tool's answer is "kept on the journal before the Effect ends", and a rerun "gets those answers back"
([Program glossary, Confirmed step](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/GLOSSARY.md);
[Tool.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Tool.ts)). A repeat append with the
same id and body is a resend that keeps nothing new
([Ledger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/Ledger.ts)). I also saw the
resend answer after the head had moved: a slow copy's `heard:d4` append came back a resend with the head at 5.

### 2. avoid: a record refusal left as a typed error

Variant `typed`: the record tool lists its refusal and the step lets it through. After a cut inside the tool and a
rerun that met `IdReused`, the step ended as typed `dropped`. The log "confirms its step and it never runs again"
([machine.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/machine.ts),
`Ended`). Then `d5` and `d6` each met `RevisionConflict`, each was dropped, States never moved, and the life ended
`ok` with 0 outputs. **The record kept 4 entries and the world got 4 more sends (8 to 12).** A hub that cannot record
kept acting. Only a defect ends the life ([step.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/step.ts),
`isTyped`). The record tool must `orDie` every Ledger refusal and the hub's steps must stay `E = never`. This makes
the earlier file's sentence "the hub's steps declare no typed error" a rule with a test, not a remark.

### 3. avoid: believing a rerun is a free drift alarm when the append is a tool

On a rerun the tool returns its saved answer and `execute` never runs, so the changed body is never sent to the
Ledger. The check compares the tool's name only
([tool.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/tool.ts), `runUse`:
`saved.tool !== tool.name`). Test: cut after the append and its answer, rerun with changed code. `tool`: life ends ok,
record holds the old body, States hold the new move's digest. **Silent drift.** `plain` (an append in the step body):
`IdReused`, the life ends. `checked` (the tool's answer carries a digest of the body it wrote; the step compares it to
its new move): a `flow/record-drift` defect, about 12 lines. The tool only sees a changed move when the cut fell
inside the tool, between the append and the kept answer (X2a). Temporal has the same blind spot on purpose: its docs
list "the input parameters" of an Activity among the changes that are safe on replay, while a changed Activity type or
ID is not
([Temporal, Workflow Definition](https://docs.temporal.io/workflow-definition)). Stripe goes the other way: "the
idempotency layer compares incoming parameters to those of the original request and errors if they're not the same"
([Stripe, Idempotent requests](https://docs.stripe.com/api/idempotent_requests)), which is the Ledger's `IdReused`.
Our tool is the Temporal kind, our Ledger the Stripe kind, so only an append that reaches the Ledger is the Stripe kind.

### 4. steal: write the record entry before the sends

Same cuts, changed code on the rerun (the change also changes the send text, so a new send is visible). "Use" counts the three actions of the order; in record-first, use 1 is the append:

| Order, mode | Cut after use 1 | Cut after use 2 | After all three | Verdict |
| --- | --- | --- | --- | --- |
| sends first, tool | r1 old, r2 new, record new, no error | sends old, record new, no error | record old, States new, no error | misses all of it |
| sends first, plain | r1 old, r2 new, no error | no error | `IdReused` | catches one of three |
| record first, tool | record old, both sends new, States new, no error | record old, r1 old, r2 new, no error | record old, States new, no error | misses all of it |
| record first, plain | `IdReused` before any new send | same | same | catches all |
| record first, checked | drift before any new send | same | same | catches all |

Sends-first gives half-and-half sends with no alarm, because the check (the append) comes after the sends it should
guard. Record-first puts the check ahead of the new effects. It also means **no send exists without a record entry**:
0 of 10 sends were uncovered in record-first, 10 of 10 had a window in sends-first. A hub that cannot record now never
acts, which is what [flow-recordtxn.md](flow-recordtxn.md) assumed of the other order. The price: the entry exists
before the sends do, so its body must say what the hub decided to send, never what the sends answered. A body field
like `sent.result` of `sent` or `resent` ([flow-provenance.md](flow-provenance.md) P2) differs between a first run and
a rerun (X1b ran one `execute` twice), so it would fail `IdReused` on the rerun. I did not test that field; the
reasoning follows X1b. Keep results out of the body. Sibling pattern: the transactional outbox writes the
message with the state and relays later, and says the relay "might publish a message more than once"
([Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html)). Record-first is that, with
the Ledger's resend rule as the dedup.

### 5. steal: a takeover needs nothing from the record, but the old copy still acts once

24 cells (2 orders, tool or plain, the old copy parked before the append, after it, or after its first use; the new
copy on the same code or upgraded). The old copy A is parked, not killed. A new copy B opens the same journal, reruns d4,
hears d5, and A is then released. In every cell A ended quietly. Its next journal save was refused (`IdReused` on its own
`step_ok` or `answered` entry, which B wrote first, or `RevisionConflict`), or in the cells where B was upgraded and A
was parked before its append, its record append was refused first. The process was taken over,
as [JournalLedger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/JournalLedger.ts) says:
"the older copy's next save is refused with `Journal.TakenOver`"). The record had no repeat and no gap. What A's record
append did:

- same body, parked before it: a **resend** (the head had moved to 5; the resend answered first).
- B upgraded, parked before it: **`IdReused`**, B's body stays.
- parked after it: A never reaches another append; its save is refused first.
- **`RevisionConflict` on the record never came from a takeover.** I could not build it with a pure move. It came only
  from a foreign writer (lesson 6).

What the fence does not stop: A's outside work between its last journal write and its next one. In 11 cells a send's
`execute` ran once per copy (for example `tool-2:d4` ran twice, A's run after B had finished). In 4 of those, with B
upgraded, the keyed world saw one key with two bodies (1 conflict). So sends must be keyed and the receiver must refuse a changed body, which today's `Tool` key
gives ([Tool.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Tool.ts)). At most one
`execute` and the plain effects of the body run after a takeover. Three cells are bad: B upgraded, plain append, A parked
after its append or its first use. B met `IdReused`, A was gone, nobody was left. That is X4 and X5 together; the policy must decide.

### 6. avoid: fencing the record append with States' revision

`expectedRevision` from `recorded.rev` never protected anything in the takeover cells (the journal fence and the
resend check already did). It poisons the hub when any other writer touches `runs/<id>`. Test: after `d3`, a person's
`note:1` entry; `d4` with the fence on States met `RevisionConflict`, and so did a second and a third life (the step
body began 3 times, each send went out once, the record gained nothing). With no fence: `d4` was recorded at revision 5
and all lives ended ok. A `started` entry written by init has the same effect unless init also sets `recorded` (I2
passes that way; with a foreign `started` and no `recorded`, the first step failed `RevisionConflict`). The Ledger's
resend check answers before the head check, so keeping a fence only matters when two different ids race, which a
single-writer hub with delivery-id ids does not do. Drop it, or read the head and say why.

### 7. steal: init cannot use a tool, but it can append plainly

A tool in init is a defect: `tool Send was used outside a step`, 0 sends, and the existing law says the same
([Tool.test.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/Tool.test.ts), U10; the
guard is `UsesKey` in [tool.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/tool.ts),
which an init's context does not hold). A plain append in init works: cut right after `started` was kept, the rerun
appended it again as a resend, the record read `started, heard:d1, heard:d2`, and States held `recorded: 3` because
init also set it. Init has no delivery id, so the id must come from args or be a fixed name. This answers the open
point in [flow-recordtxn.md](flow-recordtxn.md) lesson 11: `started` is an init append, not a first hearing.

### 8. open: after `step_ok` is kept, a changed move on rerun is harmless for `tool` and fatal for `plain` and `checked`

In that window (X2b, X2c) States already hold the first answer and the record agrees. A rerun with new code is noise.
`tool` passes it (States match the record). `plain` and `checked` kill the life with `IdReused` or drift, and rolling
the code back fixes it. So the stricter modes stop an upgrade that would have done no harm there. I do not know a way
for the body to tell whether `step_ok` is already kept. Open: accept the stop (loud, cheap to undo) or not.

### 9. open: tool or plain append

Plain is cheaper (1 append against 3 per step), detects a changed move on every cut, and needs the Ledger in the
step's requirements. The tool gives a saved answer, a typed error list and the package's fake for tests. The tool's
price is lesson 3. Lean plain, 70%: the one thing the tool added (a saved answer) is what hid the drift. This answers
the second open point at the end of [flow-recordtxn.md](flow-recordtxn.md).

### 10. steal: audit from one global order of appends

The four invariants are cheap because the test wrapper keeps one list of every append across both streams. States
never ahead is a loop over that list. It beats checking the end state, which would have passed a cut that was briefly
wrong. Keep this wrapper as the permanent law. It extends the package's stand-in `RemoteLedger` that "notes every
call" ([JournalLedger.test-support.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/JournalLedger.test-support.ts)).

### 11. open: a failing hub's policy after a drift

A drift is deterministic: the same rerun fails the same way each time (3 of 3 lives). Restarting it can only loop. The
way out was to put the old code back (that rerun succeeded and the record was whole) or to `fork` the run. This
agrees with [flow-versioning.md](flow-versioning.md) ("drift is an error, never a guess"), and means a supervised
restart on `flow/record-drift` should not retry; it should stop and say so. Not tested under a real supervisor.

## Per source area

### Program code (`kalfa/program`, commit `8ebecbdc0`)

Read whole: `recovery.test.ts`, `Takeover.test-support.ts`, `machine.ts`, `step.ts`, `internal/tool.ts`, `Tool.ts`,
`internal/ledger.ts` (the journal adapter), `JournalLedger.ts`, `laws/support.test-support.ts` and
`laws/tools.test-support.ts`. Per step the engine writes: the input message, an `applied` snapshot, one `answered`
message per tool use, `step_ok` (the writes), a `confirmed` entry, and `applied` snapshots, 9 appends for a two-send
step. The States change is the `step_ok` message, and `confirmed` is a separate write after it, which is why the
window "answered but not confirmed" exists and why a rerun there is noise. Takeover is `opened:<n>`; the old copy's
next write is refused.

### Ledger code (`kalfa/ledger`)

Memory and `node:sqlite` in memory gave identical results across all 127 lines of output. The resend-before-head order
shown in [flow-recordtxn.md](flow-recordtxn.md) probes P2 and P4 held on a real Program on both, which settles that
file's "memory only" limit for the SQLite case. Not run: better-sqlite3, the Cloudflare Ledger object.

### Durable execution docs

Temporal checks replay by the sequence of Commands and treats an Activity's input as changeable
([Workflow Definition](https://docs.temporal.io/workflow-definition); the mismatch rule is in
[Event History walkthrough](https://docs.temporal.io/encyclopedia/event-history/event-history-python)). Restate records
"both the operation and its result" in a journal and "skips completed steps"
([Restate key concepts](https://docs.restate.dev/foundations/key-concepts)). Both treat a saved answer as final, as our
`Tool` does. That is the right default for work and the wrong one for a record entry that must match the move.

## Proposals for our language

Every spelling is a placeholder. "Agrees" and "changes" name the earlier file.

### P1. The hub appends `heard:<delivery id>` first, then sends

Order inside a hearing: compute the move, append the entry, send, set States. The body holds what the hub decided and
no result, no clock, no random, no pid of its own. About 20 lines changed. *Changes* [flow-recordtxn.md](flow-recordtxn.md)
P1 (it said "after its sends") and D129. *Agrees with* its lesson 6 and with [flow-delivery.md](flow-delivery.md)
(keyed ids). *Conflicts with* [flow-provenance.md](flow-provenance.md) P2's `sent` list with a `result` per send:
that list must hold intended sends only, with results read from the child's answers stream.

### P2. The record write is a plain append in the step, and every refusal is a defect

Plain append, `orDie` on `IdReused`, `RevisionConflict`, `Unreachable` and `StorageFailed`; the hub's step type is
`E = never`, checked by a type test. If a tool is kept for its fake, its answer carries the body's digest and the
step compares (lesson 3). About 25 lines plus a type test. *Agrees with* [flow-recordtxn.md](flow-recordtxn.md) P1's
"declare no typed error", and makes it load-bearing.

### P3. No expected revision on the record append

Drop `expected: recorded.rev`. Keep `recorded: { id, rev }` in States for the boot check and for `why`, but do not use
it as a write fence. If a fence is wanted later, read the head first and test it with a foreign writer. About 5 lines
removed. *Changes* [flow-recordtxn.md](flow-recordtxn.md) P1 and D129 ("an expected revision from States").
*Agrees with* [flow-ledgercursor.md](flow-ledgercursor.md) lesson 1 for the answers (a revision in States) but not for
the record.

### P4. `started` is an init append; `ended` is the last hearing's own entry

Init appends `started` plainly under a fixed id, then sets `recorded`. Never a tool in init. *Resolves*
[flow-recordtxn.md](flow-recordtxn.md) lesson 11 and *agrees with* [flow-provenance.md](flow-provenance.md) P1 (four
entry types, one writer). About 15 lines.

### P5. The drift code is a stop, not a retry

`flow/record-drift` (placeholder) is a defect with both ids and both digests as its place. Supervised restart must not
retry it. Repair is code rollback or `fork`. About 20 lines with `@kalfa/diagnostics`. *Agrees with*
[flow-versioning.md](flow-versioning.md) and [flow-recordtxn.md](flow-recordtxn.md) P3; *adds* "do not retry".

### P6. Make the scratch tests the permanent laws

Keep the global-order wrapper and these rows: every cut of X0 to X3 in both orders; X2 three times; X4 at all five
points for `plain` and `checked`; X5 for same code and upgraded; a foreign writer; a typed refusal; init with a tool
and with a plain append; the cost row. About 350 lines in 2 files. *Agrees with* P5 of [flow-recordtxn.md](flow-recordtxn.md),
which asked for about 200.

### P7. Write both rules next to each other

"A child's answer exists only once its step is confirmed" ([flow-programlife.md](flow-programlife.md) P5) and "the
hub's entry exists before its sends and before its confirm, because its move is pure and the Ledger refuses a
different body". The second is also not the same as programlife P5's silent `IdReused` on the outputs stream: for
outputs a second write is dropped and logged; for the record it is a defect. About 10 lines in a pattern doc.

### Where this agrees and conflicts

| File | Agrees | Conflicts or changes |
| --- | --- | --- |
| flow-recordtxn.md | no transaction needed; the resend check answers before the head check; one entry per hearing; the cut table's outcomes; "hub's steps declare no typed error" | order (record first); the "free drift alarm" (only with plain or checked); the States fence; lesson 11 resolved |
| flow-provenance.md | one record, one `heard` per hearing, id from what was heard | the `sent` list's `result` cannot be in the body |
| flow-programlife.md | a confirmed step never reruns; first write wins on outputs | the hub's record must fail loudly on a different second write |
| flow-ledgercursor.md | the hub's own hearing order is the one order | no revision fence on the record |
| flow-versioning.md | drift is an error, never a guess | a drift stops the run; do not retry it |
| flow-migratememory.md | memory derived from a log; history check before `migrate` | none found; `migrate` as an input is a hub step, so a cut step has been rerun before it (not tested) |

## Updates for the index

- **C63:** the mechanism is settled with a test: record first, rerun repairs, 0 States-ahead, at most 1 record-ahead.
  Which one wins is still a design call, 65%.
- **Dec 72 (one record per run):** yes, 80% (was 70%). Add: written before the sends, plain append, no expected revision.
- **Dec 80 (record is truth):** the tests do not break it. They cannot make the two disagree except by a drift or a
  typed drop, and both are now stops. Still the owner's call.
- **D129:** change to record-first order, plain append or digest tool, every refusal a defect, no States fence. 80%.
- **D130:** keep. The one-read boot check was not run. 65% to 70%.
- **Topic `cutstep`:** done. Open follow-ups: lessons 8, 9 and 11, and the Cloudflare runner.

## What this cannot tell us

- **The Entity-shaped API.** This commit has the pipe-shaped `Program.make(name).pipe(Program.inputs(...))`. The journal,
  tool, step and takeover code under both is the same, but I did not run `Build.toLayer`.
- **A real flow program.** The hub here has one fixed move, two sends and one record. No gates, rounds, timers or fan-out.
  A multi-timer cut (`fireDue` running several steps) was not run; each step is its own entry by the same rule.
- **Cloudflare.** The runner object's `catchUp`, outputs write and the Ledger object were not run. The Ledger core is
  shared, but I only ran memory and `node:sqlite`.
- **The `recorded` boot check** ([flow-recordtxn.md](flow-recordtxn.md) lesson 7). States and the record agreed in
  every cut, so a check would have passed; whether it catches the typed drop (record at 4, `recorded` at 3, next
  delivery d5) is by reasoning only.
- **A body with a `result` field.** Lesson 4's warning is argued from X1b, not run.
- **A supervised restart under a real `Supervisor`.** "Deterministic drift loops forever" is shown by three plain lives,
  not by the supervisor's backoff.
- **Timing.** Cuts are at hold points and lost writes, not at random instants. A cut inside the Ledger's own append
  (the Ledger answers `StorageFailed` or `Unreachable`) is covered only by "the confirm write was lost".
- **Scale.** 5 hearings, 2 sends each. Nothing here measured a long run or a big body.

## Sources not read, or read only in part

No summarizing fetch tool was used. The Temporal, Stripe, Restate and outbox pages were fetched with `curl` and
stripped of HTML by a script, then searched for the quoted lines and a few paragraphs around them; each page was not
read front to back.

- Read whole in this round: the files listed under Program code, plus
  [Ledger.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/ledger/src/Ledger.ts) (the `append` and
  `RemoteLedger` parts) and `Errors.ts` (for constructing `Unreachable`).
- Read in part: `Program.ts` (`make`, `inputs`, `outputs`, `init` and their docs), `JournalLedger.test-support.ts` (the
  stand-in and `failureOf`), `Sqlite.test-support.ts` and `SqliteLedger.ts` (the `layer` and the driver port, to build
  the SQLite run), `Process.test-support.ts` (only the init-call note), and `Init.test-support.ts` (the first 60 lines).
- Not read: the engine's source (`@demlik/tea`), `Supervise.ts` and the supervisor laws, the Cloudflare runner and
  outputs code, `ProcessLedger.takeover.test.ts`, and the better-sqlite3 adapter.
- Earlier files read only where this file names them: [flow-recordtxn.md](flow-recordtxn.md) whole;
  [flow-provenance.md](flow-provenance.md) P1 and P2; [flow-programlife.md](flow-programlife.md) P5 and its "cannot
  tell us"; [flow-ledgercursor.md](flow-ledgercursor.md) by heading only; the index's C63, D129 and D130 rows.
- The scratch tests live in a throwaway copy outside the repo (3 files, 815 lines). They are not saved in the repo.
