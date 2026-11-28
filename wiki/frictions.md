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
