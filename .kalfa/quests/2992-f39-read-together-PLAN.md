# Plan: F39 reads the stand-in's readTogether replies too (ticket 2992, and 2949)

This is the kalfa packages (`kalfa/`), today's tooling: `@kalfa/git`, at `kalfa/git`. It is not `next/` and not the frozen
app. Tickets: https://github.com/kamp-us/tea-fabrika/issues/2992 and https://github.com/kamp-us/tea-fabrika/issues/2949, so
the pull request says `Closes #2992` and `Closes #2949`. Every path is checked against `origin/main` at `a2f9562`.
Installed: effect 4.1.3 (patched). Ticket 2804 (settings) may run beside this in `@kalfa/git`; this plan touches no
package config and not `Settings.ts`.

**Amendment (lead): F40 moved to https://github.com/kamp-us/tea-fabrika/issues/3008.** This pull request builds slices 1
and 3 only: F39 draws `readTogether`, and `Listed`'s doc (2949). Slice 2 (F40, and its local `settle`) is not built here;
everything below about F40 is kept as the record of the idea and is now 3008's to plan.

```ts
// The whole idea, in F39: draw readTogether, and read both streams side by side so a together reply can end.
const stand =
  yield *
  standIn(() => ({
    code: 0,
    stdout: out,
    stderr: err,
    ...(together ? { readTogether: true } : {}),
  }));
const [outPulls, errPulls] =
  yield *
  Effect.all(
    [
      Stream.runCollect(Stream.chunks(handle.stdout)),
      Stream.runCollect(Stream.chunks(handle.stderr)),
    ],
    { concurrency: 2 },
  );
```

**Test support and one doc comment. No product line moves.**

## The answer

- **The gap (2992).** F39 (`kalfa/git/src/StandIn.test.ts:47-64`) never sets `readTogether`, so the `withOther` branch
  (`kalfa/git/src/StandIn.test-support.ts:204-223`) has no law on how it chunks. A plant there such as
  `Stream.rechunk(stream, 4096)` keeps every law green. Its one user, F29 (`ProcessFetch.credential.test.ts:731-732`),
  passes single strings, so it cannot see the chunks either.
- **The fix.** F39 draws `together: boolean`. It reads stdout and stderr side by side with
  `Effect.all(..., { concurrency: 2 })`, in both cases. A together reply read one after the other never ends, by design,
  so side by side is the only read that works for both. The checks stay `expectOnePerPull` as they are.
- **F40 (my add, 70%).** `withOther` has a second job F39 cannot see: a stream gives nothing until the other is being
  read. F29's own plant (read stdout to its end, then stderr) is only red because of that wait. If someone drops the
  `Deferred.await(other)`, F29's plant goes green and no law notices. F40 pins the wait.
