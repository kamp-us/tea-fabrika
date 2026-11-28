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
