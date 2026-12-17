# Plan: the git stand-in gives each stdout chunk in its own read (ticket 2950)

This is the kalfa packages (`kalfa/`), today's tooling: `@kalfa/git`, at `kalfa/git`. It is not `next/` and not the frozen
app. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2950, so the pull request says `Closes #2950`. It was
found while planning ticket 2913 (`.kalfa/quests/2913-lister-stop-law-PLAN.md`, finding 2). Every path is checked
against `origin/main` at `a8f5d64`. Installed: effect 4.1.3 (patched). Ticket 2789 (Ref rules,
https://github.com/kamp-us/tea-fabrika/pull/2923) works in `@kalfa/git` now; none of its files is touched here.

```ts
// The whole fix, in StandIn.test-support.ts `chunks`: one chunk per pull, not the whole list in one pull.
Stream.fromIterable(list, { chunkSize: 1 });
```

**Test support only. No product line moves.** Issue https://github.com/kamp-us/tea-fabrika/issues/2949 (a doc line in
`kalfa/git/src/internal/command.ts`) stays open: this change does not touch that file.

**No call under 80%.** The closest is the new stand-in law F39 (80%), below.

## The answer

- **The gap.** `chunks` (`kalfa/git/src/StandIn.test-support.ts:193-198`) builds a list reply with
  `Stream.fromIterable(array)`. For an array with no `chunkSize`, that is `Stream.fromArray` (`effect/src/Stream.ts:1005`),
  which is `Channel.succeed(array)` (`:1100`): the whole list in one pull. So F37 cuts stdout at drawn places, but the
  lister gets every cut chunk in one batch. A lister that reads only its first pull passes F37 today.
- **The fix.** `Stream.fromIterable(list, { chunkSize: 1 })`. With a `chunkSize`, it runs `Channel.fromIterableArray`
  (`effect/src/Channel.ts:914`), whose pull fills a buffer of at most `chunkSize` items (`:843-867`): one chunk per pull,
  empty chunks included. The `Stream.map` that encodes text stays as it is; it maps each pull's array.
- **The guard, F39.** A new law on the stand-in itself: a list reply's stdout and stderr come one given chunk per pull,
  the very buffers given, in order. Without it, a later edit back to one pull turns nothing red.
- **F37 grows a plant.** Its comment gains "read only the first pull": red after the fix, green before it. Its title says
  each chunk comes in its own read.

## What I read

- `kalfa/git/src/StandIn.test-support.ts`: `Reply` (lines 42-52; stdout and stderr may be a list of chunks), `standIn`
  (157-244), `chunks` (193-198), `withOther` for `readTogether` (204-208, wraps `chunks` with `Stream.unwrap`, unchanged).
- `kalfa/git/src/internal/command.ts`: `firstEntries` (238-243, `Sink.reduceWhile`), `lister` (251-281). Not changed.
- `kalfa/git/src/internal/command.test.ts`: F37 (141-198), F38 (256-300; it builds its own one-pull-per-chunk stdout with
  `Stream.fromEffectRepeat`, so the fix does not touch it).
