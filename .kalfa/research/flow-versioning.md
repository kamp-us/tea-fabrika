---
summary: When a flow run that lives for days should keep going, re-check, migrate or stop after a program it uses publishes a new declaration, read from Temporal, Restate, AWS Step Functions, Kubernetes CRD versions, Protobuf, Avro and Erlang/OTP release handling, with a rule table of what counts as breaking and a recommendation for decision 8 (hard hash pin versus a pin on flow data with declarations re-checked by evolution rules).
---

# Resuming long-lived flows when programs publish new versions

Read on 2026-12-08. Sources are raw docs and source files fetched as plain text (repository files, one AWS page set read
as HTML with the tags stripped). No summarizing fetch was used. Every spelling of ours below is a placeholder. Earlier
files are named by file name. Nothing here ran.

## Answer first

**Split decision 8, and contradiction C8 goes away. Both sides are right, about different objects.**

- **Hard pin the flow data.** A run pins the hash of its flow data, over the normal form, with no declaration digests
  inside it. Nothing but a logged `migrate` fact may change it. A publish, a restart or a runner release may not.
- **Soft pin each declaration.** A run keeps a pin table: step, full name, shape digest. A digest is only a change
  detector. When a step's process starts or restarts on a digest that is not in the table, the checker runs the
  evolution rules on the pair (pinned, new), counting only what this flow reads and what this run is waiting on. A fit
  is recorded as a new log fact and the run goes on. A misfit holds that step and gives it a routable
  `error { kind: incompatible }`. It never kills the run.

**A hash of the flow data plus evolution rules per declaration is close, but not enough.** Four gaps, each with a source:

1. A hash says "different", never "does it matter". Hard pinning every declaration stops a run on a typo in a
   description. Avro's own canonical form drops `doc` and `aliases` for that reason.
2. Evolution rules judge a declaration alone. A run also has open waits (a step owed an answer, a gate waiting for a
   member). A case withdrawn while a run waits on it is a stall the rules never see. Temporal and Restate both catch this
   class by replaying the real history, not by diffing a schema.
3. Rules cannot see authority. A step restarted with a bigger `needs` runs under a grant minted for the smaller one.
   AWS pins the role with the definition for this reason.
4. Rules cannot see behavior. Same shape, new meaning passes every rule. Nothing in these sources fixes that for
   independent authors. See "What this cannot tell us".

**What to do, in four lines (the rule table is below):**

- **Keep going** when the digest is the same, when only text changed, and always when a publish happens but no process
  starts. A publish touches no run.
- **Re-check** only at a boundary: a new step start, or a restart of an existing step, on a digest not in the pin table.
- **Migrate** only by the owner's explicit fact, through the hub's one inbox, when no fit but a changed flow would fit.
- **Stop** (a step's `error`, then the flow's own routes) when needs grew, the language version is unknown, a digest
  cannot be fetched for a new start, or the hold ran out. An unrouted `error` ends the run `stalled`, with the reason.

**Cost.** About 700 to 900 lines in 6 to 8 files, 18 to 26 agent hours, counting tests and a few recorded histories as
fixtures. That sits on top of the compatibility diff flow-types.md section (c) already sizes (about 400 lines), which
this reuses as the publish gate and as the resume check.

**How sure.** 75% on the split of pins (the sources agree on pinning code and on diffing contracts, none puts the two
together for data). 60% on "re-check from the run's current state" (my idea, no source does it). 55% on the default
hold of zero. 85% on "a publish touches no run".

## Ranked lessons

Ranked by how much each changes decision 8. Tags: steal, avoid, open.

### 1. steal: pin the logic hard and the contracts soft, and know which is which

