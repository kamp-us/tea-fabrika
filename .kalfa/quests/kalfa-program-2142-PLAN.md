Plancheck-Version: 3

# Plan: @kalfa/program, takeover when the same process opens in a second place (ticket 2142)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`, its core and its ledger entry point. It is not
today's frozen version and not `next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2142. Its parent is
the settled protocol, https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, decision 0065 (processes follow OTP) and decision 0090 (read,
decide, append once with an expected revision). The branch `umut/t2142-takeover` is on origin/main at 660c2909a, with
2135, 2136, 2138, 2139 and 2140 merged. It lands as one pull request.

```ts
// The whole idea, as a sketch. Read against Effect 4.1.3, tea 0.31.0 (patched) and main; nothing was run.
// Two places open the journal of one process. Each open is counted on the journal itself.
const tab1 = yield * journal.open("tracker:1#7f3a"); // appends opened:1, owns the journal
// ... tab 1 runs steps ...
const tab2 = yield * journal.open("tracker:1#7f3a"); // reads, appends opened:2: the newest open owns it now
// tab 2's life boots on the log, and runs again the step tab 1 was on, if its message was saved.
// tab 1's next save conflicts, reads again, sees opened:2, writes nothing and throws:
//   Journal.TakenOver { key: "tracker:1#7f3a", open: 1, newest: 2 }
// so tab 1's life ends with exit reason `taken_over`: no restart, the Supervisor records `taken_over`,
// no down message, no exit signal to a link. The pid is never ended.
```

## Doubts, at the top

The owner is away. Each line is a call the lead can take or flip in the build brief. The ones under 80% come first.

1. **A kill that races a takeover (60%).** If a `kill` or a link's signal reaches the old copy before its next save,
   the old place ends the pid as `killed` and tells its monitors and links, even though the process lives on in the
   new place. Only a read of the journal could tell, and nothing reads it at a kill. This plan leaves it: the old
   place reports what it saw. Named in "What this cannot tell us". The other way, reading the journal on every end
   to check for a newer open, costs a Ledger read per end and is a guess at the new place's state.
2. **The old place after a takeover (65%).** The name's life there becomes `taken_over { last: pid }`: `whereis` answers
   none, the pid leaves the place's pid table without telling anyone, and a later start of the name in that place is
   a fresh start under a new journal key, as after `ended`. The monitors and links in the old place that point at the
   pid stay where they are and never fire there: they "stay attached" to a pid that now runs elsewhere. Making them
   fire when that pid ends in the new place needs the cross-place `exited` fact (2144) and a reader of it; that is
   the follow-up in doubt 4.
3. **The pid stays: this PR does the old side only (70%).** "A takeover keeps the pid" (0065) has two halves. The old
   place must never end the pid (no down message, no exit signal, no `exited` fact): this PR. The new place must run
   the process under the same pid: that needs the pid and the journal key of a process another place started, and the
   only record of those is 2144's `started` fact (https://github.com/kamp-us/tea-fabrika/pull/3300, not merged). So
   the new side moves to the follow-up in doubt 4. A raw run call opened in a second place mints a new pid: a raw run
   has no name in any table, so no monitor, link or fact ever saw its pid.
4. **The sweep of a dead place, and "a place takes over a process", is a follow-up ticket (75%).** Why not here:
   (a) it reads 2144's `started` fact (journal key, pid, place), which is not on main; (b) it adds a public call and a
   rule for when a place counts as dead, which has no answer yet: there is no node-down signal, and 2144's doubt 2
   says place names are not checked to be unique; (c) it is the half of "the pid stays" that doubt 3 leaves. This PR
   gives that ticket everything under it: a second open of a journal key takes it over safely, on both journals. The
   follow-up: "Program: a place takes over a process from another place, and sweeps a dead place's processes",
   blocked by 2144 and this ticket. Rough size: one call on `Process` (sketch:
   `takeover(spec): Effect<StartAnswer, never, Process>`) that reads the newest `started`, opens its journal key and
   starts the life with its pid, about 120 product lines plus laws.
