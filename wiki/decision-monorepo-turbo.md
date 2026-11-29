# Decision: a proper pnpm monorepo, with Turborepo, and no Vercel services

On 2026-11-29 the owner set the direction for the repo's tooling:

- **Stop fighting the tools.** Configure each tool the way its own docs say for a monorepo, and delete custom tooling that rebuilds what a tool already does. Small per-package configs, so root configs change rarely, and a root change is honestly a full run.
- **Turborepo on top of pnpm workspaces.** Per-package `test`, `lint` and `typecheck` tasks, `turbo run <task> --affected` for selection, and a remote cache so CI, the merge queue and agent boxes replay unchanged tasks.
- **No Vercel services.** Only Vercel's open-source tools (turbo itself is fine). The remote cache is self-hosted, on Cloudflare (R2 behind turbo's remote cache API), since the repo already deploys there.

What prompted it: on 2026-11-29 PR 2487 paid for a full test run because it edited trigger lines in `vitest.config.ts`. On main that day `.oxlintrc.json` was 9,805 lines, edited 28 times in 7 days, and `layer-rules.json` was 834 lines, edited 16 times.

Work started the same night:
- plan lane session_015QKFcuoj5yKNjmBvGtufjc, writing `docs/monorepo-plan.md` on branch fabrikalfa/monorepo-plan
- audit lane session_015QKFcz7nPVLRmGWSzzH4bF, writing `wiki/audits/rtfm-monorepo.md`, one research agent per tool

Paused for it: PR 2470 (lint narrowing, ticket 2425) and the #2479 timings-cache lane. Ticket 2492 (layer rules per package) and ticket 2425 are likely folded into the plan's tickets.

Related: [frictions](frictions.md), [CI event storm](ci-event-storm-2026-11-28.md), [lint audit](lint-audit-2026-11-29.md).

## 2026-11-29, later: config in the environment

The owner added a principle the same night: treat the repo and its CI as a distributed system, and apply the twelve-factor rules. First of these: no magic numbers in workflow files. CI tunables (leg caps, max-parallel, timeouts, limits) come from one GitHub repository variable, `CI_CONFIG` (JSON, read with `fromJSON(vars.CI_CONFIG)`), so tuning a number needs no commit and no CI run. workflow-lint is to refuse literal numbers in workflow env, max-parallel and timeouts. PR 2362 (tooling legs) was sent back to start this. The repository-variables API is refused from cloud sessions (HTTP 403 from the proxy, checked 2026-11-29), so the owner or the Mac session sets the variable.

## 2026-11-28, about 6:50 PM PST: the plans' doubts settled

The owner took every lean of both plans.

- **Monorepo plan** (`docs/monorepo-plan.md`, branch fabrikalfa/monorepo-plan): D1 fast test depth on PRs and the merge queue, full only on main's scheduled run; D2 land PR 2484, close PR 2470's slice 1 and turn it into the per-package lint tickets; D3 a 20 s budget per plain test file at fast depth once measured, and one package per skill under `.agents/`; D4 an environment concurrency cap in place of the laptop's broad-run refusal; D5 CI writes the turbo cache, agent boxes and the laptop only read it; D6 package-level selection is accepted.
- **kalfa/ci dogfood path** (PR 2494): C-D1 phase 1 logs in with the owner's own token on his Mac, the App login later; C-D2 poll every 30 s, `watch` later; C-D3 `ci.slots` starts at 1; C-D4 a PR's build tests its head. Path: 2156, then 2164, 2158, 2165, and one new runner ticket. Preempt (2160) is not needed for a fix to go first.

Times in this wiki are Pacific from this entry on.
