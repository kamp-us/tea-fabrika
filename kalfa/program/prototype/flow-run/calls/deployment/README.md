# How much of a deployment policy fits in fabsh?

**Throwaway prototype.** All four scripts pass the same [experimental compiler](../endings/compile.ts) with [sample declarations](fixture.ts). The files illustrate [the deployment decision](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556) and [the choice to restrict new starts](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7881520796). The input, flag and timing rules are proposals.

Run from the checkout root with Node 26.13.0. The check reads local declarations and files. It needs no installed packages.

```sh
node kalfa/program/prototype/flow-run/calls/deployment/check.mjs
```

## What the scripts change

- [Refuse](refuse.fab) ends the attempt on conflict. Nothing starts later on the strength of that request.
- [Wait](wait.fab) forwards the named blockers to the program. New work can still become a blocker. A second conflict takes the fallback.
- [Rollout](rollout.fab) lets an authorized person decide whether to restrict new starts. The sketch adds `drain { choice }` to the program. The project already has the candidate and the conflict on record. The person answers that exact question. A clear plan still goes through a separate deployment decision.
- [Timed rollout](timed.fab) changes one line. The program now takes `--drain-timeout 15min`. Each `max 1` still limits how many times the flow takes that edge. Neither cap measures time.

For example, the running listener accepts targeted checks as often as every `10sec`. The proposed replacement can only promise `60sec`. If the project approves the restriction, an accepted `30sec` run keeps its promise even before its first watch. A new `30sec` request is refused before paid work. A new `5min` request still fits both. The limit of the running listener stays at `10sec`.

## What the check covers

[The check](check.mjs) supplies sample declarations for `/bin/deploy` and reads each script unchanged. It checks the four event routes, the answer destinations and the fields of the final answers, including cap fallbacks. It also removes the proposed input, each public answer route and the reason for a conflict in turn. The compiler rejects each broken case.

## What happens if the job never ends?

In this trial, the project accepts the restriction at 09:00. It saves the attempt id and 09:15 deadline together. It can schedule a [process timer](../../../../src/Process.ts) for that instant. Every start, answer and switch must check the saved deadline against the project clock in the same transaction as its decision. The timer wakes the owner to record the outcome even when nobody else asks. Delivery can be late.

- At 09:15 a fresh `30sec` request can start under the healthy old listener. The original job keeps running. Earlier refusals stand. The old attempt can never deploy later just because the job ended.
- If the job ends at 09:14 and nobody answers the plan question, the same clock applies. Expiry first gives `stopped { why }`, which the script routes to `blocked!`. A stale approval cannot revive it.
- If the release handler already accepted a request, the script already ended with `submitted!`. In this trial the handler records a refusal against that request if it misses the deadline to admit the switch. The policy cannot emit a second ending.
- If the project already recorded a pending switch, only a verified outcome of the switch can release affected starts. A timer cannot establish what the host ran.

## Reproduce the timing experiment

Run from the checkout root after installing the dependencies.

```sh
pnpm install --frozen-lockfile
pnpm exec tsc -p kalfa/program/prototype/flow-run/calls/deployment
pnpm exec vitest run kalfa/program/prototype/flow-run/calls/deployment/deadline.test.ts
```

The old compiler accepts the misspelling `15mni`. A [small decoder](deadline.ts) for this experiment accepts only positive whole `sec` and `min` values and passes an Effect duration to the model. It follows the [per-run watch experiment](https://github.com/kamp-us/tea-fabrika/blob/50c63c00e78966b572d730409ed860c87a3fd542/kalfa/program/prototype/flow-run/calls/ordinary/scope/native/per-run-watch/calls.ts#L17-L27). The example chooses fifteen minutes. No default or minimum is proposed for every project.

The [recovery test](deadline.test.ts) uses the actual timer test program and journal on the in-memory Ledger. It interrupts the runner, advances Effect’s test clock, admits a fresh job before the wake, opens another attempt and starts the runner again. The original timer arrives once with the original point. Its late message cannot clear the newer restriction.

**Limits.** The test keeps [project decisions](deadline.ts) in a separate in-memory model. It assumes one ordered transaction per action, one healthy listener, one candidate and validated permissions. It does not prove persistence of the restriction, crash recovery between saving it and scheduling a timer, closing an outstanding question, clock behavior on a host or actual deployment. No listener or installer ran.