5. **"A timer moves with the journal" is a law that waits for 2141 (75%).** 2141's plan
   (https://github.com/kamp-us/tea-fabrika/pull/3301) keeps timers in the program's Model, saved on the journal, and
   arms the earliest at boot. So the new owner gets the old owner's timers with no product code from this ticket. If
   2141 is on main when this build starts, the build adds law O10 below. If not, this PR leaves that acceptance box
   open with a link, and the lead files a follow-up "Program: law, a timer moves with the journal on a takeover",
   blocked by 2141, about 60 test lines and no product lines. Whichever lane merges second may also just add O10; the
   follow-up is there so the box is not forgotten.
6. **Raw runs of one program in one memory journal become one process (70%).** The memory journal today gives each
   open a new, empty place "whatever the name" (`Journal.ts`). The takeover laws must run on it (acceptance), so a
   second open of a key must find the first's log. So `Journal.layerMemory` keeps one log per key, as the ledger does
   (`journal/<key>`). A raw run's key is its program's name (2140's call), so two raw runs of one program under one
   memory journal now share a journal, and the second takes the first over. On the ledger this was already true, and
   it died instead (L11). Law I3 ("two processes of one program, side by side under one memory journal") is rewritten
   to start two children under two names, which keeps its meaning and matches the acceptance line "two processes of
   one program, each with its own journal". README's Init line "Two processes of one program each run their own" is
   reworded to say two process names.
7. **`TakenOver` is a defect, `Journal.TakenOver` (75%).** The journal throws it from the refused save; the life dies
   with it. The registry maps it to the exit reason `taken_over`, and supervise never restarts on it. A raw run call's
   stream fails with that defect, so an app that runs one raw sees why. A typed error would add a new error to every
   run call's type for a case only a second place can cause.
8. **Calls at 80% or more:**
   - The open record carries a random id beside its count, as today's version does (`packages/fabrika/src/program/
     storage.ts`, rule 3, "each `open` adds one and a random name"). Without it the Ledger's resend rule ("a resend is
     answered before the revision is looked at", `kalfa/ledger/src/internal/checks.ts`) would let two places that read
     the same head both "win" `opened:n`, since the same id and the same body is a resend (90%).
   - The open is recorded when the journal is opened, not lazily at the first save, so the old copy stops at its next
     save even when the new owner only reads at boot (85%).
   - Drop `JournalLedger`'s "one name open once per layer" lock. README says it was a stopgap: "Two apps on one ledger
     running the same name are not made safe yet: that is takeover, a later ticket." With takeover, a second open in the
     same layer is safe, and both journals then behave the same, so one law suite opens one key twice from one layer.
     L11 is rewritten to say so (80%).
   - The check before each save costs no Ledger call on the happy path. The journal's last read or last append already
     is the head; the expected revision makes the Ledger check it. Only a conflict costs a read, as 0090 says. An open
     costs one read and one append (90%).
   - The memory journal re-reads once on a conflict. In memory a conflict can only come from a newer open, so a second
     conflict in a row with no newer open is a defect that names the key, not a bound to tune (80%).
   - The open record has no place and no time. The place is on 2144's `started` fact, per life; a time in the open
     would invite comparing by clock, which the ticket forbids (80%).
   - A start taken over before it was ready answers `not_started { defect: { class: "TakenOver" } }`, since no pid was
     handed out (80%). It comes for free from 2136's `notStarted`.

## What changes, in one paragraph

Every journal open now counts itself on the journal: it reads the log, appends an `opened` record with the next count
and a random id, and keeps that count. A new internal wrapper sits between tea's store and the journal's text store. It
hides `opened` records from tea (tea's records are numbered as if the opens were not there), remembers the newest open
it has read, and before each write checks that the newest open is still its own. If it is not, it throws
`Journal.TakenOver` and writes nothing. Every write is appended with the head it last read, so a newer open's entry
makes the older copy's write conflict; the conflict makes tea read again, the wrapper sees the newer open and refuses.
Both journals use the wrapper: the memory journal moves to tea's fenced memory journal with one log per key, and the
ledger's text adapter learns the `opened` record (id `opened:<count>`, issue 1864). A life that dies of `TakenOver` ends
with the exit reason `taken_over`: supervise records a `taken_over` record and does not restart, and the registry takes
the pid out of its table without a down message or an exit signal.

## How others do it

- **Kafka, zombie fencing.** A producer with a `transactional.id` bumps the producer epoch when it starts; the broker
  then refuses every write of an older epoch with `ProducerFencedException`, and the old producer must close, not retry.
  This is the ticket's rule almost word for word: opens counted, the older copy refused and ended. (Kafka docs,
  "Transactions" and KIP-98, from memory, not re-read for this plan.)
- **Fencing tokens.** Kleppmann, "How to do distributed locking" (2016): a lock service hands out a number that goes up
  with each grant, and the storage refuses a write carrying a smaller one; a clock never decides, because a paused
  process wakes up believing it still holds the lock. That is acceptance line 1, "counted, never compared by clock".
  (From memory.)
- **EventStoreDB, expected revision.** Decision 0090 cites it: append with the revision you read, a conflict means read
  again and decide again. Here the decision is "is the newest open still mine?".
- **Erlang/OTP.** No exact match: a pid never moves between nodes. The nearest is `global`'s name clash on a net split,
  where a resolve function keeps one pid and kills the other. Decision 0065 already lists takeover as one of OTP's five
  differences: the pid is kept, so no link or monitor sees it. (OTP docs for `global`, from memory.)
- **Elm.** Nothing: one program, one place.
- **Our base, today's version.** `packages/fabrika/src/program/storage.ts`, rule 3: "The record counts the run's opens,
  and each `open` adds one and a random name. Each write through a handle first reads the record and checks that it
  still names this handle's open. A newer open has taken the run: the write fails with `Stale`." This plan keeps that
  rule and moves the check into the expected-revision append, which closes the window that rule's comment names ("there
  is a window between them").
- **Our base, main.** tea's event-sourced store already writes through `appendFenced` with the head it read, and on a
  conflict drops what it loaded and reads again (`@demlik/tea/persistence`, `createLogStore`'s `mutate` and `edge`).
  2140's ledger adapter (`internal/ledger.ts`) and guard already turn a conflict into "call again". The takeover is the
  one new decision inside that loop.

## Searched first

- `rg -il` for "takeover", "taken over", "taken_over", "fenc", "stale", "newest open", "open count" over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Read: decisions 0065, 0083, 0090; the
  glossary map. `kalfa/program/GLOSSARY.md` whole (Taken over, Place, Pid, Exit reason, Journal, Restart, Timer).
- Issues: 2142; 1765 and 1900 with every comment (1900's "one Ledger transaction" line is superseded by 0090: finding
  1); 1920; 1864 with its comments; the lead's calls on 2136, 2138, 2139 and 2144.
- Plans on in-flight branches: 2144's whole (`umut/t2144-facts-on-ledger`), 2141's timer storage
  (`umut/t2141-timers`), and the file lists of PRs 3300, 3290 and 3301.
- Code on main: `Journal.ts`, `JournalLedger.ts`, `internal/journal.ts`, `internal/ledger.ts`, `internal/process.ts`,
  `internal/supervise.ts`, `internal/registry.ts`, `internal/exit.ts`, `internal/schemas.ts`, `internal/self.ts`,
  `Supervisor.ts`, `SupervisorMemory.ts`, `ProgramTest.ts`, `laws/journal.ts`, `laws/support.ts`,
  `JournalLedger.test.ts` (L4 to L12), `JournalLedger.test-support.ts` (`standIn`), `Process.test-support.ts`
  (`keyedJournal`), `Init.test.ts` (I3), `README.md`.
- Packages: `@demlik/tea@0.31.0` dist, `persistence/index.js` (`createLogStore`, `mutate`, `read`, `reset`, the
  `invalid_ordering` check) and `mem/index.js` (`memoryJournal({ fenced: true })`); `@kalfa/ledger`'s `Ledger.ts`
  (`AppendOptions`), `EntryId.ts` (`child`), `internal/checks.ts` (resend before revision; same id, other body is
  `IdReused`).
- Helpers: tea's fenced memory journal; the Ledger's `child` and `EntryName`; 2140's `guardOf` and `standIn`. Nothing
  new from npm.

## The shape

### Public

```ts
// Sketch. kalfa/program/src/Journal.ts

/**
 * A save refused because the journal was opened again since this copy opened it: the newest open owns it. Nothing of
 * the save was written. A life that dies of it ends as taken over and is never restarted.
 */
export class TakenOver extends Schema.TaggedError<TakenOver, { readonly brand: unique symbol }>()(
  "TakenOver",
  {
    /** The key the journal was opened under. */
    key: Schema.String,
    /** This copy's open. */
    open: Schema.Int,
    /** The newest open the journal holds. */
    newest: Schema.Int,
  },
) {}

export class Journal extends Context.Service<
  Journal,
  {
    /**
     * Opens the journal under `key` for as long as the scope lasts, and counts the open on it: the newest open owns the
     * journal, and an older copy's next save is refused with `TakenOver`. A restart on the same open is no new open.
     */
    readonly open: (key: string) => Effect.Effect<Opened, never, Scope.Scope>;
  }
>()("@kalfa/program/Journal") {
  static readonly TakenOver = TakenOver;
  /** A journal in memory: one log per key, lost when the app stops. A second open of a key takes it over. */
  static readonly layerMemory: Layer.Layer<Journal>;
}
```

```ts
// Sketch. kalfa/program/src/Supervisor.ts: a third record.

/** A supervised process taken over: another place opened its journal, so it stopped here without a restart. */
export const TakenOver = Schema.TaggedStruct("taken_over", {
  program: Schema.String,
  process: Schema.String,
  /** The pid of the life that stopped here. It is not ended: the process goes on in the newer open. */
  pid: Pid,
  /** When it stopped here, by the app's clock. Never used to decide anything. */
  at: Schema.DateTimeUtc,
});

export const Entry = Schema.Union([Restart, Stop, TakenOver]);
```

`Process.ExitReason` already holds `taken_over`; `Process.Down`'s reason already leaves it out. Nothing else public
changes. `JournalLedger.Settings.conflicts` now also bounds the conflicts one open takes.

### Inside the package

```ts
// Sketch. kalfa/program/src/internal/owned.ts (new): the open count, between tea's store and a fenced text journal.

/** An open, as it is written on the log: its count on this journal and a random id, so two opens never share a count. */
const Opened = Schema.Struct({
  record: Schema.TaggedStruct("opened", { count: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)), id: Schema.String }),
});

