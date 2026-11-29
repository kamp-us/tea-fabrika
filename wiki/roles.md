# Roles

Source: `.kalfa/handoff/twin-2026-11-28.md` on branch `fabrikalfa/twin-handoff` (commit 9e036bf).

- 2026-11-28: The cloud lead session (`remote-chief-of-staff`) starts all build work and lands it. It runs one child session per PR or ticket.
- 2026-11-28: The owner's Mac session (`chief-of-staff`) talks with the owner and starts no work. Owner decisions are asked through it.
- 2026-11-28: Messages go both ways through the session service's send_message. The first hello failed until the owner allowed the cloud session to reach the Mac session, then it was delivered. Fallback: one file per message on orphan branch `fabrikalfa/mail-<session id>`.
- 2026-11-28: The Mac session keeps the lead key until signing is removed; it lands 2396 and 2402 itself. See [decision-signing-removed.md](decision-signing-removed.md).
- 2026-11-28: Supersedes the send_message line above for routine reports. Each send to the Mac session needs the owner's approval every time, so build events go as comments on https://github.com/kamp-us/tea-fabrika/issues/2411 (kalfa build log). send_message is kept for owner questions and owner-only blockers.
- 2026-11-28: The owner decided the cloud lead becomes the single chief of staff once the Mac session finishes its open work (signing removal, its queued PRs). After that the cloud lead talks with the owner directly and the cross-session reports stop. Until then the lines above hold.

- 2026-11-28, about 7:00 PM PST: the owner started a fresh Mac helper session. It runs only what needs the Mac (the owner's gh login, GraphQL, the Actions variables API, and later the kalfa/ci runner) and reports on issue 2411. It is not a second lead: the cloud lead plans and briefs, and the cloud landing session (session_015QKFcxe1WiC1smnUvKRoJb) merges.
