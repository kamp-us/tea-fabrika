# Plan: revoke a grant whose ask is interrupted right after the host answers (ticket 2981)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2981, found in the review of
https://github.com/kamp-us/tea-fabrika/pull/2945 (https://github.com/kamp-us/tea-fabrika/pull/2945#issuecomment-7287113774).
Version: today's tooling, `kalfa/codehost` only, no `next/` file. Checked against main at `ec1d532`. Installed: effect
4.1.3, patched (`pnpm-lock.yaml`). One pull request; it says `Closes #2981`.

**Doubt first (call 1, 75%).** The ticket's lean makes all of `give` hold interrupts (`Effect.acquireUseRelease`). This
plan instead lets `give` take Effect's `restore` and let interrupts back in where it holds no secret. On GitHub that
keeps the installation lookup and the bot lookup interruptible, so an interrupt waits only on the token request, not on
three requests that can each wait out rate limits for up to 15 minutes (`github.longest-wait`). The cost: `Give` gains a
second parameter. If the lead prefers the ticket's plain shape, drop the two `restore` lines in the adapter and the law
classes (i3), (s1) and (s3); everything else stands.

```ts
// Today (AccessGrant.ts make). An interrupt between these two lines drops the answer: the revoke never runs.
const answer = yield * host.give(asked);
return yield * check(ask, answer, bounds).pipe(Effect.onError(() => revoked(answer.revoke)));

// After. Interrupts wait while the host answers; the revoke is in place before they are let back in.
return (
  yield *
  Effect.uninterruptibleMask((restore) =>
    host
      .give(asked, restore)
      .pipe(
        Effect.flatMap((answer) =>
          restore(check(ask, answer, bounds)).pipe(Effect.onError(() => revoked(answer.revoke))),
        ),
      ),
  )
);
```

## The answer

