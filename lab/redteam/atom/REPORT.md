# Second opinion on "atom"

**Verdict.** On its main road the model is sound: one live copy, an atomic store, one version of the code. There it
passes the whole shared suite, C1 to C6, at 100 seeds. Off that road it loses data without saying so. I have 28
counterexamples. Some are shallow bugs, and three small edits repaired four of them. Four are properties of the model,
and no small edit cures them:

1. **Nothing stops a second live copy.** An answered step is overwritten.
2. **The default of a state is code, not data.** Undo after the builder's own migration trick deletes every note, durably.
3. **Old events must be readable for ever.** Rename one event and the process's whole event stream dies.
4. **The first atom touched under a key decides how the key is read.** With a name clash, order of use picks the winner,
   which the owner ruled out.

**Keep the reading side, not the writing side.** The same views, families and registry per process ran on a SQLite step
engine in 63 lines, and there the upstream defaults the builder had to work around do no harm to a state.

How sure I am: every row below is a test. The split between "shallow" and "property" is my judgment. For the four
shallow ones I tried the fix.

## The shared suite

`conformance.test.ts`, over real files, each record written whole. Every `get` and every `set` counts as a storage call.
A step makes exactly **one** storage call, its write, and reads nothing. I checked that: a kill armed at call 1 fired on
80 of 80 operations.

| | Property | Result |
| --- | --- | --- |
| C1 | says what the reference says | holds, 100 seeds, with Brief guarded (see below). **As built: 11 of 25 seeds part**: 1, 3, 5, 6, 8, 10, 12, 17, 20, 21, 22 |
| C2 | a stop after any step is no stop | holds, 100 seeds |
| C3 | the same input twice, at once or later | holds, 100 seeds |
| C4 | a kill at storage call 1, 2, 3 or 4 | holds, 25 seeds for each call |
| C5 | a hundred saves at once, two processes apart | holds |
| C6 | a note id is never given twice, undo included | holds, 100 seeds |

The adapter can fail: with ids left off, the repeat check fails on 4 of 4 seeds, and with the last record dropped at a
kill, the stop check fails on 4 of 4. At 250 seeds C1 and C3 ran into the suite's 20 second limit, with no parting seen,
so I claim 100.

Where the prototype chose otherwise than the suite:

- **Brief keeps any `found`, also a search's. A defect.** The SPEC says "the full list". After a search for "tea", Brief
  forgets the note about `a.md`. The guard is one line, but it reads a field (`text`) that the input's schema does not
  declare. It works only because a connection hands over the raw event without decoding it.
- **Undo leaves the id sequence out. Defensible,** and it is why C6 holds.
- **There is no way to ask whether a connection has caught up.** The adapter compares record ids on disk.

## The twelve questions

| | Builder | My verdict | Smallest counterexample |
| --- | --- | --- | --- |
| T1 all or nothing | holds | **broken**, shallow | `write`: "a value its schema refuses still commits, without that value". Also "a page whose view throws", "`Schema.Json` state changed in place" |
| T2 crash at every point | holds | **confirmed on an atomic store, broken otherwise** | C2 and C4 hold, and so does SQLite under SIGKILL. `torn`: on upstream's own file store a kill leaves half a record. `copies`: "a restart while the old copy still waits" |
| T3 interruption | holds | **confirmed** | The builder's T3b interrupts right after the fork and accepts either outcome, so it can pass without testing the write. I interrupted while the write was suspended, before and after it landed: whole both times |
| T4 concurrency | holds | **confirmed for one copy, broken for two** | `copies`: "the same process opened twice". `write`: "a step taken inside a step", "a fiber a handler leaves behind" |
| T5 restart in a host call | holds for a read | **weaker** | The old copy, back from its host, writes over the new copy's answered step |
| T6 same message twice | holds with an id | **confirmed**, broken after an event is renamed | 50 at once are one step. `evolve-undo`: "an old message comes again after the upgrade" dies |
| T7 evolution | a, b, c, d, f hold | **a confirmed. b, c, e, f weaker** | See "Evolution" |
| T8 identity | holds but for a clash | **confirmed, and the clash is worse than told** | "Which one works depends on which is touched first". Also `team` + `a/b` and `team/a` + `b` are one process on disk |
| T9 undo | holds | **confirmed alone, broken in company** | See "Undo" |
| T10 types | holds but for events | **weaker** | `connect` is typed as never failing, by a cast, but its fiber can fail and stop. `number` hides an `Int` from tsc, and T1 then drops the value |
| T11 slow step | holds as designed | **confirmed** by reading the test. I did not try to break it | |
| T12 time | holds | **weaker** | "one busy moment of the store, and Watch never scans again until a restart" |
| Law 1, a stop is no stop | holds | **broken**, one shallow case and one property | `write`: "an atom with its own `write`" (shallow). `evolve-undo`: "one leftover write to the old state" (property). The builder's test compares the bytes, and in memory only the id counter. Both cases show in memory, in states it does not look at |
| Law 2, no repeated outside work | holds after the record | **confirmed as told** by reading the tests | |