/**
 * Counts one open on the log under `key`: reads it, appends `opened { count: newest + 1, id }` with the head it read,
 * and on a conflict reads again and counts again. Runs inside the guard, so a conflict is "call again", bounded as
 * the guard says, and a Ledger failure ends it as the guard says. Answers the owned journal for that open.
 */
export const claim = (journal: FencedJournal, key: string, guard: Guard): Promise<Owned>;

/**
 * The text journal one open sees. A read of the log reads the whole log, keeps the newest open, and gives tea only
 * its own records, numbered 1, 2, ... as tea wrote them. A write first checks that the newest open read is this one:
 * if not, it throws `TakenOver` and writes nothing; if so, it appends at the log's real head and answers tea in tea's
 * numbering. A record of the log that is neither tea's nor an open passes to tea, which ends the life on it (L10).
 */
interface Owned extends FencedJournal {
  readonly open: number;
}
```

- `internal/journal.ts`: every place is fenced and guarded. The unfenced branch of `lifeOn` goes. `fromJournal` takes
  the owned journal. `found` (did the life find records at boot) counts tea's records only, never an `opened` one.
- `Journal.layerMemory`: one `memoryJournal({ fenced: true })`, the log of key `k` under `journal/<k>`, `claim` on
  each open, a guard that calls again once on a conflict.
- `internal/ledger.ts`: `Frame` gains the `opened` case; `idOf` gives `child("opened", String(count))`, so the id is
  `opened:<count>` (issue 1864: built only from a Ledger fact). An `IdReused` on an `opened` append is answered as a
  conflict: another place took that count, so read again and count again. An `IdReused` on any other record stays a
  defect, as today.
- `JournalLedger.layer`: `open` is `claim` over `textOn`, with the guard it already builds. The `take` lock goes.
- `internal/exit.ts`: `classifyExit(exit, asked): ExitReason`. A die of `TakenOver` anywhere in the cause gives
  `taken_over`, ahead of every other rule; the rest is as today.
- `internal/process.ts`: each place a store call's failure ends a life (boot's `ready`, `dispatch`, and the run's
  `onError` for a save after its step ended) dies with what the journal threw, so `TakenOver` is the defect, never
  tea's wrapper around it. Today `storeDefect` does this for the first two; the build checks the third.
- `internal/supervise.ts`: in `catchCause`, a cause with a `TakenOver` die records `Supervisor.TakenOver` and fails the
  stream with the cause unchanged. No `restarting` hook, no policy step.
- `internal/registry.ts`: `Life` gains `{ _tag: "taken_over"; last: Pid }`. In `settle`, a reason of `taken_over`
  deletes the pid from `pids` and clears `current` without calling `exited`, so no link, no monitor and (after 2144)
  no `exited` fact. A start of that name later is a fresh start. Before ready, the start answers `not_started` as today.

## One value traced

The process `tracker:1`, started in place `tab-1` with journal key `tracker:1#7f3a`, on the ledger. Its stream is
`journal/tracker:1#7f3a`.

