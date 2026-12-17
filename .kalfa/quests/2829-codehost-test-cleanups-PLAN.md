Plancheck-Version: 3

# Plan: @kalfa/codehost, F7 over `granted` and one `gitDataHost` (ticket 2829, items 2 and 3)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2829, found in https://github.com/kamp-us/tea-fabrika/pull/2817. Pull request:
https://github.com/kamp-us/tea-fabrika/pull/2887. Version: the kalfa packages (`kalfa/`), today's tooling, not `next/`. effect and
`@effect/vitest` as in `pnpm-lock.yaml`; nothing new is used from either. Lane: `kalfa/codehost` only. Test and test support only:
0 product lines. No law loosened. The pull request says `Closes #2829`.

Item 1 (the stale cap on `CodeHostGitHub.test.ts`) landed in https://github.com/kamp-us/tea-fabrika/pull/2841. This branch's
first commit (dafa6ec) already drops the stale `CodeHostTest.ts` cap from `.oxlintrc.json`. Neither is part of this plan's work.

```ts
// The whole idea, a sketch.
// Item 3: gitDataHost takes the host; gitHubCommitApp uses it instead of repeating its body.
export const gitDataHost = (data: GitData, host = CodeHostGitHub.layer(withMost(1000))) =>
  host.pipe(Layer.provideMerge(gitData(data)));
// Item 2: F7 runs once per host, as F6 does.
for (const host of HOSTS) {
  it.effect.prop(
    `F7 over ${host.label}: ...`,
    scenes,
    (drawn) =>
      Effect.gen(function* () {
        const commitOn = yield* host.on(commitWorlds.repository); // layer, or granted over `repository`
        const commentOn = yield* host.on(commentWorlds.here); // layer, or granted over `here`
        // ... the memory half as today; the GitHub halves over commitOn.layer and commentOn.layer,
        // and each request GitHub was sent goes with that host's login (new check, see call 3).
      }),
    RUNS,
  );
}
```

## The calls

**Call 1, 80%: F7 loops over `HOSTS` from outside, as F6 does (`CodeHostGitHub.test.ts:873`), giving "F7 over layer" and "F7 over
granted".** It is the shape the package already uses for a law on both hosts, the failing name says which host broke, and the
`home` lists (`ByHand.test.ts:579`, `:580`) keep their labels unchanged. Cost: the memory half runs twice, so F7 takes about twice
as long. If "F7 over granted" goes past `RUNS.timeout` (60 s) in CI, the builder skips the memory half when `host.label !==
"layer"` and drops the memory labels from that run's `home` lists; that changes no check over GitHub. The other way, one law that
loops the hosts inside `check`, runs memory once but changes every `home` list and the `carried` labels; I lean against it for
the larger diff.

**Call 2, 90%: `gitDataHost` gets an optional host parameter with today's default, and is exported; `gitHubCommitApp` passes its
own optional `host` straight through.** Then the default `CodeHostGitHub.layer(withMost(1000))` lives in one place for commits.
The parameter is typed by its default (`ReturnType<typeof CodeHostGitHub.layer>`, the same type as `Apps.test-support.ts`'s
`HostLayer`), so `GitData.test-support.ts` does not import `Apps.test-support.ts`, which already imports it (no cycle).
`commitSubject.host` (`GitData.test-support.ts:658`) calls it with one argument, as today. The ticket names exactly this fix.

**Call 3, 85%: F7 gains one check per GitHub half: every request GitHub was sent goes with the host's login, `GitHub.Auth.Login()`
over `layer`, and `Token` with the grant's secret over `granted`.** Without it, no law notices if `gitHubApp` or
`gitHubCommitApp` (or the new `gitDataHost`) ignores its `host` argument and builds `layer`: "F7 over granted" would run on
`layer` and stay green, and so would F6 over `granted`. The check is the one `Grants.test.ts:654` already makes. It adds, never
loosens.

## How others do it

