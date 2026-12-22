---
summary: Why Fabrika grew from a typed pipeline into a shared desk, why kalfa and fabrikalfa exist, and what to read before resuming the product design
---

# The Fabrika family and how to resume its design

The pipeline gave Fabrika typed programs and a record of their work. The desktop made that work visible and interactive
without making it a different system. Kalfa makes the reusable parts independent; fabrikalfa puts them to work on this
repository before the new Fabrika relies on them. This is an orientation for
[#3074](https://github.com/kamp-us/tea-fabrika/issues/3074), not a release inventory, a new decision or an
implementation plan.

```text
Sketch of the direction, not a shipped flow or an API:
  a person or agent submits a line to a shell program
  step(state, submitted line) checks typed ports and the sender's authority
    refuse -> a reason, no start
    accept -> start the programs; show the work and keep its trace
  Example in today's tsh: seq --to 3 | double fits; seq --to 3 | upper refuses before a start.
```

## How we got here

1. **The pipeline came first.** A ticket-to-merge pipeline gave the programs a real job: code holds the sequence, stops
   and asks; agents do bounded work inside it. Typed flags, inputs and outputs let `tsh` check a composition before
   starting it. The host and ledger keep the work outside any one window or agent turn. These are the pieces described
   in the [root README](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/README.md#what-fabrika-is) and
   [today's shell](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/packages/fabrika/src/shell/README.md).
2. **The desk made the same work visible.** [Today's desktop](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/apps/fabrika/README.md) is a client of a separate
   host. A program with a view can run in a tile, and the [trace program](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/programs/trace/README.md) opens a job's
   steps and commands in another view. The [desk code](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/apps/fabrika/src/desk/desk.ts) folds a tile to a strip in
   place instead of sending it to a different screen. The point is to keep nearby work findable without giving it all
   the same amount of space.
3. **Keeping custom tooling alive became work in its own right.**
   [ADR 2602](../decisions/2602-skills-say-what-good-looks-like.md) records repeat repairs to homegrown gates and
   wrappers, including a landing check that forced a full rerun after a docs-only change. Use standard GitHub, CI and
   lint features where they hold the line; skills describe good work rather than reenacting tool checks.
   [#2605](https://github.com/kamp-us/tea-fabrika/issues/2605) maps that cleanup. The standard-tools ruling came after
   ADR 1712. It records a tooling correction, not the cause of the whole architecture: the
   [side-by-side rewrite](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/.kalfa/decisions/3519-one-top-folder-per-domain-frozen-in-its-own-workspace-kalfa-a-thin-host.md) kept the daily tracker available, and the
   [library/client split](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/.kalfa/decisions/0045-fabrika-rebuilds-on-libfabrika.md) addressed repeated CLI calls and brittle
   exit-code handling.
4. **Kalfa is the reusable layer, not a renamed factory.**
   [ADR 1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md) chooses small Effect libraries, one domain
   each, each usable alone. Apps compose packages and adapters at the top and own their settings and policy. Read
   [#1706](https://github.com/kamp-us/tea-fabrika/issues/1706) for the package map and
   [#1859](https://github.com/kamp-us/tea-fabrika/issues/1859) for decisions found while cutting the builds. A settled
   map is not proof that its packages or jobs have shipped.
5. **fabrikalfa is the proving app; new Fabrika benefits from what holds up.** The build order in
   [#2605](https://github.com/kamp-us/tea-fabrika/issues/2605) is libraries, then fabrikalfa using them for this repo's
   real work, then `next/` using what it needs.
   [ADR 2626](../decisions/2626-fabrikalfa-exists-so-we-can-leave-github.md) explains why: the repo should own its work
   data and be able to replace GitHub. Standard GitHub features bridge the gap until a job moves behind kalfa's
   interfaces. [ADR 2638](../decisions/2638-land-is-fabrikalfas-last-job.md) puts landing last and keeps GitHub's
   merge queue in use until then. The [Worker deploy record](../runbooks/deploy-fabrikalfa.md) shows a
   real deployed app, not completion of
   [the first bot job or board feed](https://github.com/kamp-us/tea-fabrika/issues/2659). Real repo work is how the app
   is meant to prove the libraries' boundaries, not a claim that the whole migration has been proved.

**Keep the versions straight.** This paragraph describes the former setup. See the [retirement notes](../../README.md#retired-app-and-pipeline)
for both source trees and the routes into current work.

Today's `packages/`, `programs/` and `apps/` keep running, with `tsh`.
[New Fabrika](https://github.com/kamp-us/tea-fabrika/blob/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/AGENTS.md) grows in `next/`, with `fabsh` and a client on `libfabrika`; read today's code and
tests as evidence, not code to copy across. [`fabrikalfa/`](../../fabrikalfa/GLOSSARY.md) is neither generation. A
search can find all three and several parked versions of the same idea.

## What a person opens

Keep the layers separate: the desktop desk composes program views into tiles; the earlier
[GitHub-reading board](https://github.com/kamp-us/tea-fabrika/issues/2607) was a Claude artifact prototype for learning
which work state mattered; fabrikalfa's first hosted UI is a view of the repo's work and bot activity, not another
desktop shell or the bot's write API. The web client should be a standalone hosted website, not a Claude artifact.
**Design direction for this brief:** make it self-deployable first. Hosting a project on the web does not imply a shared
SaaS signup, a cross-project account or a project switcher.

- **Settled, 2026-11-30:**
  [the board's records route](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7267606112) is a Worker
  read route with its own read-only bearer token. Reading must not let the board ask the bot to act. That is a service
  boundary, not a decision to give the browser that token or a choice of human login.
- **Settled, 2026-12-01:**
  [the first hosted UI is read-only](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7303313928), with
  [one project per deployment and multiple people in scope](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7303675258).
  It is not owner-only. Actions are deferred, and browser login must not grant permission to change code. Multi-project
  navigation and cross-project sign-in are out of this slice, not ruled out forever.
- **Open:** hosted UI implementation and human sign-in. [Identity](../../kalfa/identity/GLOSSARY.md) names who acts in a
  project; [Permissions](../../kalfa/permissions/GLOSSARY.md) describes what someone may do, including relations such as
  membership. App sign-in is how a person arrives at this particular interface. Neither sign-in nor the board's
  credential replaces project membership or grants a write.

**Design order for this brief:** use product principles and research to agree on the daily job and its constraints, then
work out the information architecture (what people see, where they find it, what each view owns), then design
production-polished screens. A quiet interface and upright type are design direction here: keep attention on the work,
with clear status and exceptions, not decoration. Fabrika, fabrikalfa and kalfa are related family names; their
relationship is not a claim about markets, locales or how many brands there should be. The previous visual A/B/C round
is retired, with no winner or hybrid to carry forward. These directions are not evidence of a historical visual approval
or a selected design system.

The [2026-12-01 quality ruling](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7303880557) is separate:
judge proposals at the level of clarity, interaction, finish and completeness that Linear's team would stand behind, not
by whether they look like Linear. The
[product rules](../guidelines/practice/changing-the-product.md) make the same distinction, with
Fabrika's own programs, tiles and desk as the pieces. A prototype can answer a question; a screen that ships should have
no dead control or placeholder. The owner still chooses the design.

## Fabsh is an example, not the product

**The shared-shell direction:** humans and agents are peers in the work, not holders of identical authority. A possible
v0 is `fabsh` itself as a program, rather than starting with a whole new desktop.
ADR 0036 (since replaced by [ADR 3653](https://github.com/kamp-us/tea-fabrika/issues/3641#issuecomment-7797751616)) already settles the regular-program shape: a submitted line
is saved input, not every key or a real terminal's bytes. Take pipes and job control from the
[Unix shell](https://pubs.opengroup.org/onlinepubs/9799919799/utilities/V3_chap02.html), process coordination and
supervision from [Erlang/OTP](https://www.erlang.org/doc/system/design_principles.html), and typed ports from Fabrika. A
GUI program can be part of a typed pipe, not a screen pasted on after the pipeline.
[Today's trace examples](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/programs/trace/README.md) show that idea in use; the matching `next/` work has its own
evidence below.

The fold is behavior, not a visual reference to copy.
[The Ableton Live 12 Racks manual](https://www.ableton.com/en/live-manual/12/instrument-drum-and-effect-racks/#chain-list)
shows a chain list that stays available as you reveal or switch the adjacent device details.
[An earlier guidelines update](https://github.com/kamp-us/tea-fabrika/pull/330) credits Live for folding rather
than tabs. In the desk the equivalent is a strip that keeps the tile's place and opens there, while the process remains
part of the work.

**Ways into shared work, not different authority models.** The
[parked shell plan](https://github.com/kamp-us/tea-fabrika/blob/c6d378400bc71fc616b0581128e130b575d41d1b/docs/plan/quests/fabsh-v1-PLAN.md)
distinguishes `summon` (bring in an agent), `@name` (address someone) and shell `join` (enter a shared conversation).
Shell `join` is not the same operation as joining a project.
[The shared project admission decision](../decisions/1786-humans-and-agents-join-the-same-way.md) and
[summon composition](../decisions/1815-agents-is-a-harness-session-and-a-summoned-agent-is-glue.md) explain how a person
and an agent can be named peers without inheriting each other's powers. In the direction for this brief, a context fork
starts a separate thread with selected context; a connector brings an outside client or surface into the same work.
Neither a fork nor a connector is a new grant. Shell, GUI, chat and API are modalities; who sent an input and what it
may do still get checked independently. The forms of forks and connectors are not settled here.

**Inspectability, not just execution.**
[ADR 1807](../decisions/1807-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) calls for
a trace of every kalfa step, with spans on their own ledger log and secret values kept out. Extend that goal to tool
use: a new person or agent should be able to see what ran, why it was allowed or refused, and where it stopped. Today's
[MCP tools](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/packages/fabrika/src/mcp/tools.ts) and [trace view](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/programs/trace/README.md) are precedents,
not evidence of particular diagnoses from outside the app. Diagnosing from outside through MCP is a goal. When designing
MCP, treat **Code Mode** as first-class: design for a short program composing calls through the same typed,
permission-checked, traced boundary, not only for one call per turn.
[Cloudflare's Code Mode](https://blog.cloudflare.com/code-mode/) is prior art;
[experiment 275's write-up PR](https://github.com/kamp-us/tea-fabrika/pull/1116) records a five-note trial, not the
larger trials or a shipped interface. An ephemeral program on the network, and a primary agent tool that might serve
this work better than Bash, are ambitions. Neither follows just from choosing MCP or keeping a trace.

### What actually ran

| Public record                                                                           | What it shows and where it stops                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PR 381](https://github.com/kamp-us/tea-fabrika/pull/381), merged in today              | Real agent tile and MCP `line` tool running `tsh` lines as the agent, with person-only inputs excluded. The PR reports shell and host tests, including the attach regression, and a full suite pass. The PR body reports no local Electron run or screenshots. The [regular Electron e2e job](https://github.com/kamp-us/tea-fabrika/actions/runs/41967733164/job/127048528482) passed at the exact PR head; that does not show that the agent tile title or strip was checked.                                                                                                                    |
| [PR 504](https://github.com/kamp-us/tea-fabrika/pull/504), merged in today              | Real `summon`/`dismiss` and turn machine. The [summon harness](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/apps/fabrika/summon-e2e.ts) drove the real built app with fake ACP; screenshots across layouts are not a live model run. The PR reports both e2e suites ran and one timing failure in the full suite; it does not report a live Claude summon.                                                                                                                                                                                          |
| [PR 1232](https://github.com/kamp-us/tea-fabrika/pull/1232), closed unmerged in `next/` | The [tile plan](https://github.com/kamp-us/tea-fabrika/blob/67376aace65925d818be4f650c362b7b67a67b34/docs/plan/lanes/fabsh-PLAN.md) led to actual tile, draft/echo and checked start code on the branch. The PR reports 44 targeted tests and typecheck at `67376aac` in the fix round, no Electron run in that round and no attached shots. Displaying a started program in its own tile and pipes were outside that slice. The [closing comment](https://github.com/kamp-us/tea-fabrika/pull/1232#issuecomment-7004370989) says the replacement took nothing from this branch; the branch stays. |
| [PR 1584](https://github.com/kamp-us/tea-fabrika/pull/1584), closed unmerged in `next/` | S1 of the [replacement plan](https://github.com/kamp-us/tea-fabrika/blob/c6d378400bc71fc616b0581128e130b575d41d1b/docs/plan/quests/fabsh-v1-PLAN.md): actual pure reader, editor and six law suites; no terminal, tile or process start. Source review passed, and [CI at the final head](https://github.com/kamp-us/tea-fabrika/actions/runs/44211989409) passed typecheck and lint but test jobs were canceled, not a full green law and fault run. [Closure](https://github.com/kamp-us/tea-fabrika/pull/1584#issuecomment-7264555173) kept the branch.                                         |
| [PR 1458](https://github.com/kamp-us/tea-fabrika/pull/1458), closed unmerged in `next/` | Actual runtime code that checks declared shapes and carries typed values without the shell. The [pipe plan](https://github.com/kamp-us/tea-fabrika/blob/7d321dec8c56ec0e38fa08558f5149ad2d282817/docs/plan/quests/pipe-PLAN.md) kept shell built-ins and pipes between tiled programs as later slices. The PR reports green Node and real local workerd cases at `c2a965c`, but also red laws and typecheck errors in tests; no fault plants ran there. [Closure](https://github.com/kamp-us/tea-fabrika/pull/1458#issuecomment-7264556108) kept the branch.                                       |

These are separate records, not ingredients of one demo. The
[pinned handoff toy](https://github.com/kamp-us/tea-fabrika/blob/448b848c9074db8ac2758d5d779e0840611a2ceb/.kalfa/research/fabsh-handoff-toy/README.md)
asks one narrower question: after a process exits between an external write and recording completion, what can a fresh
process know? The toy interface and ordinary Bash used the same evidence. Both recovered with a matching recipient
receipt and withheld replay without one. One original record remained because no recovery path appended, not because
of deduplication or exactly-once execution. No live agents ran. A bounded next question is whether fresh agents, given
the same facts, permissions and receipt contract, find the safe next action more reliably through one interface in a
blind comparison.

## Easy to get wrong when picking this up

| Trap                                                                                                 | Where to look before acting                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Not on main means never tried.                                                                       | Check the closed maps [#1706](https://github.com/kamp-us/tea-fabrika/issues/1706), [#1859](https://github.com/kamp-us/tea-fabrika/issues/1859) and [#2605](https://github.com/kamp-us/tea-fabrika/issues/2605), then the [parked PR index](https://github.com/kamp-us/tea-fabrika/issues/2629), exact branch and closing comment. A parked branch is evidence, not a patch to merge verbatim.                                               |
| A prototype, approved plan, screenshot or source review means the feature shipped or the design won. | Check merge status and the tests that actually ran at that head. Use [#2607](https://github.com/kamp-us/tea-fabrika/issues/2607) to understand the board's question and [#2671](https://github.com/kamp-us/tea-fabrika/issues/2671) for the owner's hosted UI rulings, not a prototype as a specification.                                                                                                                                  |
| Standard tools first means stay on GitHub forever, or the read-only UI means no more actions.        | Read [2602](../decisions/2602-skills-say-what-good-looks-like.md), [2626](../decisions/2626-fabrikalfa-exists-so-we-can-leave-github.md), [2638](../decisions/2638-land-is-fabrikalfas-last-job.md) and the dated [#2671 comments](https://github.com/kamp-us/tea-fabrika/issues/2671#issuecomment-7303313928). The bridge and the destination are different; so are the first UI and the wider app.                                        |
| Ask the owner again because the issue body calls something open.                                     | Read dated amendments and comments, the decisions, glossaries and source first, as the [design reference](../guidelines/practice/designing.md) requires. [#2659's dated comment](https://github.com/kamp-us/tea-fabrika/issues/2659#issuecomment-7267715146) answers its three stale map questions. In #2671 the early route question is answered; the human-login question is not. Bring only a design choice those sources cannot settle. |

For how work is run, start at the [chief-of-staff skill](../../.agents/skills/chief-of-staff/SKILL.md),
[lead skill](../../.agents/skills/lead/SKILL.md) and [#3072](https://github.com/kamp-us/tea-fabrika/pull/3072). Use one
fresh native Pi ticket lead per ticket. That lead owns the steps, briefs a fresh independent reviewer and brings back
evidence on the exact head, not a promise of green status. Use native Pi agents for those steps, not the legacy Fabrika
plugin or external agent CLIs. [#3072's probe](https://github.com/kamp-us/tea-fabrika/pull/3072#issuecomment-7305203634)
verifies a nested native worker launch, not a full ticket run. For live state read the tracker, PR and CI rather than
this brief.

This evidence does not choose a hosted login, an information architecture or a visual design. It also does not show a
shipped shared `fabsh`, end-to-end recovery of arbitrary effects, or an advantage over Bash for live agents. Resume at
the smallest open product question and name the evidence that would answer it.