- **Call 1, 75%: the core holds interrupts while `give` runs, and hands `give` the `restore` that lets them back in.**
  This is `Effect.acquireUseRelease` written out, plus one thing it lacks: it passes `restore` to `acquire`, the way
  Haskell's `mask` and Effect's own `uninterruptibleMask` do. Why not plain `acquireUseRelease` (the ticket's lean):
  its `acquire` cannot be interrupted at all, so on GitHub an interrupt (Ctrl-C, a timeout, a supervisor stopping the
  run) would wait on the installation lookup, the token request and the bot lookup, each with its own rate-limit waits.
  Why not `Effect.interruptible` inside the adapter: it forces interrupts on even when the caller of `grant` holds them
  on purpose (say, a finalizer), where `restore` gives back exactly the caller's state. The doubt (25%): `Give` changes
  shape. It is source-compatible, since a function of one parameter is still a `Give`, and only two adapters exist
  (memory, GitHub); nothing outside `kalfa/codehost` builds one (searched).
- **Call 2, 85%: the GitHub adapter restores the installation lookup and the steps after the token, never the token
  request.** No token exists before the token request, so stopping the installation lookup loses nothing. The token
  request stays held: GitHub may make the token before its reply arrives, so the reply is always read. The steps after
  it run restored, under the `onError` that is already there, put in place while interrupts are held, so an interrupt
  there revokes at once. This also closes the adapter's own gap (lines 387 to 409): the token call returns while
  interrupts are held, and `onError` is in place before they are let back in.
- **Call 3, 90%: an interrupted answer is revoked even if the check would have granted it.** The caller never gets
  the grant, so nobody holds the secret. This is what the `restore(check)` under `onError` gives: an interrupt there
  fails the check, and the revoke runs. It is the same rule as today's, "never on a grant": a grant is what the caller
  receives.
- **Call 4, 90%: no new span key.** The `codehost.grant` span already ends as interrupted, and the revoke's outcome
  goes on it with the two keys from 2711 (`kalfa.codehost.grant.revoked`, `kalfa.codehost.grant.revoke.error`). When
  GitHub's own `onError` revokes (an interrupt during the steps after the token), the outcome is on its `github.call`
  span, as for the failures after the token today (2711's call 4).
- **Call 5, 90%: not a setting.** Asked "is this a setting?": no. A setting to leave an unheld token live on an
  interrupt would only be a way to be wrong.
- **Call 6, 85% (mine): law ids.** Main's highest core grant law is G11 (`kalfa/codehost/src/Revoke.test.ts`) and
  GitHub's P law is P6 (`kalfa/codehost/src/github/Revoke.test.ts`). New: **G12** and **P7**, each in the file beside
  its predecessor. No open pull request uses either (the only open one near grants is
  https://github.com/kamp-us/tea-fabrika/pull/2879, which adds no codehost law).
- **Call 7, 90% (mine): `restore` stays inline in `Give`'s type,** with no new exported name, so `AccessGrant.ts`
  gains no export member (https://github.com/kamp-us/tea-fabrika/issues/2955 walks those members).

## What I read

- `kalfa/codehost/src/AccessGrant.ts` whole: `Answer` (187-198), `Give` (205), `check` (249-308), `revoked`
  (311-319), `make` (341-386).
- `kalfa/codehost/src/github/CodeHostGitHub.ts` 330-433: `revoke`, `give`, `grants`.
- `kalfa/codehost/src/MemoryHost.ts` `grants` (727-760): its `give` has no wait, so it needs no `restore`.
- `kalfa/codehost/src/Revoke.test.ts` whole (G11, `grantRevoking`), `kalfa/codehost/src/github/Revoke.test.ts` head
  (P6), `kalfa/codehost/src/github/Grants.test-support.ts` (`Faked`, the fake `send`, `cellOf`, `grantsOn`,
  `grantWith`), `kalfa/codehost/src/AccessGrant.test-support.ts` (`countingGive`, `countingRevoke`).
- `kalfa/codehost/README.md` 218-234 and 574-584, `kalfa/codehost/GLOSSARY.md` "Revoke".
- effect 4.1.3 `src/internal/effect.ts`: `acquireUseRelease` (4502-4514), `onExit`, `onError` (4411-4424),
  `uninterruptible`, `setInterruptible`, `setFiberInterruptible` (4660-4687), `uninterruptibleMask` (4727-4738);
  `src/Effect.ts` docs of `acquireUseRelease` (13674-13690) and `interruptible`. What they show: entering an
  interruptible region fires a pending interrupt at once; going back to an uninterruptible one never does; an
  `onError` pushed while interrupts are held is in place before `restore` lets one in.
- `kalfa/github/src/internal/limit.ts` (`sending`, `waits`), `kalfa/github/src/Settings.ts` (`longestWait`, default
  15 minutes), `kalfa/github/src/GitHubLive.ts` (Effect's `FetchHttpClient`, no timeout of its own).
- `.kalfa/quests/revoke-refused-grant-PLAN.md` (2711's plan and its corrected call 2).
- Tickets https://github.com/kamp-us/tea-fabrika/issues/2943 and https://github.com/kamp-us/tea-fabrika/issues/2955,
  and the open pull request list.

### Settled notes searched

`rg -il "interrupt"`, `rg -il "uninterruptible|acquireUseRelease|acquireRelease"` and `rg -il "revoke|leak|token"`
over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. Bearing on this:

- `.kalfa/patterns/effect-tests-run-in-it-effect.md`: fork the program with `Effect.forkChild`, drive the
  `TestClock`, and `Fiber.interrupt` it. G12 and P7 use that shape.
- `.kalfa/patterns/effect-services-and-layers.md`: only names `interrupt` in passing; nothing on masks.
- **1807** (each finished span is a Ledger entry): why call 4 adds no key.
- 2655 (the App logs in with `@octokit/auth-app`), 2486, 0015, 1746: tokens and secrets, nothing on interrupts.
- The 2711 plan's calls 2 to 4 stand: `onError` (not `tapError`), the revoke never changes the outcome, GitHub revokes
  on its own failures after the token. This plan keeps all three and moves where `onError` is put in place.

No note decides how interrupts meet a grant. Nothing is walked back.

## How others do it

- **Haskell, `Control.Exception.mask`:** `mask $ \restore -> do { x <- acquire; onException (restore (use x))
  (release x) }`. The `restore` idiom comes from here (Marlow, Peyton Jones, Moran, Reppy, "Asynchronous Exceptions in
  Haskell", PLDI 2001). Cited from memory, not read this session. `bracket` is built on it, and its docs warn that a
  blocking `acquire` should be "interruptible", which is call 1's point.
- **Effect 4.1.3:** `acquireUseRelease` is `uninterruptibleMask((restore) => flatMap(acquire, (a) =>
  onExit(restore(use(a)), (exit) => release(a, exit))))` (read, `src/internal/effect.ts:4502`). Its docs: "Ensures that
  the `Effect` value that acquires the resource will not be interrupted". This plan writes the same thing out and
  passes `restore` to `acquire`.
- **ZIO 2:** `ZIO.acquireReleaseWith` runs acquire uninterruptibly; `ZIO.uninterruptibleMask(restore => ...)` is the
  tool when part of acquire may be stopped. Cited from memory.
- **Erlang/OTP:** an exit signal reaches a process asynchronously; a process that must not drop what it holds traps
  exits (`process_flag(trap_exit, true)`), so the signal becomes a message it reads when it is ready, and then it
  cleans up. Holding interrupts while `give` runs is that move: the interrupt waits until the answer is in hand and its
  revoke is in place. Cited from memory.

## The shape

### Core, `kalfa/codehost/src/AccessGrant.ts` (a sketch)

```ts
/**
 * What an adapter fills: one function, which asks the host and answers what it really gave. The core runs it with interrupts held, so an
 * answer always reaches the check or its revoke. `restore` lets them back in: wrap with it only a part that holds no secret the answer will
 * carry yet, or one under the adapter's own revoke. A `give` that never calls it simply cannot be interrupted.
 *
 * @category models
 */
export type Give = (
  asked: Asked,
  restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
) => Effect.Effect<Answer, HostUnavailable | HostRefused | HostUnreadable>;

// make, after `const asked = yield* DateTime.now;`
return (
  yield *
  Effect.uninterruptibleMask((restore) =>
    host.give(new Asked({ repository: ask.repository, actions: ask.actions }), restore).pipe(
      Effect.flatMap((answer) =>
        restore(check(ask, answer, { gives, asked, lasts, wider: settings.wider })).pipe(
          // In place before interrupts are let back in. On a refusal or an interrupt, never on a grant: nobody holds the secret.
          Effect.onError(() => revoked(answer.revoke)),
        ),
      ),
    ),
  )
);
```

`Answer.revoke`'s doc says "when the core refuses the answer, or an interrupt keeps it from the caller". The header
sentence and `make`'s doc gain the same words, and `make`'s doc says that an interrupt waits while the host answers,
except where `give` restores. The 2981 comment at 380-381 goes.

### GitHub, `kalfa/codehost/src/github/CodeHostGitHub.ts` (a sketch)

```ts
const give =
  (github: GitHub.GitHub["Service"]): AccessGrant.Give =>
  (asked, restore) =>
    Effect.gen(function* () {
      const { owner, repo } = split(asked.repository);
      // No token yet: an interrupt may stop the lookup and its rate-limit waits.
      const installation = yield* restore(
        GitHub.call(RepoInstallation, { params: { owner, repo } }),
      ).pipe(Effect.mapError(readError));
      // Held: GitHub may make the token before its reply arrives, so the reply is always read.
      const answer = yield* GitHub.call(AccessToken, {/* as today */}).pipe(/* as today */);
      const end = revoke(github, answer.token);

      // `onError` is in place before `restore` lets an interrupt in, so an interrupt here revokes too.
      return yield* restore(
        Effect.gen(function* () {
          /* the steps, as today */
        }),
      ).pipe(Effect.onError(() => Effect.ignore(end)));
    }).pipe(Effect.provideService(GitHub.GitHub, github));
```

The doc of `grants` gains one sentence: an interrupt waits on the token request only. `MemoryHost.ts` does not change:
its `give` takes one parameter and has no wait.

## One value traced through

World: repository `Ab/c-1`, ask (b) of `["comment", "push"]`, `codehost.grant.wider = false`, the GitHub fake seeded to
open `["comment", "push", "read"]` (class (w)), the token route slow by 1 s (class (s2)), the test interrupts at 500 ms.

1. `make` checks `gives` and the proof, annotates the ask, and takes `asked` = 0 ms from the test clock.
2. `uninterruptibleMask`: interrupts are held. `give(asked, restore)` starts.
3. `restore(installation lookup)`: answers at once; back to held.
4. The token request: the fake mints a drawn token, keeps it in `handed`, then sleeps 1 s before its reply.
5. At 500 ms the test interrupts the grant's fiber. Interrupts are held, so the interrupt waits.
6. At 1 s the reply arrives. `end` is built over the token. `onError` is put in place, then `restore` enters: the
   waiting interrupt fires before the bot step is sent. `onError` runs `end`: `DELETE /installation/token` with that
   token; the fake keeps it in `revoked`.
7. `give` ends interrupted, so the core has no answer and runs no revoke of its own. The fiber ends interrupted at
   1 s. The fake holds `handed = revoked = [token]`; sent is the installation, the token, then the revoke.

Today, step 4 is interrupted at 500 ms instead: the token is in `handed` and never in `revoked`. That is P7's red.

With the bot route slow instead (class (s3)), the bot step is interrupted at 500 ms, `onError` revokes, and the fiber
ends at 500 ms. With the installation route slow (class (s1)), the lookup is interrupted at 500 ms, no token request is
sent, and nothing is handed or revoked.

## Generators

Every class runs over `grantScene` / `grantWorld` (`AccessGrant.test-support.ts`), 100 runs, `SEED`, as the grant laws
do. Tokens and secrets are the fakes' own drawn values, never a real one. Reused: (a) and (b) the asks, (e) an exact
answer, (w) one action wider, (rv0) to (rv3) how a revoke ends.

New classes, on G12's stand-in `give` (each hands out its secret, logged as `"handed"`, then waits 1 s on the test
clock, then answers; the test interrupts at 500 ms):

- **(i1) a plain `give`:** the wait is an ordinary `Effect.sleep`. It reaches the core's mask: without it, the wait is
  interrupted after the secret is handed.
- **(i2) a `give` that holds interrupts itself:** the wait is `Effect.uninterruptible`, the review's input. It passes
  the mask and reaches the gap between `give`'s answer and the revoke's `onError`.
- **(i3) a `give` that restores its wait and hands out its secret after it:** it reaches the `restore` the core
  passes: with a real one it is stopped at 500 ms and hands nothing.

Each of (i1) and (i2) runs with (e) (an answer the check would grant) and (w) with `wider` false (one it would
refuse), and, for (w), with each of (rv0) to (rv3).

New classes, on the GitHub fake (`Grants.test-support.ts` gains `slow`, a route and a duration: the fake updates its
cell, then sleeps, then replies; the test interrupts at half the duration):

- **(s1) the installation route slow:** reaches the adapter's `restore` on the lookup.
- **(s2) the token route slow:** the token is minted and handed before the reply; reaches the held token request and
  the `onError` put in place before `restore`.
- **(s3) the bot user route slow:** reaches the adapter's `restore` on the steps after the token, under `onError`.

Each runs with ask (b) and (w), `wider` false and true.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Kind | Generated inputs                                                              | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G12, new** (`kalfa/codehost/src/Revoke.test.ts`, core on a stand-in): "G12 an interrupted grant: an interrupt that lands while give runs waits for its answer and then revokes it exactly once, whether the check would grant it, (e), or refuse it, (w), and however the revoke ends, (rv0) to (rv3), for a plain give, (i1), and one that holds interrupts itself, (i2); the grant ends interrupted, after give answers, with no grant and no GrantRefused; a give that restores its wait, (i3), is stopped at the interrupt and hands and revokes nothing". Per case: the log (`["give", "handed", "revoke"]`, or `["give"]` for (i3)), the exit (interrupted only, no typed error, no defect), the time the grant ended (1 s, or 500 ms for (i3)), and the span's revoke keys as G11's table says | test | Yes: (a) and (b) of `grantScene`, (i1) to (i3) by (e) and (w), (rv0) to (rv3) | Today's code, `onError` on `check` only ((i1) and (i2) red: handed, no revoke). `acquireUseRelease` that passes no `restore` to `give` ((i3) red: ends at 1 s and hands a secret). `restore(host.give(...))` under the mask, the review's first try ((i2) red). Revoke only on a `GrantRefused` (`tapError` or a filter on fails) ((e) red). Revoke in both `onError` and an `onExit` on failure ((i1) red: two revokes)                        |
| **P7, new** (`kalfa/codehost/src/github/Revoke.test.ts`): "P7 test: an interrupt during the installation step, (s1), stops it at once, sends no token request and revokes nothing; one during the token request, (s2), waits for GitHub's reply, sends no bot step, and revokes that very token once with DELETE /installation/token; one during the bot step, (s3), stops it at once and revokes the token once; under (w), wider false and true, every token GitHub handed out is revoked and the grant ends interrupted". Per case: `sent` routes in order, `handed` equals `revoked` (one token each, or none for (s1)), the exit, the end time (half the duration for (s1) and (s3), the full duration for (s2))                                                                                   | test | Yes: (b) of `grantScene`, (s1) to (s3), `wider` false and true                | Today's core ((s2) red: handed, never revoked). `give` with no `restore` on the installation lookup ((s1) red: ends late, a token is sent and revoked). `restore` around the token request ((s2) red: handed, never revoked). `onError` inside `restore` in place of outside it ((s2) red: the interrupt fires before `onError` is in place). No `restore` on the steps after the token ((s3) red: ends at the bot reply, not at the interrupt) |
| **G11, P6 and the shared suite N0 to N9, unchanged**: an ask that is not interrupted behaves as today, so each passes as it is. G11's `grantRevoking` passes the new `restore` through to its `answer`; its own cases ignore it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test | As today                                                                      | As today                                                                                                                                                                                                                                                                                                                                                                                                                                        |

No lint law: whether an interrupt reaches a revoke is a run-time fact no rule reads. No type law: `Give`'s new
parameter is checked by every adapter that uses it, and one that ignores it is allowed on purpose (call 1).

No law in the shared suite (`AccessGrantTest.ts`): a `GrantSubject` has no way to slow a host's answer, and the memory
host's `give` has no wait a test could land an interrupt in. The core's mask covers it; G12 holds the mask.

## Files

| File                                               | What changes                                                                                                                                                                                                                                                                                                             | Product lines expected             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `kalfa/codehost/src/AccessGrant.ts`                | `Give` gains `restore`; `make`'s last lines under `uninterruptibleMask`; `Answer.revoke`'s doc, the header sentence and `make`'s doc; the 2981 comment goes                                                                                                                                                              | about +12, -6                      |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`      | `give` takes `restore`, restores the installation lookup and the steps after the token; the 2981 comment goes; `grants`' doc gains one sentence                                                                                                                                                                          | about +6, -3                       |
| `kalfa/codehost/src/Revoke.test.ts`                | G12; `grantRevoking` passes `restore` to `answer` and can fork, interrupt and time the grant; header names G12                                                                                                                                                                                                           | 0 (about +130 test lines; 271 now) |
| `kalfa/codehost/src/github/Grants.test-support.ts` | `Faked.slow`, the fake's sleep after its cell update, `cellOf` and `grantsOn` take it; a `grantInterrupted` helper beside `grantWith`                                                                                                                                                                                    | 0 (about +40; 572 now)             |
| `kalfa/codehost/src/github/Revoke.test.ts`         | P7; header names P7                                                                                                                                                                                                                                                                                                      | 0 (about +110; 233 now)            |
| `kalfa/codehost/README.md`                         | "A refused answer is revoked" also covers an answer an interrupt keeps from the caller, and says an interrupt waits while the host answers; the GitHub paragraph at 579-584 says an interrupt waits on the token request only, and drops "a token made while the call was interrupted mid-request" and the 2981 sentence | 0 (about +4, -4)                   |
| `kalfa/codehost/GLOSSARY.md`                       | **Revoke**: "every answer it refuses, or that an interrupt keeps from the caller"                                                                                                                                                                                                                                        | 0 (one line)                       |
| `kalfa/codehost/src/MemoryHost.ts`                 | none: its `give` takes one parameter and has no wait                                                                                                                                                                                                                                                                     | 0                                  |

All files stay under the 1000-line `max-lines` rule.

### Overlap with other lanes

- https://github.com/kamp-us/tea-fabrika/issues/2943 (a token whose answer fails to decode stays live) will edit the
  token request in the same `give`, lines 384-388, and `withoutAnswer`. Line conflict likely, no design conflict: under
  this plan the token request is held, so 2943's revoke on a decode failure runs before any interrupt is let in. Land
  either first; the second rebases those five lines.
- https://github.com/kamp-us/tea-fabrika/issues/2955 (a law that walks the members of `AccessGrant.ts`'s exports):
  this plan adds no export and no member (call 7). `Give` is a type. No overlap beyond line drift in
  `AccessGrant.types.test.ts`, which this plan does not touch.
- https://github.com/kamp-us/tea-fabrika/pull/2879 uses `/github` grants through its own wire fake. Only an interrupted
  grant behaves differently; if its laws interrupt a grant during the token request, they now see a revoke request.

## Size

One pull request, about 1 agent hour, in this order:

1. Laws first, red on main: G12 and P7, with the fake's `slow` and the helpers. (i1), (i2), (s2) red; (i3), (s1), (s3)
   green on main, since today nothing holds interrupts.
2. The core: `Give`'s `restore` and `make` under `uninterruptibleMask`. G12 green; P7 (s2) green, (s1) and (s3) red
   (they now wait).
3. The GitHub adapter's two `restore`s. P7 green. Then the README and GLOSSARY lines.

## Glossary

No new word. `restore` is Effect's own word for the function `uninterruptibleMask` hands out, and it stays a
parameter name. The **Revoke** entry in `kalfa/codehost/GLOSSARY.md` changes its second sentence to: "The core
revokes every answer it refuses, or that an interrupt keeps from the caller, at once; a grant it gives is not revoked
here." `_Avoid_` stays.

## What this plan cannot tell

- **How long an interrupt waits on GitHub's token request.** Its rate-limit waits sit inside `@kalfa/github`'s
  `sending` and are held with it, up to `github.longest-wait` (15 minutes by default). A 429 means no token was made, so
  those waits would be safe to stop, but `@kalfa/github` gives no way to restore around them. The live client sets no
  timeout of its own; Node's fetch ends a stalled reply on its own defaults (undici's 300 s header and body timeouts,
  cited from memory, not read). No law runs the live client.
- **A grant the core returned and an interrupt then drops in the caller** is not revoked: any effect that returns a
  value can lose it at the caller's next interrupt point. Ending a grant when its holder is done is a scoped grant,
  another feature.
- **A token answer that cannot be decoded** is still left live: https://github.com/kamp-us/tea-fabrika/issues/2943.
- **The memory host** has no wait inside `give`, so no law lands an interrupt in it; the core's mask covers it.
- **No real GitHub run.** As in 2711, the fake stands in; a real run needs the App's key.

## Open questions

None for the owner. One for the lead: call 1 (thread `restore` through `Give`, 75%) or the ticket's plain
`acquireUseRelease`? The plan's doubt line says what to drop for the plain shape.

## Findings

- **The 2711 README claim was half right.** `kalfa/codehost/README.md:582` says "a token made while the call was
  interrupted mid-request" stays live. After this plan it no longer can: the token request is held. The line is fixed
  in this pull request, since it is the ticket's own text.
- **Rate-limit waits on a request that made nothing are held with it.** `kalfa/github/src/internal/limit.ts:159`
  (`sending`) retries inside the effect a caller runs, so a caller that holds interrupts around one request also holds
  them through up to `github.longest-wait` of waiting that made nothing. A way to restore around the waits is a change
  to `@kalfa/github`, not this ticket. No fix here.