- **Erlang/OTP `common_test`:** a suite is written once and run per configuration through `groups/0` and `init_per_group`; F6's
  and F10's `for (const host of HOSTS)` is that shape, and F7 joins it.
- **Go `testing`:** table-driven subtests (`t.Run(name, ...)`) over a slice of cases, the case name in the failure; same idea.
- **In this repo:** `HOSTS` (`Apps.test-support.ts:39`) exists for exactly this; F6 runs on both, F10 on `granted` only
  (`Frozen.test.ts:26`). A test default parameter that one helper forwards to another is the shape of `gitHubApp` today.

## Searched first

- `rg -il "test-support|granted|forge law"` over `.kalfa/decisions`, `.kalfa/patterns`: no hit rules on how a law picks its host.
  `effect-tests-run-in-it-effect.md` sets `it.effect.prop` with the shared seed; F7 keeps it.
- The line's plans: `kalfa-codehost-2735-PLAN.md` (made `granted`, `HOSTS`), `kalfa-codehost-2876-PLAN.md` (H11, W7, F10 on
  `granted` only).
- `.oxlintrc.json:5`: 1,000-line cap. `ByHand.test.ts` is 675 lines, so about 20 more is fine.

## The code as built

On this branch (dafa6ec):

- F7 is one law, `ByHand.test.ts:346`. Its GitHub halves build the app with no host: `gitHubCommitApp(seededData(seed), seen)` at
  `:474` and `gitHubApp(seen)` at `:534`, so both take the default `layer`. Only `layer` is covered.
- `gitHubApp(seen, host = layer)` and `gitHubCommitApp(data, seen, host = layer)` are at `Apps.test-support.ts:55` and `:59`.
  `gitHubCommitApp`'s line 64, `host.pipe(Layer.provideMerge(gitData(data)))`, is `gitDataHost`'s body
  (`GitData.test-support.ts:654`) with the host swapped.
- `hosting` (`CodeHostGitHub.ts:235`) guards a commit with `push` on `asked.repository` and a comment with `read`, `comment` on
  `on.id.repository`, then sends; with a grant, `sendWith` turns each `Login` request into `Token` with the grant's secret.
- `HOSTS`' `granted` makes a grant of `read`, `comment`, `push` on the repository it is given, ending one hour after the test
  clock's start.

## One value, traced

"the commit class, a commit's ask with two faces" over `granted`: the ask's `repository` reads `commitWorlds.fork` until it turns.
`Write.Write.commit` copies the ask at construction, so the write is on `fork`. `host.on(commitWorlds.repository)` made the grant
for `repository` only, so the guard fails `HostRefused` before any request. F7 takes the refused branch: no non-GET request sent,
the memory halves as today. Over `layer` the same value is carried out on `fork` (the fake holds it). Both branches are allowed for
a value built by hand, so the law is green on both hosts, and this value is the one that reaches the grant's guard.

Every tampered or patched write (`tampered`, the three patches) is on `asks.a` (on `repository`) or `targets.b` (on `here`), so
over `granted` it passes the guard and must still be carried out at `"GitHub commits"` and `"GitHub"`, as over `layer`.

## Generators

Nothing new is drawn: `commitScene` and `commentScene` with their reached-class guards, as today. What reaches the grant's guard:

- `(g1)` a commit on `fork`, from the two-faced ask (`ByHand.test.ts:120`): passes every earlier check, is refused by the guard
  over `granted`.
- `(g2)` every other carried value, on `repository` or `here`: passes the guard and is sent with the grant's secret.

## Laws

