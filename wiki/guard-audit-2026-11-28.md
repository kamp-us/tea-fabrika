# Guard audit, 2026-11-28 (origin/main 8892c27a1)

A read-only Opus audit of the pipeline tooling, with deletion as the default. Essentials kept: the steps, whole-class laws, the mutation guard check, required CI, leak grep, review record, the plan-doubt gate. Evidence came from REST search of PR titles and bodies (shallow clone, GraphQL blocked), so "no evidence found" is not proof.

About 37,000 lines could go. Ranked by time saved for kalfa:
1. stepcommit.sh lead ticket and open-PR GraphQL checks (lines 94-232): delete; likely refuse every non-`--commit-only` lead commit in the cloud. 85%.
2. Laptop Codex-box apparatus (box, drive, chain, quest, gc, pin, codexexec and more; about 12,400 source and 14,500 test lines): delete, keeping mutbox and boxnode. No kalfa PR since 2026-11-24 used it. 75%: depends on whether laptop Codex lanes are still wanted.
3. Per-package lint config (716 lines of .oxlintrc per kalfa package, the layers.test.ts pin): simplify to package-deps, layer-rules.json and one glob block. 70-80%.
4. Lead SKILL.md (857 lines, about 60% laptop-only) and AGENTS.md laptop caps: rewrite as a cloud lead page of about 200 lines. 85%.
5. plancheck.sh ceremony (Version, Estimate, size and confidence lines, required sections, owner tables, approval hash): delete about 1,500 lines; keep laws table, files table, generators-to-plant, leak grep, doubt gate. The Existing-tools line is an owner ruling. 80%.
6. Merge gate `## New names` and Sections checks (Names.ts, Sections.ts, about 500 lines): delete, leave naming to review. Owner ruling covers New names. 75%.
7. vitest refusals (Node pin, broad-run, --changed triggers, worker cap) in cloud boxes: skip when in a box; keep hostFiles on the laptop. 70%.
8. stepcommit owner checks, per-commit typecheck, step notes: delete; keep format, lint, exam-path, Plant and Survivor. Narrow PR 2404. 65-70%.
9. tracked-scripts.ts, skillscheck clause tables, movecheck, sizecap, unlisted, replay, ci-speed (and its sev1 label): delete, about 7,000 lines. 60-85% each.
10. loosening.sh: cut to about 100 lines that flag removed laws, muted or .only tests, removed expects, lower run counts. 60%.
11. Prose rules that make new guards (fix-the-root-cause-same-day, "the code that would have caught it"): a new code check needs a failing command showing a real defect it would have caught. 80%.

## Owner decisions, 2026-11-28
- Delete the laptop Codex-box apparatus (keep mutbox and boxnode for the guard check).
- Remove both 0587 rulings: the merge gate's `## New names` check and the plan's `## Existing tools` section. Naming is the review's job.
- Close PR 2404 (stepcommit TypeScript port); delete tracked-scripts.ts and shrink stepcommit.sh instead. Closed the same evening.
