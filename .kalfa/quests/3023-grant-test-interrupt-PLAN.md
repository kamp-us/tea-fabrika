# Plan: Share the grant interrupt test steps (#3023)

[Ticket #3023](https://github.com/kamp-us/tea-fabrika/issues/3023) follows up on
[the review of #3007](https://github.com/kamp-us/tea-fabrika/pull/3007#issuecomment-7288479441).
Checked on main at `4f8af64109180fb6c7c7a7e50e2c5bd449c320c8`. One pull request in `kalfa/codehost`, not `next/`.
Planning probe: one run; measured model cost in dollars unavailable.

```ts
// Sketch: both callers time their grant as before, then share the fiber and clock steps.
const exit =
  yield * interruptGrant(callerHolds ? Effect.uninterruptible(timed) : timed, half, WAIT);
```

## How others do it

- [Elm's guide](https://guide.elm-lang.org/architecture/) separates the model and update from runtime work. Here the
  interrupt is test runtime work, not a new grant state or message. [Erlang/OTP's process reference](https://www.erlang.org/doc/system/ref_man_processes.html)
  separates asynchronous signal delivery from observing how a process exits. Keep those steps separate here, using
  Effect fibers, not OS processes or signals.
- The installed Effect `4.1.3` (patched) and `@effect/vitest` `4.1.3` match the `kalfa/codehost` importer in
  `pnpm-lock.yaml`. `@effect/vitest/src/internal/internal.ts` puts `TestClock` in the test environment. Effect's
  `src/testing/TestClock.ts` shows the fork, advance, and await pattern; `src/Fiber.ts` says `Fiber.interrupt` waits
  for completion and `Fiber.await` returns the `Exit` without raising the cause. Its `src/internal/effect.ts`
  takes the interruptor ID from the calling fiber. Keep the interrupt in a child, not in the test fiber. The installed
  `AGENTS.md` recommends `Effect.fnUntraced` for a reusable generator that needs no span.
- [Vitest's timer guide](https://vitest.dev/guide/mocking/timers) advances fake time with `vi.advanceTimersByTime`.
  These tests already use Effect's clock, so use `TestClock.adjust` rather than adding a second timer system.
- No reusable helper turned up in the repo or installed Effect/Vitest testing APIs, or in an npm search for Effect
  TestClock fiber interrupt. `kalfa/cli/src/store.test-support.ts:806` detaches its interrupt;
  `kalfa/transport/src/Transport.test-support.ts:731` waits on it directly;
  `fabrikalfa/src/RepositoryVariable.test-support.ts:270-278` uses a `Deferred` handshake and a live timeout.
  None has this clock sequence. Do not change those sites or add a dependency.

## Calls and scope

1. **Share only the fiber and clock sequence (98%).** Use the existing `AccessGrant.test-support.ts`, already imported
   by both callers. Keep each caller's `Effect.onExit` because the stand-in reads the exit _inside_ a possible held
   region and the GitHub fake reads the _fiber's_ exit. Keeping the observers local avoids introducing an outcome
   selection flag or returning an extra exit that one caller ignores. Leave setting the clock to `world.start` local
   too: G11 shares the stand-in's clock setup but never interrupts.
2. **Keep the original schedule and test evidence (99%).** The [#2981 plan](2981-revoke-on-interrupt-PLAN.md) and the
   as-built G12 and P7 establish when a grant stops and what gets revoked. The repo's
   [Effect testing pattern](../patterns/effect-tests-run-in-it-effect.md) documents the same test clock approach for
   `next/`. Decisions [1715](../decisions/1715-each-adapter-is-an-entry-point.md) and
   [1746](../decisions/1746-a-vendor-client-is-its-own-package.md) keep GitHub out of the core. Decisions
   [2655](../decisions/2655-the-github-app-logs-in-with-octokit-auth-app.md) and
   [2731](../decisions/2731-a-grant-records-what-the-host-really-opens.md) remain unchanged: nothing here alters a
   permission check, a secret, or how an answer is issued or revoked. There is no setting: both durations come from
   existing test inputs, and their relationship does not vary by environment.

No owner question. No production code or package entry point changes. No new law, assertion, ID, generator, seed,
run count, timeout, credential, real signal, live network, or host-only test. The helper is internal test support and
is not re-exported from `@kalfa/codehost/test`. No new schema, tagged union, or term for `kalfa/codehost/GLOSSARY.md`.

## Shape and exact call sites

Sketch in `kalfa/codehost/src/AccessGrant.test-support.ts`. `Effect.forkChild` keeps the input effect's environment;
`Fiber.await` preserves `Exit<A, E>`, including typed errors, defects and interrupts, as data. Use the same two child
forks in the same order. Do not substitute `Fiber.join`, detach the interrupt, or add a start or wait option.

```ts
export const interruptGrant = Effect.fnUntraced(function* <A, E, R>(
  grant: Effect.Effect<A, E, R>,
  interruptAt: Duration.Duration,
  wait: Duration.Duration,
): Effect.fn.Return<Exit.Exit<A, E>, never, R> {
  const fiber = yield* Effect.forkChild(grant);
  yield* TestClock.adjust(interruptAt);
  // Forked: an interrupt the grant holds must not hold the test's clock with it.
  yield* Effect.forkChild(Fiber.interrupt(fiber));
  yield* TestClock.adjust(Duration.times(wait, 2));
  return yield* Fiber.await(fiber);
});
```

- [`Revoke.test.ts:70-131`](../../kalfa/codehost/src/Revoke.test.ts#L70-L131), `grantRevoking`: keep the proven grant,
  `traced`, `TestClock.setTime(start)`, and the direct `Effect.exit(grant)` branch when `interruptAt` is absent.
  Keep the existing `timed` effect with its `onExit` recording `ended` and `own`. Pass
  `options.callerHolds === true ? Effect.uninterruptible(timed) : timed`, `options.interruptAt`, and `WAIT` to the
  helper. Keep `{ exit: own ?? exit, log, ended }`. G12's call at line 404 passes half of `WAIT`, with `callerHolds`
  true only for (i4). G11's calls at lines 207, 242, 256, and 277 never pass `interruptAt`.
- [`github/Grants.test-support.ts:418-450`](../../kalfa/codehost/src/github/Grants.test-support.ts#L418-L450),
  `grantInterrupted`: keep the start clock, proof, and `onExit` recording `ended`. Pass the timed grant,
  `Duration.divideUnsafe(slow[1], 2)`, and `slow[1]` to the helper. Keep `{ exit, ended, now: yield* held }` after
  the await, and keep `grantsOn(...)` around the run; this reads the fake only after grant and revoke work ends.
  [`github/Revoke.test.ts:329-393`](../../kalfa/codehost/src/github/Revoke.test.ts#L329-L393) calls this helper at
  line 366 for P7. Its signature, including the fifth `seed` argument typed at line 347, stays the same.

### Trace one value

For G12 (i4) with an exact answer, set the test clock to the drawn start. Fork the timed grant with the caller's
interrupts held. At start + 500 ms, fork the interrupt request. It waits for the grant while the test clock advances
another 2 s. The restored sleep still has interrupts held, so `give` logs `handed` at start + 1 s and returns its
answer. The observer records the inner success at 1 s with no revoke. Await the fiber, then report `own ?? exit`
so the outer interrupt does not hide that inner success. For P7, there is no such selection: the raw fiber exit is
what its interrupt-only assertion reads.

## Generators

Reuse the existing `it.effect.prop` cases and reach assertions, at 100 runs, the same `SEED` and 60,000 ms timeout.
The case IDs below already exist; no additional classes are needed for this extraction.

- G11 and G12 use `grantScene`, with asks (a) and (b). G11 reaches each refusal (r), (n), (w), (t0), accepted answers
  (e), (g), (l) and (w) with `wider: true`, and failing gives (f). Revoke outcomes are (rv0) success, (rv1)
  `HostUnavailable`, (rv2) `HostRefused`, and (rv3) `HostUnreadable`.
- G12 crosses (i1) plain wait, (i2) wait holding interrupts, (i3) restored wait, and (i4) restored wait with a caller
  holding interrupts, with (e) and reachable (w). (w) covers all four revoke outcomes. `WAIT` is 1 s, with interruption
  at 500 ms. Each timed path gets a valid proof; later checks are reached by the same answers as before.
- P6 and P7 use `legacyGrantScene`; keep all P6 classes and its reach checks as-is. P7 uses ask (b) with exact and
  reachable (w) answers and both `wider` values. The fake slows (s1) installation, before a token exists; (s2)
  the token reply, after the fake records a token; or (s3) the bot reply, after the adapter has read the token.
  `SLOW` is 2 s, with interruption at 1 s.

## Laws

These are existing checks, not new law work. Product plants below are examples of wrong rules the existing tests
catch, not changes to run or ship in this ticket.

| Existing law | Kind and inputs                       | What stays checked                                                                                                                                                                                                                                                  | Product plant that turns it red                                                                                                                                                                                                                   |
| ------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G11          | Test, generated by `grantScene`       | Same refusal and span regardless of revoke outcome; `give` before one revoke; accepted answers and failing gives do not revoke.                                                                                                                                     | Skip revoke for (r), (n), (w), or (t0); run it on successful (e), (g), (l), or (w) with `wider: true`; manufacture a revoke on (f); propagate the revoke outcome as the grant error, or report the wrong span attributes for (rv0) through (rv3). |
| G12          | Test, generated by `grantScene`       | (i1)/(i2) are interrupt-only at 1 s and revoke once; (i3) is interrupt-only at 500 ms, with no handout or revoke; (i4) sees the inner success for (e) or `GrantRefused` for (w) at 1 s, with the same log and span checks for each revoke outcome.                  | Skip revoke on interrupted (i1)/(i2) after (e) or (w); drop `restore` for (i3) or force `Effect.interruptible` instead of restoring for (i4); change revoke outcome annotations for (rv0) through (rv3).                                          |
| P6           | Test, generated by `legacyGrantScene` | Existing fake checks on refusal, failure before and after the token, unreadable replies, revoke status, and grant error identity stay unchanged.                                                                                                                    | Skip revocation after a failed bot lookup, attempt revocation when no readable token exists, or replace the original error with a failed revoke.                                                                                                  |
| P7           | Test, generated by `legacyGrantScene` | All three routes stop at their existing times: 1 s and no token (s1), 2 s and no bot call (s2), 1 s (s3). In exact and (w) runs under either `wider` value, the exit is interrupt-only, with the same request order and each handed token revoked with itself once. | Drop `restore` on the installation or bot step ((s1) or (s3) ends late), or restore the token request ((s2) can lose the reply and leave the token live).                                                                                         |

For extraction review, compare fork order, clock adjustments, and the two exit observers directly. Waiting on the
interrupt in the test fiber will stall the held cases; using the raw fiber exit for (i4) loses the inner success or
refusal. A wrong second advance can still pass if it is long enough, so check that both calls still use exactly
`2 * wait` after the interrupt. Package typecheck checks the helper's `Exit` and environment at actual uses. There
is no new lint or type law. The stand-in and fake already cover the behavior; no host-only law is needed.

## Files

| File                                               | Change                                                                  | Product lines expected |
| -------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------: |
| `kalfa/codehost/src/AccessGrant.test-support.ts`   | Add the one helper and its Effect imports.                              |                      0 |
| `kalfa/codehost/src/Revoke.test.ts`                | Use it only in the interrupt branch; drop the unused `Fiber` import.    |                      0 |
| `kalfa/codehost/src/github/Grants.test-support.ts` | Use it after preparing the timed grant; drop the unused `Fiber` import. |                      0 |

## Size

1. One slice: add the helper and switch both callers together. Three test-side files, about 30 lines touched,
   zero product lines, about 0.25 agent hours including checks. Existing laws already cover the change; do not add a
   laws-first commit.

After the extraction, run the exact fake/memory test paths from the repo root and check package types:

```sh
nice -n 15 pnpm exec vitest run kalfa/codehost/src/Revoke.test.ts kalfa/codehost/src/github/Revoke.test.ts kalfa/codehost/src/github/Grants.test.ts kalfa/codehost/src/MemoryHost.test.ts
pnpm --filter @kalfa/codehost typecheck
```

Expect the same suites and law IDs, with no assertion changes. Check the diff for only the three test-side files
and the reviewed plan. Do not include `CodeHostGitHub.try.integration.test.ts`. These checks cannot establish live
GitHub behavior; the extraction neither needs nor changes it.

## Findings

- Separate [#2944](https://github.com/kamp-us/tea-fabrika/issues/2944): at the checked main, both
  `kalfa/codehost/src/CodeHost.types.test.ts:547` and `kalfa/codehost/src/AccessGrant.types.test.ts:628` name `T7`.
  That rename is outside this plan.