Temporal's own advice is to prefer pinning over patching: "For most teams, Worker Versioning should be the default
recommendation for deploying Workflow code changes in production", and a pinned execution "runs entirely on the Worker
Deployment Version where it started" so you "need not worry about making breaking code changes to running, pinned
Workflows" ([Worker Versioning](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/worker-versioning/index.mdx)).
Its other choice, Auto-Upgrade, moves a run to the newest build and then "need[s] to be kept replay-safe manually"
([concepts](https://github.com/temporalio/documentation/blob/main/docs/encyclopedia/workers/worker-versioning.mdx)).
Temporal makes the choice per workflow type. Our flow data is data, so its replay safety is a hash and needs no manual
care: hard pin. The declarations of independent programs move on their own: soft pin. This is the split in decision 8.

### 2. steal: a publish touches no run, and the old thing stays reachable until the last run is done

Restate: "New invocations are always routed to the latest service revision, while old invocations will continue to use
the previous deployment", and "It must be guaranteed that the old deployment lives until all the existing invocations
complete" ([versioning](https://github.com/restatedev/documentation/blob/main/docs/operate/versioning.mdx)). Step
Functions: "Running executions will continue to use the previous definition and roleArn"
([UpdateStateMachine](https://docs.aws.amazon.com/step-functions/latest/apireference/API_UpdateStateMachine.html)).
Temporal's lifecycle ends with Draining then Drained, so you know when to retire a version. Kubernetes keeps
`storedVersions` and refuses to drop a version "until existing stored data has been migrated"
([CRD versioning](https://github.com/kubernetes/website/blob/main/content/en/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definition-versioning.md)).
So: the registry counts the runs that pin each digest, and a digest is retired only at zero. Agrees with flow-ecosystem.md
P3 (a retracted version stays fetchable).

### 3. steal: record the version choice in the log as data, not as branches in code

Temporal's patch call "records a marker in the Event History so that all future calls ... on this Workflow Execution
will always return the given version number"
([Go versioning](https://github.com/temporalio/documentation/blob/main/docs/develop/go/workflows/versioning.mdx)). The
price is the branches: "you will wind up with many code branches over time", cleaned up by list queries on
`TemporalChangeVersion` and a three-step patch, deprecate, remove routine
([TypeScript versioning](https://github.com/temporalio/documentation/blob/main/docs/develop/typescript/workflows/versioning.mdx)).
We keep the marker and lose the branches: a `repinned` or `migrated` fact at a log position, and old flow data kept by
hash while any run replays it. The fold picks the flow data by the marker. No code branch ever exists.

### 4. steal: a verdict is a function of an ordered pair, and it runs both ways

Avro resolves a writer schema against a reader schema, known before any data
([spec](https://github.com/apache/avro/blob/main/doc/content/en/docs/%2B%2Bversion%2B%2B/Specification/_index.md), Schema
Resolution). OTP writes upgrade instructions per source version, `{UpFromVsn, Instructions}` and `{DownToVsn, ...}`
([release handling](https://github.com/erlang/otp/blob/master/system/doc/design_principles/release_handling.md), Application
Upgrade File), and `code_change` takes `{down, Vsn}` for a downgrade
([appup cookbook](https://github.com/erlang/otp/blob/master/system/doc/design_principles/appup_cookbook.md), Changing Internal
State). So a rollback is not a special case: it is the same check on the reverse pair. Memoize the verdict per
(pinned digest, new digest, flow hash), so a second restart on the same digest costs nothing and asks nothing twice.

### 5. steal: the real break is a new case in a closed set

Protobuf calls adding an enum value wire-safe, then warns that it "may be a breaking change to application code ...
adding a value to a preexisting enum would be a compilation break for any code with an exhaustive switch"
([proto3 guide](https://protobuf.dev/programming-guides/proto3/), Updating A Message Type). A route block is our
exhaustive switch. The escape hatches are the same two the sources have: Avro's enum `default`, "used during resolution
when the reader encounters a symbol from the writer that isn't defined in the reader's schema", and Protobuf's open
enums, which store the unknown value instead of dropping it
([enum behavior](https://protobuf.dev/programming-guides/enum/)). Ours is flow-types.md (c) 3: a field the author
declares `open`, with an `else` route. Add: a new case marked progress needs no route, so it fits.

### 6. steal with care: hash the part that decides fit, and never treat the hash as the verdict

Avro's Parsing Canonical Form keeps only `type`, `name`, `fields`, `symbols`, `items`, `values` and `size`, and strips
"doc" and "aliases", so that equal forms mean no reader can tell the writers apart
(same spec, Parsing Canonical Form). Two things follow. Our shape digest must hold everything the checker reads (cases,
fields, formats, input keys, progress marks, needs), or equal digests lie. And that Avro list leaves out every
`default`, so equal forms can still resolve differently: a hash of a subset detects change cheaply and settles
nothing. Agrees with flow-ecosystem.md P8 (two digests, shape and text).

### 7. avoid: killing by default

OTP's `update` defaults both purges to `brutal_purge`, which kills processes still in the old code, and a third load
of a module "removes (purges) the old code and any processes lingering in it are terminated"
([appup reference](https://github.com/erlang/otp/blob/master/lib/sasl/doc/references/appup.md),
[code loading](https://github.com/erlang/otp/blob/master/system/doc/reference_manual/code_loading.md)). `soft_purge`
returns `{error,{old_processes,Mod}}` instead. Temporal, on a mismatch, "will fail the Workflow task" and leaves the
run alive. Restate names the mismatch `RT0016`. Kubernetes returns a `Failed` conversion with a message.
Our default is the soft one: refuse the new life, keep the run, name the cause.

### 8. steal: replace in one synchronized step through the one inbox

OTP's `update` suspends the processes, asks them to transform their state, removes the old code and resumes them
(release handling, `update`), and warns that "non-affected processes continue normal execution", so new processes may
run old code in the gap. Our hub is one writer with one inbox (settled, flow-choreography.md L1), so a `migrate`
message is already serialized against answers. That removes OTP's gap. OTP also says to change code "in as small steps
as possible, and always kept backwards compatible", which is the publish gate's default.

### 9. steal: upgrade at a boundary where nothing depends on the step

Temporal can move a pinned run to a new version at Continue-As-New, "without requiring patching", and tells the run
when a target version appears
([upgrade on continue-as-new](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/upgrade-on-continue-as-new.mdx)).
It also says rolling deploys "are incompatible with Worker Versioning" (Worker Versioning page). Our hosts will often
roll. So pinning is a bonus where the host keeps old builds, and the resume check is the floor where it does not. The
cheapest moment is a round boundary (no open wait on the step). The worst is mid-round, which the trace uses.

### 10. steal: stored things upgrade lazily and explicitly, and the list of versions in use is data

Kubernetes: "If the storage version changes, existing objects are never converted automatically", an update "is the
only way that objects can change from one version to another", and `storedVersions` lists every version ever stored
(CRD versioning, Writing, reading, and updating). Our run is the stored object. Its pin table is `storedVersions` for one
run. A step gets a new pin only when a start happens, never because a publish happened.

### 11. steal: detect drift on replay, with a position

Temporal's Go SDK checks that a replay produces the same commands, and its docs say to add Replay Testing because the
check "does not perform a thorough check" (Go versioning, Runtime checking). Restate's `RT0016` says either the code
changed "without registering a new version" or the handler is non-deterministic
([errors](https://github.com/restatedev/documentation/blob/main/docs/references/errors.md)). Our runner is the one piece
of code that must not drift. Keep a few recorded real histories as fixtures and replay them in CI. A runner change that
alters a recorded move is a language version bump (flow-cwl.md L8), never a quiet fix.

### 12. open: same shape, new behavior, and a bigger grant mid-run

Restate's in-place update rule lists four conditions: same service types, a superset of handlers, a superset of
services, the same protocol versions ([errors](https://github.com/restatedev/documentation/blob/main/docs/references/errors.md),
`META0016`). The page says nothing of behavior, and no source here pins behavior for code you do not own. Temporal pins
a build id, which an independent author's host will not give us. Step Functions pins the role with the definition. Our
mid-run `needs-grew` has no source for a re-grant. Both stay open.

## Rule table

"Flow reads" means the part comes from the program to the flow (answers). "Flow writes" means from the flow to the
program (args, inputs). Verdicts: **fits** (record the pin, go on), **fits, warn**, **hold** (the step's new life is not
admitted; `error { kind: incompatible }`), **refuse** (never softened). "Reachable" means the step function, started from
the run's current memory, can still use it (proposal P6).

| Part | Change | Verdict | Why, and source |
| --- | --- | --- | --- |
| Digest | Same shape digest | go on | nothing a flow reads changed |
| Text | Description, examples, doc only | go on; agents see the text diff | Avro strips `doc`; flow-ecosystem.md P8 |
| Answer case | New field added to a case | fits | Avro ignores a writer field the reader lacks; Protobuf adds are safe |
| Answer case | New case, field closed, marked answer | hold | exhaustive route block; Protobuf guide on exhaustive switch |
| Answer case | New case, field `open` | fits, warn by name; `else` takes it | Avro enum default; Protobuf open enum; flow-types.md (c) 3 |
| Answer case | New case marked progress | fits | no route needed (flow-delivery.md) |
| Answer case | Case removed, no route in this flow | fits | usage-aware (flow-ecosystem.md, semver section) |
| Answer case | Case removed, routed, still reachable | fits, warn `route-dead` | flow-types.md (c) 2 |
| Answer case | Case removed and a wait needs it (step or gate member) | hold | flow waits for ever; flow-gates.md `gate-waits-on-withdrawn` |
| Answer case | Answer becomes progress (or the reverse) | hold if routed or reachable | a route dies, or an answer lands unrouted |
| Answer field | Field a route's map reads removed or renamed | hold | Avro: reader field with no default and no writer field is an error |
| Answer field | Values widen (a closed set grows, a range grows) | hold | same as a new case |
| Answer field | Values narrow | fits | outputs only promise more (flow-types.md (c) 2) |
| Meaning word | Word changed, or dropped where a receiver states one | hold | a name must not change meaning; flow-meaningcarrier.md |
| Meaning word | Word added to an answer field | fits | promises more |
| Input | Input tag added | fits | inputs only widen (flow-types.md (c) 2) |
| Input | Tag or field the flow sends (reachable) removed or renamed | hold | Protobuf: a renumber is a delete plus an add |
| Input or arg | Required field added, no default | hold | Protobuf: never add required; Avro: no default is an error |
| Input or arg | Optional field with default added; more values accepted | fits | widening |
| Input or arg | Fewer values accepted, or a stricter meaning word | hold | narrowing |
| Input key | The declared key changes, shape the same | hold | repeats change meaning, rounds break (flow-delivery.md, effect-workflow.md) |
| Needs | New need, wider object, or `reads` goes none to outside | refuse (`needs-grew`) | authority only narrows (flow-security.md P1); AWS pins the role |
| Needs | A need dropped | fits | narrowing |
| Language | Declaration names a language version the runner lacks | refuse | flow-cwl.md L8 |
| Identity | Same full name, new version label only | go on | the label is for people (flow-ecosystem.md) |
| Identity | A different full name | not an evolution | only a `migrate` to a flow that names it |
| Fetch | Digest cannot be fetched for a new start | refuse (`declaration-unavailable`) | live lives keep running (Restate: old deployment stays) |
| Fetch | Same digest, different bytes | refuse | flow-ecosystem.md P2 step 3 |
| Flow data | Hash differs from the run's pin | refuse (`flow-changed`) | only a logged `migrate` moves it |
| Direction | New digest is older than the pin (rollback) | same rules on the reverse pair | OTP `{down, Vsn}` |

Two notes on the table. First, "usage-aware" does not weaken the closed-set rule: a new case is a break because the flow
reads the whole answer set, not because a route names it. Second, a verdict of hold is only about the step's new life.
The old life, if still up, keeps answering under its own pin (lesson 2).

## Trace: a CI program adds an answer case while a run waits in a fix round, then restarts

Flow (placeholder spelling; `|` carries the main answer `green`, which `ci.check` declares):

```
build --ticket 7 as b | ci.check as c { red max 2 -> b.fix } | merge.land as m
```

`ci` 1.0 declares `status` as a closed set: `running` (progress), `green { push }`, `red { push, failed }`. Its shape
digest is `c1`. The run has a `--hold 4h` arg (placeholder, no default). Flow data hash `h1`.

| # | When | What happens | What the run does |
| --- | --- | --- | --- |
| 0 | Day 1, 09:00 | Run starts. Check against `build` b1, `ci` c1, `merge` m1 passes. Grant minted. | Pin `flow: h1`. Pin table: b1, c1, m1. |
| 1 | 09:40 | `b` answers `pushed { p1 }`. `ci` starts as life `c#1`; its `started` fact carries `c1`. | Same as the pin: go on. |
| 2 | 10:05 | `c#1` answers `red { p1, failed: [lint] }`. Route fires, use 1 of 2. `b` gets `fix`. | Waits for `b` to push again (round p2). |
| 3 | 10:20 | `ci` author publishes 1.1 with a new case `flaky { push, retried }` in the closed field. | With the gate in force it is refused as breaking, and `ci/v2` is published instead. With the gate bypassed (a hand-written file from another host language) it is registered under the same name, digest `c2`. **Either way the run is untouched.** The pin table still says c1. |
| 4 | 10:30 | 1.1.1: only the description changes. Shape digest `c2`, text digest new. | Nothing. Text never selects a route. |
| 5 | 10:50 | `b` answers `pushed { p2 }`. The hub sends `check { p2 }` to name `c`. | Life `c#1` is still up on the old code and gets it. No boundary, no check. |
| 6 | 11:04 | `c#1` answers `red { p2 }`, stamped life 1, in the answers stream. | Not heard yet (see 7). |
| 7 | 11:05 | The host rolls `ci` to 1.1. `c#2` starts; `started { digest c2 }` is heard **before** row 6's answer, because the two arrive on different streams. Check on the pair (c1 to c2): `flaky` is a new closed case, no route. | Verdict hold. Fact `held { c, c2, unrouted-new-case flaky }`. Nothing is delivered to `c#2`. The run stays open for 4h. |
| 8 | 11:06 | The hub now hears row 6's answer. It is stamped life 1, so it is judged by c1, not c2. It fits. | Route fires, use 2 of 2. `b` gets `fix`. The late answer of an old life is not lost. |
| 9 | 11:30 | The owner edits the flow: `ci.check as c { red max 2 -> b.fix, flaky -> look --by @scout as s }` (placeholder), hash `h2`, and sends `migrate`. | Checks: h2 against c2 fits. Memory carries by route id (source case to target input): `red -> b.fix` stays 2 of 2, the new route starts at 0. Round p2 carries. Facts `migrated { h1 to h2 }` and `repinned { c: c1 to c2 }`. The hold ends. `check { p2 }` goes to `c#2` (keyed, so a resend is safe). |
| 10 | 11:40 | `c#2` answers `flaky { p2 }`, stamped life 2. | Judged by c2. Routes to the person. |
| 11 | 12:10 | The hub restarts. | Replays: flow `h1` before the `migrated` fact, `h2` after. Same pin table, same counts (red 2 of 2, flaky 1). No second hold, no second repin. |
| 12 | 12:30 | `c#2` restarts as `c#3` on c2. | Digest equals the pin: go on. |
| 13 | Day 2 | The `ci` author rolls back to 1.0 (digest c1). Life `c#4` starts. | Reverse pair (c2 to c1): `flaky` removed, routed, no wait on it. Fits, warn `route-dead`. Repin c2 to c1. |

What the trace shows. Row 7 is the hard case: a rolling deploy in the middle of a round, with an answer from the old life
still in flight. Row 8 is why answers carry the life that made them. Row 9 is why a migrate must carry memory by route
id, or the fix cap resets and the run burns two more rounds. Row 11 is the restart a toy example hides: the fold must
switch flow data at a log position. Row 12 and row 4 are the "nothing that matters changed" cases.

An awkward case I did not trace: a `flaky` route back to `c.check { p2 }` sends the same input key as before, so the
ledger answers `Resent` and CI never reruns (flow-ledgercursor.md row 6). The key must include the attempt, and that is
`ci`'s declaration to make, which is itself a key change (hold, in the table). Nothing in the flow side fixes it.

Break points of the design, honestly: if the host rolls `ci` while no host keeps the old build, row 5 never happens and
row 7 comes at once for every run; if no `--hold` is given, row 7 ends the run `stalled` before the owner can read it
(default zero, lean 55%); and if two lives of one name overlap for long (a slow roll), the hub judges each answer by its
own life, so both are heard, and the pin table can briefly hold two rows for one step.

## Per source area

**Temporal.** Two methods: patching (`GetVersion`, `patched`, `deprecatePatch`) and Worker Versioning with Build IDs.
Patching puts a marker in history and branches in code, with cleanup by querying the version attribute. Worker
Versioning gives Pinned and Auto-Upgrade per workflow type, a lifecycle Inactive, Active, Draining, Drained, ramping by
percentage, and `update-options` to move a pinned run, with Reset-with-Move when the code change was not replay-safe
([roll out and pin](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/worker-versioning/roll-out-and-pin.mdx)).
It warns that moving a pinned run to a different version needs a patch, and that pinned long runs "can block version
drainage". It tells you to prefer pinning, and to use patching as the fallback. What we copy: the marker, the default
to pin, the Draining count, the move as an explicit act. What we cannot copy: replay of code. Our flow is data.

**Restate.** Deployments are immutable and must stay reachable "throughout the entire lifecycle of an invocation"
([deploy](https://github.com/restatedev/documentation/blob/main/docs/deploy/deploy.mdx)). New calls go to the latest
revision and in-flight calls stay put. An in-place fix to a deployment is allowed if the new one is similar enough
(`META0016`). A replay mismatch is `RT0016`. The stateful part matters most for us: a Virtual Object's "new revisions
will continue to use the same state created by previous revisions. You must ensure state entries are evolved in a
backward compatible way", which is our run's memory under a new flow (row 9).

**AWS Step Functions.** A version is "a numbered, immutable snapshot"; numbers are never reused; an alias points to up to
two versions with a traffic weight
([versions](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-state-machine-version.html),
[aliases](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-state-machine-alias.html)). Running executions
keep the old definition and role. An execution started without a version gets "the most recent revision"
([continuous deployments](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-cd-aliasing-versioning.html)),
which is the drift trap: it is what a bare `ci.check` with no lock would be. Copy: immutable numbered snapshots, never
reuse a number (flow-types.md tombstones), the role pinned with the definition.

**Kubernetes CRD versions.** Many versions served, one stored, a conversion strategy per pair (`None` or a webhook),
and `storedVersions`. Lazy conversion on read, rewrite on write, a documented migration to retire a version. Copy: the
pin table as `storedVersions`, conversion as a function of a pair, a failed conversion as a typed failure with a message.
Not copy: a webhook server. Ours is a pure function in the checker, because an agent may hand over the data.

**Protobuf and Avro.** Protobuf: field numbers are identity, never reuse, reserve deleted ones, unknown fields are kept,
and adding an enum value is wire-safe but can break code ([best practices](https://protobuf.dev/best-practices/dos-donts/)).
Avro: reader and writer schemas, match by name, reader default fills a missing field, a missing default is an error, an
enum default catches an unknown symbol, and a canonical form that hashes a subset. flow-types.md section 3 already took
the registry directions (BACKWARD, FORWARD, transitive). What this file adds is only the code-level warning and the
canonical form limits.

**Erlang/OTP release handling.** Appup files per source version, `relup` built from them, `release_handler` runs them,
synchronized replacement by `sys:suspend`, `code_change`, `sys:resume`, two versions of a module live at once, a
third load purges, dependency order (`DepMods`), upgrade and downgrade as a pair, and a failed install reboots on the
old release. Copy: per-pair instructions, serialized replacement, small backward-compatible steps, downgrade as a
first-class pair. Avoid: kill as the default.

## Proposals for our language

Every spelling is a placeholder. Each says where it agrees or conflicts with an earlier file.

**P1. Two pins, not one hash.** A run pins `flow` (a hash of the flow data's normal form, with no digests inside) and a
`lock` (step, full name, shape digest) that seeds the run's pin table. The table is run state, appended by facts.
*Conflicts with* flow-agents.md P1, whose hash covers "the checked flow data plus the published declarations": a repin
would change that hash and defeat the hard pin. *Agrees with* flow-types.md (c) 1 and flow-ecosystem.md P2 (digest per
step in flow data), and with D59 (normal form). Cost: about 60 lines. Sure: 80%.

**P2. Boundaries are the only trigger.** The hub admits a life of a step only if its `started` digest is in the pin
table or passes the check. A publish, a registry change or a retag is never a trigger. *Agrees with* flow-ecosystem.md
P9 and D37 (`started` carries the digest). Cost: about 80 lines. Sure: 85%.

**P3. One compat function, two callers.** `compat(pinned, new, use)` returns `fits`, `fits-warn` or `hold`, with a
code and a place, where `use` is what the flow reads plus what the run waits on. The publish gate calls it with `use`
set to everything. The resume check calls it narrowed. *Agrees with* flow-types.md (c) 2 and flow-ecosystem.md (check
against every pinned version). *Refines* flow-types.md (c) 1, which says "that route stops": a held step answers
`error { kind: incompatible }` (the closed author list of failure kinds, flow-enduser.md P6) and the flow's routes decide.
No eighth reserved word. Cost: about 250 lines beyond the diff. Sure: 75%.

**P4. Answers are stamped by life, and judged by that life's digest.** The answers stream already carries a revision per
child (flow-ledgercursor.md). Add the start id, and keep a start id to digest map from `started` facts. *Agrees with*
flow-hitl.md (stamped facts). Cost: about 40 lines. Sure: 80%.

**P5. Three facts: `repinned`, `held`, `migrated`.** Each at a log position. The fold picks flow data by the last
`migrated`. Old flow data stays by hash while any run replays it. Migrate is one message through the hub's inbox, only on
a live run, with memory carried by route id (source case to target input) and `fork-diverges`-style diagnostics when
the new flow cannot hold the run's state (`migrate-loses-state`, placeholder). *Agrees with* flow-agents.md lesson 7
(replay is a fold) and D18. Cost: about 150 lines. Sure: 70%.

**P6. Resume check starts tier 2 from the run's current memory.** Tier 2 is a search over the runner's own step function
from an initial state (flow-patterns.md P5, flow-familycutoff.md). Start it from the run's present state, with the new
declaration, and ask only: can a held part still be reached? A removed case with no reachable route is not a hold. A
spent cap (2 of 2) makes its route unreachable. This is my idea. No source does it; Temporal's replay testing is the
nearest. Verdicts keep the three kinds of flow-algebra.md P6 and print the size bound. Cost: about 60 lines on top of
tier 2. Sure: 60%.

**P7. Needs never soften.** `needs-grew` and `reads-grew` are `refuse`. A new grant is a new run or an explicit
`regrant` by the caller, never a quiet repin. *Agrees with* flow-security.md P1 and flow-caprouting.md P4 (a grant is
minted once and only narrows). Open: whether a live run may be re-minted at all (lean no, 60%; start a new run).

**P8. Language version and golden histories.** Each declaration and flow data names a language version
(flow-cwl.md L8, D45). A runner release that changes a recorded move is a version bump. CI replays a few recorded
histories (start with the trace above) and fails on any changed move. Cost: about 100 lines plus fixtures. Sure: 80%.

**P9. The registry counts pins.** A per-digest count of live runs, a query `fabsh runs --pinned <digest>` (placeholder),
and retire only at zero, with the retract list from flow-ecosystem.md P3 keeping retracted digests fetchable. *Agrees
with* flow-ecosystem.md. Cost: about 80 lines. Sure: 70%.

**P10. A hold ceiling with no default.** `--hold <time>` on a run (placeholder), default zero, so a held step errors at
once and a run that wants to wait says so. *Agrees with* index lesson 5 (no default bound) and lesson 6 (every wait has
an end). Open and lean 55%: zero may be too harsh for a person who is asleep. A rolling deploy at 3 a.m. then ends many
runs `stalled`.

## Recommendation for decision 8

Replace "Pin each run to its flow data hash: yes, 75%" with:

> **8. Pin each run to its flow data hash (hard, normal form, no declaration digests inside). Pin each step to its
> declaration's shape digest (soft): a start or restart on another digest runs the evolution rules, counting what the
> flow reads and the run waits on. A fit is recorded, a misfit holds that step and gives it `error { kind:
> incompatible }`. `needs-grew`, an unknown language version and an unfetchable digest never soften. Only a logged
> `migrate` changes a run's flow data.** Yes, 75%.

Why: it resolves C8 without losing either side. The hard side keeps replay exact and keeps the owner in charge of the flow.
The soft side keeps a run alive through a doc fix, a rollback and a compatible release, which is most releases (a study
cited in flow-ecosystem.md found about 8% of clients hit by a breaking change). Price: a pin table and three facts in the
log, about 700 to 900 lines. It also moves the compatibility rules from a publish-time nicety to a run-time dependency, so
a bug in them can stop a run. That is why the verdict is a hold and not a kill.

## What this cannot tell us

- **No source has our shape.** The sources version code (Temporal, Restate, OTP), definitions (Step Functions), stored
  objects (Kubernetes) or data schemas (Protobuf, Avro). None versions a typed route between independent authors, so the
  rule table is my merge, not a copied table. Absence is not proof, I read these seven areas only.
- **Behavior under the same shape.** No source pins it for code you do not own. The text digest and a build id on
  `started` help an agent, not the checker.
- **The hold default.** Zero is safe and may be too harsh. Only a trial with real deploy times would show it.
- **Rolling hosts.** I did not read how the Cloudflare runner or the Fabrika host restarts a step. Row 7 assumes a
  rolling restart can happen mid-round.
- **Cost numbers** are a guess sized against flow-types.md and flow-ecosystem.md, not a build.
- **Re-check from the current state (P6)** is unmeasured. Its search size on a long run with open gates is unknown.
- **Open questions left:** can a `stalled` run be forked by `migrate` (lean no, one more concept); who may send `migrate`
  (the grant's owner, lean); is a keyed input's key part of the shape digest (I say yes, it is in the table).

### Sources read, and sources not read or read only in part

Read in full as raw text: Temporal Go and TypeScript versioning pages, Worker Versioning concepts, index, roll-out and
upgrade-on-continue-as-new pages (repository source files); Restate versioning, deploy and error pages (repository
source files); the Kubernetes CRD versioning page (repository source file, webhook request and response parts skimmed);
Avro specification (repository source file, Schema Resolution and canonical form read, the rest searched); OTP release
handling, appup cookbook, appup reference and code loading (repository source files; the appup reference read for
`update`, `load_module` and `restart_application`, the rest searched).

Read in part: Protobuf proto3 guide, best practices and enum pages (HTML with tags stripped, searched for the update,
unknown field and enum parts; ProtoJSON compatibility not read); AWS Step Functions version, alias, UpdateStateMachine
and continuous deployment pages (HTML with tags stripped; "Associating executions with a version or alias" and the
authorization pages not read).

Not read: Temporal's Java, Python, .NET, PHP and Ruby versioning pages, its determinism constraints page and its
recover-pinned-workflows runbook; Restate's journaling and SDK pages; OTP's `relup` and `release_handler` references and
the `gen_server` `code_change` page (the cookbook's use of it was read); the Kubernetes Storage Version Migration page
and webhook failure policy; Confluent registry text (taken from flow-types.md, not re-read here). No page was read
through a summarizing fetch.
