# Report: contender "atom"

**Verdict.** The thesis holds for naming, shape and reading, and breaks for writing. Atoms give Kalfa its state names,
keyed families, views, per-process holders and subscriptions for free, and two libraries (Sequence, Undo) need nothing
from Kalfa. But upstream has no atomic write, no durable unit and three defaults that are right for a page and wrong
for a server. Kalfa has to own the step (a draft registry and one record), 222 lines. I am fairly sure of the
findings: each has a test. I am less sure the model scales: see cost and the case against.

Everything below is a finding with a test unless it is marked **guess**. Tests are in `test/`; run
`npx vitest run contenders/atom` from `lab/` (34 pass) and `npx tsc --noEmit -p contenders/atom` (clean).

## The questions

| | Verdict | Test (file: name starts with) |
| --- | --- | --- |
| T1 all or nothing | **holds** | `t01-t02-t03-t06`: "T1 all or nothing". Two states and an event, then a failure: memory and bytes unchanged |
| T2 crash at every point | **holds** | `t01-t02-t03-t06`: "T2 crash at every storage call". A step is ONE storage write. Crash before it: nothing applied, the input is not lost if the sender sends again, the event is said once. After it: applied, the retry under the same id gets the first answer |
| T3 interruption | **holds** | `t01-t02-t03-t06`: "T3 interruption" (before, between, after the writes, during a host call) and "T3b" (during the storage write) |
| T4 concurrency | **holds**, with a counterexample for plain atoms | `t08-t09-t04`: "T4 100 saves", "T4 two processes", "T4 a library's background fiber". Without the kernel: "T4 COUNTEREXAMPLE" (lost update) and "T4 FINDING" (a registry forgets an unobserved atom) |
| T5 restart during a host call | **holds** for a read, **breaks** for work that cannot be repeated | `watch-brief`: "T5 restart during a host call", "T5 BREAKS for work the host cannot repeat" |
| T6 same message twice | **holds** with an id, no protection without | `t01-t02-t03-t06`: "T6 the same message twice" |
| T7a a field is added | **holds** | `t07-evolution`: "T7a". The schema's decoding default does it |
| T7b renamed, T7c list to map | **holds** | `t07-evolution`: "T7b ... T7c". A new keyed atom whose read function starts from the old atom. No copy step |
| T7d removed | **holds**, with garbage | same test, last lines. The old key stays in the records. Nothing lists dead keys |
| T7e old code, new data | **holds** in a step, **breaks** on the read side | `t07-evolution`: "T7e old code meets new data" (typed `StateUnreadable`, nothing saved; `process.get` still shows the default) and "T7e COUNTEREXAMPLE" (upstream alone: silent default) |
| T7f new version | **holds** | `t07-evolution`: "T7f". v2 opens v1's records, they are not rewritten |
| T8 identity | **holds** for four of five, **breaks** for the name clash | `t08-t09-t04`: "T8 one library used twice", "T8 declarations reordered, ... branch, ... loop", "T8 BREAKS: two libraries that picked the same state name", "T8 BREAKS worse: same key, different types" |
| T9 undo | **holds** | `t08-t09-t04`: "T9 undo a step that changed states of two libraries, redo, undo after a restart, undo twice", "T9 an undo that fails half way" |
| T10 types | **holds** for requirements, read-only, errors, input names; **breaks** for event types | `test/t10-types.ts`, checked by tsc. Messages below |
| T11 a slow step | **holds as designed**: the process takes no other input, reads stay open | `watch-brief`: "T11 a slow step" |
| T12 time | **holds** | `watch-brief`: "T12 time" |
| Law 1, a stop is no stop | **holds** | `laws`: "Law 1". A stop after each of 7 inputs gives the same bytes and events |
| Law 2, no repeated outside work | **holds** after the record lands, **breaks** before it | `laws`: "Law 2", and "T5 BREAKS" |

## The hard points, answered

1. **Is there an atomic write across atoms?** No. `Atom.batch` (`AtomRegistry.ts`, `batch`) holds back listeners only.
   It takes a plain function, so no Effect can run in it, and its own comment says "what `f` changed before it failed
   is committed". Test: `probe-map`: "FINDING: Atom.batch is not a transaction".
   `Atom.kvs` saves each atom alone from a background function atom. The kernel's draft registry is the batch.
