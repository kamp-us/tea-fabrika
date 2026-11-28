# Open kalfa PRs

As of 2026-11-28, from the handoff note (commit 9e036bf). Details and findings live in each PR's review report.

| PR | What | Step on 2026-11-28 | Next |
|---|---|---|---|
| [2402](https://github.com/kamp-us/tea-fabrika/pull/2402) | Code hosting 1950 | merge queue | Mac session lands |
| [2396](https://github.com/kamp-us/tea-fabrika/pull/2396) | Git rebase, 1936 slice 2 | merge queue | Mac session lands |
| [2409](https://github.com/kamp-us/tea-fabrika/pull/2409) | F21 flake fix, tracker 1336 | review recorded | write PR body, send to land |
| [2401](https://github.com/kamp-us/tea-fabrika/pull/2401) | Ledger 2082 slice 2, head 171e4b975 | fix round done | recheck; first priority |
| [2403](https://github.com/kamp-us/tea-fabrika/pull/2403) | Program 2126, head 81b5732d2 | fix round done | recheck; process.ts:43 has no law |
| [2405](https://github.com/kamp-us/tea-fabrika/pull/2405) | Permissions 2092 slice 2, head 42ebf58b7 | fix round done | guard check, CI, recheck |
| [2398](https://github.com/kamp-us/tea-fabrika/pull/2398) | Transport gateway 2067 slice 2, head 935a4c6b3 | fix round done | CI, workerd proof, body, recheck |
| [2406](https://github.com/kamp-us/tea-fabrika/pull/2406) | Secrets 2053 last slice, head aa6ec464b | sent back | fix round (tests then build) |
| [2391](https://github.com/kamp-us/tea-fabrika/pull/2391) | Git fetch with login 1938 slice 2, head cace3e731 | fix round part done | finish fix round, proof |
| [2399](https://github.com/kamp-us/tea-fabrika/pull/2399) | Config 2057, head f89ceb9ec | partial review | fix round, then fresh review |
| [2404](https://github.com/kamp-us/tea-fabrika/pull/2404) | stepcommit to TypeScript, tracker 1333 | fix round done | CI, recheck |
| [2407](https://github.com/kamp-us/tea-fabrika/pull/2407) | GitHub 1946 pages, head 6db01a2c6 | built | 15 survivors, then first review |
| [2408](https://github.com/kamp-us/tea-fabrika/pull/2408) | Identity 2110, head 3a6237caa | built | guard checks, CI, first review |

## Events
- 2026-11-28: wiki created; no lane started yet.
- 2026-11-28 21:47 UTC: 8 lanes started (2401, 2403, 2405, 2398, 2406, 2391, 2399, 2404), one child session each, one step subagent at a time. Waiting: 2407, 2408, tracker 1337. Log: https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-7246275420
- 2026-11-28: PR 2409 body written by the cloud lead, sent to the Mac session to land (head 570ddeeb6).
- 2026-11-28: PR 2409 queued by the Mac session.
- 2026-11-28 21:59 UTC: 3 more lanes started (tracker 1337, tests-skill class rule, 2407). The land-from-the-cloud lane was refused by auto mode.
- 2026-11-28: Signing removal is https://github.com/kamp-us/tea-fabrika/pull/2412 (Mac session). It edits stepcommit.sh, so 2404 waits: 2412 lands first, then 2404 merges main, gets a quick recheck, and only then goes to land.
- 2026-11-28: Until a cloud guard check exists, a recheck may record its review with "guard check pending"; the PR lands only after the guard check passes.
