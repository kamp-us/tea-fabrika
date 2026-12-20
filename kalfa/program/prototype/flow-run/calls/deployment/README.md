# How much of a deployment policy fits in fabsh?

**Throwaway prototype.** All three scripts pass the same [experimental compiler](../endings/compile.ts) when the program declares their inputs. Only [rollout.fab](rollout.fab) needs the proposed `drain` input. The files illustrate [the deployment decision](https://github.com/kamp-us/tea-fabrika/issues/3757#issuecomment-7873177556) and [the problem with new starts](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7881183396).

Run from the checkout root with Node 26.13.0. The check reads local declarations and files. It needs no installed packages.

```sh
node kalfa/program/prototype/flow-run/calls/deployment/check.mjs
```

## What the scripts change

- [Refuse](refuse.fab) ends the attempt on conflict. Nothing starts later on the strength of that request.
- [Wait](wait.fab) forwards the named blockers to the program. New work can still become a blocker. A second conflict takes the fallback.
- [Rollout](rollout.fab) lets an authorized person decide whether to restrict new starts. The sketch adds `drain { choice }` to the program. The project already has the candidate and the conflict on record. The person answers that exact question. A clear plan still goes through a separate deployment decision.

For example, the running listener accepts targeted checks as often as every `10sec`. The proposed replacement can only promise `60sec`. If the project approves the restriction, an accepted `30sec` run keeps its promise even before its first watch. A new `30sec` request is refused before paid work. A new `5min` request still fits both. The limit of the running listener stays at `10sec`.

## What the check covers

[The check](check.mjs) supplies sample declarations for `/bin/deploy` and reads each script unchanged. It checks the four event routes, the answer destinations and the fields of the final answers, including cap fallbacks. It also removes the proposed input, each public answer route and the reason for a conflict in turn. The compiler rejects each broken case.

## What it cannot establish

No deployment program, listener or Ledger runs here. The project would have to check authorization, order the restriction with starts, recheck the plan and keep the restriction through handoff. A refusal or abandoned attempt must leave no stray restriction. A submitted request still needs a verified outcome. Each `max 1` limits trips through its edge. The time limit and the handling of commitments that never finish remain open.
