# Plan: F40 pins the stand-in's readTogether wait (ticket 3008)

This is the kalfa packages (`kalfa/`), today's tooling: `@kalfa/git`, at `kalfa/git`. It is not `next/` and not the frozen
app. Ticket: https://github.com/kamp-us/tea-fabrika/issues/3008, so the pull request says `Closes #3008`. Every path is
checked against `origin/main` at `544f017`. Installed: effect 4.1.3 (patched). The shared `settle` helper is
https://github.com/kamp-us/tea-fabrika/issues/3009, a separate ticket after this one; this plan does not build it.

```ts
// The whole idea: read one together stream alone and see it wait; then read the other and see both end with what was given.
const firstRead = yield * Effect.forkChild(Stream.runCollect(Stream.chunks(first)));
yield * settle;
expect(firstRead.pollUnsafe(), `${side} read alone: it waits for the other`).toBeUndefined();
const otherRead = yield * Effect.forkChild(Stream.runCollect(Stream.chunks(other)));
yield * settle;
// both have ended; each gave its own list, one chunk per pull
```

**Test only. One file. No product line moves.**

## The answer

- **The gap.** `withOther` (`kalfa/git/src/StandIn.test-support.ts:205-209`) makes a `readTogether` stream say it is
  being read, then wait for the other stream before it gives anything. No law checks that wait. F39
  (`StandIn.test.ts:49-77`) reads both streams side by side, so it is green with or without the wait. F29
  (`ProcessFetch.credential.test.ts:715-756`) leans on the wait: its plant (read stdout to its end, then stderr) is red
  only because of it. Drop the wait and F29's plant goes green, and no law notices.
- **The fix.** A new law, F40, in `kalfa/git/src/StandIn.test.ts`. For each side (stdout first, then stderr first), on
  a fresh stand-in: read that side alone and see it has not ended after `settle`. Then read the other side, `settle`,
  and see both have ended. Each gave its own list, one chunk per pull (F39's `expectOnePerPull`).
- **Law id: F40.** The highest on main in `kalfa/git` is F39 (`StandIn.test.ts:50`). `rg '\bF4[0-9]\b' kalfa/git`
  finds nothing. The only plan that names F40 is `.kalfa/quests/2992-f39-read-together-PLAN.md`, which moved it to this
  ticket. No open pull request touches `kalfa/git`.
- **Plants.** Five, each run red by hand and put back: no wait at all, a wait on one side only, `together` forced to
  `false` (from the review comment on the ticket), the "being read" signal never sent, and the waiting side giving
  nothing after its wait.

## What I read

- `kalfa/git/src/StandIn.test-support.ts`, all 330 lines: `Reply` (42-52), `standIn` (157-245), `chunks` (194-199),
  `outOpened`/`errOpened` (201-202), `withOther` (205-209), `together` (211), `out`/`err` (213-223), `all` (233).
- `kalfa/git/src/StandIn.test.ts`, all 77 lines: F39, `chunkArb`, `listArb`, `expectOnePerPull`.
- `kalfa/git/src/ProcessFetch.credential.test.ts:715-756`: F29, the style to follow: `Effect.forkDetach`, `settle`,
  `fiber.pollUnsafe()`, interrupt if it has not ended, then `expect`, with a `reached` list so every slot is proved run.
- `kalfa/git/src/ProcessFetch.test-support.ts:247-251`: the exported `settle`, 50 `Effect.yieldNow` in a row. Five more
  files define the same line locally (ticket 3009 lists them).
- The ticket, its review comment (the `const together = false;` plant), and ticket 3009.
- `.kalfa/quests/2992-f39-read-together-PLAN.md`: F40's first sketch, kept there as the record and handed to this ticket.
- Effect 4.1.3 source: `Effect.forkChild` (`Effect.ts:18237`: the child is tied to the parent fiber and ends with it),
  `Effect.forkDetach` (`Effect.ts:18425`), `Fiber.pollUnsafe` (`Fiber.ts:88`: the exit, or `undefined` while running).
- Settled notes: `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and
  `kalfa/git/GLOSSARY.md` for `readTogether|withOther`, `stand-in|standin|stand in`, `settle|pollUnsafe|yieldNow` and
  `deadlock|side by side`. The hits (`a-law-watches-calls-with-a-recorder.md`, `effect-differences-say-why.md`,
  decisions 0080, 0102, 0104 and others) use the words in other senses. Nothing settles how a stand-in stream waits.

## How others do it

- **Test the test double.** A fake that laws lean on gets laws of its own, so it cannot quietly stop making the case
  those laws need (Martin Fowler, "ContractTest", recalled, not re-read). Ticket 2950 gave the plain branch its law, and
  2992 gave the together branch its chunking. This gives the together branch its wait.
- **Erlang/OTP's habit for "it did not happen".** An Erlang test checks a process got no message with a
  `receive ... after T` timeout (recalled). Effect's version, on a test clock, is to let every ready fiber run
  (`settle`) and then ask the fiber for its exit without waiting (`pollUnsafe`). That is what F29 and the fetch laws
  already do, so F40 does the same.
- **The pipe it models.** A parent that reads one pipe to its end while the child fills the other one hangs. Node's
  `child_process` docs warn about it for `stdio: 'pipe'` (recalled). `readTogether` is the stand-in's model of that
  child, and the wait is the model.

## The shape

F40, in `kalfa/git/src/StandIn.test.ts`, below F39 (a sketch; the builder picks the last words):

```ts
// Lets every fiber that can run, run. The same line as ProcessFetch.test-support.ts's; one home for it is ticket 3009.
const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, { concurrency: 1, discard: true });

