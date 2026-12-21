# Build Fabrika from the same pieces its users get

**Give the ticket to [land.fab](../../../../.kalfa/packs/fabrika/land.fab) again.** The script should know whether
to ask for a plan, check an existing change or follow a delivery. The person should never have to name a step to resume.

This is the [adopted pack inventory](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7901169635) on the
[first-run map](https://github.com/kamp-us/tea-fabrika/issues/3464). [Run the local example](README.md)
or [look up a program](PROGRAMS.md). The numbered work below starts after the design review and the relevant OS work.

## Read the job in one screen

```fab
from ./work use prepare_change, build_change, finish_change
```

[Preparation](../../../../.kalfa/packs/fabrika/work/prepare_change.fab) makes one choice.
[Building](../../../../.kalfa/packs/fabrika/work/build_change.fab) has one path from an edit to a verified push.
[Finishing](../../../../.kalfa/packs/fabrika/work/finish_change.fab) can start from three places.
Here is the middle of the actual parent script.

```fab
@start: ready      -> @builder.write
@start: open       -> @checks.observe
@start: delivering -> @checks.follow
@start: stopped    -> stopped!
```

The rest of the parent is the policy. One retry after a stuck builder, three fixes for CI per round of review,
two automatic review fixes, one fix after a failed merge. On a third review request, ask for fresh notes.
A person's answer buys no new allowance. A confirmed cancellation stops. An unknown outcome waits.

**Why split here?** A change of retry policy touches one file. A project can use the builder without taking
Fabrika's retry policy. A reviewer can still follow the route from a fix to a push. The cost is more saved
deliveries and a longer path in a trace. Confidence 95% for the split after [22 comparisons](compare.mjs).
Each split has a consumer or a choice to hide. Keep the other arrows together.

The policy uses ordinary imports, arguments, inputs, field selection, roles, forwarding, events, questions, caps and endings.
A step literal would be useful if the caller supplied a step to start later. Here the provider is already running.
Use [the existing binding](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7900057243).
Leave pack settings, an export statement, a main file and a second language for workflows out.

## The case that decides the design

Follow ticket 7 through a lost reply, a new job and a second change. Amounts are illustrative.

| What happened                                                                 | What the next call must prove                                                                                               | New agent spend |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------- |
| A keyboard-accessible Help link is needed. The ticket exists and has no plan. | Read the local brief, reserve its opening, keep any assignee and establish there is no existing change.                     | $0              |
| The planner asks where Help goes. A person answers.                           | The question, ticket, plan selection and authorization still match. Save the answer once. Only a complete plan can proceed. | $0.40           |
| The writer publishes c1. Its reply disappears.                                | Recover that write, edit, verification and independent turn result. Another job's push by the same bot proves nothing.      | $1.20 once      |
| The first job ends with CI passing on c1. Someone starts land again.          | Recover the open change and latest required checks. Review c1 independently. A new job gets fresh sessions.                 | $0.30           |
| Review asks for a fix.                                                        | Use the notes against c1. Check the new c2, review c2 and verify the approvals before entering the queue.                   | $1.20 + $0.30   |
| c2 merges as m1. The client disconnects.                                      | Verify the actual merge and return m1. No duplicate queue entry. A fresh landing finds m1 too.                              | $0              |

[The full story](lab.test.mjs) ends with one plan, two verified pushes, two CI builds, two reviews, one merge
and $3.40 in simulated turns. [The replay](demo.mjs) shows each decision. [Process restarts](restart.test.mjs)
check the writes behind a shorter uninterrupted job. For an identical send, recover the original request.
For a new run, grant a new reservation and limits only after the previous holder ends.
Compare the actual requirements, opening, accepted answers, instructions, pinned base and plan inputs.
A comment can leave the plan usable. A reopened criterion with identical words is new work.
Hold an ambiguous result. Offer the [changed-work choice](https://github.com/kamp-us/tea-fabrika/issues/3787#issuecomment-7895898410)
when the person must decide. A successful push cannot settle a missing turn result.

## Three small contracts to keep

### 1. The caller owns the choice to pay

`from /packs/fabrika use plan` starts the standalone job when called. Inside the pack,
`from ./work use plan` selects a different, smaller [plan script](../../../../.kalfa/packs/fabrika/work/plan.fab).
It exposes [check, prepare and answer](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7899868874).
Both the standalone caller and preparation can write the same line.

```fab
@planner: needs_plan -> @planner.prepare max 1 then -> stopped!
```

The caller can omit payment by routing `needs_plan` to its own ending. Direct `build` has only the free validator.
The two imports have different qualified names. Show both in `deps`. This keeps a short command at the prompt
and the spending decision in the caller. It costs one small script and two names with the same last word.
Confidence 90%. [The free check](work.test.mjs) observes both an empty and a ready plan.

Give planner, builder and reviewer distinct fresh conversations on first use. Keep each role's own session for ordinary
fixes in the run. A verified private continuation on the same open change needs an explicit choice.
Require a distinct reviewer identity even if the agent has a different display name.
Keep private drafts, credentials, worktrees and transcripts on the Mac.
At each [paid handoff](https://github.com/kamp-us/tea-fabrika/issues/3763#issuecomment-7865580672),
check the exact request, current reservation and version, sender chain, stop and pause state, grants,
work, role, payer, caps and budget together. Check the budget between turns. A running turn may overshoot.
Recover the original turn and charge before admitting another. A changed grant cannot authorize a refused send.

### 2. One file can declare a program and implement it

Use [ci.fab.ts](../../../../.kalfa/packs/fabrika/ci.fab.ts) as the model. It exports `declaration` from
`Program.make` with four maps of Effect schemas, then `implementation` from `Program.implement(declaration, setup)`.
The implementation gets its typed checks service from the project. Setup returns one handler per declared input.
The runner supplies the saved input identity. The caller supplies only a commit.

1. The first build imports the one reviewed pack, [as planned](https://github.com/kamp-us/tea-fabrika/issues/3685#issuecomment-7825064958).
   Resolve each room entry once. Fail duplicate names, missing handlers, a different declaration or an incompatible service.
   Type check before publishing. Validate incoming values and outgoing events at runtime.
2. Derive the description and required operations for that version at build time. Inspect those saved descriptions with
   `help`, `deps` and Tab. Do not load user handlers on an inspection request. Keep the selected program, version,
   actual recipient and input ID on accepted work. A later [loader](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7898420878)
   supplies the same checked entry and verifies downloaded bytes separately.
3. The host supplies the CI service through Effect. Scope input IDs across the project and issuing process.
   In the [real API check](native/ci-host.test.ts), a step reads [Program.Step](../../../program/src/Step.ts) and calls
   `ci.request(ask, Build.RequestId.make(id))`. Read or watch the returned build. A lost reply finds that build.
   Another input for the same commit starts another. `observe` asks only for existing facts. A missing result for a known request must wait.
4. Use [deferred tools](../../../../.kalfa/decisions/0052-outside-work-is-a-tool.md) for real waits. Save the outside request,
   observation and resolution. A wake checks the same operation. One terminal answer can advance the flow once.

This buys one source of names and types. It costs a checked description per version. Confidence 90% for the static pairing.
The [local model](native/program.ts) checks a same-import pair. [The host check](native/ci-host.test.ts)
uses today's Program API and in-memory CI. The two tests cover different parts of the handoff.
The trial imports a module to build its description and never starts setup for inspection.
A deployable build still has to publish descriptions separately and retain old versions.

### 3. The project supplies review freshness

Start a project-owned `/etc/config` as `@config`. Offer one project-safe, unpaid, typed read.
Use [the existing defaults rule](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606).

```fab
use @config
args --reviewMaxAge = @config.reviewMaxAge
```

The proposed project value in `.kalfa/kalfa.toml` is `review-max-age = "5 minutes"` under `[delivery]`.
This is how recently the project must have **looked** for review changes. A passing verdict does not expire every five minutes.
Save the first permitted value with its source when starting a job. An explicit argument skips the read.
The declared role must still be compatible. Reviewed activation changes future reads. Keep running jobs on their saved value.

[Tests with Configuration](native/config.test.ts) exposed three traps. A personal file can still affect loading
unless the environment is isolated. Equal values can have different sources and the same hash.
A late snapshot can overwrite a newer one. Pass only approved inputs, read the value and source together
and order activations with the project [Ledger](../../../ledger/src/Entry.ts).

[The start file](../../../../.kalfa/etc/start.fab) requests a 10-second minimum with a five-minute catch-up.
Check what the active listener can actually do. A live 60-second minimum rules out 30 seconds before payment.
When the minimum is 10 seconds, refresh only the 30-second watch early. A successful unchanged read renews that watch.
A wake, silence or a different watch cannot do so. This adds a project service and a timer per due watch.
Confidence 85% for the setting name and owner. The [live watch contract](https://github.com/kamp-us/tea-fabrika/issues/3764#issuecomment-7882160675)
still needs a real restart test.

## What changes from earlier examples

The [earlier landing example](../../../../.kalfa/guidelines/programs/fabsh.md#the-land-script) starts a public builder directly.
That works for [a direct build](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644).
In landing, an eager build could spend before the existing change was found. Keep the direct call.
Use the idle `build_change` inside landing. Its first write requires the checked brief and plan.
Its fix requires an accepted brief or verified existing work.

This proposal uses `commit` where the old example uses `head`. It adds the planner, the answer path and
`ci.observe` with `unchecked`. It gives `deliver` an observation path for existing queues and merges.
Update the guide, declarations, both callers, inspection and fixtures together.
Run existing jobs with their accepted versions. The comparison in this branch checks the split against an earlier
version of this proposal. It does not show compatibility with every older example.

## Build order and size

These estimates cover the pack and its integration checks once the required OS and domain services exist.
They exclude the kernel, shell implementation, real agent harness, Tracker and Delivery libraries, deployment and waiting for people.
Each row is a deliverable that can be checked independently. Split implementation tickets by the files they own.

| Order | Files to build or change                                         | Product lines expected | Agent hours | Show before continuing                                                                                  |
| ----- | ---------------------------------------------------------------- | ---------------------- | ----------- | ------------------------------------------------------------------------------------------------------- |
| 1     | 4 to 7 build and host files, `ci.fab.ts`, inspection tests       | 200 to 380             | 5 to 9      | Inspect and execute the same qualified CI entry. Recover a missing reply on the real runner.            |
| 2     | 12 to 18 ticket entries and provider files, sync and startup     | 450 to 850             | 10 to 18    | Read offline, replay one update, refuse a stale answer, reopen one criterion and keep the old evidence. |
| 3     | 8 to 12 pickup and planning files, including the project setting | 240 to 460             | 6 to 12     | Compete for one ticket. Reuse a supplied plan. Recover a planner reply with changed work.               |
| 4     | 7 to 11 edit, verification, branch writer and builder files      | 300 to 600             | 9 to 16     | Request two identical fixes. Prove two separate edits and pushes. Lose a reply. Reject the wrong job.   |
| 5     | 7 to 12 listener, review, delivery and landing files             | 320 to 620             | 10 to 18    | Run both project examples. Change the commit in the queue. Check it again. Return the actual merge.     |
| 6     | 4 to 7 integration fixtures and run records                      | 0 to 80                | 6 to 12     | Complete both acceptance runs below and reconcile every turn, grant and outside effect.                 |

Start with CI because it proves the author API, inspection and real request identity together without paying an agent.
The largest uncertainty is the host work. Confidence 65% in the effort ranges. Re-estimate after the first slice.

## What should break a bad implementation

| Check             | Deliberate break                                                                                 | Required result                                                                        |
| ----------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Types and install | Drop a handler, disagree on a field or provide another entry with the same name                  | Refuse before a process starts                                                         |
| Script check      | Change fix into a notes recorder while keeping startup successful, or send an unchecked worktree | Reject before launch. A native handler with the right declarations remains unverified. |
| Automatic retries | Move a refill to its own failure or cross two caps                                               | Reject the loop. A saved answer cannot refill a spent limit.                           |
| Planning          | Change only discussion, then reopen the exact words, then deliver an old answer                  | Reuse only the first. Hold the others without another payment.                         |
| Authority         | Change access after saving an answer, reassign a name or let the builder review its patch        | Retain the saved work. Refuse a fresh unauthorized action.                             |
| Recovery          | Lose each paid response, the writer response and the merged response in turn                     | Rejoin the original work. No duplicate request, charge or merge.                       |
| Observation       | Deliver a stale pass for the wrong commit, policy, patch set or opening                          | Hold or repeat the affected check. No automatic approval.                              |
| Completion        | Supply a merge while another criterion awaits evidence                                           | Return the merge. Leave the ticket open.                                               |

Follow [project save order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900854762).
Save each route, counter and intended send with the parent turn. Before a requested review can start, handle the results
already saved for the flow at that point. A waiting cancellation can still end it for $0. Unrelated or later results
cannot extend that wait. [The local test](flow.test.mjs) starts with both results in order. The real runner must also
handle reversed notifications, a quiet child and a restart between saving a request and sending it.

For the build, generate combinations of job, sender, program version, work identity, permission change and interruption point.
Change one field at a time after all earlier checks pass. Compare repeated and uninterrupted work, including the saved records.
Keep the exact [18 interruption points](restart.test.mjs) as fixed examples. The deterministic rehearsal cannot prove every interleaving.

## Two acceptance runs

1. **Mini.** Two people use separate laptops in one room. The mini hosts the project and isolated sessions.
   A person approves a connection proposed by a real agent. Close both laptops. Check that the approved connection
   carried the work through local substitutes. Reconnect and verify the history, identities, charge and actual result.
2. **Cloudflare.** File one real ticket. Follow the same scripts and a human-approved connection through a merged change request.
   Keep Git and agent sessions on the Mac. Verify the bot's exact write, queue operation, merged commit and ticket evidence.
   Estimate and authorize real costs before the first paid run. Record each actual charge.

## Findings and limits

The trial uses a synchronous queue, one sender, a fixed project, simulated turns and saved JSON.
It demonstrates routing and checks specific failures. It cannot prove authority across machines, actual private session isolation,
durable delivery, [project save order](https://github.com/kamp-us/tea-fabrika/issues/3788#issuecomment-7900854762) across computers
or [the old bot's last write](https://github.com/kamp-us/tea-fabrika/issues/3789).
Both real acceptance runs remain outstanding.

## Additional checks from independent review

- Race an explicit provider reply with a local answer to the same published question. Save the winning answer
  and accepted input together. After restart, replay the losing message against a second question. It must
  cause no work. The sync fixture only shows delivery to the checker.
- Change a workflow file. Obtain a green build and an agent's approval. Delivery must still wait for a qualified
  person on this patch set. The local delivery fixture models agent reviews only.

No unresolved design questions for the first-run inventory.
