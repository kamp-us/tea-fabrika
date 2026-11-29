# Handoff: cloud lead, Sat 2026-11-28, about 7:10 PM PST

The cloud lead session (session_015QKFcwcd9kLLornPBEwQtN) retires here. Why: on 2026-11-28 it attached a second repository, and a cloud session with two repositories does not read `.claude/settings.json`, so every committed allow rule stopped applying and the owner had to approve each call. The next lead starts with only `kamp-us/tea-fabrika`, in Auto mode, and runs `gh api` as a bare command (a prefix rule never matches a `cd ...;` chain).

## Who does what

- **Lead (the new session):** the owner, plans, briefs, lanes, the wiki. It does not merge.
- **Landing session** (session_015QKFcxe1WiC1smnUvKRoJb): every merge and the sev0 freeze. Times in Pacific. Messages the lead at each merge or red fix.
- **Mac helper** (owner's laptop): only what needs the Mac: the owner's gh login, GraphQL, the Actions variables API (`CI_CONFIG`), and later the kalfa/ci runner. Reports on issue 2411.

## The sev0

Opened by the owner at 6:19 PM PST. The sev script cannot run in the cloud (it lists issues through GraphQL), so the landing session runs a REST cancel loop. Landing order: 2487 (delete guards) and 2484 (CI hotfix), which the owner was admin merging himself at 7:05 PM; then main-push-skip (session_015QKFcvx3AZAb7NRXzc24JM); 2362 reworked to read `CI_CONFIG` (session_015QKFcxZSgRMndcDpAoA9Qi); no-leakgrep (session_015QKFcyY382rhsZaNw72VnR); 2415 if not moot after 2487; then kalfa/ci 2156 and 1953. 2414 landed from the queue at 6:39 PM. A fix-forward branch, fabrikalfa/delete-guards-fixup, comes first if the 2487 lane's tooling run finds a break (session_015QKFcuxkJx5hGjoBG6afy3).

## Decisions tonight (all in [decision-monorepo-turbo](decision-monorepo-turbo.md))

- A proper pnpm monorepo with Turborepo, a self-hosted cache on Cloudflare, no Vercel services.
- Config in the environment: no magic numbers in workflow files; one repository variable `CI_CONFIG`.
- The owner took every lean of the monorepo plan (D1-D6) and the kalfa/ci dogfood path (C-D1 to C-D4).
- kalfa/ci is the top product priority, to dogfood it: 2156 → 2164 → 2158 → 2165 → a runner ticket.
- A lane owns its PR to green ([process](process.md), 7:05 PM entry).

## Live lanes

| Work | Session | State at 7:10 PM PST |
|---|---|---|
| kalfa/ci 2156 slice 2 | session_015QKFcvogPDjSrtrAVqXF2b | building, allowed through the freeze |
| kalfa/ci 2164 GitHub host, plan PR 2494 | session_015QKFcxmRFgKSa3Nand3Tmk | filing the runner ticket, then building |
| 1953 App login | session_015QKFcvYyb7c25cVWwz9DbL | building, branch fabrikalfa/kalfa-github-app-1953 |
| monorepo plan | session_015QKFcuoj5yKNjmBvGtufjc | filing M0-M11 as issues |
| RTFM audit, measured pass | session_015QKFcz7nPVLRmGWSzzH4bF | measuring the projections |
| 2470 | session_015QKFcyt3eYMFyL3y8WRbq4 | closing it for the monorepo plan |
| #2479 timings cache | session_015QKFcuY1H1sFj5ntmM4xkE | paused; the audit says it is still needed, so resume after the sev0 |
| kalfa lanes paused by the sev0: 2405, 2408, 2128, 2471, 2472, 2391 | see `list_sessions` with `children: true` on the old lead | resume after the sev0 with the lane-owns-to-green rule |

The old lead's child sessions are listed under its session ID; the new lead can read them with `list_events` but cannot list them as its own children. Message each by ID.

## Open for the owner

- Set `CI_CONFIG` when PR 2362's body has "## Config to set" (the Mac helper watches).
- The kalfa/ci runner runs on the Mac with the owner's token (C-D1), when its ticket lands.

## Readings tonight

[pipeline event storm](pipeline-event-storm-2026-11-29.md) (27 of 57 PR-hours were gaps between fix rounds), [RTFM audit](audits/rtfm-monorepo.md) (being re-measured), [lessons](lessons.md).

## Later the same evening: two top-level sessions

The owner set the shape, about 7:15 PM PST: two top-level sessions, both single-repo, in Auto mode.
- **Chief of staff** (`/chief-of-staff`): product work and the owner's conversation.
- **Sev commander** (`/sev-commander`, PR 2509): CI as a running system and every sev.

Each spawns lanes that own one issue from plan to merge, so the separate landing session goes away. The sev commander restarts the sev0 freeze from the landing session's handoff comment on issue 2411. Every lane of the old lead was told to stop and post a handoff comment on its PR or on issue 2411, and the old lead archives each one once it has.
