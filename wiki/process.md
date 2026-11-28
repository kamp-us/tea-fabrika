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