2. **Can it be durable as one unit with the events?** Yes, by not using `Atom.kvs`. `Hydration.dehydrate(draft)` lists
   the keyed atoms a step touched. The kernel writes those that changed, and the outbox, as one JSON record.
3. **What identifies a persisted atom?** The key string. `AtomRegistry.ts` `atomKey` stores a keyed atom's node under
   its key, not under the object. A new atom object with the same key after a restart, in another order, in a branch
   or from a new `Atom.family` is the same state ("T8 declarations reordered").
4. **Does a registry per process isolate two processes?** Yes. Atom objects are shared module values; the values live
   in the registry ("T4 two processes").
5. **What does undo look like?** A library that reads the step's registry: `registry.preloadedSerializable` (untouched
   saved values) and `Hydration.dehydrate` (touched ones) before and after the wrapped effect, and `registry.set` /
   `registry.setSerializable` to put values back. 76 lines, no Kalfa import. Events of an undone step stay said; undo
   says `undone` with the keys. The id sequence is left out on purpose (`except`), so an id is never handed out twice.
6. **Can a step be an atom batch and an Effect with typed errors and requirements?** Yes. The step requires
   `AtomRegistry` plus whatever the handler needs; the kernel provides the draft and leaves the rest in `R`.

## Three upstream defaults that are wrong on a server

- **A registry forgets an unobserved atom at the next tick** (`AtomRegistry.ts` `createNode` schedules removal unless
  `keepAlive`). The value goes back to the default. A step that waits after a write lost the write; my first run of
  "T4 a library's background fiber" lost 50 of 100. The kernel mounts every keyed atom (`hold`). Test: "T4 FINDING".
- **A saved value that does not decode is dropped and the default is used** (`ensureNode`: `if (Schema.isSchemaError(error)) return node`).
  Old code on new data would see "no notes" and save over them. The kernel checks and fails the step.
- **`Atom.map` over a writable atom gives a writable atom** that writes the source (`Atom.ts` `map` type). The earlier
  sketch called that a read-only view. A view must be `Atom.make((get) => ...)`. Test: `probe-map`.

## Owned lines and concepts

- **Owned lines: 222** (`kernel.ts` without comments and blank lines). About 45 of them are types.
- Libraries, not owned: Sequence 6, Undo 76, Every 15. Programs: Notes 38, Watch 38, Brief 32.
- **Owned concepts, 11 public names:** `make` (program), `input`, `say`, `open`, `connect`, the process's `step`,
  `send`, `get`, `changes`, `events`, and the error `StateUnreadable`. (`seq` is for tests.)
- **Owned rules an author must learn, 4:** keyed atoms only are durable; a view is spelled with a read function; every
  write goes through a step; a key is global to the process, so prefix it with your library's or caller's name.

## Upstream modules it leans on

| Module | Stability | Used for |
| --- | --- | --- |
| `effect/reactivity` `Atom`, `AtomRegistry`, `Hydration` | every export is marked `@stability unstable` | states, views, families, the draft, the live registry |
| `effect/persistence` `KeyValueStore` | all 21 tags say `@stability unstable` | one `get` per record on open, one `set` per step |
| `Schema`, `Effect`, `Stream`, `Semaphore`, `Clock`, `TestClock` | stable (`Semaphore.withPermit` is tagged stable) | codecs, steps, views as streams, one step at a time, time |

The kernel reads three things that look internal but are on the public `AtomRegistry` interface: `getNodes`,
`preloadedSerializable`, `onNodeAdded`. If upstream hides them, the draft and Undo both break.

## The compile errors a newcomer sees (T10)

```
Type 'Host' is not assignable to type 'never'.                                   (a missing requirement)
Type 'Atom<...>' is missing the following properties from type 'Writable<...>': write, [WritableTypeId]   (writing a view)
Type 'TooLong' is not assignable to type 'StepError' ... Property 'key' is missing in type 'TooLong' but required in type 'StateUnreadable'.
Argument of type '"sav"' is not assignable to parameter of type '"archive" | "find" | "save"'.
Type 'number' is not assignable to type 'string'.                                (a wrong payload)
Argument of type '"lost"' is not assignable to parameter of type '"archived" | "found" | "missing" | "saved"'.
```