1. `tab-1` opens. `claim` reads the stream: empty, head 0, newest open 0. It appends `opened:1`, body
   `{ record: { _tag: "opened", count: 1, id: "a1" } }`, with `expectedRevision: 0`. Kept at revision 1. This open is 1.
2. The life boots. tea reads the log: the wrapper gives tea no records, head 0. tea writes its birth with expected 0;
   the wrapper sees newest open 1, its own, and appends at the real head, 1. Kept at revision 2; tea hears head 1.
3. Message `m1` arrives. Its message record lands at revision 3, its step's end at 4 (tea's 2 and 3).
4. Place `tab-2` opens the same key. `claim` reads revisions 1 to 4: newest open 1. It appends `opened:2`, id `b7`,
   with `expectedRevision: 4`. Kept at revision 5. Its life boots: tea gets birth, `m1`'s message and end, numbered 1
   to 3. Nothing is owed. The life is ready.
5. In `tab-1`, message `m2` arrives. tea appends its message with expected tea head 3; the wrapper's last read says
   newest open 1, its own, so it appends with `expectedRevision: 4`. The Ledger answers `RevisionConflict`, actual 5.
6. tea throws its conflict; the guard calls again. tea reads again: the wrapper reads revisions 1 to 5, sees newest open 2. tea decides again and writes; the wrapper throws `TakenOver { key: "tracker:1#7f3a", open: 1, newest: 2 }` and
   appends nothing.
7. The life dies with that defect. `tracker:1` is supervised, so supervise records
   `taken_over { program: "tracker", process: "tracker:1", pid, at }` and ends without a restart. The registry in
   `tab-1` sees `taken_over`: the pid leaves its table, its watcher gets no down message, its link partner no exit
   signal. `whereis("tracker:1")` in `tab-1` answers none.
