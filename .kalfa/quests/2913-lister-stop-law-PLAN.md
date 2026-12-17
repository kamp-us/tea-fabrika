# Plan: a law sees @kalfa/git's lister stop reading stdout once the list is full (ticket 2913)

This is the kalfa packages (`kalfa/`), today's tooling: `@kalfa/git`, at `kalfa/git`. It is not `next/` and not the frozen
app. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2913, so the pull request says `Closes #2913`. The gap was
named in review of https://github.com/kamp-us/tea-fabrika/pull/2903 (ticket 2894, plan
`.kalfa/quests/2894-lister-linear-PLAN.md`). Every path is checked against `origin/main` at `1048efa`. Installed: effect
4.1.3 (patched). Another lane (ticket 2789, Ref rules) works in `@kalfa/git` now, so this change touches only
`kalfa/git/src/internal/command.test.ts`.

```ts
// The whole idea, a sketch. The law hands the lister a stdout that never ends of its own: the list, then one more entry on
// each pull, then a failure. It counts the pulls. The lister must answer TooMany after exactly the pull that made the read
// full, never pull again, and never ask the exit code.
const pulls = yield * Ref.make(0);
const stdout = Stream.fromEffectRepeat(
  Ref.getAndUpdate(pulls, (n) => n + 1).pipe(Effect.flatMap(give(list))),
);
```

**Law-only. No product line moves.** Today's code passes the new law; the plants below turn it red.

**No call under 80%.** The closest is where the law's stdout is built (80%): in `command.test.ts`, wrapping the stand-in's
handle, not in `StandIn.test-support.ts`.

## The answer

- **The gap.** `lister` (`kalfa/git/src/internal/command.ts:251`) reads stdout through `firstEntries`
  (`command.ts:238`), a `Sink.reduceWhile` whose rule `!full(entries)` stops the pull at one entry over. F36 holds `full`
  and F37 holds the answers, but in F37 stdout ends right after the list. So a rule of `() => true` reads to the end, gets
  the same bytes, and answers the same: every law stays green.
- **The law, F38.** Through the stand-in, give the lister a stdout that keeps going after the list: each pull past the
  list gives one more whole entry, and after a bound it fails. Count every pull. For any cap, the lister answers
  `TooMany { limit: "files", most: cap }`, after exactly as many pulls as it takes to hold `cap + 1` entries, and it never
  asks the exit code.
- **Why it turns red.** With `() => true`, the read goes on to the failure: the answer is `GitUnavailable` (`Unreadable`),
  not `TooMany`, and the pull count is past the stop. With a rule that stops one chunk late, the answer is still `TooMany`
  but the pull count is one too many. Both red, with no test timeout.

## What I read, and what runs today

- `kalfa/git/src/internal/command.ts`: `Listed`'s doc (lines 58-63), `Read`, `gather` and `full` (lines 197-235),
  `firstEntries` (lines 238-243), `lister` (lines 251-281). `lister` forks the stderr read, runs stdout into
  `firstEntries`, and if `full(entries)(seen)` fails with `TooMany` before it asks `handle.exitCode`. Only after a list
  that is not full does it join stderr and ask the exit code.
- `kalfa/git/src/internal/command.test.ts`: F33 (`firstBytes`), F36 (`gather` and `full`, pure), F37 (`lister` on the
  stand-in, stdout cut at drawn places, caps `0, n, n-1, n+1, pick`). Helpers there: `int`, `fresh`, `nulsOf`, `META`,
  `utf8`, `cutAt`. F37's comment says today's lister passes it.
- `kalfa/git/src/StandIn.test-support.ts`: `standIn(script)` (line 157) records each call and counts ended scopes. A
  reply's stdout is a finite list; `"hang"` makes stdout, stderr and the exit code all `never`. No reply gives a stdout
  that goes on after a list, and none counts pulls. Its `chunks` helper (line 194) uses `Stream.fromIterable` on an array,
  which is `Stream.fromArray`: the whole list is **one** pull (`effect/src/Stream.ts:1005`, `:1100`).
