---
summary: Which programs make up the first Fabrika run, what each does, and which parts belong to Kalfa or the project's workflow.
---

# The Fabrika pack's programs

## Where the factory starts

[Code holds the loop (0041)](../decisions/0041-code-holds-the-loop.md). [The first-run answer](https://github.com/kamp-us/tea-fabrika/issues/3468#issuecomment-7472010024) makes a program responsible for work that remembers, waits or owns something. A plain calculation belongs in a library. Even a short read can be an ordinary program when a caller needs its typed result as an event. The caller chooses the next step in a script.

| Layer              | Responsibility                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kalfa              | [Six core pieces](../decisions/3460-kalfa-has-six-core-pieces.md) for processes, messages, durable work and identity. Reusable contracts and backends for Git, agents, Code hosting, Tracker, CI and Delivery. |
| Kalfa OS           | [Kernel, root program, shell and pack composition](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958). Listing a pack starts nothing. The project's start file chooses services.      |
| Fabrika            | [One factory pack](https://github.com/kamp-us/tea-fabrika/issues/3686#issuecomment-7835362634), `@kalfa/fabrika`, with reusable factory-specific programs above the contracts.                                 |
| Project and person | Scripts, agent choices, settings and permissions. The same pack supports different workflows.                                                                                                                  |

Program logic imports only `@kalfa/program`. The host supplies Effect layers. [The package boundary](https://github.com/kamp-us/tea-fabrika/issues/3501#issuecomment-7508782972) keeps the pack independent of this repo's deployment and bot. Outside power belongs to a qualified program, with a separate check of the sender's authority. [Program permissions](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969)

## What callers can do

The [approved land script](../guidelines/programs/fabsh.md#the-land-script) shows the four calls below. A [later ruling](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895504437) puts planning before the first paid build when needed. The [pack inventory question](https://github.com/kamp-us/tea-fabrika/issues/3793) asks which names callers can rely on.

| Program   | Responsibility                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build`   | Takes ticket and builder agent. Accepts `fix { notes }` and emits `pushed { head }` or `stuck { why }`.                                             |
| `review`  | Takes reviewer agent and `check { head }`. Emits `approved`, `changes` with notes, or `stuck`.                                                      |
| `ci`      | Takes `check { head }`. Emits `passed`, `failed` or `canceled`. Green covers the required jobs on that exact commit.                                |
| `deliver` | Takes `ready { head }`. Checks approvals before queueing. Emits `landed`, `failed`, `replaced` or `withdrawn`. Its step is called `merger` in land. |

[Build and review](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536), [CI](https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435) and [Delivery](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681) specify their responsibilities and outside work. The review agent writes a verdict on the head it read. The bot records that verdict as a check. [ChangeRequests](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149) calls its program `changerequest`. One process for the change request owns branch writes and records observed reviews. Git lives in a reusable library. The Mac's separate agent worktrees produce commits for the writer. [Hands and isolation](https://github.com/kamp-us/tea-fabrika/issues/3516#issuecomment-7805084955)

- `reserve` keeps one holder for a project, ticket and kind of work. Every paid turn checks the current holder and the accepted brief. [Reservation](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672)
- `listener` watches code host reads, catches up after missed deliveries and wakes the consumer on changes. Ordinary code host calls use the reusable library. [Listener](https://github.com/kamp-us/tea-fabrika/issues/3469#issuecomment-7472487670)
- `config` publishes the pack's live review age. Omitting an argument requests a typed, unpaid answer, saved for that request. [Settings](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606)

## Ticket programs

The [earlier script](https://github.com/kamp-us/tea-fabrika/blob/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run/calls/ordinary/read_ticket.fab) separates reading history from turning supplied history into a brief. Reading stored history needs access. Calculating a brief from that value can be pure. The prototype names both steps, `ticket_history` and `ticket_brief`. The example shows how to expose a calculation when a script needs to call it. It does not decide which helpers to publish.

[Tracker's answer](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813) gives these ordinary programs. Their local reads and mutations work independently of external publishing.

| Program                                                 | What a caller gets                                                                                              |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `file_ticket`, `import_ticket`                          | A project ticket number and revision, with the outside link on import.                                          |
| `read_ticket`                                           | `found { brief }` or confirmed `missing { why }`. The brief carries criteria, versions, openings and evidence.  |
| `assign_ticket`, `unassign_ticket`                      | Conditional assignment, with a result for a competing change.                                                   |
| `show_question`, `check_answer`                         | Link an existing flow question to a ticket and route a verified reply. The flow settles the first valid answer. |
| `record_evidence`, `drop_criterion`, `reopen_criterion` | Change the criterion with its evidence or opening. Completion follows the criteria.                             |

The project runs `tracker.fab` to connect pending ticket updates, a provider such as `github_issues`, the sync log and answer verification. External writes require that provider's grant. Reading the local ticket requires no running sync process.

## Agents and composition

Run [`plan` on its own](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895457262) for a ticket. It can pay a planner and leave a plan on the ticket. It has no right to start a build or push. Run `land` again on the same ticket and the script checks which work still needs doing. It calls `plan` for a missing plan. Calling `build` alone never buys a planner. [The two callers](./plan-before-build-callers.md) test how a script can make that choice.

The [permissions example](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969) used `program:fabrika/merger`. In the current language example, `deliver as merger` runs the program `deliver` and names the step `merger`. Grant outside power to the resolved program. Reusing the step name for another program must grant it nothing.

[Agents](../decisions/1815-agents-is-a-harness-session-and-a-summoned-agent-is-glue.md) covers the generic harness session. A summoned agent joins Identity, a named Program process and a session. Each turn is deferred work. Opened program inputs become tools through Program's adapter. The pack supplies step briefs and interprets results. Flow rules determine retries and spending.

[The hand-run lead](../../.agents/skills/lead/SKILL.md) reads a fresh [planner's ticket comment](../../.agents/skills/plan/SKILL.md), answers known questions and takes new design calls to the owner. One agent writes laws and implementation in separate commits. The reviewer writes neither. The [builder and reviewer decision](https://github.com/kamp-us/tea-fabrika/issues/3515#issuecomment-7730424536) left planning open. The [planner decision](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895594938) gives each role its own fresh start.

[The nested builder trial](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644) composes a ticket reader, researcher, writer, verifier and publisher. Landing and a single-try script both call it through the same public contract. The checker follows declarations through nested scripts. A real push needs independent evidence before CI. The example's internal names remain experimental. [Running requirements and inspections](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675) put generic `help` and `deps` in Kalfa's standard library.

## Earlier designs and the worktree

[October's pack proposal](https://github.com/kamp-us/tea-fabrika/blob/5b716c80602520d23c2bf87c5fde008e5f4201a7/docs/direction/packs-are-programs.md) named report, sort, plan, build, review and ship as the core, with packs that listen, fill a slot or provide a service. The [earlier program inventory](./fabrika-programs-and-pipes.md) covers the app in `frozen/` and the old `next/` examples. The [older map](../../frozen/programs/map/README.md) tests every displayed connection against real program declarations. Its pipeline and tracker names refer to those implementations.

Run this check from the repository root.

```sh
git ls-tree -r --name-only 6c7bebcf7c58691cf30e192707fbe4d167d2babf | rg '(^|/)pack\.toml$'
```

Only the [schedules fixture](https://github.com/kamp-us/tea-fabrika/blob/6c7bebcf7c58691cf30e192707fbe4d167d2babf/fabrika/apps/fabrika/fixtures/packs/schedules/pack.toml), listing `beat.ts`, appeared. At that revision, the new factory pack has no manifest or program code. Its public list and complete input types remain open. The cited trials establish composition with sample programs, and the actual first-run rehearsal still needs to prove paid turns, permission checks, recovery and delivery.
