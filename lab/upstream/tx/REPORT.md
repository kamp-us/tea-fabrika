# R1: what Effect 4.2.2 transactions do and do not do

Worker R1, "tx-semantics". Run the probes from `lab/`: `npx vitest run upstream/tx` (48 tests, 7 files, all pass,
about 1.5 s). Types: `npx tsc --noEmit -p upstream/tx` (clean).

Source paths below are in `lab/node_modules/effect/src` (4.2.2). Upstream tests and docs are from the clone at
`/tmp/effect-upstream`, commit `dae59779` of 2026-12-24, which is also 4.2.2.

## Verdict

**Can a durable step be an `Effect.tx`? Yes, but only with owned code around it, and `Effect.tx` then does less than
it seems.** `Effect.tx` is an in-memory optimistic transaction over `TxRef` objects. Its validate step and its commit
step are one private synchronous function with no hook between them, so a durable write can only go before validation
(then a rerun or an interrupt leaves a write on disk that memory never held) or after commit (then memory can be ahead
of disk, and others have already read it). The smallest pattern I found that holds is about 10 owned lines: one writer
lock, `uninterruptibleMask` around `tx`, and the persist as the last step of the body. It passes interrupt at every
point, contention, disk failure and both Kalfa laws. It holds only if every write to a durable ref goes through it,
and nothing in the types enforces that. Under that lock the optimistic machinery never fires (every attempt is the
first), so what Kalfa really gets from `Effect.tx` is: a typed write set readable before commit, rollback on failure
or interrupt, `txRetry` to wait on state, and atomic in-memory "changes" and "outbox" queues. Kalfa would still own:
keys and identity, codecs, the persist order, the lock, loading, and the rule that outside work stays out of the body.
How sure: high on what `tx` does (each point has a probe and a source line), medium on "smallest", since I tried
three patterns, not all possible ones.

## 1. Unit of atomicity and isolation; what the body may be; reruns

**Findings**

- The unit is the outermost `Effect.tx(body)`. Atomic means: all written `TxRef`s change in one synchronous loop, or
  none do. `Effect.ts:27532` (`tx`), `27577-27589` (the step that validates, commits, clears), `27641`
  (`commitTransaction`).
- The body is any `Effect`: promises, sleeps and forks all work, and nobody outside sees a write before commit.
  Test `1.1`. The type is `tx(effect: Effect<A, E, R>): Effect<A, E, Exclude<R, Transaction>>`, so nothing limits
  the body.
- On conflict the whole body runs again, side effects included. There is no cap and no backoff: 50 forced conflicts
  give 51 runs. Test `1.2`. The loop is a plain `whileLoop` with `while: () => !result` (`Effect.ts:27569`).
- Isolation is weak inside the body. A read records the ref's version and value at first touch
  (`TxRef.ts:158`, `journalEntry`); reads of two refs at different times are not a snapshot. The body can see a state
  that never existed, act on it, and only then be rerun. Test `1.3` (sum of two refs that always add to 0 reads -1).
- A blind write (set without get) also records the version, so it conflicts too. Test `1.4`.
- A body that fails after a stale read is rerun, not failed: the step checks consistency before it looks at the exit
  (`Effect.ts:27578`). Test `1.5`. This is good (no failure from a broken view) but means a failure is only final
  when the read set was current.
- Conflict is by version, and a commit bumps the version only when the value changed by `Object.is`
  (`Effect.ts:27644`). Same-value write: no conflict. A-B-A: conflict. Test `1.6`.
- Each `TxRef` function wraps itself in `Effect.tx` (`TxRef.ts:272`, `406`), so outside a transaction every call is
  its own transaction: `get` then `set` loses updates. Test `1.7`.

## 2. Interruption

**Findings**

- Before the body starts: the body never runs. Test `2.1`.
- During the body: nothing is written, versions do not move, and `Effect.onExit` and `Effect.ensuring` inside the
  body see the interrupt. Test `2.2`.