// Plant (F40): `withOther` gives its stream without `Deferred.await(other)`; one side waits and the other does not
// (`withOther(errOpened, errOpened, ...)` for stderr); `const together = false;`; `withOther` never completes `mine`;
// `withOther` gives `Stream.empty` after its wait.
it.effect.prop(
  "F40 a readTogether reply gives nothing on one stream until the other is being read: read alone, stdout or stderr does not end, and once the other is read too, both end, each with the chunks it was given",
  { out: listArb, err: listArb },
  ({ out, err }) =>
    Effect.gen(function* () {
      const reached: Array<string> = [];

      for (const side of ["stdout", "stderr"] as const) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const stand = yield* standIn(() => ({ code: 0, stdout: out, stderr: err, readTogether: true }));
            const handle = /* spawn `git status` as F39 does */;
            const [first, other] = side === "stdout" ? [handle.stdout, handle.stderr] : [handle.stderr, handle.stdout];

            const firstRead = yield* Effect.forkChild(Stream.runCollect(Stream.chunks(first)));
            yield* settle;
            expect(firstRead.pollUnsafe(), `${side} read alone: it waits for the other`).toBeUndefined();

            const otherRead = yield* Effect.forkChild(Stream.runCollect(Stream.chunks(other)));
            yield* settle;
            const ended = firstRead.pollUnsafe() !== undefined && otherRead.pollUnsafe() !== undefined;

            if (!ended) {
              yield* Fiber.interrupt(firstRead);
              yield* Fiber.interrupt(otherRead);
            }

            expect(ended, `${side} first: once the other is read, both end`).toBe(true);
            const [outPulls, errPulls] = side === "stdout"
              ? [yield* Fiber.join(firstRead), yield* Fiber.join(otherRead)]
              : [yield* Fiber.join(otherRead), yield* Fiber.join(firstRead)];
            expectOnePerPull(outPulls, out, `${side} first, stdout`);
            expectOnePerPull(errPulls, err, `${side} first, stderr`);
            reached.push(side);
          }),
        );
      }

      expect(reached, "both sides").toEqual(["stdout", "stderr"]);
    }),
  { arbitrary: { runs: 50, seed: 119120 } },
);
```

- The ended check is bounded, as F29's is. A plain `Fiber.join` would hang under plant (4) and the run would die on
  vitest's timeout, not on F40's message.
- The file's header comment gets one sentence: F40 pins the wait `readTogether` makes (ticket 3008).
- `Reply`, `withOther` and the rest of `StandIn.test-support.ts` do not change.
- Imports added to `StandIn.test.ts`: `Fiber` from `effect`.

## One value traced

Drawn: `out = ["a"]`, `err = [Uint8Array [7, 8]]`. Side `stdout` first.

1. `standIn` builds `out = withOther(outOpened, errOpened, chunks(["a"]))` and `err = withOther(errOpened, outOpened, ...)`.
2. `firstRead` pulls stdout. `Stream.unwrap` runs `withOther`'s effect: it completes `outOpened`, then waits on
   `errOpened`. Nobody has completed it.
3. `settle` lets that fiber run 50 times over. It is still waiting. `pollUnsafe()` is `undefined`. First check green.
4. `otherRead` pulls stderr: it completes `errOpened`, then waits on `outOpened`, which is done, so it gets its stream
   and gives `[[7, 8]]`. `errOpened` being done wakes `firstRead`, which gives `[[0x61]]`.
5. `settle`; both fibers have exits. `ended` is `true`. `expectOnePerPull`: stdout `[1]` with UTF-8 `a`, stderr `[1]`
   with the very buffer given. Green. Side `stderr` runs the same on a fresh stand-in, mirrored.

Under plant (1) (`withOther` returns `stream` at once), step 2 never waits: stdout ends inside `settle`, step 3 sees an
exit, and F40 is red with "stdout read alone: it waits for the other". Under plant (4) (`mine` never completed), step 3
is green, but in step 4 stderr waits on `outOpened` forever. Step 5 sees no exit, interrupts both, and F40 is red with
"once the other is read, both end".

## Generators

- `(k)` chunk kinds and `(n)` list lengths: F39's `chunkArb` and `listArb`, reused as they are (bytes, `wideArb` text,
  an empty chunk of each; 1 to 64 chunks per list). They reach the "with what was given" check through every kind of
  chunk; `minLength: 1` means every list has at least one pull, so plant (5) is red on every run.
- `(s)` which side is read first: `stdout` and `stderr`, both in every run, with a `reached` list that proves both ran.
  Plant (2) is red only on the side that does not wait, so both sides must run.

## Laws

| Id  | Law                                                                                                                                                                   | Kind                    | Inputs                                                              | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F40 | A `readTogether` stream read alone does not end; once the other is read too, both end, each with its own chunks, one per pull. For stdout first and for stderr first. | test, `StandIn.test.ts` | generated: `(k)`, `(n)`; `(s)` both every run; 50 runs, seed 119120 | (1) `withOther` drops `Deferred.await(other)`: `(s)` both sides end alone. (2) a wait on one side only, `err = withOther(errOpened, errOpened, ...)` or `err = chunks(reply.stderr)`: `(s)` = `stderr` ends alone. (3) `const together = false;` at line 211: `(s)` both sides end alone. (4) `withOther` never runs `Deferred.succeed(mine, undefined)`: the first read waits, but then neither ends. (5) `withOther` gives `Stream.empty` after its wait: `(k)`/`(n)` stdout's pulls are `[]`, not one per chunk. |

- Not lint, not type: a wait is run-time behavior.
- No host-only law: the stand-in is the double, and a real pipe's behavior is the kernel's.
- The builder runs each plant by hand, sees F40 red with the message named above, and puts the code back. No plant is
  committed. Plant (1) must also be run against F39 and F29 as they are on main, to show the gap is real: F39 stays
  green, and F29 itself stays green (only F29's own plant changes color).

## Files

| File                            | Change                                                                           | Product lines expected  |
| ------------------------------- | -------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/git/src/StandIn.test.ts` | F40 and its plant comment, a local `settle`, `Fiber` import, one header sentence | 0 (about 45 test lines) |

