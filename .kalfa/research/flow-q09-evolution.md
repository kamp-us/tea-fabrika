---
summary: "q09: a publish touches no run; a run hard-pins its flow data and soft-pins each declaration by digest, re-checked when a step wakes on new code (hosts roll, so a pin is never enough); a broken mismatch holds the step for a bounded time and never kills the run; names on a line resolve through a uses table into a lock of full names and digests; discovery is static catalog files, and search by type is unproven."
---

# q09: how programs and flows change versions, and how names on a line resolve, pin and get found

## Question

How do programs and flows change versions, including runs already in flight, and how are names on a line resolved,
pinned and discovered across authors?

## Answer

Certainty: **moderate** overall. The parts differ, so each line carries its own.

1. **A publish touches no run.** New runs see the new version. Running ones keep what they started on. High: Restate
   and Step Functions docs say so, and the Temporal, Restate and DBOS source code all keep a run alive on a mismatch.
2. **Two pins.** A run hard-pins its flow data (a hash of the normal form, no declaration digests inside). Only a
   logged `migrate` (placeholder) may change it. Each step is soft-pinned to its declaration's digest. Moderate.
3. **Hosts roll, so the pin is a floor, not a promise.** On our only runner, a deploy reaches a waiting step at its next
   wake, on the same pid, with no fact written. Cloudflare applies new code within 300 seconds by default (24 hours at
   most). So the check fires when a step wakes on new code, not only at `started`. Moderate (code read, not run).
4. **On a mismatch, wait, do not kill.** The checker runs the evolution rules on (pinned, new), counting only what this
   flow reads and this run waits on. A fit is logged. A misfit holds that step for a bounded time, then gives a
   routable `error { kind: incompatible }` (placeholder). Grown `needs`, an unknown language version or an unfetchable
   digest never soften. Moderate on the shape, low on the hold length.
5. **Names.** A line holds short names. A `uses` table (project, then user, then built-in) maps each to a full name
   shaped like a location, plus a floor version. A lock holds exact version and sha256 over RFC 8785 bytes. Flow data
   holds full names and digests, never short names. A break gets a new full name (`/v2`). A published version never
   changes. A bad one is retracted and stays fetchable. Moderate (many D sources, two A specs, one C study).
6. **Discovery.** Each publisher serves a static catalog file at a well-known path. No central server. Search by data
   type is the route checker with one end open, but no source has measured it. Low.
7. **Skip for v1:** the "can a held part still be reached" search (flow-versioning P6). No engine checks a run's
   future; all check at the moment of use. Moderate.

## Evidence

Grades and stances as in the brief. "File" is the research file that read it.

| # | Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- | --- |
| 1 | A pinned run "runs entirely on the Worker Deployment Version where it started"; rolling deploys are incompatible with pinning | [Temporal Worker Versioning](https://github.com/temporalio/documentation/blob/main/docs/production-deployment/worker-deployments/worker-versioning/index.mdx) | D | flow-versioning.md | steal |
| 2 | The default on a replay mismatch is `BlockWorkflow`: the task fails, the run stays open; failing the run is opt-in and "can cause all open workflows to fail on a single bug or bad deployment" | [Temporal sdk-go worker.go](https://github.com/temporalio/sdk-go/blob/main/internal/worker.go) | B | flow-gap-rollhost.md | steal |
| 3 | New invocations go to the latest revision, old ones keep the previous deployment, which must live until they end | [Restate versioning](https://github.com/restatedev/documentation/blob/main/docs/operate/versioning.mdx) | D | flow-versioning.md | steal |
| 4 | A pinned deployment that is gone, and a journal mismatch, are transient errors and retried by default | [Restate invoker error.rs](https://github.com/restatedev/restate/blob/main/crates/invoker-impl/src/error.rs) | B | flow-gap-rollhost.md | steal |
| 5 | Running executions keep the old definition and role; a call with no version gets the newest (the drift trap) | [AWS Step Functions UpdateStateMachine](https://docs.aws.amazon.com/step-functions/latest/apireference/API_UpdateStateMachine.html) | D | flow-versioning.md | steal |
| 6 | Stored objects are never converted on their own; `storedVersions` lists every version ever stored; retire only after migration | [Kubernetes CRD versioning](https://github.com/kubernetes/website/blob/main/content/en/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definition-versioning.md) | D | flow-versioning.md | steal |
| 7 | OTP update defaults to `brutal_purge`, which kills processes still in old code | [Erlang/OTP appup reference](https://github.com/erlang/otp/blob/master/lib/sasl/doc/references/appup.md) | D | flow-versioning.md | avoid |
| 8 | Recovery and dequeue filter by application version; old-version work waits; the default version is a hash of source | [DBOS Transact Python _sys_db.py](https://github.com/dbos-inc/dbos-transact-py/blob/main/dbos/_sys_db.py) | B | flow-gap-rollhost.md | steal / avoid |
| 9 | Without versioning, runs can be "stuck indefinitely"; with it, an older worker returns newer work to the queue | [Azure durable orchestration versioning](https://github.com/MicrosoftDocs/azure-docs/blob/main/articles/durable-task/common/durable-orchestration-versioning.md) | D | flow-gap-rollhost.md | steal |
| 10 | An active Durable Object takes new code within `max_delay`, 300 s by default and 86400 s at most, best effort | [Cloudflare Durable Objects code updates](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/deployments/durable-objects-code-updates.mdx) | D | flow-gap-rollhost.md | open |
| 11 | Our runner boots each wake from the journal on current code with the same pid, and a wake writes no fact; a state that no longer fits ends the process | [runner.ts at 0a441d288](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/cloudflare/internal/runner.ts) | B | flow-gap-rollhost.md | open |
| 12 | A live migration is all or nothing; every active element needs a mapping; it cannot detect states the run could never reach | [Camunda 8 process instance migration](https://github.com/camunda/camunda-docs/blob/main/docs/components/concepts/process-instance-migration.md) | D | flow-migratememory.md | steal |
| 13 | `hotSwap` returns false and leaves the actor unchanged on named conditions | [XState hotSwap.ts](https://github.com/statelyai/xstate/blob/54002ab609ef27c15fa4cdd57303266bf51b5e10/packages/core/src/hotSwap.ts) | B | flow-migratememory.md | steal |
| 14 | Fit is a function of an ordered (writer, reader) pair; the canonical form drops `doc` and `aliases`, so equal forms detect change but do not settle fit | [Apache Avro specification](https://github.com/apache/avro/blob/main/doc/content/en/docs/%2B%2Bversion%2B%2B/Specification/_index.md) | A | flow-versioning.md | steal |
| 15 | A new enum value is wire-safe but breaks an exhaustive switch; a route block is that switch | [Protobuf proto3 guide](https://protobuf.dev/programming-guides/proto3/) | D | flow-versioning.md | steal |
| 16 | A machine diff with opposite rules for input and output, plus a "dangerous" class (a type added to a union) | [graphql-js findBreakingChanges.ts](https://github.com/graphql/graphql-js/blob/16.x.x/src/utilities/findBreakingChanges.ts) | B | flow-types.md | steal |
| 17 | A version is an immutable snapshot; same import path means backward compatible, so a break gets `/v2`; retracted versions stay available | [Go modules reference](https://go.dev/ref/mod) | D | flow-ecosystem.md | steal |
| 18 | A short name resolves through a table the author carries, and the result is recorded in a lock, never the short name | [Nix registry](https://nix.dev/manual/nix/stable/command-ref/new-cli/nix3-registry.html), [Arazzo](https://spec.openapis.org/arazzo/latest.html) | D | flow-ecosystem.md | steal |
| 19 | A tag is a mutable pointer; a client SHOULD verify a manifest against the digest it asked for | [OCI distribution spec](https://raw.githubusercontent.com/opencontainers/distribution-spec/main/spec.md) | A | flow-ecosystem.md | steal |
| 20 | Canonical JSON for hashing (not on the standards track); a well-known path for a catalog file | [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.txt), [RFC 9727](https://www.rfc-editor.org/rfc/rfc9727.txt) | A | flow-normalform.md | steal |
| 21 | Every document names its language version; an unknown requirement is fatal, an unknown hint only warns | [CWL 1.2 Workflow](https://www.commonwl.org/v1.2/Workflow.html) | A | flow-cwl.md | steal |
| 22 | 83.4% of 119,879 Maven upgrades comply with semver, yet only 7.9% of clients are hit by breaking changes: judge fit by what the consumer reads | [Breaking Bad? Semantic Versioning and Impact of Breaking Changes in Maven Central](https://arxiv.org/abs/2110.07889) | C | flow-ecosystem.md | steal |
| 23 | Our prototype: reordering routes, statements and comments kept the hash on 13 of 13 lines; moving the first statement (entry step) changed it | flow-normalform.md, "The experiment" (our run, $0) | B | flow-normalform.md | steal |
| 24 | A tool description changed after approval is the MCP rug pull; the offered fix is a hash over the description | [Invariant Labs, MCP tool poisoning](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks) | E | flow-ecosystem.md | avoid |
| 25 | Catalog search today is text only (names, descriptions, argument text); no source searches by the data a tool takes | [Claude tool search docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) | D | flow-ecosystem.md | open |

## What we verified

Each was fetched as raw text on 2026-12-08 and searched for the quoted words. All held. No file needed a correction.

| Claim | Held | Source |
| --- | --- | --- |
| A publish touches no run: new calls go to the latest revision, old calls keep the previous deployment, which "must be guaranteed" to live until they complete (row 3) | yes | [Restate versioning.mdx](https://github.com/restatedev/documentation/blob/main/docs/operate/versioning.mdx), lines 111 and 115 |
| Same import path must be backward compatible, so v2 needs a new path; "Retracted versions should remain available" so builds that use them do not break (row 17) | yes | [Go modules reference](https://go.dev/ref/mod), "import compatibility rule" and "retract directive" |
| Durable Objects defer code updates up to 300 s by default, 86400 s at most, and deferral is best effort, so a waiting step does meet new code (row 10) | yes | [Cloudflare code updates](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/deployments/durable-objects-code-updates.mdx), lines 13 and 21 |
| Extra: `BlockWorkflow` is the Temporal Go default, and the opt-in failure policy carries the "single bug or bad deployment" warning (row 2) | yes | [sdk-go worker.go](https://github.com/temporalio/sdk-go/blob/main/internal/worker.go), lines 532 to 541 |
| Extra: 83.4% comply, 7.9% of clients affected (row 22) | yes | [arXiv 2110.07889 abstract](https://arxiv.org/abs/2110.07889) |

## Conflicts

**Resolved here.**

- **What the run hash covers.** flow-agents.md P1 says the hash covers flow data plus declarations. flow-versioning.md
  P1 and flow-normalform.md P1 say no digests inside; they live in the lock. Resolved for versioning and normalform: a
  repin would change a combined hash and break the hard pin. flow-agents.md P1 still needs the fix.
- **Held send after a migrate.** flow-versioning.md trace row 9 sends it; flow-migratememory.md P2 says a migrate fires
  nothing. Resolved by migratememory P8: the held send was already owed, so it goes out under its old key. The
  versioning trace needs updating.
- **When the resume check fires.** flow-versioning.md P2 hangs it on `started`. flow-gap-rollhost.md read the runner: a
  deploy makes no restart and no `started`. Resolved for the gap file: check on the wake, and on `started` for hosts
  that do restart. Both feed one pin table.
- **Stamp an answer by start id or pid (C53).** Both fail on the runner: a roll keeps the pid and the start id while the
  code changes. Resolved toward the gap file: stamp by the code digest that produced the answer. Pid stays the
  identity of the life.
- **Meaning words in `format` or Effect's `identifier`.** Resolved for `format`: the composition test (a run, B) found
  brands do not survive export. flow-types.md still says `identifier`.
- **Catalog or registry.** Resolved for "catalog": Program's glossary already uses Registry for live processes.
  flow-shells.md and flow-security.md still say "program registry".

**Open.**

- **Hold default.** flow-versioning.md P10 leans zero (55%). flow-gap-rollhost.md leans bounded, not zero (60%): every
  engine read waits, and Azure names an unbounded wait a failure. For the owner, below.
- **Narrow `migrate` in v1.** The index says 55%, flow-migratememory.md says yes 60%. Both refuse raising a cap after it
  was hit, which may be the edit people want most.
- **A cap's count on a retarget (C84).** migratememory keys it on the send, so a retarget resets it; namedkeys keys it
  on the route, so it carries. Lean route, 60%.
- **Touches settled rulings (none overruled).** (a) The `started` fact, and a wake fact, need a declaration digest:
  a Program change, under the settled Program API rewrite. (b) The flow hash moves when the first statement moves
  (row 23, C68), against the settled "nothing goes by position". (c) The migrate replay check leans on "record is the
  truth" (C63), which touches the lean, not a ruling, that the flow's memory is States.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **A publish never touches a live run.** Only a step that wakes or starts on another digest triggers a check. High.
2. **Flow data is pinned by sha256 over RFC 8785 bytes of its normal form, with no digests inside.** Only a logged
   `migrated` fact changes it. Moderate. Conflict with the settled "nothing goes by position" while the entry step is
   positional: for the owner.
3. **Each step keeps a pin: step name, full name, shape digest.** The run's pin table is its `storedVersions`. Moderate.
4. **One function, `compat(pinned, new, use)`, returns `fits`, `fits-warn` or `hold` with a code and place.** Publish
   calls it with `use` = everything. Resume calls it with what the flow reads, the waits that are open and the mail
   already in the inbox. A new case in an answer is a break unless the field is declared `open`. Moderate.
5. **The check fires on the wake, when the code digest differs from the last one recorded, and on `started`.** Needs a
   Program change (settled rewrite): the runner records the code digest and appends a `booted { digest }` fact only
   on change. Moderate.
6. **Answers are stamped with the code digest that made them.** Moderate.
7. **A misfit holds the step, never kills the run.** The hold lives in the hub. It ends after `--hold` with
   `error { kind: incompatible }`, which the flow's routes take. Unrouted, the run ends `stalled` with the reason.
   Moderate on hold-not-kill, low on the default length.
8. **`needs` grown, an unknown language version or an unfetchable digest never soften.** Moderate.
9. **Only `migrate`, one message through the hub's inbox, changes live flow data.** All or nothing, pairs by name,
   refuse the rest with a list, fire nothing. Low to moderate (D and B sources; our cross-check has no source).
10. **Names: short on the line, full in the table, digest in the lock.** `uses review = github.com/x/review 1.4`;
    `fabsh lock` writes version, digest and URL; `fabsh update` alone moves a pin; flow data holds no short names;
    first check prints each resolution once. Moderate.
11. **A break is a new full name (`.../v2`).** `kalfa program publish` computes the bump and refuses one that
    understates the change. A published file never changes; `retract` keeps it fetchable. Moderate.
12. **A running program is never the source of its own contract.** Declarations are static files pinned by digest.
    Moderate.
13. **Discovery is a static catalog file per publisher at a well-known path, and `fabsh find` over the catalogs in
    scope.** No central server. Low.
14. **Do not build the reachability resume check (flow-versioning P6) in v1.** Revisit if a trial shows holds on cases
    no route could reach. Moderate.

## Decisions only the owner can make

1. **Should `@kalfa/program` record the code's declaration digest on `started`, and on a wake when it changes?**
   Recommend yes. Why: without it, a roll onto new code is invisible and every rule above has nothing to check. Cost:
   about 20 lines for `started`, a few more for the wake fact, inside the settled Program rewrite. How sure: 75%.
2. **Should a held step wait a bounded time by default, not zero?** Recommend yes, with the number set by a trial
   between the host's roll window (300 s on Cloudflare) and one day. Why: every engine read waits; zero ends many runs
   on one bad deploy at night. Cost: runs that wait look stuck unless `ls` says why. How sure: 60%.
3. **Ship the narrow `migrate` in v1?** Recommend yes, starting as `--check` (same code, no apply) if time is short.
   Why: without it, a held run has no cure but a kill, which burns caps and grants. Cost: about 670 lines and 20 to 28
   agent hours; and it refuses raising a spent cap, the edit people may want most. How sure: 55%.

## What would change this answer

- A run of the missing runner test (reset over the same storage with a narrowed state, a removed input tag, a removed
  program). If a narrowed state does not end the process, rules 5 to 7 change.
- A host that keeps old code alive (Temporal-style pin) as our default. Then the pin, not the check, is the floor.
- A trial of deploy times against wait times, which sets the hold length or shows zero is fine.
- A measured study of agents choosing tools by data type. It would move discovery from low.
- The owner naming the entry step, which removes the one positional part of the flow hash.

## Limits

- The runner reading (row 11) is code read, not run. No test swaps a program under a stored process.
- Most version evidence is docs (D). The B sources show what engines do on a mismatch, not what our typed routes need.
  No source has typed routes between independent authors, so the rule table, the code-digest stamp and the hold are
  this research's own merge.
- Same shape, new behavior is not covered. A digest and the rules pass a changed meaning. The behaviorpin gap was not
  read.
- Trust on first fetch and name squatting are not covered. A digest proves bytes match the lock, not that the first
  fetch was honest. The firstfetch gap was not read.
- A digest of the declaration cannot see a program's private state. A changed state schema can end a process with no
  digest change.
- Only Fabrika's Cloudflare runner was read as a host. Other hosts may restart with a new pid.
- flow-hardware.md was not read.