- There is no window where some refs are committed and others are not. `tx` runs under `uninterruptibleMask`
  (`Effect.ts:27554`), only the body is `restore`d, and validate plus commit is one synchronous function. A watcher
  that looks at 100 refs on every scheduler turn across 200 commits sees no torn state. Test `2.6`.
- An interrupt that arrives while the body is in an uninterruptible tail does not get "held until after commit". The
  body is cut at the next interruptible point, which exists between the tail and the commit, so nothing commits.
  Test `2.3`. This matters for question 4: "make the persist uninterruptible" is not enough.
- `onExit` inside the body says `Success` for attempts that are then thrown away. Test `2.4` (two `Success`, one
  commit). So a finalizer or `onExit` in the body is not a commit signal.
- Interrupt while parked in `txRetry`: nothing is written and the waiter is removed from each ref's `pending` map.
  Test `2.5`. Source: `awaitPendingTransaction`, `Effect.ts:27615`.

## 3. Failure, defects, nested `tx`

**Findings**

- Typed failure, `die` and `interrupt` inside a nested `tx` each roll back every write of the whole transaction.
  Test `3.1`.
- A nested `tx` is not a savepoint. It returns the inner effect as is and shares the journal
  (`Effect.ts:27537-27539`). If the inner one fails and the outer catches it, the inner writes stay in the journal and
  commit. Test `3.2` (typed failure), `3.3` (defect). Upstream agrees: `packages/effect/test/Effect.test.ts:5052`,
  "should preserve nested writes when nested failure is caught", and `migration/v3-to-v4.md:14128` ("does not ...
  restore a transactional savepoint").
- `Effect.tx(Effect.result(body))` commits the writes of a failed body. Test `3.4`. This is the documented
  replacement for `STM.commitEither` (`migration/v3-to-v4.md:14142`).
- A savepoint can be written in userland in about 15 lines, but only by casting `tx.journal` from its public
  `ReadonlyMap` type to the mutable shape that `TransactionMetaInner` marks `@internal` (`Effect.ts:27432`).
  Test `3.5`. It works today. It rests on a private shape.

## 4. Write set, before-values, commit hooks, and "persist, then commit"

**Findings**

- Yes, the body can read its full write set just before commit: iterate `(yield* Effect.Transaction).journal` and
  keep entries with `written: true`. The journal does not keep the before-value once a ref is written (the entry's
  `value` is overwritten), but `ref.value` is public and is still the committed value, so before = `ref.value`,
  after = `entry.value`, and `ref.version === entry.version` says whether that before-value is the one this attempt
  started from. `durable.ts` (`writeSet`), test `4.1`. Note `written` is true for a same-value write too; filter with
  `Object.is` as the commit does.
- There is no commit hook, no after-commit callback and no "only if committed" effect. The module exports exactly
  `tx`, `txRetry` and `Transaction` for this, and `TxRef` exports seven functions. Test `4.2`. The only "after
  commit" is the code after `yield* Effect.tx(...)` returns, which is a separate step that an interrupt can cut off.
- The three patterns, with their failure windows:

| Pattern | Persist ok, then conflict | Persist ok, then interrupt | Persist fails |
| --- | --- | --- | --- |
| A. persist as last body step (`naiveTx`) | phantom write on disk, test `4.3` | on disk, never in memory, test `4.4` | clean, test `4.5` |
| C. commit, then persist (`commitThenPersist`) | cannot happen | cannot happen if masked | memory ahead of disk and already read by others, test `4.6`; two persists can land in the other order, test `4.7` |
| B. lock + mask + persist as last body step (`durableTx`) | cannot happen while all writers use it | held until after commit, test `4.9` | clean, test `4.10` |

- Pattern B (`durable.ts`, `durableTx`, 10 lines plus a `Semaphore`):
  `lock.withPermit(uninterruptibleMask(restore => tx(tap(restore(body), persistWriteSet))))`. The outer mask makes
  `tx`'s own `restore` a no-op, so only the user's body is interruptible and there is no interruptible point between
  the persist and the commit. The lock means no other durable writer can commit in between.
- I tried to break B four ways. Three held: 20 contending writers (`4.8`, every attempt is attempt 1, disk replay
  equals memory), interrupt after 0 to 23 scheduler turns (`4.9`, some cut before the persist and some after, disk
  and memory never differ), disk failure (`4.10`). One broke it: a single plain `TxRef.set` on a durable ref from code
  that does not use the store brings the phantom back, and that plain write is itself never saved (`4.11`). Nothing
  in `TxRef`'s API can forbid it.
- The remaining window in B is a process death between the persist and the in-memory commit. Memory is lost in that
  case anyway and the disk is the truth on restart, so this is the normal write-ahead order. Not probed (see the end).
- The two Kalfa laws on pattern B: law 1 (stop anywhere equals no stop) holds, test `4.12`: stop after each of 0 to 5
  steps, pass the disk through text, restart, same end state. Law 2 (replay never repeats outside work) holds in the
  same test, but only because the outside work is done outside the transaction and recorded once under a name. Inside
  a body it would repeat on every rerun (test `1.2`). One window stays: stop between the outside work and its record
  and the work runs twice (`4.13`). No transaction design removes that one.

## 5. Fibers and contention

**Findings**

- A child forked in the body inherits the `Transaction` service, so its `TxRef` calls see an active transaction and
  write straight into the parent's journal. The child never commits on its own; its write commits or rolls back with
  the parent. Test `5.1`. Source: `Effect.ts:27536-27539`. The journal is one mutable `Map` shared by all of them.
- Counterexample: a child left over from attempt 1 is still alive in attempt 2 (it is a child of the fiber, not of
  the attempt) and writes into attempt 2's journal. A value computed from the dead attempt's reads is committed.
  Test `5.2`. So forks inside a body must be joined or interrupted before the body ends.
- A child that outlives the transaction starts fresh transactions afterwards (`completedTransactions`,
  `Effect.ts:27598`). Test `5.3`. Upstream fixed the opposite bug in the 4.x line (CHANGELOG, PR 8777).
- Contention, measured (test `5.4`, same numbers on 3 runs): 8 fibers, 25 increments each, one `yieldNow` in the
  body: 200 commits took 900 runs of the body (4.5 times). It is not fair: fiber 0 ran 25 times, fiber 7 ran 200
  times, and fibers finished strictly in start order. There is no queue and no priority; the loser just runs again.
- Starvation, measured (test `5.5`, real clock, same on 3 runs): a 5 ms body against a writer that commits every
  1 ms ran 11 times, 10 of them wasted, and committed only after all 40 rival commits were done. A long body (a model
  call, a tool run) under any write traffic on a ref it read will not commit until the traffic stops.

## 6. Identity, and a userland `DurableRef`

**Findings**

- Identity is the object reference only. A `TxRef` is `{ "~effect/TxRef", version, pending, value, pipe }` and the
  journal is a `Map` keyed by the object (`TxRef.ts:65`, `148`). No name, key or id. Test `6.1` lists the keys.
- The interface is open: all fields are public and mutable and the brand is a string key, so
  `Object.assign(TxRef.makeUnsafe(v), { key, encode })` is accepted by every `TxRef` function and by `isTxRef`.
  `DurableRef` and `open` in `durable.ts` are about 20 lines. Test `6.1`.
- What goes wrong, each with a probe:
  1. No registry. Two refs opened under one key are two refs; both commit in one transaction and the disk keeps
     whichever is later in the journal. Test `6.2`. A durable ref needs a per-store identity map.
  2. Values are held by reference. Changing a value in place skips the journal: no rollback, no write set, no
     version bump. Test `6.3`. A durable ref needs immutable values or a copy at the boundary.
  3. Loading. Assigning `ref.value` from disk is invisible to a running transaction, which then commits a result
     derived from the old value. The loader must bump `version` (and wake `pending`) by hand, copying what
     `commitTransaction` does. Test `6.4`.
  4. Collections. `TxHashMap`, `TxQueue`, `TxChunk` each hold an inner `TxRef` built by the library, with no place
     for a key, and a write shows up as the whole collection, not the change. Tests `6.5`, `7.6`. A delta can be
     computed from before and after; it is not given.
  5. Any plain `TxRef.set` bypasses the store. Test `4.11`.
  6. A ref made inside a body is made again on every rerun. Test `6.6`. So durable refs cannot be created by
     position inside a step; they must be opened by key (this fits the lab's "no positional identity" rule).
  7. No schema, no encoded form, no migration of saved values. All owned.
- What a "durable TxRef" needs that `TxRef` lacks: a stable key, a codec, an identity map per store, a load path that
  respects versions, a persist step tied to commit, and a way to stop writes that go around the store.

## 7. Changes stream and outbox

**Findings**

- Changes: yes, in memory. `TxSubscriptionRef.modify` writes the ref and publishes to each subscriber's `TxQueue` in
  the same journal (`TxSubscriptionRef.ts:201`). A subscriber gets a change if and only if the transaction commits,
  and gets it once even if the body ran twice. Test `7.1`. `changesStream` gives the same as a `Stream`, current
  value first. Test `7.2`, source `TxSubscriptionRef.ts:822`, `870`.
- `TxPubSub` keeps nothing: a publish with no subscriber is gone. Test `7.3`, source `TxPubSub.ts:458` (it loops
  over the current subscribers only). So it is a live feed, not an outbox.
- Outbox: a `TxQueue.offer` in the same transaction as the state write is atomic with it. Test `7.4`.
- Draining is the usual choice. Take and send in one transaction repeats the send on a rerun (test `7.5`,
  at least once); take, commit, then send loses the message if the process stops in between (at most once).
- None of it is durable, and the queue's contents sit in an inner ref with no key (`7.6`). A durable outbox would be
  a `DurableRef` holding a list, saved by pattern B, with the send done outside the transaction and recorded once.

## 8. What changed from v3 STM

**Findings** (from `migration/v3-to-v4.md:14082` onward, and `migration/v3-to-v4.md:24-33`, `724-747`)

- Lost: the `STM` type itself. There is no separate, restricted transaction language any more; a transaction is an
  ordinary `Effect` that needs `Effect.Transaction`. `STM.commit` became `Effect.tx`, `STM.retry` became
  `Effect.txRetry`.
- Lost: `STM.orElse`, `orElseEither`, `orTry`. "V4 has no exact retry-aware transactional alternative with journal
  savepoint restoration" (`:14248`, `:14258`). So no choice between two blocking branches and no savepoints.
- Lost: `TArray` and `TRandom` (no replacement module). `TMap` is `TxHashMap`, `TRef` is `TxRef`, `TSet` is
  `TxHashSet`; the queue, pubsub, semaphore, lock, deferred and subscription ref have `Tx*` twins.
- What it means for a library author:
  - In v3 the `STM` type made it a compile error to put I/O in a transaction. In v4 the body is any `Effect`, so "no
    outside work in a step body" is a rule the library must state or enforce itself. Tests `1.2`, `1.3` show why.
  - Composition is by context, not by type: a helper that calls `TxRef.set` is atomic or not depending on whether a
    caller wrapped it in `tx`. The type does not say (`TxRef.get` returns plain `Effect<A>`). Test `1.7`.
  - The journal is now a public, readable service. That is new, and it is what makes question 4 possible at all.
  - Nothing else in `effect` is built on it: in `src`, only `Effect.ts` and the `Tx*` files call `Effect.tx`.
    `workflow`, `cluster`, `persistence` and `eventlog` do not use it. Upstream's own durable code went another way.

## 9. Stability

**Findings**

- `Effect.tx`, `Effect.txRetry`, `Effect.Transaction`, `TransactionMeta`, `TransactionRetryReason`: `@stability
  stable`, `@since 4.0.0` (`Effect.ts:27385-27388`, `27411-27413`, `27476-27478`, `27528-27530`, `27693-27695`).
- By module (count of `@stability` tags): stable throughout: `TxRef` (9), `TxHashMap` (39), `TxHashSet` (25),
  `TxPriorityQueue` (20), `TxDeferred` (9), `TxSemaphore` (15), `TxReentrantLock` (18). Mixed: `TxPubSub` (17 stable;
  `subscribe`, `acquireSubscriber`, `releaseSubscriber` unstable), `TxSubscriptionRef` (12 stable; `changes`
  unstable), `TxQueue` (5 stable, 34 unstable, including `offer`, `take`, `poll` and the types). All unstable:
  `TxChunk` (24). So the changes-stream and outbox pieces of question 7 are the unstable ones.
- `@since` tags are mixed and not a guide: `TxRef` carries both `2.0.0` and `4.0.0`, `TxSubscriptionRef` carries
  `3.10.0`. They were copied from the v3 `T*` modules.
- Not stable in fact, whatever the tag: `TransactionMetaInner` is `@internal`, and the fields a durable layer would
  lean on (`ref.version`, `ref.value`, `ref.pending`, the mutability of journal entries) are public on the interface
  but documented nowhere as a contract.
- No `TODO` or `FIXME` in any `Tx*.ts`. The CHANGELOG shows steady fixes to the core loop in the 4.x line: `-0` over
  `0` never committing and waking only written refs (PR 8452), `txRetry` blocking forever after a missed commit
  (8372), child fibers reusing completed journals (8777), failures lost while retrying (8780), `tx` spinning when the
  body recovers from `txRetry` (10604), one-shot iterables lost on rerun (8806, 6850, 6853). The API was also
  reshaped late: `Effect.transaction` became `Effect.tx` and nested calls began to compose (effect-smol PR 1898).
  Guess: the core is settling but young; I would expect more edge-case fixes.

## Owned code, as a count

`durable.ts` is 147 lines with comments. By part: fake disk 30, `DurableRef` and `open` 20, write set 25, pattern B
10. Concepts Kalfa would own on this road: key, codec, store (disk plus lock), write set, the persist-then-commit
order, load, and "outside work is recorded once, outside the body". Seven.

## What this cannot tell us

- The disk is a fake (an array and `yieldNow`). No probe used SQLite, a real file or `fsync`. Timing windows with
  real I/O may be wider, and a real driver may add its own interruption behavior.
- No probe killed the process. "Stop" is modeled as: keep the disk text, drop all memory. The claim that a death
  between persist and commit is harmless is an argument, not a test.
- Single process, single thread only. Nothing here speaks to two processes sharing one store; `Effect.tx` has
  nothing for that, and the lock in pattern B is in memory.
- "Smallest correct pattern" is the smallest of three I tried. A pattern that validates in userland and persists
  synchronously (no scheduler turn between check and commit) might avoid the lock. I did not build it, and I do not
  know whether the fiber run loop can yield between the body's last step and the commit step. Guess: it can.
- Contention numbers come from toy bodies with one yield. They show the shape (unfair, wasteful, starves long
  bodies), not production figures.
- I did not measure memory or speed of the journal with many refs, and did not probe `TxSemaphore`,
  `TxReentrantLock`, `TxDeferred`, `TxPriorityQueue` or `TxHashSet` beyond reading that they sit on `TxRef`.
- Whether upstream means `version`, `value` and the journal's shape to be a contract. The tags say `stable`; no doc
  says a library may build on them.
- Whether Kalfa's steps ever need more than one writer at a time per run. If they do not, the lock costs nothing and
  the optimistic machinery is simply unused; if they do, pattern B serializes them.
