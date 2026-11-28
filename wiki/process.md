# Process

- 2026-11-28: Steps per product PR: plan, tests, build, one review, fix round, recheck. Review record before merge, required CI, lint and typecheck. See `.agents/skills/lead/SKILL.md`.
- 2026-11-28: Models: plan and review on Opus, medium effort. Tests, build and fix rounds on Sonnet, high effort.
- 2026-11-28: At most 8 live subagents at once, every kind counted.
- 2026-11-28: Briefs end at: pushed, draft PR, `pnpm lint` and CI green. The lead marks ready, queues and merges.
- 2026-11-28: PR CI never runs `.integration.` files. Proof run: `gh workflow run scheduled.yaml --ref <branch> -f integration=<file>`, read green before landing.
- 2026-11-28: Never merge or close a `can/` PR.
- 2026-11-28: After signing is removed, the lead lands with `land.ts review` and `land.ts queue`.
- 2026-11-28: Schedules set by the cloud lead: hourly lane check, daily wiki lint. Retro on 1 in 5 PRs, first those with 3 or more review rounds; each lesson becomes a skill or lint change, not a note.
- 2026-11-28: The chief-of-staff skill names `to-spec` and `implement-spec`; neither exists under `.claude/skills/` on this date. Big work uses the lead skill's pipeline meanwhile.
- 2026-11-28: Supersedes the 8-subagent cap above. The owner raised the lane cap to 12. Reason given: in the cloud each lane is its own container, so the laptop limit that set 8 does not apply.
- 2026-11-28: The owner allowed 13 lanes, as long as work keeps moving. After the tooling that unblocks landing (2413 landing from the cloud, 2415 guard check in Actions, the ticket check in the cloud), kalfa lanes come first. Retro per `.claude/skills/retro/SKILL.md` when a lane ends badly or after 3 or more review rounds.
- 2026-11-28: The owner's direction for the day: finish kalfa as fast as possible. Every lane but one or two goes to kalfa; the rest remove friction. Be radical with guards built while experimenting with the pipeline (git history keeps them), but keep every quality check: plan, tests, build, review, fix round, recheck, whole-class laws, the mutation guard check, required CI, leak grep, review record. A read-only audit of needless guards and a study of Matt Pocock's skills and Cursor's pstack plugin started the same evening.
- 2026-11-28: The owner confirmed the plan-doubt landing gate: a PR lands only when its body answers each plan doubt (held, wrong and fixed, or open with a `doubt` issue). Reason: it guards the real product code, and a wrong doubt in the Permissions plan was a security hole. It is not friction to remove. Plan on branch fabrikalfa/doubt-gate.
- 2026-11-28: Owner: only kalfa plan doubts must be settled; tooling plan doubts are out of scope. The doubt gate applies to PRs that touch kalfa/ only, and the sweep covers kalfa plans only.
- 2026-11-28: Owner CI decisions: (1) PR CI runs laws at a lighter depth; full depth stays in the merge queue and the nightly run; (2) whole-repo lint passes run only in the merge queue, PRs lint their own packages; (3) the scheduled full run's slots go from 5 to 10. Target: push to green at most 1 minute, push to merged at most 2 minutes; every PR goes through the merge queue.
- 2026-11-28: Branch sweep: 375 merged branches listed in branch-sweep-delete.tsv (name and head sha, so each can be restored). The cloud proxy refuses deleting refs (HTTP 403), so the deletes must run where GitHub write access works.