Two have `with 'exactOptionalPropertyTypes: true'. Consider adding 'undefined'...` in front, which misleads. Not
caught at compile time: `say` of an event the program did not declare (it fails when the step commits), and a
connection whose event does not fit the input's shape.

## What an Effect author would find surprising

- State is not a service. A handler asks for `AtomRegistry`, a UI-flavored name, and gets a throwaway copy of it.
- `Atom.get`, `Atom.set` and `Atom.update` are synchronous inside (`Effect.succeed(r.get(self))`), so a defect in a
  derived atom's read function is thrown, not failed.
- Atoms are module-level values shared by every process, the opposite of a `Layer`. Two programs in one file that both
  write `Atom.make(0)` with key `"count"` share nothing until they are in one process, then they share silently.
- The `Atom.batch` state is one module variable (`AtomRegistry.ts` `batchState`), not per registry or per fiber.
- An author who knows `Effect.tx` and `TxRef` will ask why this is not that. See the case against.

## The strongest case against, as a critic would put it

"You kept the Atom names and threw away the Atom machine. Each step builds a new registry, so the dependency graph,
the caching of derived values and the subscriptions, which are what a reactive library is for, are rebuilt and
dropped each step; only the live copy for pages uses them. What you really built is a log of key and value changes
with a 222 line transaction layer, and you borrowed a UI library's key registry to name the keys. `Effect.tx` with
`TxRef` already has all-or-nothing writes, retry and a readable journal (`lab/smoke/tx.test.ts`), and SQLite already
has durable transactions. Your grain is wrong too: the atom is the unit of saving, so the Notes list is written whole
on every save. 5,000 saves made 591 MB of records (`cost.bench.ts`). The draft copies the whole key map each step:
0.17 ms at 100 states, 2.6 ms at 10,000. Every upstream default had to be reversed (removal, silent decode, writable
map), all three were found by accident, and the module is marked unstable throughout. A fourth may be waiting. And
the one thing a workflow engine gives, a recorded answer from the outside world, you do not have at all."

My answer to it: the grain and the cost are real and I would not ship the store as it is. The naming, families, views
and the Undo and Sequence libraries with zero Kalfa imports are the part worth keeping, and they would sit as well on a
SQLite row per key with a transaction per step as on my log. **Guess:** `TxRef` could replace the draft registry for
the write side, but it has no keys, no codecs and no derived views, so Kalfa would own those instead.

## Choices I made alone, and why

- **A log of step records, not `Atom.kvs`,** because one step must be one storage write and `KeyValueStore` has no
  multi-key write.
- **Steps of one process run one at a time** (T11). A slow host call blocks the process's inputs, not its reads.
  Should it? For Notes yes. For a long agent call no: such a program should ask in one step and take the answer as a
  later input. I did not build that.
- **A failed delivery stops its connection.** A receiver step that fails with a typed error ends the fiber. No retry,
  no dead letter. Not tested.
- **Undo leaves the id sequence out** so ids are never reused, and takes `say` as an argument so it has no Kalfa import.
- **An untouched state is saved the first time a step reads it,** because the draft cannot tell a read from a write.
  That is what makes the rename trick stick, and it also means a changed default does not reach a state that was read.

## What this cannot tell us

- Whether it holds on a real disk. The store is a `Map` behind `KeyValueStore`; no file, no SQLite, no fsync.
- Anything about compaction. The log only grows, every open reads all of it, and I wrote no snapshot.
- Whether `AtomRpc` or `Reactivity`'s keyed invalidation help between machines. I did not run either.
- Whether two hosts can run one process. One lock in one memory is assumed.
- How the three "wrong on a server" defaults change upstream. All of it is `@stability unstable`.
- Whether authors find module-level atoms natural. Nobody but me wrote a program in it.
- The upstream clone worked; I read `effect/src` 4.2.2 in `node_modules` and did not run upstream's own tests.
