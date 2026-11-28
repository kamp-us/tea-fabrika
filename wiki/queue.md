# Work queue

## 2026-11-28, from the Mac session, in priority order (supersedes the list below)

1. Land from the cloud (lead tooling): test whether turning on auto-merge enqueues a PR when the merge queue is on; if yes, `land.ts queue` uses it; if no, build `land.yaml`. See [lessons.md](lessons.md).
2. Tracker 1337: balance CI shards by measured file time; the limit stays a setting.
3. Tests skill: before hand-off the test writer lists each class the plan names and shows a generator draws it or a plant goes red for it (`.agents/skills/tests/SKILL.md`).
4. PR 2407 (15 survivors, review, I2 proof), PR 2408 (guard check, CI, merge main, review).
5. Kalfa tickets: Ledger 2083 and 2086, Program 2128, CI 2156, Identity 2112, GitHub 1953.

Watch: whether mutation checks queue 20+ minutes in cloud boxes (on the Mac one shared box was a bottleneck on 2026-11-28).

## 2026-11-28, from the handoff note (superseded above)

Ledger 2083 and 2086 after 2401; Program 2128 after 2403; CI 2156 after 2401; Identity 2112 after 2408; GitHub 1953 after 2406. Read each ticket's real title with `gh issue view <n> --json title` before briefing.

## 2026-11-28: doubts to ask in each recheck (relayed from the Mac session as an owner decision)
- Ledger 2082 (PR 2401): "read takes its entries when it runs", "a bad after is a defect". The Mac session writes 2401's answers itself.
- Program 2126 (PR 2403): "a typed step error fails the stream", the span names, "a step span's parent is program.run".
- Identity 2110 (PR 2408): "a human key cannot revoke itself", "Project has a private constructor, not Schema.Class".
- Secrets 2053 (PR 2406): "Rotated recorded here" (flagged weak under concurrent signs).
- 2026-11-28: When the chief-of-staff sync PR (branch fabrikalfa/cos-sync) merges, tell the owner so they rerun /chief-of-staff in the cloud lead session.
- 2026-11-28: Doubt sweep of kalfa plans: 122 doubts in 38 plans; 89 held, 6 wrong (all fixed on main), 27 open, filed as issues #2426 to #2452 (label `doubt`). Summary: https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-7247387651. Open doubts on code still being built go into those PRs' rechecks: Permissions (5, PR 2405), Secrets signing (3, PR 2406), memory ledger read (1, PR 2401).