- **The doc (2949).** `Listed`'s doc (`kalfa/git/src/internal/command.ts:58-63`) says the read stops at `entries`
  entries. `lister` reads until one entry more (`full` checks `entries + 1`, line 235; `lister`'s doc, line 246).
  The fix rewords the doc to match. Comment only.

## What I read

- `kalfa/git/src/StandIn.test-support.ts`: `Reply` (42-52, `readTogether?: true`), `standIn` (157-245), `chunks`
  (194-199, one chunk per pull since ticket 2950), `withOther` (204-209), `together` (211), `out`/`err` (213-223).
- `kalfa/git/src/StandIn.test.ts`: F39, `chunkArb`, `listArb`, `expectOnePerPull`, all 64 lines.
- `kalfa/git/src/ProcessFetch.credential.test.ts:715-756`: F29, the only `readTogether` user; it uses `settle` and
  `fiber.pollUnsafe()` to see a call did not end.
- `kalfa/git/src/ProcessFetch.test-support.ts:248`: `settle`, 50 `Effect.yieldNow`. Five test files define the same
  line locally (`TimeLimits.test.ts:25`, `FetchSweep.test.ts:43`, and others).
- `kalfa/git/src/internal/command.ts:40-70` (`Listed`) and `225-283` (`full`, `firstEntries`, `lister`).
- `.kalfa/quests/2950-stand-in-chunk-reads-PLAN.md`: the plan that made F39.
- Effect 4.1.3 source: `Stream.unwrap` (`Stream.ts:1715`, `Channel.unwrap` over the inner channel, so pulls pass
  through as they are), `Stream.chunks` (`:12432`), `Stream.rechunk` (`:12467`), `Effect.forkChild` (`Effect.ts:18237`),
  `Fiber.pollUnsafe` (`Fiber.ts:88`).
- Settled notes: `rg -il "readTogether|stand-in|standin"` and `rg -il "chunk|side by side"` over `.kalfa/decisions`,
  `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Hits (`a-law-watches-calls-with-a-recorder.md`,
  `effect-crypto-through-services.md`, decisions 0080 and 0102) say nothing on how a stand-in stream reads.
- Law numbers: the highest in `kalfa/git` is F39; no plan in `.kalfa/quests` uses F40.

## How others do it

- **Testing the generator** (QuickCheck's habit, recalled): a test double a law leans on gets laws of its own, one per
  behavior, so it cannot quietly stop making the case the law needs. 2950 gave the plain branch its law; this gives the
  together branch the same, plus its wait.
- **Effect** (read, above): `Effect.all` with `concurrency: 2` is the library's way to run two reads at once; it is what
  `lister` (`command.ts:271`) and `exec` already use to read a child's stdout and stderr together.
- **Node and pipes** (recalled): a parent that reads one pipe to its end while the child fills the other deadlocks.
  Node's `child_process` docs warn of it for `stdio: 'pipe'`. `readTogether` is the stand-in's model of that child.

## The shape

F39 after the change (a sketch; the title adds "with readTogether and without, read side by side"):

```ts
// Plant (F39): today's `Stream.fromIterable(list)` with no `chunkSize` ...; (new) `Stream.rechunk(stream, 4096)` inside `withOther`,
// so a together reply comes in one pull.
it.effect.prop(
  "F39 the stand-in gives a list reply's stdout and stderr one chunk per read, with readTogether and without: ...",
  { out: listArb, err: listArb, together: Arbitrary.schema(Schema.Boolean) },
  ({ out, err, together }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const stand = yield* standIn(() => ({ code: 0, stdout: out, stderr: err, ...(together ? { readTogether: true } : {}) }));
        const handle = /* as today */;

        const [outPulls, errPulls] = yield* Effect.all(
          [Stream.runCollect(Stream.chunks(handle.stdout)), Stream.runCollect(Stream.chunks(handle.stderr))],
          { concurrency: 2 },
        );

        expectOnePerPull(outPulls, out, "stdout");
        expectOnePerPull(errPulls, err, "stderr");
      }),
    ),
  { arbitrary: { runs: 100, seed: 119120 } },
);
```

- The spread form is because the repo sets `exactOptionalPropertyTypes` (`tsconfig.base.json:8`) and `readTogether`
  is `true` or absent, never `false`.
- `Reply` and `withOther` do not change.

F40, in the same file (a sketch):

```ts
// Plant (F40): `withOther` returns `stream` without `Deferred.await(other)`, so a together stream ends while the other is
// never read; F29's plant then goes green.
it.effect.prop(
  "F40 a readTogether reply gives nothing on one stream until the other is being read: the first stream read alone does not end, and once the other is read both end with what was given",
  { out: listArb, err: listArb, first: Arbitrary.schema(Schema.Literals(["stdout", "stderr"])) },
  ({ out, err, first }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const stand = yield* standIn(() => ({ code: 0, stdout: out, stderr: err, readTogether: true }));
        const handle = /* as in F39 */;
        const [one, other] = first === "stdout" ? [handle.stdout, handle.stderr] : [handle.stderr, handle.stdout];

        const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.chunks(one)));
        yield* settle;
        expect(fiber.pollUnsafe(), `${first} read alone: it waits`).toBeUndefined();

        const otherPulls = yield* Stream.runCollect(Stream.chunks(other));
        const firstPulls = yield* Fiber.join(fiber);
        // then expectOnePerPull on both, each against its own given list
      }),
    ),
  { arbitrary: { runs: 50, seed: 119120 } },
);
```

- `settle` is the same 50-`yieldNow` line the five other files define locally. F40 defines it locally too, as they do
  (see Findings).
- `Schema.Literals` and the `Arbitrary.schema` form are checked by the builder against 4.1.3; a plain boolean draw for
  `first` does the same job if `Literals` reads worse.

`Listed`'s doc after the change (2949):

```ts
/**
 * A command whose stdout is read only until it holds one entry more than `entries` entries of `diff-tree -z`, and then it
 * is let go: the answer is then the files limit and no more of the list is read. A list that holds no more than `entries`
 * entries is read whole.
 *
 * @internal
 */