## The fourth default, and what else upstream does

The builder found three upstream defaults that are wrong on a server and guessed at a fourth. It is this:

**`Hydration.dehydrate` skips a value it cannot encode** (`Hydration.ts`, `encodeOrSkip`). The kernel builds the record
from that list. So a step that sets `title` and halves an `Int` count from 1 to 0.5 succeeds, says its event and saves
`title`. The count is left out of the record with no error. It happens with the builder's own programs too: the misfit
connection `archived -> heard` moves its cursor and drops the content.

A fifth and a sixth:

- **A writable atom's `write` is not a setter.** Upstream lets what you write differ from what you read. The kernel
  commits by calling `live.set(atom, value)`, so it runs the author's `write` a second time. An "append a line" atom then
  holds `["one", ["one", "two"]]` in memory and `["one", "two"]` after a restart. Undo's `put` makes the same call.
- **A saved value wins over a derived atom's read function.** Give a view a key and it is saved, and in every later step
  it shows its first value: `[1, 1, 1]` where it should say `[1, 2, 3]`.

And one workaround leaks: `hold` keeps keyed atoms and the outbox. An atom with no key, set in a step, is still forgotten
as soon as the step waits.

## Properties of the model

- **No fence** (`copies`). `open` twice gives two copies that both think record 1 is free. Both callers are told "saved",
  and one note is gone. The restart case needs no mistake by anybody: a tick waits for its host, the process is stopped and
  started, the new copy answers a tick, and the old one wakes up and overwrites it. The old caller is even told that its
  step failed. Closing the scope does not stop a step that was sent from outside that scope. A fix needs a write that fails
  when the record exists. `KeyValueStore` has no such call, so the store has to change.
- **The default is code** (`evolve-undo`). The migration trick is a new atom whose default reads the old one. To Undo, an
  unsaved state's "before" is its default in an empty registry, which is an empty map. Rename a note, undo, and both notes
  are gone, also after a restart. The old list is still under its old key, but nothing reads it.
- **The link to the old state stays live.** One handler that still writes the old list makes the new state start over in
  memory, while the disk keeps the right value.
- **Events are kept in the shape they were said in.** The builder's report never mentions events under T7. If version 2
  says `kept` where version 1 said `saved`, `events()` dies at the first old record, and connections read through it.
- **A saved state is a whole atom.** I got the builder's 591 MB for 5,000 saves again. Undo makes it far worse, since its
  stack is one atom that holds every list before and after: 100 saves take 18 MB, 200 take 144 MB. That is 7.9 times for
  twice the work.

## Evolution

- **T7a, a field added: confirmed.** I did not look past the builder's test.
- **T7e is broken in the case that will really happen.** The builder tested a list against a map, which fails loudly. I
  tested a rollback after T7a. Old code reads notes with a `pinned` field, saves one more, and `pinned` is gone from every
  note. No error. The saved-state guideline says "fail loudly, never drop data".
- **T7b, T7c, T7f** hold alone, and break with Undo, with a leftover writer and with a renamed event, as above.
- **An undo entry from before a change of shape** puts the old shape back without checking it. Undo reports success, and
  no step can touch that state again. For this test I changed the saved value by hand, as a copy step would.

## Undo

- **It restores values, not changes.** Save a note, import another through an input that is not tracked, undo: both are
  gone, and the event names only the key. The SPEC does not settle this, so it is a choice to put to the owner. Silence
  about it is a defect.
- **Undo and Every together can stop time.** If a tick is tracked, undo puts the old due time back. After a restart Every
  sends a tick id that is already known, nothing runs, the clock does not move, and it sends again without end (over 100
  times in 50 ms). Leaving the clock out by name avoids it. Nothing tells the author to.

## Shallow bugs, with fixes I ran

I made these three edits on a copy. The builder's 34 tests still passed, and the four breaks they aim at were gone: the
value its schema refuses, the misfit message, the double `write`, and the page's view that throws.

