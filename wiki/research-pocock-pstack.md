# Matt Pocock's skills and Cursor's pstack (studied 2026-11-28)

Sources: https://github.com/mattpocock/skills and https://github.com/cursor/plugins/tree/main/pstack (about 90% sure this is the "pstack" meant). Full notes were a scratch file of the cloud lead; this page keeps the findings.

## Our copies against Pocock's (2026-11-28)
- 16 skills identical; wait-what, improve-codebase-architecture and domain-modeling differ only by the decisions path; to-tickets by 2 lines; pr has our "In this repo" section.
- chief-of-staff has drifted: ours is the older text. His newer one calls retro, to-spec, to-tickets and implement-spec.
- Upstream skills we lack: tdd, code-review, implement, implement-spec, to-spec, triage, loop-me and others.

## Speed ideas, both keep review and CI
1. Scale review depth to the change: full review at the code-ready head; one verifier for a rebase or small fix; none for wording only (pstack).
2. Carry a review verdict across a rebase when `git patch-id` matches (pstack). Our `land.ts` already uses patch ids for carries; check it covers rechecks.
3. Rebase only when trunk can affect the patch; after two forced rebases, park and sequence (pstack).
4. A finding blocks only with a failing command as proof (pstack `interrogate`).
5. An hourly stuck-lane audit judged by side effects (pstack).
6. Run every unblocked ticket at once from blocking edges; one merger joins them (Pocock `implement-spec`).
7. Retro on about 1 in 5 sessions, failures first (Pocock `chief-of-staff`).
Needs an owner decision: review as two parallel axes (standards and spec) would change our "one review" rule.
