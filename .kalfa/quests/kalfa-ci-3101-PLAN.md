# Plan: pause CI's GitHub poll when a branch delete is rate limited (#3101)

[Ticket and comments](https://github.com/kamp-us/tea-fabrika/issues/3101). Kalfa tooling, not `next/` or the frozen app. Start above [draft PR #3105](https://github.com/kamp-us/tea-fabrika/pull/3105) at [`dd47029927066c762672397dd58acbfb0b843c7e`](https://github.com/kamp-us/tea-fabrika/commit/dd47029927066c762672397dd58acbfb0b843c7e). The local branch is already adopted in `gh stack`; there is no upper PR. The lower draft's optional `RateLimited.wait` is not approved. If that handoff does not land, stop and replan against the accepted contract; do not infer timing from `until`.

```ts
// Sketch: one reader, one cleanup pass. A is confirmed; B is limited with a wait.
// [A, B, C] -> [B, C]; no further requests in this poll.
// Sleep the typed wait, then use the usual spacing and start the next poll at cleanup.
// The next successful read can report a later ending once.
```

## Scope and calls

- **Pause only on a terminal cleanup limit with a typed wait (95%).** A terminal limit is a `RateLimited` the `DeleteRef` call returns to CI after the client declines another resend, not a reply the client handles internally. Use the existing poll wait path once. Do not add a client retry, change request counts on the normal path, or treat an absent wait as one we can calculate in CI.
- **Keep cleanup first on the next scheduled poll (90%, proposal).** End the limited poll without listing, save the pending deletes, and start the next poll normally after the wait and spacing. This preserves the existing order of attempted work and still lets ordinary delete failures fall through to reads. It changes when reads can happen after a known cleanup limit. It does not establish a policy that reads must wait for cleanup to succeed.
- **Leave other paths alone (100%).** No policy or new laws for missing timing, repeated limiting, other readers or requests, restarts, catch-up, or the [exact inclusive UTC cutoff in #3097](https://github.com/kamp-us/tea-fabrika/pull/3097). No new setting, schema, route, grant, or login. Only synthetic tests: in-memory run and ref names, no live traffic, real branches, credentials, or privileges.

## How others do it

- [Elm HTTP](https://guide.elm-lang.org/effects/http.html) makes the reply a typed outcome for the caller to handle. Keep the distinction between an ordinary cleanup failure and a limit with timing visible at the poll decision, not hidden inside a boolean. This adapter owns an Effect stream, not a tea model. [Erlang/OTP `gen_statem`](https://www.erlang.org/doc/apps/stdlib/gen_statem.html#postponing-events) keeps postponed work pending until a state change rather than repeatedly handling it in the same state. Here keep the pending work in the reader and let its existing schedule start the next turn. Neither model chooses reads over cleanup for us.
- [GitHub REST best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#handle-rate-limit-errors-appropriately) say not to retry before the applicable delay or reset. The ticket applies that restraint to further requests in this poll. It is not a shared throttle or the separate guidance for repeated secondary limits. [#3006's plan](kalfa-ci-3006-PLAN.md) and the pinned draft own the calculation and budget; CI must not read headers, add a margin or compare wall clocks again.
- The `kalfa/ci` importer in `pnpm-lock.yaml` pins patched Effect 4.1.3, `@effect/vitest` 4.1.3 and Vitest 5.1.2; the lower draft does not change the lock. Read local `kalfa/ci/node_modules/effect/AGENTS.md` and the installed `src/Effect.ts` (`result`, `fail`, `sleep`), `src/Result.ts` (`isFailure`), `src/Stream.ts` (`fromEffectSchedule`), `src/Schedule.ts` (`spaced`) and `src/testing/TestClock.ts` (`adjust`, `setTime`). `fromEffectSchedule` runs the first effect immediately and schedules the next from its completed result; `spaced` adds its delay after the wait. Reuse these and the existing GitHub stand-in. No new timer, retry helper, or dependency.

## What runs now

- On `origin/main` at `a01f98eb13ed3e9deb99465943538a557a721841` and on the lower draft, [`deleted`](../../kalfa/ci/src/github/GitHubBuildHost.ts#L277) treats success and missing (404 or 422) as done. Any other typed failure, even a terminal `RateLimited`, is noted and logged and returns `false`. The poll tries queued deletes in order first, keeps the failures, then sends `ListRuns` and may read jobs and annotations. Reads are allowed through even if a delete failed; the next poll tries those deletes again. This is cleanup-first in call order and read-first in what an unsuccessful cleanup is allowed to block.
- Main has no typed relative wait. Its outer poll catch for an escaped **read** limit subtracts local wall time from `until`. The [lower draft review](https://github.com/kamp-us/tea-fabrika/pull/3105#issuecomment-7312265954) and [#3006](https://github.com/kamp-us/tea-fabrika/issues/3006) describe the timing change: use `RateLimited.wait` when present, including the margin in the duration, and retain the best-effort legacy read fallback otherwise. The outer catch returns no builds and the stream applies ordinary spacing. The cleanup catch intercepts the error before it can reach this path on either base.
- [`changes`](../../kalfa/ci/src/github/GitHubBuildHost.ts#L301) keeps `deletes`, `joined`, `runKeys` and `reported` in a single reader fiber. The poll saves cleanup progress separately before listing. A successful full read alone updates the read state and appends newly reported endings to the next cleanup pass. The existing [#2164 G6 law](kalfa-ci-2164-PLAN.md) covers confirmed and missing deletes and ordinary failure retries. [#2939](kalfa-ci-2939-PLAN.md) keeps the original join through a failed read. Neither settles the order after a cleanup limit.
- [ADRs 1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md), [1715](../decisions/1715-each-adapter-is-an-entry-point.md), [1746](../decisions/1746-a-vendor-client-is-its-own-package.md) and [1797](../decisions/1797-a-vendor-client-names-no-operation.md) place the poll in `@kalfa/ci/github` and per-call retries in the vendor client. [ADR 1802](../decisions/1802-ci-keeps-its-builds-on-the-ledger.md) leaves CI's facts in the Ledger; this is adapter-local pending work, not a new fact. The [Effect time](../patterns/effect-state-and-time.md) and [test clock](../patterns/effect-tests-run-in-it-effect.md) patterns describe techniques already in use here. Searches for cleanup, deletes, rate limits, polling and build hosts in the decisions, glossary, patterns and runbooks found no rule selecting post-limit priority or authorizing a new fallback.

## Proposed seam

Keep `deleted` and its boolean success channel, adding only the existing `RateLimited` on the typed failure channel. At its existing catch: success or missing is `true`; a terminal limit with `error.wait !== undefined` is annotated and passed up intact; every other error, including a limit without `wait`, follows the existing warning plus `false` path. Preserve the delete trace on the known-limit path and let the poll catch note the limit. Presence, not a new check on duration size, is the seam. The vendor's existing Effect Schema owns validation; no data crosses a new boundary.

```ts
// Sketch inside changes. deleted: (build: BuildId) => Effect<boolean, GitHub.RateLimited>
const pending = deletes;
const kept: Array<BuildId> = [];

for (const [index, build] of pending.entries()) {
  const result = yield * Effect.result(deleted(build));

  if (Result.isFailure(result)) {
    deletes = [...kept, ...pending.slice(index)];
    return yield * Effect.fail(result.failure);
  }

  if (!result.success) {
    kept.push(build);
  }
}

deletes = kept;
// Existing ListRuns and details path follows. Existing outer catch sleeps the typed wait.
```

Save the refused entry and untouched suffix before leaving the loop. `kept` retains any earlier ordinary failures, not confirmed deletions. Merely propagating the limit leaves the whole original queue, including completed work; merely saving `kept` drops the refused entry and the unvisited tail. Do not move `joined`, `runKeys` or `reported` on this path. An empty result from the catch is not a successful list. Do not put a sleep inside `deleted` and continue issuing requests in that same poll. Do not retry cleanup until it succeeds as a condition of reading; with no new known limit, the next poll lists after the normal single pass, even if an ordinary failure remains queued.

The duration is reply evidence, and the order is a scheduling proposal, not settings to expose. No new CI domain words. Use **CI's branch**, **build host**, and **ending** as in [CI's glossary](../../kalfa/ci/GLOSSARY.md); `deletes` and `poll` stay local implementation terms.

### One value traced

1. One reader reports the endings of A, B and C. These three ids, in known order, are pending for the next poll. D is still running.
2. At synthetic time `T`, A's `DeleteRef` succeeds with 204. B's reply gives a spent primary limit with a reset 60 seconds after its own response `Date`. The fake client's budget is 30 seconds, so it sends B once and hands CI the 61-second typed wait. No request for C, list, or details follows in this poll. Pending work is B and C, and the reader's last successful read stays intact.
3. D ends in the fake during the pause. No requests or reports occur before the duration elapses. With the fixture's 10-second spacing, the next poll runs at `T + 71s`: it tries B and C, then lists and reads D's ending. A is not tried again. On the following poll, D's own cleanup may run; the same visible completed run does not produce another ending. The fake keeps runs visible even after it deletes their refs, so this checks the reader's report behavior rather than relying on the ending vanishing.

## Generators

- **(a) A fixed mixed cleanup pass.** Use one `it.effect` vector, not randomized inputs: confirmed prefix, refused entry, unvisited suffix and an ending during the wait must all be reached, in that order. Use `world`, `reader`, `StandIn.attempts`, and `TestClock`. Set a nonzero epoch, a GitHub clock behind the test clock by more than 60 seconds, and zero network delay. Make A, B and C's endings distinct in time or use their stable run id tie-breaker to establish the queue. Put the scripted raw primary limit on B's fake `DeleteRef`, with an explicit same-reply `Date` and reset; do not stamp only successful replies. The existing `fail` queue is route-wide, so allow an optional `ref` selector on the limit fixture and leave the scripted reply queued when the request does not match. A must reach the in-memory delete and return 204; resuming B must use the normal reply after the script is consumed. No test-only knob in product code.
- Capture the ordered trace of **all** fake attempts after setup, with route, ref where applicable, and time, not only outer calls or list counts. Check it at refusal and one millisecond before the typed wait expires. Under the proposed ordinary spacing, check the first resumed pass at `T + 71s` and advance one more poll. Move D using only fake model controls. Compare the full ending ids collected on the same reader across these checkpoints; give the test fiber a scoped cleanup. No generated missing-timing, sustained-limit, or other policy cases. Run the existing G6 unchanged for ordinary failures and 404/422.

## Laws

All three rows are assertions of the same bounded vector, not separate policy suites. These are runtime tests, not lint or type laws.

| Law                                                                                           | Kind / input | Plant: wrong rule that turns it red                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A terminal cleanup limit with typed wait sends nothing else in that poll or before its wait.  | Test / (a)   | Keep the old catch returning `false`, or replace the typed duration with `until - local now`. The full trace shows a later delete or a list during the forbidden window.                                              |
| The resumed poll keeps the refused and unvisited deletes without repeating confirmed cleanup. | Test / (a)   | Rethrow before saving progress, save only the already-kept entries, or slice after rather than at B. The resumed trace repeats A or omits B or C. Under the proposed existing order, check B and C before `ListRuns`. |
| The same reader resumes and reports the later ending once.                                    | Test / (a)   | Fail the stream on the limit, clear the read keys and reported builds at the pause, or fail to resume. The collected ending ids miss D or replay prior endings on the resumed or next poll.                           |

Put the vector in `kalfa/ci/src/github/GitHubBuildHost.cleanup.test.ts`; the `changes` suite is already large and this vector owns only the cleanup seam. No host-only integration test. The fake exercises the real typed handoff and the stream without a live host.

## Files

| File                                                                                                               | Work                                                                                                   | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------: |
| `kalfa/ci/src/github/GitHubBuildHost.ts`                                                                           | Pass up the known limit, save cleanup progress, reuse the poll wait. Correct the nearby comment.       |                  15–30 |
| `kalfa/ci/src/github/GitHubBuildHost.cleanup.test.ts`                                                              | One fake host and clock vector with ordered attempts and exact ending ids.                             |  0 (~65–90 test lines) |
| `kalfa/ci/src/github/GitHubBuildHost.test-support.ts`, `kalfa/ci/src/github/GitHubBuildHost.reply.test-support.ts` | Optional ref selector for the scripted limit. Reuse the model, raw reply decoder and attempt recorder. |   0 (~5–15 test lines) |
| `kalfa/ci/README.md`                                                                                               | Document the bounded cleanup wait and that ordinary failures still allow reads.                        |     0 (~4 prose lines) |

## Size

1. **One bounded PR:** Write the vector and see it red on the pinned lower draft, then land it with the adapter change and docs. Check the three plants independently before review, then run the narrow tests, package typecheck and lint. About 2 agent hours, five files, 15–30 product lines. None of this build work belongs in the plan-only change.

```sh
nice -n 15 pnpm exec vitest run kalfa/ci/src/github/GitHubBuildHost.cleanup.test.ts kalfa/ci/src/github/GitHubBuildHost.changes.test.ts
nice -n 15 pnpm exec turbo run typecheck --filter=@kalfa/ci
pnpm lint
```

## Owner decisions left open

- **Lower handoff:** Accept optional `RateLimited.wait` in #3105? This proposal depends on it. The review of the exact draft head is evidence of code readiness, not owner acceptance.
- **Missing timing:** Should a terminal delete limit without a typed wait keep allowing reads as today, or should it pause or stop them? For this draft leave it unchanged. There is no proved finite wait from an unanchored absolute bound under arbitrary skew. This is distinct from the lower draft's best-effort fallback for escaped reads.
- **Priority:** Accept resuming cleanup first after the known wait, or give the next read priority over pending cleanup? Lean cleanup first because it preserves the normal schedule and only skips the limited pass. It can delay a later ending again if another delete meets a fresh limit. Read-first could favor reporting after the pause, but it would move deletes relative to `ListRuns` and needs its own decision. Neither priority nor missing-time behavior is approved here.

## Findings

- [`kalfa/ci/README.md`](../../kalfa/ci/README.md#the-github-host) says every GitHub failure is `HostError`, although the poll already recovers from several and cleanup logs and keeps ordinary failures (`GitHubBuildHost.ts:277–298,437–452` at the pinned draft). No general error-doc cleanup in this ticket.
- This is evidence about one reader and one synthetic terminal limit, not a measured incident. It cannot tell when sustained limits clear, what another concurrent request does, or whether a run will still be visible on the real API's one page after a long wait.
