# Step skills

The hand-run pipeline's steps, as [Agent Skills](https://agentskills.io). Codex reads them here.
Use them for work in the root workspace and the project pack. The [root map](../../AGENTS.md) points to both.
Each `.claude/skills/<name>` is a link to the same folder, so Claude Code loads them too. One copy,
both tools.

Keep tracker rules in the [issue tracker guide](../../.kalfa/issue-tracker.md). Link each skill to the section
it needs at the step that uses it. For a new session, start with [Handoffs](../../.kalfa/issue-tracker.md#handoffs).

| Skill                                         | For                                                                                                                                                                                                                                     |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [plan](./plan/SKILL.md)                       | write one pull request's plan and publish it on the ticket                                                                                                                                                                              |
| [laws-and-build](./laws-and-build/SKILL.md)   | one agent writes the plan's laws, commits them, then builds until they pass                                                                                                                                                             |
| [review](./review/SKILL.md)                   | the one read-only review of the whole diff                                                                                                                                                                                              |
| [lead](./lead/SKILL.md)                       | start each step's agent, read plans, land on green CI                                                                                                                                                                                   |
| [gh-stack](./gh-stack/SKILL.md)               | manage dependent pull requests with GitHub's CLI extension; copied from [github/gh-stack](https://github.com/github/gh-stack/tree/80b6d6e910cc1b7eaa26b961d7721ade21084fed/skills/gh-stack)                                             |
| [guidelines](./guidelines/SKILL.md)           | study one design area, show the choices and plan the build                                                                                                                                                                              |
| [adr](./adr/SKILL.md)                         | write one hard-to-reverse owner decision to `.kalfa/decisions/`                                                                                                                                                                         |
| [write-pattern](./write-pattern/SKILL.md)     | write or re-ground one `.kalfa/patterns/` doc on how the code is shaped now                                                                                                                                                             |
| [pr](./pr/SKILL.md)                           | write a pull request body: a summary, the evidence and the merge danger                                                                                                                                                                 |
| [chief-of-staff](./chief-of-staff/SKILL.md)   | find and coordinate current work, delegate, and leave each task ready to resume                                                                                                                                                         |
| [sev-commander](./sev-commander/SKILL.md)     | the top-level session that owns CI as a running system and runs every sev through lanes; a sev0 freezes CI with the `FREEZE` repository variable                                                                                        |
| [domain-modeling](./domain-modeling/SKILL.md) | sharpen a context's words and write its glossary as you design                                                                                                                                                                          |
| [codebase-design](./codebase-design/SKILL.md) | deep modules, seams and adapters, in Effect and kalfa terms                                                                                                                                                                             |
| [grilling](./grilling/SKILL.md)               | stress-test a design with one question at a time                                                                                                                                                                                        |
| [diataxis](./diataxis/SKILL.md)               | pick a doc's one type (tutorial, how-to, reference or explanation) and write it; copied from [joshuadavidthomas/agent-skills](https://github.com/joshuadavidthomas/agent-skills/tree/1e0a8ef0feaa3557fc76378cfe10eb03bcb14815/diataxis) |

## How a brief uses them

A brief is the step's template in [the lead skill](./lead/SKILL.md#steps), filled in: the
ticket's facts as fields, then only what is special about this quest.

The skill holds what every brief used to repeat, in its "Standing rules" section: what to read
first, the caps, signal tests, fix properly, the checks, how to commit and push, the run row, and
how to report. What every step shares is in
[`AGENTS.md`, "Finish your task"](../../AGENTS.md#finish-your-task): finish the whole task, the routine steps
that need no approval, and a report a reader with no context can follow.

An agent that meets something wrong outside its task writes one finding, with proof, and
keeps going: never a fix, a ticket or only a mention. The step hands it over in its report.

## Changing a skill

A run that teaches something updates its skill in the same pull request as its field note. Scripts
hold no machine paths: they find the repo from where they sit, and read the rest from the
environment.

Each source folder with `SKILL.md` has a `.claude/skills/<name>` link to that folder, never a copy.