## Size

1. F40 with its local `settle`; its five plants run red by hand. About 45 test lines, under one agent hour. Lands whole.

Checks: `nice -n 15 pnpm exec vitest run kalfa/git/src/StandIn.test.ts`, then `pnpm format`, `pnpm lint`, and
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`.

## Calls taken

- **Both sides in every run, not one drawn side (90%).** The ticket says "drawn: which side is read first". A loop with
  a `reached` list is F29's own form, proves both sides ran on every seed, and costs one extra stand-in per run. A drawn
  boolean reaches both sides only if the seed happens to.
- **Bound the "both end" check with `settle` and `pollUnsafe`, not a plain join (90%).** A plain join turns plant (4)
  into a vitest timeout, which says nothing about why. `Effect.timeout` does not help: `it.effect` runs on a test clock.
- **Check "what was given" with F39's `expectOnePerPull` (75%).** It is already in the file and is stronger than
  comparing joined bytes. The cost: a chunking plant like F39's `Stream.rechunk` turns F40 red as well as F39. Two red
  laws for one break is fine; a weaker check would need a new helper.
- **`settle` local, not imported from `ProcessFetch.test-support.ts` (75%).** `StandIn.test.ts` holds the double's own
  laws. Importing from a fetch support file that is itself built on the double turns the dependency the wrong way. One
  more local copy is ticket 3009's to fold in: its list of files grows from six to seven.
- **`forkChild`, not F29's `forkDetach` (80%).** A child fiber ends with the test if an `expect` throws mid-run, so no
  waiting read is left behind. F29 forks a whole fetch call and interrupts by hand; here the read lives in the test's
  own scope.

## Records

- Glossary: no new word. "stand-in", "pull" and `readTogether` are already the package's or Effect's words.
- No decision: nothing hard to reverse.

## What this plan cannot tell us

- I ran nothing. That each plant is red, and with which message, is read from the stand-in and effect 4.1.3's source,
  not seen. The builder sees it.
- Whether 50 yields lets a 64-chunk read finish inside one `settle`. F29 and the fetch laws finish whole fetch calls in
  one, which is the best evidence I have. If a run is flaky, the builder calls `settle` twice in the "both end" step, as
  `FetchStow.test.ts:175-181` does, and says so in the pull request.

## Open questions

None for the owner. For the lead: ticket 3009's file list should add `kalfa/git/src/StandIn.test.ts` once this lands.

## Findings

- **`settle` is now in seven files.** With F40 the local copy count is six plus the exported one in
  `ProcessFetch.test-support.ts:248`. Ticket https://github.com/kamp-us/tea-fabrika/issues/3009 covers it; its body
  names six files and does not yet list `StandIn.test.ts`. Not a bug.
