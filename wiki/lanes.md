# Lane board

The orchestrator's record (software-factory term): one row per run. Rewritten on every lane check; history lives in git. A row whose lane says done gets its next action at once: land (auto-merge), recheck, or archive.

## 2026-11-29 01:12 UTC

| PR | Work | Step | Next |
|---|---|---|---|
| https://github.com/kamp-us/tea-fabrika/pull/2477 | cloud push fallback | MERGED 00:49 via auto-merge from the cloud | done |
| https://github.com/kamp-us/tea-fabrika/pull/2403 | Program 2126 | merge-ready | guard check (Mac), then auto-merge |
| https://github.com/kamp-us/tea-fabrika/pull/2406 | Secrets 2053 | fix round + recheck | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2399 | Config 2057 | tests round + recheck | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2398 | Transport 2067 | merge main + recheck; workerd proof run 46207817291 | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2391 | Git fetch 1938 | merge main, CI, recheck, proof | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2405 | Permissions 2092 | fix pushed (0b75a8116); merge main + recheck | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2408 | Identity 2110 | A5 law pushed (9cdd5137e); first review | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2471 | Ledger 2083 | laws pushed (7a9f37a05); build + review | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2472 | Ledger 2086 | laws pushed (df648a2f0); build + review, after 2471 | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2473 | CI 2156 | tests (slice 1) | subagent in lead box |
| https://github.com/kamp-us/tea-fabrika/pull/2415 | guard check in Actions | last fix round | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2476 | CI keeps --changed (#2457) | tests, build, review | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2470 | lint per package (#2425) slice 1 | tests, build, review | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2362 | tooling legs to 6 | build + review | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2414 , https://github.com/kamp-us/tea-fabrika/pull/2416 | shard balance; tests-skill rule | review + land | child session |
| #2479 | CI timings in the Actions cache | plan onward | child session |
| branch fabrikalfa/ci-drafts | CI test legs on drafts | build + review | child session |
| https://github.com/kamp-us/tea-fabrika/pull/2484 | CI hotfix: narrow kalfa PRs, 6 tooling legs | review | child session; then admin merge |
| https://github.com/kamp-us/tea-fabrika/pull/2480 | retro skill fixes | MERGED by the owner | done |
| branch fabrikalfa/delete-guards | -40k lines pushed (e06a9305f); land.ts removal, one-agent flow, ADRs, PR, review | child session |
| https://github.com/kamp-us/tea-fabrika/issues/2128 | Program 2128 | plan, combined tests+build, review (new flow) | child session |
