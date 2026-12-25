# One caller, Notes replaced under it

Run by the research director, alone, on the joined kernel, for
[the replacement request](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8054566504). 45 tests, all pass, two runs in a row. Nothing outside `lab/` changed.

## The answer

1. **The proposal holds on the given trace.** A connection that reads the active notes at the scan, saves the scan and
   the reading together and hands both to Brief passes all three predictions: the hand-over that is tried again still
   matches the archived note, a fresh scan of the same change misses, and a fresh scan after Undo matches again. One
   lost acknowledgment gives two hand-overs, one kept message and one announcement.
2. **A simpler rival does the same on everything but one prediction.** Brief hears the scan and asks for the notes
   itself. It is 8 rows a scan where the connection is 12, it needs no new kind of wiring, and both of its wiring lines
   are in fabsh's grammar today. The stop the trace asks for cannot be made in it: the reading and what Brief says are one
   saved step, so there is never a saved reading that Brief has not got.
3. **Replacing Notes in place keeps the caller fixed.** New code that opens the same record keeps the data, the issued
   ids and the replies on record. The same message sent again runs nothing and gets its first reply, across another
   search and across another layout of the saved data.
4. **Replacing Notes by a fresh process under the same name breaks it, silently.** This is how the first pack moves to a
   changed Notes today. The smallest counterexample is four lines and one replacement: a save that is sent again under
   its old id brings an archived note back, and Brief matches it.
5. **Undo is the one part of the contract that did not survive a replacement in place.** After a change of layout, Undo
   of an edit made before the change is refused. It is a refusal, and the scan after it does not match.
6. **A caller can tell an unavailable notebook from an empty one in two cases of three.** Nothing runs under the name,
   or the start was refused: told apart. A fresh process that is not filled yet answers with an empty list: not told
   apart, and Brief says no note is about a path that has one.