- Effect 4.1.3, read in `node_modules/.pnpm/effect@4.1.3_patch_hash=…/node_modules/effect/src`:
  - `Sink.reduceWhile` (`Sink.ts:1586`): checks the rule on the start state, then pulls a batch, folds each element,
    and as soon as the rule is false it ends with the rest of the batch as leftover. It pulls nothing more.
  - `Stream.run` (`Stream.ts:19297`): `Channel.toPullScoped` then `runSink`: pull-driven, no read ahead, and the stream's
    scope closes when the sink is done.
  - `Stream.fromEffectRepeat` (`Stream.ts:478`): `fromPull(Effect.succeed(Effect.map(effect, Arr.of)))`, so each pull runs
    the effect once and gives one element. A counter in that effect counts pulls exactly.
  - `ChildProcessSpawner.make` and `makeHandle` (`process/ChildProcessSpawner.ts:226`, `:237`): a handle is its params
    with a prototype, so a law can build a new handle from the stand-in's with `stdout` and `exitCode` swapped.
- `kalfa/git/src/ProcessRepository.ts:1156`: the one caller, for `diff-tree -r -z`. P14 and P16
  (`ProcessRepository.diffs.test.ts`) hold `TooMany` at one entry over, with stdout that ends.
- `kalfa/git/src/Credential.test-support.ts:270`: `wideArb` draws no NUL, so a path never adds a NUL.
- Settled notes: `rg -il "stand-in|standin"`, `rg -il "backpressure|stop reading|let go"` and `rg -il "plant|property"`
  over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Hits read:
  `.kalfa/patterns/a-law-watches-calls-with-a-recorder.md` (the Recorder is `next/` only, and watches a service's calls,
  not a stream's pulls, so it does not fit here), decisions 0096 (one agent writes the laws and the build), 2638, 1883,
  0042 (none about streams). No note decides how a law watches a stream's reads.

## How others do it

- **Unix pipes** (recalled, POSIX `write(2)`, EPIPE and SIGPIPE): `git diff-tree | head -n 5` is the plain shape. The
  reader takes what it needs and closes its end; the writer is stopped by the closed pipe. The reader never reads on to
  the end. That is what `lister` does: stop, then let the child go with the scope.
- **Erlang/OTP** (recalled, `open_port/2` with `{line, L}` and `port_close/1`, https://www.erlang.org/doc/apps/erts/erlang.html#open_port/2):
  a port owner that has what it needs calls `port_close` instead of reading every message; a test of such a loop feeds a
  port program that never stops writing and checks the owner returns.
- **Effect** (read, above): streams are pull-driven, so "stopped reading" means "pulled no more". The plain way to see
  it is to count pulls on a stream built with `Stream.fromEffectRepeat`, the library's own one-element-per-pull source.
- **Property testing of lazy consumers** (recalled: QuickCheck's habit, and Haskell's `take n (repeat x)` laws): give an
  infinite producer and check the consumer ends and took exactly what it needed. F38 is that law, with the producer made
  finite only by a failure the right code never reaches, so a wrong rule fails fast instead of hanging.

## The shape

Product code: no change. The law's helpers, in `command.test.ts` (a sketch):

```ts
// One more whole entry, as each pull past the list gives it.
const MORE = utf8.encode(`${META}\0more\0`);

// How many pulls past the list the stdout gives before it fails, far more than any cap here needs (caps are at most 51).
const TAIL = 100;

/**
 * A stdout that never ends of its own: pull i gives list[i], each pull past the list gives MORE, and pull list.length + TAIL fails.
 * Every pull is counted.
 */
const endless = (
  list: ReadonlyArray<Uint8Array>,
  pulls: Ref.Ref<number>,
): Stream.Stream<Uint8Array, PlatformError.PlatformError> =>
  Stream.fromEffectRepeat(
    Ref.getAndUpdate(pulls, (n) => n + 1).pipe(
      Effect.flatMap((at) =>
        at < list.length + TAIL
          ? Effect.succeed(list[at] ?? MORE)
          : Effect.fail(
              PlatformError.badArgument({
                module: "ChildProcess",
                method: "stdout",
                description: "read past the stop",
              }),
            ),
      ),
    ),
  );

/** How many pulls it takes to hold cap + 1 entries: the least k whose first k chunks hold 2 * (cap + 1) NULs. */
const stopAt = (list: ReadonlyArray<Uint8Array>, cap: number): number => {
  const wanted = 2 * (cap + 1);
  let nuls = 0;

  for (const [at, chunk] of list.entries()) {
    nuls += nulsOf([chunk]);
    if (nuls >= wanted) return at + 1;
  }

  return list.length + Math.ceil((wanted - nuls) / 2); // each pull past the list adds two NULs
};

// The stand-in's spawner, with each child's stdout swapped for `endless` and its exit code recorded when asked.
const endlessLayer = (
  stand: StandIn,
  list: ReadonlyArray<Uint8Array>,
  pulls: Ref.Ref<number>,
  asked: Ref.Ref<boolean>,
) =>
  Layer.effect(ChildProcessSpawner.ChildProcessSpawner)(
    Effect.gen(function* () {
      const inner = yield* ChildProcessSpawner.ChildProcessSpawner;

      return ChildProcessSpawner.make((command) =>
        inner.spawn(command).pipe(
          Effect.map((handle) =>
            ChildProcessSpawner.makeHandle({
              ...handle,
              stdout: endless(list, pulls),
              exitCode: Effect.andThen(Ref.set(asked, true), handle.exitCode),
            }),
          ),
        ),
      );
    }),
  ).pipe(Layer.provide(stand.layer));
```

- `StandIn` is not exported by name today (`interface StandIn` at `StandIn.test-support.ts:54`). The law takes the
  layer only (`stand.layer`) as the argument, or types it as `Awaited`-style `Effect.Success<ReturnType<typeof standIn>>`;
  either keeps the change inside `command.test.ts`. The builder picks; no export is added to `StandIn.test-support.ts`.
- `Layer.effect`'s exact call form follows `Layer.succeed(Tag)(value)` as `StandIn.test-support.ts:240` writes it; the
  builder checks the 4.1.3 signature (`effect/src/Layer.ts`) and uses the curried form it takes.
- `pulls` and `asked` are made fresh for each cap, inside the loop, so one cap's reads never count for the next.

The law, F38 (a sketch):

```ts
it.effect.prop(
  "F38 lister stops reading once the list is full: given a stdout that goes on after the list (one more entry each pull, then a failure), for any cap c it answers TooMany { limit: files, most: c } after exactly the pulls that hold c + 1 entries, pulls no more, and never asks the exit code",
  { paths: Arbitrary.array(wideArb, { minLength: 0, maxLength: 40 }), places: /* as F37 */, pick: int(0, 50) },
  ({ paths, places, pick }) =>
    Effect.gen(function* () {
      const list = cutAt(utf8.encode(paths.map((path) => `${META}\0${path}\0`).join("")), places);
      const n = paths.length;
      const stand = yield* standIn(() => ({ code: 0, stderr: ["warning: ", "a note"] }));

      // (d) every class of cap: none, one less than the list, the list, one more, and a drawn one.
      for (const cap of [0, Math.max(0, n - 1), n, n + 1, pick]) {
        const pulls = yield* Ref.make(0);
        const asked = yield* Ref.make(false);
        const answer = yield* /* lister(...)(["diff-tree", "-r", "-z"], cap) */ .pipe(
          Effect.result, Effect.provide(endlessLayer(stand, list, pulls, asked)));

        // expectFailure(answer.failure, Repository.TooMany, { limit: "files", most: cap }, ...)
        expect(yield* Ref.get(pulls), `${n} entries, cap ${cap}: pulls exactly to the stop`).toBe(stopAt(list, cap));
        expect(yield* Ref.get(asked), `${n} entries, cap ${cap}: no exit code asked`).toBe(false);
      }
    }),
  { arbitrary: { runs: 100, seed: 119120 } },
);
```

## One value traced

Paths `["a", "b"]`, places `[60]`, cap `0`.

1. The list's bytes are `META\0a\0META\0b\0`: 4 NULs. `META` is 98 bytes, so an entry is 101 bytes and the list 202.
   `cutAt` with `[60]` gives two chunks: bytes 0-59 (no NUL) and 60-201 (4 NULs).
2. `stopAt(list, 0)`: wanted is 2. After chunk 0, 0 NULs; after chunk 1, 4 NULs, so `k = 2`.
3. The lister runs `firstEntries(0)`. Pull 0 gives chunk 0: `nuls 0`, the rule `!full(0)` is true, pull again. Pull 1
   gives chunk 1: `nuls 4 >= 2`, the rule is false, the sink ends. `pulls` is 2.
4. `full(0)(seen)` is true, so the lister fails with `TooMany { limit: "files", most: 0 }` and never yields
   `handle.exitCode`: `asked` stays false. Green.
5. The plant `() => true`: pulls 2 to 101 give `MORE`, pull 102 fails. `Effect.mapError(unreadable)` makes it
   `GitUnavailable`. The `TooMany` check fails, `pulls` is 103, not 2. Red.

Cap `2` on the same list: the list holds 2 entries, so the stop is in the tail. `stopAt` is `2 + ceil((6 - 4) / 2) = 3`:
pull 2 gives `MORE`, the read holds 6 NULs, it stops. The lister never pulls the 4th time.

## Generators

- `(e)` entries: 0 to 40 paths from `wideArb` (ASCII, two-byte, three-byte and four-byte characters, no NUL), each
  printed as `diff-tree -r -z` prints it, as F37 does.
- `(c)` cuts: 1 to 63 drawn byte places, as F37's `cutAt`, so a chunk can end inside a character, right at an entry's
  closing NUL, or be empty. An empty chunk is still one pull, so `stopAt` counts it, and an empty chunk right after the
  stop must not be pulled.
- `(d)` caps: `0`; `n - 1` (the stop is the list's last entry, so the tail's first pull is the one that must not happen);
  `n` (the stop is the tail's first entry); `n + 1` (the stop is two pulls into the tail); a drawn `0..50` (anywhere).
  Every cap answers `TooMany`, since stdout never ends of its own.
- `(t)` the tail: each pull past the list gives one more whole entry, and pull `list.length + 100` fails. The failure is
  far past any stop (a cap is at most 51, so at most 52 tail pulls), so right code never meets it, and a rule that reads
  on meets it at once.

## Laws

| Id  | Law                                                                                                                                                                                                                  | Kind                    | Inputs                                                       | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F38 | Given a stdout that goes on after the list, for any cap `c` the lister answers `TooMany { limit: "files", most: c }` after exactly the pulls that hold `c + 1` entries, pulls no more, and never asks the exit code. | test, `command.test.ts` | generated: `(e)`, `(c)`, `(d)`, `(t)`; 100 runs, seed 119120 | (1) `firstEntries`'s rule `() => true` (the ticket's plant): reads into `(t)`'s failure, answers `Unreadable`, pulls past the stop. (2) The rule `(so) => !full(entries + 1)(so)` in `firstEntries` only: still `TooMany`, but `(d)`'s every cap pulls past the stop. (3) `Sink.reduceWhile` swapped for `Sink.reduce(..., gather)` with the `TooMany` check after: reads to `(t)`'s failure. (4) In `lister`, `yield* handle.exitCode` before the `full` check: `asked` is true. |

- Not lint: this is how the code behaves at run time, not its shape. Not type: no type can say "pulls no more".
- No host-only law: the stand-in is the real seam (the lister reads `handle.stdout`, a `Stream`), and a real git cannot
  be made to print forever on cue or to count reads.
- F36 and F37 stay as they are; F38 adds the class they lack: a stdout that does not end where the list ends.
- The builder runs F38 green on today's code, then each plant by hand: red each time, then puts the code back. The plants
  are product edits made only to see red; none is committed.

## Files

| File                                     | Change                                                                                                                                                                            | Product lines expected  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `kalfa/git/src/internal/command.test.ts` | F38 with `MORE`, `TAIL`, `endless`, `stopAt`, `endlessLayer`; the header comment names F38 and ticket 2913. Imports gain `Layer`, `PlatformError`, `Ref`, `Stream` from `effect`. | 0 (about 90 test lines) |
| `kalfa/git/src/internal/command.ts`      | none                                                                                                                                                                              | 0                       |

## Size

1. F38 and its helpers in `command.test.ts`, green on today's code, with the four plants run red by hand. One commit, about
   90 lines, under one agent hour.

Checks: `nice -n 15 pnpm exec vitest run kalfa/git/src/internal/command.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, `pnpm format`, `pnpm lint`.

## Calls taken

- **Where the endless stdout lives: in `command.test.ts`, wrapping the stand-in's handle (80%).** Its natural home is a
  new `Reply` form in `StandIn.test-support.ts`. But the brief keeps this lane to `command.ts` and `command.test.ts` while
  ticket 2789 works in `@kalfa/git`, and F38 is today the only law that needs it. Wrapping the handle keeps the stand-in's
  call record and stops nothing later from moving it there. Cost: about 25 lines that a second user would move.
- **The tail fails after a bound, it does not hang (90%).** A tail of `Stream.never` would make plant (1) hang until
  vitest's timeout: red, but slow and unclear. A failure far past any stop is never met by right code and makes a wrong
  rule fail at once with a clear message. The ticket allows either ("keeps going after the list (or never ends)").
- **Count pulls, not bytes (90%).** Effect's stream is pull-driven, so "read past the stop" is "pulled again". A pull
  count catches a rule that stops one chunk late, which a byte check on the answer cannot see (the answer is the same
  `TooMany`).
- **The exit-code check rides in F38 (85%).** `Listed`'s doc says the child is let go "with no exit code asked of it", and
  no law holds that. It costs one `Ref` in the same stand-in. Under right code it never changes the answer.
- **Law id F38 (80%).** F37 is the highest in `kalfa/git` on main. Ticket 2789 has no branch or plan on main yet; if it
  lands an F38 first, this one takes the next law id not yet used.

## Records

- Glossary: no new domain word. `endless`, `stopAt` and `pull` are test helpers and Effect's own word.
- No decision: nothing hard to reverse is chosen.

## What this plan cannot tell us

- I did not run anything: the plan step writes no code. That today's code passes F38 and each plant fails it is read
  from `Sink.reduceWhile`, `Stream.run` and `Stream.fromEffectRepeat` in effect 4.1.3, not seen. The builder sees it.
- F38 holds the lister against Effect's pull model. It cannot show that a real `git diff-tree` child is stopped once the
  pipe closes; that is the spawner's and the kernel's job, and the time-limit laws (`kalfa/git/src/TimeLimits.test.ts`)
  hold the kill.

## Open questions

None for the owner.

## Findings

1. **`Listed`'s doc says one entry too few.** `kalfa/git/src/internal/command.ts:59-60`: "read only until it holds
   `entries` entries ... and then it is let go: the answer is then the files limit". The code reads until it holds
   `entries + 1` (`full`, line 235, and `lister`'s own doc, line 246). A list of exactly `entries` is read whole and
   answered, as F37 holds. Doc only; no behavior is wrong.
2. **The stand-in gives a stdout list in one pull.** `StandIn.test-support.ts:193-198` builds a list reply with
   `Stream.fromIterable(array)`, which is `Stream.fromArray`: one batch. So F37's "stdout as byte chunks cut anywhere"
   folds many elements but in a single pull; no law with that stand-in can see the read stop between chunks. F38 builds
   its own one-pull-per-chunk stdout for that reason. If a later law needs it, `Stream.fromIterable(list, { chunkSize: 1 })`
   in the stand-in gives one pull per chunk.