| Law                                                   | Kind                                 | File                                             | Inputs                                                                                                 | What it holds                                                                                  | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------- | ------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F7 over `layer` and F7 over `granted`                 | test, `it.effect.prop`, one per host | `src/github/ByHand.test.ts`                      | `commitScene`, `commentScene` (100 runs, `SEED`), every built-by-hand value, tamper and patch as today | as today, over each host; plus every request each GitHub half sent goes with that host's login | (P1) with a grant, put the guard after the send in `hosting` (`Effect.andThen(ask(...), guard(...))` at `CodeHostGitHub.ts:251`): `(g1)` is sent then refused, "refused, and GitHub was sent no write" red over `granted` only. (P2) with a grant, build the writers without `Effect.withSpan` (a copy of `writerOf` used only when `grant` is some): "and the span says the same" red over `granted` only, for `(g2)`. (P3) make `gitDataHost` ignore `host`: the login check red over `granted` on the commit half. (P4) the same in `gitHubApp`: red on the comment half |
| Commit suite H1 to H11 on "github commits" (existing) | test                                 | `src/github/Commit.test.ts`, via `commitSubject` | as today                                                                                               | as today: `gitDataHost(seed)` with one argument is still `layer`                               | (P5) change `gitDataHost`'s default to `granted` over a grant that opens nothing: every H law red                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| F6 over `layer` and `granted` (existing)              | test                                 | `src/github/CodeHostGitHub.test.ts:873`          | as today                                                                                               | as today, through `gitHubCommitApp`'s new body                                                 | (P6) in `gitHubCommitApp`, drop the `provideMerge` of the fake (pass `host` without `gitData`): F6's commit half red                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

The new check is green on this branch. The builder writes the laws first, then plants P1 to P4 by hand, one at a time, not
committed, runs `nice -n 15 pnpm exec vitest run kalfa/codehost/src/github/ByHand.test.ts`, and quotes the first red line of each
in the pull request body. No type law, no lint rule, no host-only law: all of it runs on `@kalfa/github/test`'s fake and the
package's Git Data fake.

## Files

| File                                                | What changes                                                                                                                                                                       | Product lines expected            |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `kalfa/codehost/src/github/GitData.test-support.ts` | `gitDataHost` exported, takes `host` with today's default                                                                                                                          | 0 (test support, 2 lines changed) |
| `kalfa/codehost/src/github/Apps.test-support.ts`    | `gitHubCommitApp` calls `gitDataHost(data, host)`; its default goes; imports `gitDataHost`; header line 1 unchanged                                                                | 0 (test support, about 3 out)     |
| `kalfa/codehost/src/github/ByHand.test.ts`          | F7 wrapped in `for (const host of HOSTS)`; the two apps built over `host.on(...)`'s layers; the login check per GitHub half; header and plant comment name both hosts and P1 to P4 | 0 (test, about 20 in)             |
| `kalfa/codehost/GLOSSARY.md`                        | none: no new word                                                                                                                                                                  | 0                                 |

No product file, no `.oxlintrc.json` line.

## Size

One pull request, about 25 test lines, 0 product lines, under one agent hour. Slices, each lands whole:

1. **One `gitDataHost`.** The two support files. Commit suite, F6 and F7 green.
2. **F7 over both hosts.** The loop, the hosts' layers, the login check; P1 to P4 planted by hand, each red. Then `pnpm format`,
   `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, and `--affected` once at the end.

## What this plan cannot tell

- **CI time of F7 over `granted`.** Not run; call 1 says what to do if it passes the 60 s timeout.
- **That `granted` adds no span of its own.** Read from `hosting` and `writerOf` (`internal/write.ts:245`): the guard runs inside
  the writer's one span and opens none. If the span check goes red over `granted` with no plant, that is a finding about
  `granted`, not a reason to loosen the check.

## Open questions

For the owner: none. Each call picks how the law does what the ticket's "done when" already says.

## Findings

- **No law today notices a GitHub app helper that ignores its host.** `gitHubApp(seen, commentApp)` and
  `gitHubCommitApp(..., commitApp)` in F6 over `granted` (`CodeHostGitHub.test.ts:925`, `:958`) would stay green on `layer`.
  Call 3 closes it for F7; F6 stays as it is, out of this ticket. Proof is by reading only: F6 checks writes and posts, never the
  login a request went with. The builder notes in the pull request whether F6 stayed green under P3 and P4.