8. `m2` never reached the journal, so it is not `tab-2`'s to run. Had `tab-2` opened while `m2`'s step ran (after
   `m2`'s message landed), `tab-2`'s boot would find that step unconfirmed and run it again: "the step it was on runs
   on the new owner".

The race in acceptance line 8: `tab-2` and `tab-3` both read head 4 and both append `opened:2` with
`expectedRevision: 4`. `tab-2`'s lands at 5. `tab-3`'s has the same id and another body (its id is `c9`), so the Ledger
answers `IdReused` before it looks at the revision. The adapter answers that as a conflict; `claim` reads again, sees
newest 2, and appends `opened:3` with `expectedRevision: 5`. `tab-3` owns the journal; `tab-2` is refused at its first
save. Had the body held no random id, `tab-3`'s append would have been a resend and got `tab-2`'s answer: two owners.

## Generators

- **(s) where the newer open lands, against the older copy's next save:** (s1) the older copy is idle between steps, so
  its next save is a message; (s2) inside step k after its message was saved, so its next save is the step's end; (s3)
  inside step k after a tool use's work ran, so its next save is the tool's answer; (s4) on a fresh key, during the
  first life's init, so its next save is the birth and the init's end. Each reaches a different store call.
- **(c) the clock between the opens:** unchanged; moved forward a drawn amount; moved back a drawn amount
  (`TestClock.setTime` to an earlier time), so a rule that compares by time picks the wrong owner.
- **(w) how a stale copy wakes:** the same life gets 1 to 3 more messages; a new life on the old open, as a supervised
  restart makes; either after a drawn (c) clock move. The new life's boot read already shows the newer open, so its
  first save reaches the ownership check with no conflict before it.
- **(m) a run of opens:** 2 to 5 opens of one key, each followed by 0 to 2 saves, with 0 to 2 saves tried by older
  opens between them.
- **(o) two opens at once on the ledger:** both read the same head before either appends; the loser's append is (o1)
  plain, (o2) resent after a lost answer, (o3) answered with an earlier `Placed`, as 2140's `Elsewhere` does.
- **(h) a held save on the ledger:** the older copy's append held after its read until the newer open and 0 to 2 of its
  saves landed, then let go; and (h0) a conflict with no newer open (2140's `Won`), which must read again and save,
  never be refused.
- **(f) an entry that looks like an open and is not one:** an `opened` frame whose count is 0, not a whole number, or
  repeats an earlier count. It passes the frame's tag check and reaches the open's schema.
- **(i) an `IdReused` on a record that is not an open:** a message append answered `IdReused` by the stand-in. It
  passes the "is it an open?" check and must stay a defect.
- **(n) two processes of one program:** two plain names; one a prefix of the other's parts (`a` and `a/b`); names that
  differ in one part; the same name started twice (a new key each start).
- **(p) the taken-over child's ties in its old place:** watched by a monitor or not; linked to a partner that traps or
  not; supervised or not; owing a restart at that moment or not.
- **(j) journals:** the memory journal, and the journal on the ledger over `@kalfa/ledger/memory`.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                   | Kind                                             | Inputs              | Plant (product code made wrong, and what turns red)                                                                                                                                                                                                                                   | File                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| O1, the newest open owns: for every (s) and (c), the older copy's next save is refused, nothing of it is written, and its life ends with the defect `TakenOver { open, newest }`, never `ProgramUnavailable`; the newer open's life runs the step the older copy was on once (when its message was saved) and its outputs and values equal a plain fold                                               | test, in the suite every journal passes, 50 runs | (s), (c), (j)       | decide the owner by a time in the open: red on (c) moved back; check ownership only at open: red, the older save is kept; map `TakenOver` to `ProgramUnavailable`: red; let tea see `opened` records: red, `invalid_ordering`; count an `opened` record as `found`: red on J10's span | kalfa/program/src/laws/takeover.ts                                     |
| O2, a stale copy waking cannot take it back: for every (w), each save of the older open is refused, the newer owner's values are unchanged, and a new open made after it owns again                                                                                                                                                                                                                   | test, in the suite, 50 runs                      | (w), (c), (j)       | count a new open at each new life of an old open: red; refuse only after a conflict, never on a read that shows a newer open: red on the new-life case                                                                                                                                | kalfa/program/src/laws/takeover.ts                                     |
| O3, opens are counted on the journal: for every (m), only the last open's saves are kept, every earlier open's tried save is refused, and the opens' counts run 1 to n                                                                                                                                                                                                                                | test, in the suite, 50 runs                      | (m), (j)            | keep the count in the layer, not on the log: red on the ledger rebuilt-layer case and on a second layer; let an open reuse the newest count: red                                                                                                                                      | kalfa/program/src/laws/takeover.ts                                     |
| O4, two processes of one program never take each other over: for every (n), both run their messages side by side to the end, each with what a plain fold of its own messages gives, and neither life ends with `TakenOver`                                                                                                                                                                            | test, in the suite and in the registry, 30 runs  | (n), (j)            | key the open count by the program's name or by the process name without its start id: red; on the ledger, key the open's id by the process name: red                                                                                                                                  | kalfa/program/src/laws/takeover.ts, kalfa/program/src/Takeover.test.ts |
| O5, the ledger's held save: for every (h), the older copy's append conflicts, it reads the stream once more, and is refused as stale; the stream holds only the newer open's saves after its open; with (h0) the copy reads again and its save is kept                                                                                                                                                | test, 50 runs                                    | (h)                 | treat every conflict as stale: red on (h0); skip the read after a conflict: red, refused on a stale view or saved over the newer open                                                                                                                                                 | kalfa/program/src/JournalLedger.test.ts                                |
| O6, two opens at once on the ledger: for every (o), the two opens hold different counts, exactly one of them is newest, each open's entry id is `opened:<count>`, and the older's first save is refused                                                                                                                                                                                               | test, 50 runs                                    | (o)                 | write the open with no random id: red on (o1), both own count n; build the id from a random value: red on the id; answer `IdReused` on an open as a defect: red on (o1)                                                                                                               | kalfa/program/src/JournalLedger.test.ts                                |
| O7, the log's open records are checked: for every (f), the life ends with a defect that names the stream before its first step and appends nothing; for every (i), the life ends with `IdReused` as its defect and is not retried                                                                                                                                                                     | test, 30 runs                                    | (f), (i)            | skip the open's schema: red on (f); answer every `IdReused` as a conflict: red on (i), the save loops to `ProgramUnavailable`                                                                                                                                                         | kalfa/program/src/JournalLedger.test.ts                                |
| O8, the pid stays in the old place: for every (p), on each (j), the taken-over child's exit reason is `taken_over`; no watcher gets a down message, no partner gets an exit signal or ends; the Supervisor holds one `taken_over` record with the child's program, name and pid and no `restart` or `stop` after it; `whereis` in that place answers none; a later start of the name is a fresh start | test, 30 runs per journal                        | (p), (j)            | send `taken_over` through `exited`: red, a partner ends; classify `TakenOver` as `defect`: red, a watcher gets a down message and supervise restarts; restart on it: red, a `restart` record                                                                                          | kalfa/program/src/Takeover.test.ts                                     |
| O9, a start taken over before ready: a child whose journal is opened again during its init answers `not_started { defect: { class: "TakenOver" } }`, on each (j)                                                                                                                                                                                                                                      | test, scenario per journal                       | (j), (s4)           | hand out the pid before ready: red                                                                                                                                                                                                                                                    | kalfa/program/src/Takeover.test.ts                                     |
| O10, a timer moves with the journal (only if 2141 is on main, doubt 5): a timer the older copy set fires once, on the newer owner, at its time, and never on the older copy                                                                                                                                                                                                                           | test, 30 runs per journal                        | (c), (j)            | drop the Model's timers at a new open: red                                                                                                                                                                                                                                            | kalfa/program/src/laws/timers.ts or the follow-up                      |
| O11 type: `Supervisor.Entry` is `restart`, `stop` or `taken_over`; `Journal.TakenOver` is exported from the root; `Process.Down`'s reason still leaves `taken_over` out                                                                                                                                                                                                                               | type                                             | none                | leave `TakenOver` out of `Entry`: red                                                                                                                                                                                                                                                 | kalfa/program/src/Supervise.types.test.ts                              |
| L11, rewritten: a second open of a key still open, in the same layer or another, succeeds and takes it over; the first open's next save is refused                                                                                                                                                                                                                                                    | test, 30 runs                                    | 2140's names        | keep the lock: red                                                                                                                                                                                                                                                                    | kalfa/program/src/JournalLedger.test.ts                                |
| L4, its table gains `opened:<count>`, an entry whose type is `opened`                                                                                                                                                                                                                                                                                                                                 | test, as before                                  | as before           | as before                                                                                                                                                                                                                                                                             | kalfa/program/src/JournalLedger.test.ts                                |
| I3, rewritten: two processes of one program, started as two children under two names on one memory journal, each run their own init once with their own args                                                                                                                                                                                                                                          | test, as before                                  | as before, plus (n) | keep a ran-init flag at module level: red                                                                                                                                                                                                                                             | kalfa/program/src/Init.test.ts                                         |
| Every other law, unchanged in meaning                                                                                                                                                                                                                                                                                                                                                                 | test                                             | as before           | as before                                                                                                                                                                                                                                                                             | kalfa/program/src/*.test.ts                                            |

All laws run on the memory journal or on `@kalfa/ledger/memory`, with `TestClock`. No law needs a host, a real process or
a signal. Issue 2146 runs the same suite over the Ledger's stub on Cloudflare later.

On laws that count Ledger calls or entries (L5 to L8, L10, L12): each open adds one read and one append before the first
life's own calls. The build adjusts a law's arithmetic only where it counts from the start of the stream, never its
meaning, and lists each such law in the PR body.

`laws/support.ts` gains a step ending that waits for a release (for (s2) and (s3)), beside today's `wait`.
`JournalLedger.test-support.ts`'s `standIn` gains two troubles: `Hold { at, until }` for (h), and `Reused { at }` for (i).

## Acceptance criteria and their laws

| Acceptance line                                                                                                                                        | Laws                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Opens are counted, never compared by clock; a stale copy waking up cannot take the process back                                                        | O1 (c), O2, O3                                                            |
| The older copy's save is refused and writes nothing; the step it was on runs on the new owner                                                          | O1 (s)                                                                    |
| `supervise`'s Schedule does not restart the older copy; the Supervisor records `taken_over`                                                            | O8                                                                        |
| The pid stays; no `Process.Down` is sent and no link fires                                                                                             | O8 (old side; the new side is doubt 3's follow-up)                        |
| A timer moves with the journal to the new owner                                                                                                        | O10, or the follow-up (doubt 5)                                           |
| The takeover rules are laws in `@kalfa/program/test`, and both journals pass them                                                                      | O1 to O4 in `suite`, run by `Journal.test.ts` and `JournalLedger.test.ts` |
| On the ledger journal, read, check, append once with the revision read; a conflict reads again (0090)                                                  | O5                                                                        |
| Two opens saving at the same time on the ledger's memory adapter; only the newest open's save is kept; the older ends taken over, not as a failed save | O5 (h), O6                                                                |
| The id of the entry that records an open is built from the open's count (1864)                                                                         | O6                                                                        |
| Two processes of one program, each with its own journal, never take each other over                                                                    | O4                                                                        |

## What sibling lanes need from this (merge points)

- **2144** (https://github.com/kamp-us/tea-fabrika/pull/3300): `settle` skips `exited` for `taken_over`, which matches
  2144's call that the `exited` fact refuses `taken_over`. Its `SupervisorLedger` builds an id per record kind: whichever
  lands second adds `taken_over:<pid>` there (a switch over `Entry` makes the type checker ask). Its doc rewording of
  "place" in `Journal.ts` and `JournalLedger.ts` touches lines this PR also edits.
- **2141** (https://github.com/kamp-us/tea-fabrika/pull/3301): timers ride the Model, so nothing to change; law O10.
  It edits `internal/process.ts`, `internal/supervise.ts` and `laws/journal.ts` near the lines this PR edits.
- **2137** (https://github.com/kamp-us/tea-fabrika/pull/3290): a send to a name whose life is `taken_over` in this
  place answers `NoProcess` here, as after `ended`, since the process no longer runs here. It edits
  `internal/registry.ts`'s `Life` and `start`, which this PR also edits.

## Files

| File                                                                   | Change                                                                            | Product lines expected |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------- |
| kalfa/program/src/internal/owned.ts                                    | new: `claim`, the owned text journal, the `opened` schema                         | about 110              |
| kalfa/program/src/internal/journal.ts                                  | always fenced and guarded; drop the unfenced branch; `found` counts tea's records | about +10, -30         |
| kalfa/program/src/Journal.ts                                           | `TakenOver`; `layerMemory` keyed, fenced, claimed; docs                           | about +45, -10         |
| kalfa/program/src/internal/ledger.ts                                   | `opened` frame and id; `IdReused` on an open is a conflict                        | about +15              |
| kalfa/program/src/JournalLedger.ts                                     | `open` claims; drop `take`; docs                                                  | about +8, -25          |
| kalfa/program/src/internal/exit.ts                                     | `taken_over` from a `TakenOver` die                                               | about +8               |
| kalfa/program/src/internal/process.ts                                  | each store failure dies with what the journal threw                               | about +6               |
| kalfa/program/src/internal/supervise.ts                                | record `taken_over`, no restart                                                   | about +15              |
| kalfa/program/src/Supervisor.ts                                        | `TakenOver` record, `Entry` of three                                              | about +22              |
| kalfa/program/src/internal/registry.ts                                 | `Life` case, `settle` branch                                                      | about +20, -5          |
| kalfa/program/src/index.ts                                             | export `TakenOver` with `Journal`                                                 | about +1               |
| kalfa/program/src/laws/takeover.ts                                     | new: O1 to O4                                                                     | 0 (test, about 380)    |
| kalfa/program/src/laws/journal.ts, laws/support.ts, ProgramTest.ts     | call the takeover laws in `suite`; the release ending; docs                       | 0 (test, about 50)     |
| kalfa/program/src/JournalLedger.test.ts, JournalLedger.test-support.ts | O5 to O7, L11, L4; `Hold`, `Reused`                                               | 0 (test, about 200)    |
| kalfa/program/src/Takeover.test.ts, Takeover.test-support.ts           | new: O8, O9                                                                       | 0 (test, about 330)    |
| kalfa/program/src/Init.test.ts                                         | I3 rewritten                                                                      | 0 (test, about ±30)    |
| kalfa/program/src/Supervise.types.test.ts, Package.test.ts             | O11; the export                                                                   | 0 (test, about 20)     |
| kalfa/program/GLOSSARY.md                                              | **Open** new; **Taken over** and **Supervisor** reworded                          | 0 (docs, about 12)     |
| kalfa/program/README.md                                                | a takeover section; the L11 line; Init's two-processes line                       | 0 (docs, about 25)     |
| .changeset/kalfa-program-takeover.md                                   | new                                                                               | 0                      |

Total product code: about 260 lines added, about 70 removed.

## Existing tools

tea's fenced memory journal and fenced event-sourced store do the expected-head append and the re-read; the Ledger's
`expectedRevision`, resend rule and `child` ids do the rest. The only new mechanism is the wrapper's "is the newest open
mine?" and its renumbering. No new dependency.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Open**: One time a process's journal is opened, counted from 1 on that journal itself. A restart on the same open
  is no new open; a second place opening the journal, or the app starting again, is one. The newest open owns the
  journal. _Avoid_: epoch, generation, lease, fencing token, session, handle.
- **Taken over** (reworded): How a process stops in one place when its journal is opened again somewhere else. The
  newest open owns the journal, counted by opens and never by clock; the older copy's next save is refused, nothing of
  it is written, and it stops there with the exit reason `taken_over`, without a restart. The pid is not ended, so no
  link and no monitor sees it. _Avoid_: Kicked, evicted, stale (today's version's word).
- **Supervisor** (reworded): "records each restart, each stop and each takeover".

## Settings

`JournalLedger.Settings.conflicts` (default 5) now also bounds one open's conflicts in a row. No new setting: the
memory journal's single re-read is a rule, not a limit (doubt 8).

## What fact is lost if not recorded now

- Each open, its count and its id: recorded, on the journal itself.
- Which place opened, and when: not recorded on the open. The place is on 2144's `started` fact, per life, and the
  Ledger stamps `arrivedAt` on every entry. A reader who wants "who took it over" joins the two. If 2144 does not land,
  this is the fact to revisit.

## Size

1. **The journal owns its opens.** `internal/owned.ts`, `internal/journal.ts`, `Journal.ts`, `internal/ledger.ts`,
   `JournalLedger.ts`, `index.ts`, with `laws/takeover.ts` O1 to O4, L11 and L4 rewritten, I3 rewritten, and the
   support for them. `internal/exit.ts` and `internal/process.ts` too, so a taken-over life already ends cleanly as a
   defect named `TakenOver`. Lands whole: every older law green. About 3 agent hours.
2. **The ledger's races.** `standIn`'s `Hold` and `Reused`, O5 to O7. About 1 agent hour.
3. **How a taken-over life ends.** `internal/supervise.ts`, `Supervisor.ts`, `internal/registry.ts`, O8, O9, O11. About
   1.5 agent hours.
4. **Words.** Glossary, README, changeset. O10 if 2141 is on main. About 0.5 agent hours.

## What this cannot tell us

- Nothing was built, type-checked or run. tea was read from its built `dist`, not its source; the renumbering rests on
  reading that `read()` always starts from 0 after `reset()` and that a frame's own seq is tea's count.
- A kill racing a takeover (doubt 1) reports `killed` in the old place for a pid that lives on.
- Monitors and links in the old place never fire when the pid later ends in the new place (doubt 2). That needs the
  follow-up and 2144.
- An idle older copy keeps answering `whereis` in its own place as live until its next save. On the ledger, 2144's
  registry reads the newest `started`, which the follow-up writes.
- A message the older copy took from a memory mailbox and could not save is lost there. On the ledger runner, inboxes
  are on the Ledger and the new owner reads them.
- Each open adds a read of the whole stream, and every conflict re-reads the whole stream too (finding 2).
- 0090's known doubt, "if takeover must see two streams at once": traced here, it reads one stream, the journal's.
  The doubt can be closed.

## Open questions

None for the owner. Every line in "Doubts" is a call the lead can take or flip. Nothing here is seen by a person, runs
on the owner's Mac, or costs money.

## Findings

1. **Issue 1900's answer still says "one Ledger transaction".** Its comment, copied onto 1765, reads "On a ledger
   journal, the takeover check and the save are one Ledger transaction, as decision 0083 does for CI. So `JournalLedger`
   needs a Ledger with `transaction`". Decision 0090 replaced that with read, decide and one conditional append, and
   2140 built `JournalLedger` on the `RemoteLedger` alone. A reader of 1900 alone is misled.
2. **The journal reads the whole stream on every re-read.** tea's `createLogStore` calls `reset()` and then
   `journal.read(key, projection.version)`, where `version` is 0 after the reset
   (`@demlik/tea/dist/persistence/index.js`, `read`). So each boot and each conflict reads the stream from revision 0,
   and the cost grows with the journal. Not new here, but takeover adds one such read per open.
3. **`keyedJournal` in `Process.test-support.ts` will duplicate the memory journal.** Once `Journal.layerMemory` keeps
   one log per key, the test helper that "keeps one place per name" does the same thing, except that it hands back the
   same open instead of a new one. Its two users (`Process.test.ts`, lines 521 and 767) could use the plain layer.