```

## One value traced

F39 draws stdout `[Uint8Array [1], "é"]`, stderr `["x"]`, `together: true`.

1. `standIn` builds `out = withOther(outOpened, errOpened, chunks(stdout))`, and `err` the other way round.
2. `Effect.all` starts both reads. The stdout read runs `withOther`'s effect: it completes `outOpened`, then waits on
   `errOpened`. The stderr read completes `errOpened` and waits on `outOpened`, which is done, so it gets its stream.
   Then stdout's wait ends too.
3. `Stream.unwrap` hands each inner pull through as it is. stdout gives `[[1]]`, then `[[0xc3, 0xa9]]`; stderr gives
   `[[0x78]]`.
4. `expectOnePerPull`: stdout `[1, 1]`, stderr `[1]`, buffers and UTF-8 match. Green.
5. Plant: `Stream.rechunk(stream, 4096)` in `withOther`. stdout now gives one pull of two. F39 sees `[2]`, not `[1, 1]`.
   Red. On today's F39 (never together) the same plant is green: that is the gap.

F40 with `first: "stdout"`: the forked read completes `outOpened` and waits on `errOpened`, which nobody completes.
After `settle` the fiber has no exit: green. Plant: `withOther` returns `stream` at once, so the stdout read ends inside
`settle` and `pollUnsafe()` is an exit. Red.

## Generators

- `(k)` chunk kinds and `(n)` list lengths: `chunkArb` and `listArb` as F39 has them today (bytes, `wideArb` text, empty
  of each; 1 to 64 chunks).
- `(t)` readTogether, for F39: `true` and absent. `true` reaches the `withOther` branch; absent keeps today's branch
  under the same law, so neither branch can lose its one-per-pull read.
- `(f)` which stream is read first, for F40: `stdout` and `stderr`, so the wait is pinned on both sides of `withOther`.
- `(n)` with one chunk matters for F40's plant only through `(f)`: a one-chunk list ends at once without the wait, so
  every `(n)` turns the plant red.

## Laws

| Id  | Law                                                                                                                                                               | Kind                    | Inputs                                                | Plant (the wrong rule that turns it red)                                                                                                                                                                                              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F39 | A list reply's stdout and stderr come one chunk per pull, each the given bytes or the text's UTF-8, in order, with `readTogether` and without, read side by side. | test, `StandIn.test.ts` | generated: `(k)`, `(n)`, `(t)`; 100 runs, seed 119120 | Today's three stay. New (4): `Stream.rechunk(stream, 4096)` inside `withOther`; `(t)`'s `true` with `(n)` above 1 gives one pull.                                                                                                     |
| F40 | A `readTogether` stream read alone does not end; once the other is read, both end with what was given.                                                            | test, `StandIn.test.ts` | generated: `(k)`, `(n)`, `(f)`; 50 runs, seed 119120  | (1) `withOther` drops `Deferred.await(other)`: `(f)`'s first stream ends alone. (2) `withOther` waits only on stdout's side (stderr's call passes its own deferred twice): `(f)` = `stdout` still waits, `(f)` = `stderr` ends alone. |

- Not lint, not type: pulls and waits are run-time behavior.
- No host-only law: the stand-in is the double; a real pipe's behavior is the kernel's.
- 2949 is a comment; no law reads it. `pnpm lint` covers it.
- The builder runs each plant by hand, sees it red, and puts the code back. No plant is committed. F39's new plant must
  also be run on today's F39 to show it green there (the gap is real).

## Files

| File                                | Change                                                                                                                    | Product lines expected  |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/git/src/StandIn.test.ts`     | F39 draws `together`, reads side by side, title and plant comment; header names ticket 2992; new F40 and a local `settle` | 0 (about 40 test lines) |
| `kalfa/git/src/internal/command.ts` | `Listed`'s doc, lines 58-60, says one entry more than `entries`                                                           | 0 (3 comment lines)     |