- Effect 4.1.3 source: `Stream.fromIterable` (`Stream.ts:999`), `fromArray` (`:1100`), `Stream.chunks` (`:12432`, each
  pull's array as one element), `Stream.rechunk` (`:12467`), `Channel.fromIteratorArray` (`Channel.ts:843`),
  `Sink.reduceWhileEffect` (`Sink.ts:1623`: pulls one batch, folds each item, stops mid-batch with a leftover).
- Every stand-in user (`ProcessRepository*`, `ProcessFetch*`, `FetchSweep.test.ts`, `TimeLimits.test.ts`,
  `command.test.ts`): list replies hold at most 64 chunks, except F32's 256 blocks of 64 KB
  (`ProcessFetch.credential.test.ts:459`). 256 pulls cost nothing to speak of.
- Settled notes: `rg -il "stand-in|standin"` and `rg -il "chunk"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`. Hits (`effect-crypto-through-services.md`, `run-a-pipeline-ticket.md`, and the
  ones 2913's plan read) say nothing about how a stand-in stream reads.
- Law numbers: the highest on main is F38 (`git grep '"F3[0-9] ' origin/main`); PR 2923's plan uses none. So F39.

## How others do it

- **Effect** (read, above): a stream is pull-driven and a pull gives a non-empty array. The library's own way to say "one
  item per pull" from a list is the `chunkSize` option of `fromIterable`; `Stream.rechunk(1)` does the same after the fact.
- **Node** (recalled, `stream.Readable.from(iterable)`): a readable made from an array gives one item per read, which is
  how a real pipe hands a reader its writes, one `data` event each. The fix makes the stand-in match that.
- **Property testing** (recalled, QuickCheck's habit of testing the generator): a test double that a law leans on gets a
  law of its own, so it cannot quietly stop making the case the law needs. That is F39.

## The shape

```ts
// StandIn.test-support.ts, `chunks` after the fix (the comment above it gains "each chunk in its own read").
const chunks = (text: string | Uint8Array | ReadonlyArray<string | Uint8Array> | undefined) =>
  text instanceof Uint8Array
    ? Stream.make(text)
    : Stream.fromIterable(Predicate.isString(text) ? [text] : (text ?? [""]), {
        chunkSize: 1,
      }).pipe(Stream.map((chunk) => (Predicate.isString(chunk) ? encoder.encode(chunk) : chunk)));
```

- Why `chunkSize: 1` over `Stream.rechunk(1)`: the source itself gives one per pull, as a pipe does; `rechunk` would
  pull the whole list upstream and then split it. Both look the same to the lister. Decided here (85%), no note covers it.

F39, a new file `kalfa/git/src/StandIn.test.ts` (a sketch):

```ts
it.effect.prop(
  "F39 the stand-in gives a list reply's stdout and stderr one chunk per read: for any list of byte and text chunks, empty ones too, each pull holds one chunk, the given bytes or the text's UTF-8, in order",
  {
    out: Arbitrary.array(chunkArb, { minLength: 1, maxLength: 64 }),
    err: Arbitrary.array(chunkArb, { minLength: 1, maxLength: 64 }),
  },
  ({ out, err }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const stand = yield* standIn(() => ({ code: 0, stdout: out, stderr: err }));
        const handle = yield* Effect.flatMap(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
          spawner.spawn(ChildProcess.make("git", ["status"])),
        ).pipe(Effect.provide(stand.layer));

        const outPulls = yield* Stream.runCollect(Stream.chunks(handle.stdout));
        // each pull is an array of one; a byte chunk is the very buffer given; a text chunk is its UTF-8.
        expect(outPulls.map((pull) => pull.length)).toEqual(out.map(() => 1));
        // ...the same for stderr.
      }),
    ),
);
```

- `chunkArb`: a `Uint8Array` of 0 to 16 bytes or a `wideArb` string, so both kinds and an empty chunk are reached.
- The builder checks `ChildProcess.make`'s 4.1.3 form against `child` in `command.ts:131` and spawns the same way.

## One value traced

stdout `[Uint8Array [1], "é", Uint8Array []]`.

1. `chunks` runs `fromIterable(list, { chunkSize: 1 })`. Pull 1 fills a buffer of one: `[[1]]`. `map` keeps it
   `[Uint8Array [1]]`, the same buffer.
2. Pull 2: `["é"]`, mapped to `[Uint8Array [0xc3, 0xa9]]`. Pull 3: `[Uint8Array []]`. Pull 4: the iterator is done, the
   stream ends.
3. F39 collects `Stream.chunks`: three pulls of length 1. Green.
4. Today's code: `fromArray` gives one pull of three. F39 sees `[3]`, not `[1, 1, 1]`. Red.

## Generators

- `(k)` chunk kinds for F39: byte chunks (the buffer must come through as itself), text chunks with `wideArb`'s one- to
  four-byte characters (must come through as UTF-8), and empty chunks of each kind (one pull each, never dropped).
- `(n)` list lengths for F39: 1 to 64, the range other laws hand the stand-in. A one-item list is one pull either way, so
  it holds the order and bytes; a longer list holds the pull count.
- F37 keeps its own `(e)`, `(c)`, `(d)`. Its `(c)` always cuts at least two chunks, so after the fix the lister sees at
  least two pulls.

## Laws

| Id  | Law                                                                                                           | Kind                    | Inputs                                         | Plant (the wrong rule that turns it red)                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F39 | A list reply's stdout and stderr come one chunk per pull, each the given bytes or the text's UTF-8, in order. | test, `StandIn.test.ts` | generated: `(k)`, `(n)`; 100 runs, seed 119120 | (1) today's `Stream.fromIterable(list)` with no `chunkSize`: `(n)` above 1 gives one pull. (2) `chunkSize: 2`: pairs. (3) `Stream.filter` dropping empty chunks: `(k)`'s empty chunk is lost. |
| F37 | As today, title adds "each chunk in its own read".                                                            | test, `command.test.ts` | as today                                       | New plant (4): in `lister`, read only the first pull (`Stream.chunks` then `Stream.runHead`, fold `gather` over it). Red after the fix, green before it.                                      |

- Not lint, not type: how many pulls a stream gives is run-time behavior.
- No host-only law: the stand-in is the seam. A real git pipe's chunking is the kernel's, not ours to fix.
- The builder runs F39 red on today's `chunks` first, then the fix, then F39 and F37 green, then F37's new plant by
  hand (red), and puts `lister` back. The plant is never committed.
- The builder runs every `@kalfa/git` law after the fix. If any other law goes red, that law leaned on the one batch,
  which is a real bug in product code: stop and report it to the lead with the failing law, do not fix it in this
  pull request.

## Files

| File                                     | Change                                                                        | Product lines expected  |
| ---------------------------------------- | ----------------------------------------------------------------------------- | ----------------------- |
| `kalfa/git/src/StandIn.test-support.ts`  | `chunks` gets `{ chunkSize: 1 }`; its comment says each chunk is its own read | 0 (2 support lines)     |
| `kalfa/git/src/StandIn.test.ts`          | new: F39 and `chunkArb`, with a header naming ticket 2950                     | 0 (about 45 test lines) |
| `kalfa/git/src/internal/command.test.ts` | F37's title and plant comment; header names ticket 2950                       | 0 (about 4 lines)       |

## Size

1. F39 red on today's stand-in, then the one-line fix and F37's comment and title, all green, with F37's new plant run
   red by hand. One commit, about 50 lines, under one agent hour.

Checks: `nice -n 15 pnpm exec vitest run kalfa/git/src/StandIn.test.ts kalfa/git/src/internal/command.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, `pnpm format`, `pnpm lint`.

## Calls taken

- **Add F39 (80%).** The ticket asks only for the fix and F37 green. But nothing would catch a revert: F37 passes either
  way on today's lister. A law on the double is the plain guard. Cost: one small new file. If the lead wants the
  narrowest change, drop F39 and keep F37's new plant as the proof.
- **`chunkSize: 1` over `rechunk(1)` (85%).** Above, in the shape.
- **F39 lives in a new `StandIn.test.ts` (85%).** The stand-in has no law file today; its law sits beside it, as
  `kalfa/git`'s other modules keep theirs. It is not one of PR 2923's files.
- **Issue 2949 stays out (95%).** The brief says fix it only if `command.ts` is touched; it is not.

## Records

- Glossary: no new domain word. "pull" is Effect's word; "stand-in" is already the package's word.
- No decision: nothing hard to reverse.

## What this plan cannot tell us

- I ran nothing. That F39 is red on today's code and F37's new plant is red after the fix is read from effect 4.1.3's
  source, not seen. The builder sees it.
- Whether some other `@kalfa/git` law leaned on the one batch. I read no reader that would, but only a full run shows it.

## Open questions

None for the owner. For the lead: keep F39, or fix only (my lean: keep, 80%)?

## Findings

None new. Issue 2949 is already filed.
