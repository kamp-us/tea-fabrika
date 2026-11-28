# Frictions that slow the cloud build

On 2026-11-28 the owner asked to remove every friction that slows agents in cloud sessions. One line each, dated; mark a line fixed with the PR or change that fixed it.

| Friction (2026-11-28) | Cause | Fix |
|---|---|---|
| Owner approves each cross-session message | lead session marked trusted-device; lanes reported by send_message | lanes run as subagents in the lead session; results read from transcripts |
| `land.ts` cannot run | cloud blocks GraphQL (gh 2.89.0 is current; the proxy answers 403) | https://github.com/kamp-us/tea-fabrika/pull/2413, REST and cloud routes |
| Guard check cannot run | mutbox needs arm64 Docker; cloud boxes are x86_64 | https://github.com/kamp-us/tea-fabrika/pull/2415, survivors.yaml in Actions |
| Step commits cannot push | botpush reads the bot key from the macOS keychain only | branch fabrikalfa/cloud-push: plain non-force push in a cloud session, leak grep kept; meanwhile the lead pushes |
| Ticket gate refuses from the cloud | TicketsCli calls the laptop app | owner decided 2026-11-28: tickets on GitHub issues; gate re-planned on branch fabrikalfa/cloud-tickets |
| Signature gate refuses cloud commits | signing | https://github.com/kamp-us/tea-fabrika/pull/2412 (Mac session) |
| vitest refuses Node 22 | image puts /opt/node22/bin before /usr/local/bin | fixed 2026-11-28: setup script also links Node 26 into /root/.local/bin (unproven until a fresh box) |
| Shared lead box runs out of memory (16 GB; 11 used with about 6 subagents running tests) | every subagent in the lead session shares one container | briefs say one test file at a time and --maxWorkers=1; keep heavy test steps in child sessions or limit live subagents here |

## Status rule (owner, 2026-11-28)
A friction counts as fixed only when the fix is merged on main and a lane has used it. Until then it is "worked around", and the workaround is named. State as of 2026-11-28 late evening:
- Fixed: Node 26 on PATH (environment script; unproven in a fresh box); lanes report as final text (practice, now in the chief-of-staff sync PR 2453, not merged).
- Worked around, fix not merged: step pushes (lead pushes by hand; fix on branch fabrikalfa/cloud-push); landing (Mac lands; PR 2413 in build); guard check (Mac runs it; PR 2415 in fix round); ticket gate (PR 2421 plan); signing (PR 2412, Mac); full-suite CI triggers (audit running; #2425 plan); memory in the shared box (one test file at a time).