`StandIn.test-support.ts` does not change.

## Size

1. F39 draws `readTogether` and reads side by side; its plant (4) run red by hand, and green on the old F39. About 8
   lines, under half an agent hour.
2. F40 with `settle`; its two plants run red by hand. About 30 lines, under one agent hour. Lands whole on its own;
   drop it if the lead keeps the ticket's narrow scope.
3. `Listed`'s doc (2949). 3 comment lines, minutes.

Checks: `nice -n 15 pnpm exec vitest run kalfa/git/src/StandIn.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, `pnpm format`, `pnpm lint`.

## Calls taken

- **Read side by side in both cases (90%).** A together reply read one after the other hangs by design, and the ticket
  asks for `Effect.all(..., { concurrency: 2 })`. Reading the plain case the same way loses nothing: its chunks are
  checked the same.
- **Add F40 (70%).** Not asked. Without it, the wait that makes F29's plant red has no law, so a later edit can blind
  F29 silently. Cost: about 30 test lines, one file already touched. Against: it widens a 5-line ticket. My doubt is
  scope, not the law.
- **`Reply` stays `readTogether?: true` (90%).** Making it `boolean` would let the law pass `together` straight in, but
  `false` and absent would then be two ways to say one thing. The spread keeps one.
- **`settle` local, not imported (80%).** Importing it from `ProcessFetch.test-support.ts` ties the stand-in's law file
  to a fetch support file. Five files already keep it local; one more matches them. A shared home is a finding, not
  this ticket.
- **2949 rides along (95%).** The brief says so; it is three comment lines in a file 2804 does not touch.

## Records

- Glossary: no new word. "stand-in", "pull" and "readTogether" are already the package's or Effect's words.
- No decision: nothing hard to reverse.

## What this plan cannot tell us

- I ran nothing. That plant (4) is red on the new F39 and green on the old, and that F40's plants are red, is read from
  the stand-in and effect 4.1.3's source, not seen. The builder sees it.
- Whether 50 yields is enough for F40 to call a fiber stuck. It is enough for F29 on the same stand-in, which is the
  best evidence I have.

## Open questions

None for the owner. For the lead: keep F40, or only F39 as the ticket says? (my lean: keep, 70%)

## Findings

- **`settle` is copied in six places.** The same `Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, ...)`
  line lives in `ProcessFetch.test-support.ts:248` (exported), `Fetch.holds.test-support.ts:17`, `TimeLimits.test.ts:25`,
  `FetchSweep.test.ts:43`, `FetchStow.test.ts:38` and `ProcessRepository.rebase.test.ts:238`; F40 would make seven. Not
  a bug, but a change to how long "settled" is must be made seven times. Worth a small ticket for one home in
  `kalfa/git`'s test support.
