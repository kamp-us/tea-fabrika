# Tickets live on GitHub issues

- 2026-11-28: The owner decided that tickets go to GitHub issues, not the app's tracker. Reason: cloud sessions cannot reach the app's tracker, and the ticket gate in `land.ts` refused every cloud landing that closed a ticket. See [frictions.md](frictions.md).
- 2026-11-28: The plan for the gate change is on branch `fabrikalfa/cloud-tickets` (`.kalfa/quests/cloud-tickets-PLAN.md`). It should also be recorded as a decision in `.kalfa/decisions/` with the adr skill.
- 2026-11-28: The owner decided agents start work only on issues opened by a member of the kamp-us organization; outside collaborators are not enough. It replaces the old guard against prompt injection ("only members can file a ticket" in the app's tracker). Ticket: https://github.com/kamp-us/tea-fabrika/issues/2422, after #2420.