7. **With one message a file, as the installed draft's Watch sends, one scan cannot keep to one reading and the next see
   the archive, unless a message says which scan it is of.** That is one field more in Watch's event, and no batch is
   needed. [The per-file trace](#the-per-file-trace) has the first failing trace and the passing control.

My recommendation is in [the last section but one](#the-smallest-contract-that-survived). I am fairly sure of points 3
to 6, which do not depend on which design is chosen. I am less sure which of the two designs is better: they differ in
one thing a person can see, and that is a product decision.

## The caller

[`caller.ts`](./caller.ts). These lines, in this order, in every run. Not one of them differs between a design, a
replacement or a retry.

```text
notes as mine
@mine save --text "the total is wrong in src/cart.ts"
watch --folder repo as tree
brief as today
@tree scan
@mine archive --id 1
@mine undo
```

Every line is in fabsh's grammar as it stands: a start and a typed input. None was run in an installed fabsh. The harness
([`test/world.ts`](./test/world.ts)) reads them as fabsh would: the word names a program of the pack, and the name after
`@` is looked up when the line is sent. A replacement changes the pack, or what the name stands for, and no line.

For comparison, the caller **before**: moving to a changed Notes in today's pack
([`reference/first-pack/README.md`](../../reference/first-pack/README.md)) costs the caller five lines and a new name in
every line after them.

```text
notes2 as better
@mine: found -> @better.take { notes: notes }
@mine find --text ""
@better: found -> @today.heard { text: text, notes: notes }
disconnect @mine: found -> @today.heard { text: text, notes: notes }
```

## Three designs, and what is wiring in each

|                                     | Control                                               | Proposal: a connection reads                                                                     | Rival: Brief asks                                                                                                                     |
| ----------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Programs                            | the joined kernel's Notes, Watch and Brief, unchanged | the same Notes, [a Watch with no timer](./programs/Watch.ts), [`BriefLook`](./programs/Brief.ts) | the same Notes and Watch, [`BriefAsk`](./programs/Brief.ts)                                                                           |
| Where the notes Brief uses are kept | Brief's own copy, from the last full search           | in the connection's record, with the scan                                                        | in Brief's record, as the answer to its own request                                                                                   |
| Authored code for the join          | none                                                  | none                                                                                             | 12 lines in Brief: one request and a named role                                                                                       |
| Wiring                              | two event edges                                       | [`wire/Join.ts`](./wire/Join.ts), 45 lines, a process of its own                                 | one event edge and one role                                                                                                           |
| In fabsh today                      | both edges                                            | **no**: no edge reads an output                                                                  | the edge yes. The role is in the grammar (`with { notebook: @mine }`), and nothing shows a pack program reading an output through one |
| Savers                              | 3                                                     | 4: the connection has its own record                                                             | 3                                                                                                                                     |

The proposed line for the connection would be something like
`@tree: scanned -> @today.look { changes: changes, notes: @mine.active }`. That is **proposed syntax**. It is not in
fabsh, and I did not add it.

No program here imports another program's implementation. Brief imports two schemas, `Note` and `Change`. Each program
saves alone, and no step spans two of them.

## The control breaks first, twice

The trace says: connect Brief late, scan once by hand, no timer, no replay, no search before.

- **Nothing arrives.** A scan by hand says `scanned` with a list of changes. Brief takes `changed`, one path at a time,
  and only the timer says that. The types refuse the edge ([`test/types.ts`](./test/types.ts)), and no fabsh edge turns
  one list into many messages. The test pins that Brief hears nothing.
- **A wrong answer, with no refusal.** Give Brief the timer's event after all, with no search before. Its own copy of the
  notes is empty, and it cannot tell "empty" from "never filled". It says `unmatched src/cart.ts`.

The control is healthy only with what the trace forbids: a full search first, and the timer's event replayed from the
start.

## The trace, on the two designs

Healthy first: with no search and no timer, both designs match the first scan, call the same scan again a repeat, find
no note for another path and tell a new change again.

| Step of the trace                                                       | Proposal                                          | Rival                                                       |
| ----------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------- |
| Stop with the scan and the reading saved, before Brief has them         | made: the connection's record holds both          | **cannot be made**: one step holds the answer and the event |
| Archive, reopen, the hand-over is tried again                           | `matched src/cart.ts [1]`, from the saved reading | nothing is pending                                          |
| A fresh scan of the same change                                         | `unmatched`                                       | `unmatched`                                                 |
| Undo, then a fresh scan                                                 | `matched [1]` again                               | `matched [1]` again                                         |
| One acknowledgment lost                                                 | 2 hand-overs, 1 message kept, 1 announcement      | 2 reads, 1 announcement                                     |
| Rows and bytes a scan adds ([`results/cost.json`](./results/cost.json)) | 12 rows, 1,494 bytes                              | 8 rows, 989 bytes                                           |
| What a read leaves with Notes                                           | nothing                                           | nothing                                                     |

Then I took one assumption away from each.

- **Proposal, the connection itself is down at the scan.** It hears the scan when it comes back, reads then, after the
  archive, and Brief's first telling is `unmatched`. So the reading is not "the notes at the scan". It is "the notes
  when the connection got to it", kept from then on.
- **Rival, Brief is down at the scan.** The same: it reads when it comes back and says `unmatched`.

So the two differ in one thing a person can see. When Brief is down and the connection is up, the proposal tells the
change with the notes as they were near the scan, and the rival with the notes as they are when Brief returns. Neither
is wrong. Which one a person wants is a product decision, and it is the whole price of the fourth saver.

## Notes replaced

Each row is run on both designs, with the same result.

| How Notes is replaced                                                   | The caller       | What breaks                                                                                                                                                                                |
| ----------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| In place, the same saved states, another search                         | fixed, all holds | nothing. A lost reply to `find` comes back as it was, though it is not true now                                                                                                            |
| In place, another layout, with the lines that carry the data over       | fixed            | **Undo of an older edit is refused** (`cannotUndo`, of `archive`). Data, ids and replies on record hold. An edit made after the change goes back as before                                 |
| In place, another layout, without those lines                           | fixed            | the start is refused and names the lines to write. The caller is told `@mine is not running`, Brief says `unavailable`. Declining is free: the old code opens the same data and Undo works |
| A fresh process under the same name, filled from what the old one shows | fixed, and wrong | five things, below                                                                                                                                                                         |

A fresh process can be filled only with what the contract shows, the active notes. What it cannot be given is what
breaks:

1. **A silent wrong write.** The first save is sent again under its id, as a sender does when a reply was lost. The new
   process has never seen that id and saves the note again. The archived note is active, and Brief matches it.
2. **One message, two answers.** The archive sent again under its id says `missing`. A `find` sent again gets another
   reply and runs a second time.
3. **Undo has nothing to take back.** It says so.
4. **The ids are new.** With two notes, the one that was id 2 is id 1 now. Brief tells one unchanged note about one
   unchanged change twice, and the caller's `--id 2` finds nothing.
5. **Not filled yet reads as empty.** Brief says `unmatched` of a path that has a note.

### The smallest counterexample

```text
notes as mine
@mine save --text "the total is wrong in src/cart.ts"     # message id line-1
@mine archive --id 1
        (Notes is replaced by a fresh process under the name `mine`)
@mine save --text "the total is wrong in src/cart.ts"     # line-1 again: its reply was lost
```

The note is active again. No line of the caller changed, nothing was refused, and no program has a bug. Test: "SMALLEST
COUNTEREXAMPLE" in [`test/replace.test.ts`](./test/replace.test.ts).

## The per-file trace

Added after [the change of 03:44 UTC](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8055000543). The
installed draft's Watch says one `changed { path, change }` for each file, and `change` is the commit, so two scans of
one commit say the same fields twice. The sections above assume one batch a scan. They stand for a batch.

[`programs/PerFile.ts`](./programs/PerFile.ts) has the three programs in the draft's shape, with a fake source of commits.
[`test/files.test.ts`](./test/files.test.ts) runs the trace: two notes, about `src/cart.ts` and `src/main.ts`. One scan
names both paths. Note 2 is archived between the two deliveries. Everything reopens. The same commit is scanned again.

The caller, [`caller-files.ts`](./caller-files.ts). `@eye scan` is fixed. One line differs by where Brief gets the notes:

```text
notes as mine
brief as today                              # or: brief with { notebook: @mine } as today
@mine: kept -> @today.heard                 # only with the first
watch --branch main as eye
@eye: changed -> @today.changed
@mine save --text "src/cart.ts rounds the total wrong"
@mine save --text "src/main.ts starts too slowly"
@eye scan
@mine archive --id 2
@eye scan
```

**Checked how:** the test reads every line with the product's own reader (`kalfa/fabsh`, `read`) and expects no fault.
That checks the grammar. It does not check the lines against the programs, and none ran in an installed fabsh. The same
reader refuses the proposed edge that reads an output.

| Brief                   | Where its notes come from                         | First scan                              | Second scan, same commit  | Readings  |                                                               |
| ----------------------- | ------------------------------------------------- | --------------------------------------- | ------------------------- | --------- | ------------------------------------------------------------- |
| `copy`, the draft's own | its copy, fed by `kept`                           | cart with note 1, **main with no note** | repeat, repeat            |           | **fails**: two readings in one scan                           |
| `each`                  | asks at every message                             | cart with note 1, **main with no note** | repeat, repeat            | 2, then 4 | **fails** the same way                                        |
| `commit`                | asks once a commit                                | cart with note 1, main with note 2      | **repeat, repeat**        | 1, then 1 | **fails, in silence**: the next scan does not see the archive |
| `guess`                 | asks once a scan, and guesses where a scan begins | cart with note 1, main with note 2      | repeat, main with no note | 1, then 2 | passes this trace                                             |
| `scan`                  | asks once a scan. Watch says which scan           | cart with note 1, main with note 2      | repeat, main with no note | 1, then 2 | **passes**                                                    |

**The first failing trace** is the first row, with the existing messages and the draft's own Brief:

```text
@today changed --path src/cart.ts --change c1      (the edge's first delivery)   -> matched, note 1
@mine archive --id 2
@today changed --path src/main.ts --change c1      (the edge's second delivery)  -> no note is about it
```

In that row the two deliveries were made by hand, as the very messages the edge carries, so that the test could stand
between them. In the other rows the scan is real, and the archive is made while a reading is on its way.

**Why the existing messages cannot do both.** The second message of the first scan and the first message of the second
scan have the same fields. To keep one reading through a scan, Brief must reuse on the first of those. To see the archive
in the next scan, it must read again on the second. Nothing in the message tells them apart.

**Two ways out, and a batch is not needed.**

- **Say which scan.** Watch adds one field, a number that goes up with each scan. The edge line does not change, since
  an edge carries every field. Brief keeps one reading under that number. This is the last row. It costs Watch's event
  one field, and a path typed by hand then needs `--scan` too.
- **Guess.** A scan never names a path twice, so a path that comes again, or another commit, is a new scan. It needs no
  change to Watch and passes the trace. **It is wrong in silence with the walkthrough's own fixture line:** type a path
  by hand, archive a note, scan. The typed path is taken for the start of the scan, and the scan is told with a reading
  from before the archive: `matched src/cart.ts`, with a note that is archived. With the scan's number in the message
  the same lines are right.

**The lost acknowledgment.** The joined kernel's edge keeps only where it began. At every reopen it hands over every
message since then again, and Brief's inbox knows each by the place of its event in the sender's record
(`event:eye-changed:3.0`), not by its fields. After the reopen, in all five rows: no message more is kept and nothing more
is said. And the second scan of the same commit is delivered, though its fields are the same, because its place is
another one. An inbox that knew a message by its fields would drop it. I did not look at how the product's edge names a
delivery.

**What I would do:** add the scan's number to Watch's `changed` and key Brief's reading by it. Why: it is the smallest
change that passes, it keeps the per-file messages and the edge line, and the guess that needs no change fails on a line
the walkthrough already has. What it costs: one field in a contract, and a rule that messages of one step say which step.
How sure: fairly. One trace, one kernel, a fake source.

## Unavailable or empty

| What is under the name                 | A read of the active notes | Brief says           |
| -------------------------------------- | -------------------------- | -------------------- |
| A notebook with no notes               | an empty list              | `unmatched`          |
| Nothing runs                           | fails, with the reason     | `unavailable`        |
| A start that was refused               | fails, with the refusal    | `unavailable`        |
| A fresh process that is not filled yet | an empty list              | `unmatched`, wrongly |

The first three hold in both designs, because both read through the name and neither keeps a copy. The control cannot
tell any of them apart: its copy is empty in all four.

## The smallest contract that survived

1. **A program's contract is its inputs with their replies, its events and its outputs.** Both designs and three of the
   four replacements needed nothing more from Notes.
2. **A name stands for one record for its whole life.** To replace a program is to open the same record with new code,
   and the open is refused unless the new code can read what is saved. This is what keeps "the same message gets the same
   reply" true. A fresh process under an old name is a new program to every caller, and the caller's lines hide that.
3. **Whoever uses a reading saves it in the step that uses it.** Both designs do this and both pass. A connection that
   reads is one way to have it, and a program that asks is another. The contract does not need the first.
4. **A read through a name fails when nobody answers.** It is the only reason Brief could say `unavailable`.
5. **Undo does not survive a change of layout, and says so.** If it should, that is a rule about private history, and
   it is not in the contract today.
6. **Several messages from one step say which step they are of.** Without it a receiver cannot keep one reading for
   the whole of a scan and take a new one for the next.

What I would do, and why:

- **Take the rival as the first form to build, and keep the connection that reads as a later addition.** Why: it is the
  same on every test but one, it costs a third less to keep, it adds no saver and no new syntax. What it costs: 12 lines
  in each program that joins, and a scan heard while that program is down is told with later notes. How sure: fairly.
  It rests on one program pair and a role that fabsh has in its grammar and that I did not see run.
- **Do not let a start line reuse a name for a fresh process.** Why: it is the only thing here that wrote a wrong value
  with no refusal, and it is what today's pack does by hand. What it costs: a replacement that cannot read the old
  record must be refused or take a new name, as the kernel already does. How sure: sure of the failure, fairly sure of
  the rule.

## Run it

From `lab/`:

```sh
node candidates/joined/setup.mjs && node findings/replace/setup.mjs
npx tsc --noEmit -p findings/replace      # checks test/types.ts too
npx vitest run findings/replace           # 45 tests, about 6 seconds
```

## What this cannot tell us

- **Nothing ran in an installed fabsh.** The harness reads seven lines with two patterns. Where I say a line is in
  fabsh's grammar, I read the guideline, and I did not run the line.
- **Whether a pack program can fill a role and have an output read through it.** The grammar has `with`. The rival
  depends on it, and this lab gave the role by hand.
- **Permission.** The proposal says an authorized connection. Nothing here checks who may read whose output.
- **A general connection that reads.** `wire/Join.ts` is written for one pair of shapes. A general one is kernel or
  host code, and I did not write it or measure it.
- **The engineering chief's own API.** These programs use the joined kernel's inputs, replies and views. They map one
  to one onto operations and outputs, and they are not his code.
- **A read while a write is in flight.** Every read here is of saved state between steps.
- **The product's own edge.** The per-file deliveries of the draft's Brief were made by hand, the other Briefs ran on
  the joined kernel's edge, and I did not run the case where Brief is down at the scan and two edges race to it.
- **More than one machine, a real Git, or a long history.** One process each, a fake provider that returns one change,
  and at most three scans.
