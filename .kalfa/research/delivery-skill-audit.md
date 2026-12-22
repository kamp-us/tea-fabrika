---
summary: What evidence lets each hand-run delivery step advance, and which checks does the first pack actually perform?
---

# What each delivery step can prove

Keep one builder, an independent review and the merge queue. Fix the places where the next agent could act on the
wrong evidence. A passing example can hide a broken public call. A clean merge can change what the reviewed code
calls. A green repair branch can leave the original failure on main.

This is the hand-run process for either version at [da2b1accf](https://github.com/kamp-us/tea-fabrika/tree/da2b1accf).
[The confidence correction](https://github.com/kamp-us/tea-fabrika/issues/4094) covers the percentage rules.
[The wider audit](https://github.com/kamp-us/tea-fabrika/issues/4097) also needs to follow the work when evidence is
missing, has changed or belongs to another revision.

## Why keep this shape?

- [Experiment 296](https://github.com/kamp-us/tea-fabrika/pull/1324) cut one brief from 5,145 characters to 975 by
  moving standing instructions into skills. Nobody ran the new briefs in that comparison.
  [The owner chose](https://github.com/kamp-us/tea-fabrika/issues/2611#issuecomment-7263842762) about 60 lines per
  pipeline skill, fresh steps, one lane per pull request and lane ownership of red checks.
  [Decision 2602](../decisions/2602-skills-say-what-good-looks-like.md) explains why hard checks belong in tools.
  [The first cuts](https://github.com/kamp-us/tea-fabrika/pull/2653) and
  [script removals](https://github.com/kamp-us/tea-fabrika/pull/2654) measured lines removed.
- [The event study](./pipeline-event-storm-2026-11-29.md) counted 30 fix rounds across 16 kalfa pull requests
  (median two). Gaps across 15 pull requests totaled 27.3 PR-hours. Review, waiting, startup and fixes share that
  time. The study cannot isolate the cost of a handoff or tell us when to stop retrying.
  [Decision 0096](../decisions/0096-one-agent-writes-the-laws-and-the-build.md) removed the second worktree read and
  send-back between test writer and builder. It kept separate commits, laws first, and the same pair for rechecks.
- [The decision rehearsals](https://github.com/kamp-us/tea-fabrika/pull/4084) showed fresh agents could block an
  unsupported exception, accept an open choice and keep a merged fault open for verification. That small sample
  gives no success rate. [The first round](https://github.com/kamp-us/tea-fabrika/issues/4080#issuecomment-7933097947)
  used facts already gathered. [Review still found](https://github.com/kamp-us/tea-fabrika/pull/4084#issuecomment-7933134101)
  that a lead could ask the owner and start building before an answer.
  [The next blocker](https://github.com/kamp-us/tea-fabrika/pull/4084#issuecomment-7933191314) concerned who could
  change a ruling. [The recheck](https://github.com/kamp-us/tea-fabrika/pull/4084#issuecomment-7933215334) verified both fixes.

The [upstream writing guide](https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/productivity/writing-for-agents/SKILL.md)
matches [our copy](../../.agents/skills/writing-for-agents/SKILL.md) byte for byte. It puts common steps inline,
conditional material behind a pointer that names the trigger, and a checkable end on each step. Apply that to the
114-line [lead](../../.agents/skills/lead/SKILL.md). Keep the decision to advance beside the handoff. Link to the
tracker for posting, replacement and queue operations. A shorter file alone proves little.

[Upstream TDD](https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/engineering/tdd/SKILL.md)
asks the user to confirm test boundaries and alternates one test with one implementation. Here the plan identifies
public calls and 0096 sets commit order. Borrow the independent expected value and the real public boundary. Changing
the order needs separate evidence. [Upstream review](https://github.com/mattpocock/skills/blob/6634aff3416b6cd9cc6ac825ab68349096ff35eb/skills/engineering/code-review/SKILL.md)
starts two fresh agents to separate spec from standards, including untracked work. Here one independent reader judges
a published change. Separate missing behavior from standards findings in that review. An optional suggestion carries
no veto.

## Follow a ticket from a fresh checkout

I followed the [skill index](../../.agents/skills/README.md) and checked all six links in
[the second client](../../.claude/skills) with Git mode 120000 and shell `test -ef`. Each resolves to its source.
The [plan](../../.claude/agents/step-plan.md), [build](../../.claude/agents/step-build.md) and
[review](../../.claude/agents/step-review.md) definitions preload the matching skill. The builder definition also
requires laws first. A session can keep an older copy, as [the earlier load check](https://github.com/kamp-us/tea-fabrika/pull/4084#issuecomment-7933139444)
shows. Check the loaded revision before attributing a result to a rewrite.

### Chief to lead

[Chief](../../.agents/skills/chief-of-staff/SKILL.md) points to [Handoffs](../issue-tracker.md#handoffs).
The session fields it names for a pending worker and unpushed work depend on the client. Missing access leaves the
worker's state unknown. A quiet branch also fits a builder with local commits. Preserve the claim until the old
worker has stopped and its work is accounted for. [The service handoff](https://github.com/kamp-us/tea-fabrika/issues/3860#issuecomment-7926997460)
names the stopped builder's clean tree, last commit and remaining faults. The next worker can check all three.

### Plan to build

[Plan](../../.agents/skills/plan/SKILL.md#departures) gives the decisive test. Reopen the governing decision and run
the original caller. A departure needs a concrete failure, the smaller compatible ways it rules out, cost to callers
and a ruling from the right authority. Correct an unsupported change directly. Where the decision leaves a choice
open, pick a compatible implementation. Hold a real design question for its answer, including when the owner is
away. A confidence estimate cannot authorize work on a person's machine, spending or a visible product change.

[The upgrade plan](https://github.com/kamp-us/tea-fabrika/issues/3860#issuecomment-7925854937) had a real need to
check unread saved data. Reserving `states` in `Program.implement` broke a separate setup variable carrying two
unrelated labels. [The same caller](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-7932677003)
compiled and bound on the base, failed with TS2345 and failed binding on the draft. Empty inputs passed on both.
No affected in-tree caller was found. A search for uses would have missed the break.

The addition could also accept the wrong service. With 7 saved, list an integer `count` but capture a different
`count` accepting only negatives. [Selection succeeded](https://github.com/kamp-us/tea-fabrika/issues/3860#issuecomment-7933294541).
[Trying real output reads](https://github.com/kamp-us/tea-fabrika/issues/3860#issuecomment-7933604839) caught that
case. Moving the incompatible read to input alone still let selection through and failed on the first message.
Keep both checks, compatibility for callers and actual behavior after selection. These are draft counterexamples.

### Laws to build to review

[The builder](../../.agents/skills/laws-and-build/SKILL.md) owes two observations. First the new law fails on the
missing behavior. Later, in scratch, a deliberate fault in working code makes it fail again. A new guard may not
exist when the first commit is due. Record the first failure then, and attach the later plant result to the law and
guard in the build evidence where [review](../../.agents/skills/review/SKILL.md) can find it. Keep each class
reachable past earlier guards. With one law, independently plant that law and its applicable checks. A quota of
three distinct laws cannot be met. [PR mutation](../../.github/workflows/mutation.yaml) runs a separate tool on
changed packages. Surviving mutations warn and cannot certify a particular guard.

A slow generated sequence that breaks only after reopening loses its value if capped before reopen. Measure setup
and repeated work, preserve the class, run count and assertion, then rerun at full depth and repeat the plant.
A continuing timeout is an unresolved check. The [depth helper](../../kalfa/quality/src/vitest/Depth.ts) defaults
to fast. [PR and queue jobs](../../.github/workflows/check.yaml) run affected checks. Both
[lint scripts](../../package.json) omit `lint:dead`. [The full workflow](../../.github/workflows/scheduled.yaml)
sets both depth variables and runs integration, visual and dead-export checks. Follow
[local checks](../../AGENTS.md#checks) and name the package, configuration, revision and checks still outstanding.
A green queue cannot fill in missing host evidence.

### Review to queue

[Plan history](../issue-tracker.md#plans-and-reviews) matters even with an unchanged commit. An edited active
part stops review. Check its replacement in the same position, then apply later amendments. With a clean merge
from main, imagine an imported default changes from allow to deny in a file outside the patch. The patch text
survives and the behavior changes. Compare the integrated result and callers with what passed review. Put changed
assumptions or uncertain impact back to the independent reviewer before enabling the queue.

The [lead's retry rule](../../.agents/skills/lead/SKILL.md#when-a-review-sends-back) can end on three different
faults. A repaired type error and two later data-loss findings still leave a blocker if one loses saved work.
Stop automatic retries, reassess the approach and require a complete, independently reviewed change even for a
smaller slice. Keep the owner's decision on weakened laws. [Decision 0095](../decisions/0095-landing-relies-on-ci-and-the-merge-queue.md)
records that CI never enforced the proposed review verdict. The lead checks the actual review, final head and CI,
then [verifies the queue result](../issue-tracker.md#pull-requests). An auto-merge request proves only submission.

### After merge

[The incident commander](../../.agents/skills/sev-commander/SKILL.md) owns CI health. A lane owns its failing PR.
Check the newest applicable full run, including jobs on cancellation. A superseded wait with no jobs differs from a
canceled running job. The next full run on main proves an incident repair. Only the owner declares a freeze.
[The workflow](../../.github/workflows/check.yaml) reads `FREEZE` and the incident label.
[Incident fixes](../issue-tracker.md#incidents) still queue. The commander's claim that all config lives outside
code conflicts with [3714](../decisions/3714-ci-numbers-live-in-the-workflow-that-uses-them.md). CI limits live
in the workflows and changing them needs a person's approval. There is no general settings validator to run.

[A merged fault](../issue-tracker.md#faults-after-merge) can surface separately. The
[Mac report](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-7932941967) showed a changed dependency
producing a build error instead of returning false. [Linux reproduced it](https://github.com/kamp-us/tea-fabrika/issues/4083#issuecomment-7932999339)
through a directory alias. [The repair branch passed](https://github.com/kamp-us/tea-fabrika/issues/4083#issuecomment-7933272996).
[The decisive Mac comparison](https://github.com/kamp-us/tea-fabrika/issues/4083#issuecomment-7933898117) ran the
unchanged case on the immediate parent (default path failed, physical path passed) and landed main (both passed,
13 of 13 installed checks each). [Closure](https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-7933933289)
followed that comparison.

## What the first pack consumes

[The first run](https://github.com/kamp-us/tea-fabrika/issues/3798) specifies delivery as a product. Read its
child tickets as requirements. At the audited revision the [outer plan](../packs/fabrika/plan.fab) routes a held
[pickup](../packs/fabrika/work/pickup.fab) to a check and allows preparation once. The
[inner plan](../packs/fabrika/work/plan.fab) references `plan_work`. A search of the pack finds only that file's
import and call. [CheckPlan](../packs/fabrika/work/check_plan.fab.ts) separately retries an unavailable provider,
stores its typed answer, emits ready on ready and blocks on absent, stale or wait. Its provider supplies the
judgment. Those pieces alone cannot demonstrate a working end-to-end plan.

- [Plan](https://github.com/kamp-us/tea-fabrika/issues/3837) binds ordered parts, corrections and inputs. Only
  proven absence or staleness permits preparation. Ambiguity or missing evidence cannot buy another turn.
- [Build](https://github.com/kamp-us/tea-fabrika/issues/3833) checks the accepted request, edit, commit and writer's
  receipt. A reusable builder reports pushed or stuck. Its caller decides whether another fix is allowed.
- [Review](https://github.com/kamp-us/tea-fabrika/issues/3842) binds actual authorship, plan, passing build and patch.
  A changed display name cannot make the author independent. The agent verdict and qualified human approval differ.
- [Finish](https://github.com/kamp-us/tea-fabrika/issues/3847) observes existing CI, stops on cancellation and
  rechecks replacements at most three times. [Land](https://github.com/kamp-us/tea-fabrika/issues/3848) allows one
  stuck retry, three CI fixes per review round, two automatic review fixes and one merge repair. The third request
  for changes asks for fresh notes. Restarts preserve the counts. Only the verified merge yields the landed commit.
  These limits belong to that project. Exhausting one grants no authority to merge.

## What can be shortened safely?

I searched tracked files outside Markdown for `merge-ready`, `send plan`, `send build`, `ask owner`, `Plant:`,
`Product lines expected`, `## Generators` and `Departures: none`. I found test comments and
[the older version's distinct verdict syntax](https://github.com/kamp-us/tea-fabrika/blob/996c7f9449aeda07c080b0a077be8238ee0c3867/frozen/packages/pipeline/src/verdict.test.ts), no current
automatic decision reading those literal formats. The [tracker](../issue-tracker.md#plans-and-reviews) still names
`answer: send plan` and the reviewer reads commit bodies. Retain those handoffs. Shorten repeated templates before
removing any information a reader uses.

High confidence in the source mismatches above. A pass over six local skills should take about 2–4 agent hours
plus independent replay. That is an estimate. This check cannot rule out an external reader or an indirect parser,
prove that a client refreshed its instructions, measure how often the wording fails or show the first run works.