```ts
// before the loop over `Hydration.dehydrate(draft)`: a value that does not encode fails the step
for (const { atom } of draft.getNodes().values())
  if (Atom.isSerializable(atom)) yield* Effect.try({ try: () => atom[Atom.SerializableTypeId].encode(draft.get(atom)), catch: (e) => e as Schema.SchemaError });
// in `commit`: put saved values into the live registry without calling the author's `write`
Hydration.hydrate(live, record.changes.map(([key, value]) => ({ key, value })) as any);
// around that `Atom.batch`: a page's bug must not reach the writer
try { ... } catch {}
```

The third edit is too blunt to ship. It also hides the "registry is disposed" error, so the woken old copy is then told
that its step succeeded.

Shallow too, but I did not try a fix: escape the process id in the store key; refuse a keyed atom that is not writable;
fail a step taken inside a step; decode each step's values from text, so a change in place cannot leak.

Small in code but a decision first: what a connection and `Every` do after an error. Today **one failed write ends a
connection for good**, with both processes up, and nothing reports it.

Not this model's fault, but worth knowing: `KeyValueStore.layerFileSystem` empties the file and then writes it. In one
run 3 of 10 aimed SIGKILLs left a process that can never open again. The same store on SQLite lost nothing in 10 kills.
"One storage write" is a promise the store has to keep, and the prototype does not say so.

## A stranger's library

I wrote an audit trail (`audit.ts`): who sent a step, when, which states it changed, the last N lines. It took 22
lines and worked the first time with Notes and Sequence. It is atomic with the step, bounded, and there after a restart.
So the claim that ordinary libraries compose is **confirmed, with these limits**:

- **I had to reach around.** Nothing says what a step changed. Like Undo, my library copies every state before and after,
  through `preloadedSerializable` and `dehydrate`. Each such library pays that again on every step.
- **A first read looks like a first change,** because an untouched state is saved when it is read.
- **Order matters, silently.** Audit inside `undo.track`: undo erases the audit line. Audit outside: it stays. Undo has a
  list of states to leave out, but a library cannot put itself on it.
- **A failed step cannot be audited,** since the draft is dropped with it.
- **Missing from the surface:** the changes of the current step, one place to wrap every input, a way for a state to say
  "I am not part of undo", and a hook after a failed step.

## Reading it as a newcomer

What confused me most:

1. **There are two registries, and the same words read both.** `Atom.get(notes)` in a handler reads the draft.
   `process.get(notes)` reads what is committed. Both compile inside a handler, and only one sees the step's own writes.
2. **"Saved" depends on a pipe.** An atom without `Atom.serializable` works in a step and is then gone, with no error and
   no type to tell the two apart.
3. **`touched` and `readable` in the kernel's `step`.** The loop reads as "save the changes". It also saves states that
   were only read, and it decodes the old value just to see whether that throws.

The mistake I came closest to making: trusting a seeded atom to stay. In my own `reading-side.ts` I first put the engine
in a plain atom, and had to learn both that upstream still runs the read function of a seeded atom and that it forgets the
atom at the next tick. That is the builder's first default, which I had already read in their report.

## What should survive, and what should not

**Should survive: reading as derived atoms over the committed state.** `reading-side.ts` puts it on a SQLite transaction
with one row per state, with no code of the prototype. Tests show views, a keyed family, a registry per process and one
value per step. When atoms are only a cache of the engine:

- forgetting an unobserved state is harmless, because the next read asks the engine again,
- a value that does not decode throws for a reader as for a writer,
- a state's atom is not writable, so `Atom.map` over it is not either, and no page can go around the step,
- a value that does not encode rolls the step back,
- a view that throws does not reach the writer.

The cost I met: the atom that holds the engine itself needs `keepAlive`. Every export of the module is still marked
unstable, so keep it behind a small module of our own.

**Should not survive: a registry as a transaction.** A draft registry has to be told to hold, to check decoding, to check
encoding and not to replay `write`, each for a default that suits a page. A step engine should own its write set. The
string key as a state's name can stay, if the engine refuses two different schemas under one key.

## What this cannot tell us

- How the reading side does at size or over months. I ran it on one small in-memory SQLite database.
- Whether `layerSql` survives a power cut. I killed processes, not machines.
- Whether another engine escapes "the default is code" and "old events must stay readable". Any model with derived
  defaults or a kept event log has to answer both. I tested only this one.
- How often the torn file shows up in real use. The kills were aimed at the write, the notes were 4 MB each, and the count
  changes from run to run. That test needs at least one hit in ten, so on another machine it could miss.
- T11, Law 2 and T7a and T7d beyond the builder's own tests.
- The newcomer's reading is one agent's, and I had read the builder's report first.
