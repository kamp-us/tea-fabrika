---
summary: What the flow line's `&` cannot say (a count of answers such as 2 of 3, a fan-out over a list known only at run time, a race where the first answer wins, and stopping work the flow has moved past), what BPMN, the workflow patterns, Petri nets, Step Functions, Temporal, Airflow, Argo, GitHub, Gerrit, consensus quorums, Nextflow, Make, Ninja, promises, Effect, Go, Trio, Kotlin, Java and Erlang do, from primary sources, and the smallest addition for each.
---

# Gates for the flow line: count, fan-out, race and withdraw

Question: the flow line routes a step's named answer to another step's input. `&` on the right of `->` sends to all
(AND split), and `&` on the left waits for all (AND join), keeping arrivals per push. What can `&` not say, and what is
the smallest typed addition for each gap? The four gaps: "any 2 of 3 approve", "every code owner of the changed files
reviews", "the first answer wins", and "stop the reviews of a push the fix round replaced".

The bar is the one set on [issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494): type safe, excellent errors,
learnable by a person in 15 minutes and by an agent from one prompt. **Every spelling below is a placeholder.** The
shapes are the proposal; the words are not.

## The answer in short

All four gaps are one missing idea: **a round**. A split opens a round, keyed by a field of the answer that fired it
(the push). The flow counts answers per round, decides once per round, and drops answers that name an old round. With
rounds in place, each gap is small:

1. **Count.** One gate, `N of (r1, r2, r3).approved as q { met -> ..., unmet -> ... }`, covers the AND join (N is all),
   a quorum (N is 2) and first-wins (N is 1). It answers `met` when N steps approve, and `unmet` as soon as N can no
   longer be reached. BPMN's complex gateway has only the first answer, and its spec warns it may deadlock.
2. **Fan-out.** A family step, `review --by $owner as r[owner]`, gets one process per key. A route sends to it with a
   list from an answer, `r[found.owners].check`. A family is only ever read through a gate, `all of (r[*]).approved`,
   which also answers `empty` and `limit`. Instances are named by key (`r[alice]`), never by index.
3. **Race.** `1 of (...)` is first-approval-wins and needs nothing new. "First answer of any kind wins" is
   `first of (r1, r2) as w { approved -> ..., changes -> ... }`. Losers' later answers are late, logged and dropped.
4. **Withdraw.** Correctness needs no syntax: an answer that names a closed round is late. Saving the work is opt-in:
   a program may declare one input that withdraws work for a key, and `stop open` on a split or gate sends it. When the
   flow ends, it ends every step it started (`shutdown`, then `kill` after the shutdown time).

On the way we found **a bug in today's sketch**: `r1.changes -> b.fix, r2.changes -> b.fix` after an AND split is a
multi-merge, not a free XOR join. If both reviewers ask for changes on one push, the builder gets two fix messages for
one push, or loses one reviewer's notes ([below](#a-bug-in-todays-sketch)).

**How sure.** About 80% on rounds (a key on the split, late answers dropped): Raft, GitHub, Gerrit and GitHub Actions
all land there. About 75% on one counting gate with `met` and `unmet`. About 65% on the family and its gate-only rule.
About 60% on the race and withdraw spellings and on "opt-in, do not wait". The spellings themselves, about 30%.

**What it costs.** About 2,000 to 2,500 lines with tests, 45 to 60 agent hours, sized against the fabsh prototype
checker (about 330 lines) and the flow-types estimate ([flow-types](https://github.com/kamp-us/tea-fabrika/blob/research/flow-types/.kalfa/research/flow-types.md)).
Most of it is the round rule and the family. The withdraw input touches `@kalfa/program`'s declaration, which the planned
variant A ticket rewrites anyway.

---

## What we build on

This note does not repeat the [prior-art survey](https://github.com/kamp-us/tea-fabrika/blob/research/flow-line-prior-art/.kalfa/research/flow-line-prior-art.md)
(CSP choice, occam `ALT`, Erlang `receive ... after`, XState's invoke and spawn, the basics of Step Functions, BPMN's
parallel and exclusive gateways, Argo's `depends`) or the [flow-types note](https://github.com/kamp-us/tea-fabrika/blob/research/flow-types/.kalfa/research/flow-types.md)
(structural fit at the route, an explicit map where ends differ, reserved answers `down`, `timeout`, `limit`, `error`).
It builds on both, on [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md) (flow replaces the runtime pipe) and
on the words in [Program's glossary](../../kalfa/program/GLOSSARY.md): a **link**, an **exit signal** (`shutdown` asks,
`kill` ends at once), the **shutdown time** (five seconds by default), a **monitor** and its **down message**, a
**child**, a **send**. The glossary says to avoid the word "cancel" for an exit signal, so this note says "withdraw" for
the cooperative request and "end" for an exit signal.

The line grammar under test is the fabsh prototype's (`kalfa/program/prototype/fabsh/parse.ts`, on the prototype
branch linked from issue 3494):

```
build --ticket 7 as b { pushed -> r1.check & r2.check }
{ r1.approved & r2.approved -> c.check, r1.changes -> b.fix, r2.changes -> b.fix }
```

Method: every claim below comes from a spec, a paper, the maker's docs or source code. Most pages were read through a
fetch tool that summarizes, so short quotes may differ in small words; where we read the raw text (BPMN, Raft, Dynamo,
the Petri net tutorial, the Go spec, GitHub's docs source, Gerrit, ECMAScript, Effect, Argo, JEP 505, the workflow patterns), the quotes
are exact. One small run: `Promise.race` against `Effect.raceAll` on Node 26 with effect 4.2.1 (section 15).

---

## A bug in today's sketch

`r1.changes -> b.fix, r2.changes -> b.fix` reads as an XOR join, and the working notes call XOR joins free. The workflow
patterns say a **Simple Merge** (WCP-5, "XOR-join") holds only when "the place at which the merge occurs ... is safe and
can never contain more than one token" ([WCP-5](http://www.workflowpatterns.com/patterns/control/basic/wcp5.php)). After
`pushed -> r1.check & r2.check`, both reviewers are active at once, so the merge into `b.fix` is a **Multi-Merge**
(WCP-8): "each enablement of an incoming branch results in the thread of control being passed to the subsequent branch"
([WCP-8](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp8.php)).

So when both reviewers ask for changes on push p1, `b.fix` fires twice for p1. What happens next depends on a rule not
yet settled: with 3507's "edges into one input share one slot, and the newest from any writer wins", one reviewer's notes
are lost; with a plain send, which queues, the builder runs two fix rounds for one push. Neither is wanted. XOR join is
free only when its inputs cannot be live at once: after a split, a join needs memory. Proposals 1 and 3 give it that
memory: `unmet` carries every reviewer's notes in one message, and `first of` lets one through.

---

## The four proposals

### The shared rule: rounds

A gate needs to know which answers belong together. The brief already says "a verdict names its push". This makes it a
rule the checker can hold.

**Line (placeholder).** The split names its key with `by`:

```
build --ticket 7 as b { pushed by push -> r1.check & r2.check & r3.check }
```

**Meaning.**

- When `b.pushed` fires, it opens a round keyed by `pushed.push`. The steps it sends to have **open work** in that round.
- Every answer those steps give must carry `push`. An answer whose `push` names the current round is routed as usual.
- When the split fires with a new key, the old round **closes**. Any answer that names a closed round is **late**: the
  flow writes it to its journal and the trace, and routes nothing. This is Raft's rule, "Raft never commits log entries
  from previous terms by counting replicas" and "If a server receives a request with a stale term number, it rejects the
  request" ([Raft, 5.1 and 5.4.2](https://raft.github.io/raft.pdf)), and GitHub's stale approvals, Gerrit's per patch set
  votes and GitHub Actions' `cancel-in-progress` (sections 9, 10, 8).
- The order of rounds is the order the flow routed the split's answers, which the flow's journal holds. The key needs no
  order of its own, so a commit hash works.
- A split with no `by` whose answer can fire again (it sits on a cycle, like the fix round) is a compile error. A split
  that fires once needs no key.

**Flow data (sketch).**

```json
{ "rounds": { "push": { "opens": { "step": "b", "case": "pushed", "key": "push" }, "stopOpen": false } },
  "routes": [ { "from": { "step": "b", "case": "pushed" }, "round": "push",
                "to": [ { "step": "r1", "input": "check" }, { "step": "r2", "input": "check" } ] } ] }
```

Flow memory, kept in its States so a restart cannot route twice:

```json
{ "rounds": { "push": { "order": ["9a07c1", "4f1c2e"], "current": "4f1c2e",
                        "open": { "4f1c2e": { "r1": "sent", "r2": "answered" } } } } }
```

**Type rule.** Every answer case of every step the split sends to, if any route or gate reads it, has a field named like
the key, and its type fits the split answer's key field (the flow-types structural rule). The split's own answer has it
too.

**Errors (placeholders, in `@kalfa/diagnostics` shape).**

```
error flow/split-needs-a-round-key: b.pushed fires again in the fix round, so r1 and r2 can get a second check while the first still runs
  build --ticket 7 as b { pushed -> r1.check & r2.check }
                          ^^^^^^ this split is on a cycle: b.pushed -> r1.check -> r1.changes -> b.fix -> b.pushed
hint (safe to apply): name the round key, so answers about an old push are dropped:
  pushed by push -> r1.check & r2.check
```

- `flow/answer-has-no-round-key`: "r2.approved has no push, so the flow cannot tell which push it approves. Every answer
  read in a round named by push must carry push."
- `flow/round-key-does-not-fit`: "r2.approved.push is a number, but b.pushed.push is a git.sha."
- Late answers are not errors. They show in the trace as "late: r2 approved 9a07c1, round closed by 4f1c2e".

**Cost.** Checker about 150 lines (the cycle test and the key fit), runner about 150 (round memory and the late rule),
tests about 300. About 8 to 12 agent hours.

**How sure.** About 80%. Every system that lets a newer version replace an older one keys the work and drops the old key:
Raft terms, Gerrit patch sets, GitHub's diff state for stale approvals, GitHub Actions' concurrency group. The open part
is whether `by` belongs on the line or in the program's declaration (a program marks the field its answers are "about",
as 3507 asked that an answer "says what it is about").

### 1. Count: "any 2 of 3 reviewers approve"

**Line (placeholder).**

```
2 of (r1, r2, r3).approved as q { met -> c.check, unmet -> b.fix }
```

A gate is a node with its own name and its own answers, routed like a step's. `all of (r1, r2).approved` is today's AND
join. `1 of (...)` is first-approval-wins (proposal 3).

**Meaning.**

- Per round, the gate keeps each listed step's newest answer. A step counts once, however often it answers (Gerrit's
  `distinctvoters`; on GitHub, a reviewer who asked for changes clears it by approving; not Petri arc weights, which
  count anonymous tokens).
- It answers `met` the moment N steps' newest answer is `approved`.
- It answers `unmet` the moment N can no longer be reached: when the steps whose newest answer is another case, or a
  reserved one (`down`, `timeout`, `error`), outnumber m minus N. This is Step Functions' tolerated failure count turned
  around: 2 of 3 tolerates 1.
- It decides once per round. Answers after that are late.
- `met` carries the round key and the approvals, keyed by step: `{ push, answers: { r1: {...}, r3: {...} } }`. `unmet`
  carries every answer that arrived, keyed by step, each as its tagged case, so every reviewer's notes reach the fixer in
  one message. This fixes the multi-merge above.

**Flow data (sketch).**

```json
{ "gates": { "q": { "need": 2, "case": "approved", "from": ["r1", "r2", "r3"], "round": "push",
                    "on": { "met": [ { "to": "c.check" } ], "unmet": [ { "to": "b.fix" } ] } } } }
```

Memory: `{ "q": { "4f1c2e": { "newest": { "r1": { "case": "approved", "seq": 41 } }, "decided": null } } }`.

**Type rule.**

- Every listed step declares the case named after the dot. The gate reads every answer case of every listed step, so
  the exhaustiveness check counts them covered; a separate route on `r1.changes` beside the gate is an error (it would
  be the multi-merge again).
- `1 <= N <= m` for a fixed list. `all` means m.
- Each listed step is fed by the gate's round split (the workflow patterns' "structured" partial join, WCP-30), so the
  gate knows the current round.
- Both `met` and `unmet` must be routed, or go to `done` or `stopped`.
- `met`'s payload is a record keyed by step name, each value the counted case's payload; `unmet`'s is a record of each
  step's answer union. The target input must fit it, or the route maps it (flow-types).

**Errors (placeholders).**

```
error flow/gate-answer-unrouted: q answers met and unmet, and unmet goes nowhere
  2 of (r1, r2, r3).approved as q { met -> c.check }
                                ^ when two reviewers ask for changes, 2 approvals can no longer happen. Where does the flow go?
hint (has a placeholder, check before applying): send every reviewer's notes to the builder in one message:
  { met -> c.check, unmet -> b.fix }
```

- `flow/gate-count-out-of-range`: "4 of (r1, r2, r3) needs 4 approvals from 3 steps. Use a number from 1 to 3, or all."
- `flow/gate-case-missing`: "r3 cannot answer approved: r3 is lint.check, whose answers are clean and dirty."
- `flow/gate-step-twice`: "r1 is listed twice. A step counts once per round; list it once."
- `flow/route-beside-gate`: "r1.changes is read by gate q and also routed to b.fix. Both would fire on one push. Route
  q.unmet instead; it carries r1's notes."
- `flow/gate-without-split`: "q counts r1 and r3, but r1 is sent check by b.pushed and r3 by c.green. A gate counts one
  round; send to every step it counts from one split."

**Cost.** Checker about 200 lines, runner about 150, tests about 300. About 8 to 12 agent hours.

**How sure.** About 75% on one counting gate with two answers. The workflow patterns name this hierarchy: "Where
only one incoming arc must be live for firing (i.e. n=1), this corresponds to one of the variants of the Discriminator
pattern ... An AND-Join where all incoming arcs are considered (i.e. N=M) is either the Synchronization (WCP 3) or
Generalized AND-Join pattern" ([WCP-30](http://www.workflowpatterns.com/patterns/control/new/wcp30.php)). BPMN's complex
gateway proves the cost of having only the first answer: "if the activationCondition never becomes true in the first
phase, tokens are blocked indefinitely at the Complex Gateway, which MAY cause a deadlock of the entire Process" (BPMN
2.0.2, Table 13.5). Open: a veto. Gerrit's minimum vote blocks whatever the count; GitHub's "Request changes" blocks
until that person approves. Our `unmet` is a count, not a veto: in 2 of 3, one `changes` beside two approvals is
outvoted. A veto would be a second case list, `2 of (...).approved unless (...).blocked` (placeholder), not built until
a flow needs it.

### 2. Fan-out over a list known only at run time

"Every code owner of the changed files reviews."

**Line (placeholder).**

```
build --ticket 7 as b { pushed -> o.find }
codeowners as o { found by push max 1 -> r[found.owners max 10].check }
review --by $owner as r[owner]
all of (r[*]).approved as q { met -> c.check, unmet -> b.fix, empty -> c.check, limit -> stopped }
```

**Meaning.**

- `as r[owner]` makes `r` a **family**: one process per key, started on first send. `$owner` in its args is the key, so
  each instance's args are fixed for its life, as args must be. The instance for `alice` is written `r[alice]` and runs
  as process name `r/alice` under the flow (kalfa's process names allow `/`).
- `r[found.owners].check` sends `check` to each key in the list. A key repeated in the list is one send. An instance
  that lives from an earlier round gets the message (it is the same process, `startChild` answers `already_started`),
  so a reviewer keeps its memory across fix rounds. An owner dropped from the list in a later round gets nothing.
- `r[*]` in a gate means the instances this round sent to. The set is fixed when the split fires, as BPMN fixes the
  count: "The number of instances to be generated is evaluated once" (BPMN 2.0.2, 13.3.7). No instance joins a round
  later (the workflow patterns rate BPMN 1.0 as not supporting WCP-15, adding instances while running).
- A family's answers are only ever read through a gate. Routing `r[*].changes -> b.fix` directly would be the
  multi-merge again, once per owner.
- `max 10` lowers the host's ceiling for one fan-out. More keys than the ceiling start nothing and make the gate answer
  `limit` with the count. Nothing is cut silently.
- An empty list starts nothing and makes the gate answer `empty`. For reviews, "approved by nobody" must be a choice the
  line writes down.
- One failure among many: an instance's `down`, `timeout` or `error` counts against the gate like any other case, and
  `unmet` names the instance by key: "r[bob] went down (defect)".
- How many run at once is the host's job (agent slots), not the line's, for now.

**Flow data (sketch).**

```json
{ "steps": { "r": { "program": "review", "family": { "key": "owner" }, "args": { "by": { "fromKey": "owner" } } } },
  "routes": [ { "from": { "step": "o", "case": "found" }, "round": "push",
                "to": [ { "family": "r", "keysFrom": "owners", "input": "check", "max": 10 } ] } ],
  "gates": { "q": { "need": "all", "case": "approved", "from": [ { "family": "r" } ], "round": "push",
                    "on": { "met": [ { "to": "c.check" } ], "unmet": [ { "to": "b.fix" } ],
                            "empty": [ { "to": "c.check" } ], "limit": [ { "to": "stopped" } ] } } } }
```

Memory adds the round's key set: `{ "4f1c2e": { "r": ["alice", "bob"] } }`.

**Type rule.**

- `as r[owner]` declares the key name; `$owner` has type string and must fit the arg it fills.
- In `r[found.owners]`, `found` is the answer that fires the route, and `owners` must be a list of strings (or of a named
  string type). The key's text must make a valid process name part; that is checked when the list arrives.
- `r[*]` is allowed only inside a gate. A route that reads a family's answer is an error.
- A gate over a family must route `empty` and `limit` besides `met` and `unmet`. A gate over a fixed list has neither.
- A numeric count over a family (`2 of (r[*])`) is checked when the round opens: fewer instances than N answers `unmet`
  at once, with the reason "2 needed, 1 owner".

**Errors (placeholders).**

- `flow/fan-out-needs-a-list`: "found.owner is a string, so r[found.owner] cannot send to one review per owner. A
  fan-out reads a list of names, such as found.owners."
- `flow/family-needs-a-gate`: "r[*].changes is routed to b.fix. Each owner's changes would fire it once. Count the family
  in a gate and route the gate's unmet."
- `flow/family-has-no-key`: "r[*] reads a family, but r is review, started once. Write `as r[owner]` for one review per
  owner."
- `flow/gate-family-answer-unrouted`: "q reads the family r, so it can answer empty (no owners) and limit (more than 10).
  Route both."
- At run time, a bad key is the reserved `error` with reason `bad-key`: "found.owners has `Alice Smith`, which cannot
  name a process (lower-case letters, digits, `.`, `_`, `:`, `-`)." It fails the flow unless routed, naming the key.

**Cost.** Checker about 200 lines, runner about 250 (start per key, key sets per round, the ceiling), tests about 400.
About 15 to 20 agent hours. kalfa needs nothing new: `startChild` and process names already cover it.

**How sure.** About 85% that instances are named by key and joined only through a gate; about 70% on `empty` as its own
answer; about 65% on the whole family shape. Every system names dynamic instances, and those that use numbers add names
later (Airflow's `map_index_template`, Argo's `task(index:item)`). Every one bounds the count with a ceiling that fails
loudly (Airflow's `max_map_length`, GitHub's 256 jobs, Temporal's 2,000 pending). Open: CODEOWNERS' own rule is not
"every owner": it is "for each file, any one of its owners", an AND over files of a 1-of over owners
([about code owners](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)).
That needs a gate over gates, a family of gates keyed by file. Not proposed until a flow needs it.

### 3. Race: the first answer wins

**Line (placeholder).** Two kinds, one of which is already in proposal 1:

```
1 of (r1, r2).approved as a { met -> c.check, unmet -> b.fix }          // first approval wins
first of (r1, r2) as w { approved -> c.check, changes -> b.fix }        // first answer of any case wins
```

**Meaning.**

- `1 of` is the Structured Discriminator (WCP-9): "the thread of control is passed to the subsequent branch when the
  first incoming branch has been enabled. Subsequent enablements of incoming branches do not result in the thread of
  control being passed on" ([WCP-9](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp9.php)).
  `unmet` fires when no racer can approve any more.
- `first of` is a Deferred Choice (WCP-16, BPMN's event-based gateway): "The first to complete causes all other branches
  to be withdrawn" (BPMN 2.0.2, 13.4.4). Its answers are the racers' answers; the winner's answer passes through,
  with `from: "r1"` added.
- Losers are not stopped by default. Their later answers in the round are late. `stop open` on the gate (proposal 4)
  sends them the withdraw input.
- A race between an answer and a clock needs nothing new: the survey's `after 24h` route on a step is a deferred choice
  inside one step. Under the round rule, whichever fires first for a round decides it, and the other is late.

**Flow data (sketch).** `{ "gates": { "w": { "first": ["r1", "r2"], "round": "push", "on": { "approved": [...],
"changes": [...] } } } }`.

**Type rule.** Every racer declares the same answer cases, and each shared case's payload fits both ways. The gate's
routes cover every case. The racers are fed by the gate's round split.

**Errors (placeholders).**

- `flow/racers-answer-differently`: "r1 is review.check (approved, changes) and r2 is lint.check (clean, dirty). The first
  of them cannot be routed by one list of cases. Race steps that answer alike, or count one case with `1 of`."
- `flow/race-of-one`: "first of (r1) has one racer; route r1's answers directly."

**Cost.** Checker about 100 lines, runner about 80 (it reuses the count gate's memory), tests about 150. About 4 to 6
agent hours.

**How sure.** About 60%. `1 of` costs almost nothing once proposal 1 exists, and three systems back it. `first of` is a second gate kind to learn; if tryouts
show people never race on any case, drop it and keep `1 of`.

### 4. Withdraw work the flow moved past

"A fix round makes the reviews of the old push stale."

**Correctness needs no syntax.** The round rule already drops every answer about the old push. What is left is cost
(agent reviewers keep spending) and side effects (a stale review comment posted on the pull request).

**Line (placeholder).**

```
build --ticket 7 as b { pushed by push stop open -> r1.check & r2.check }   // a new push withdraws the old round's open work
first of (r1, r2) as w stop open { approved -> c.check, changes -> b.fix }  // the winner withdraws the losers
```

**Meaning.**

- A program may declare one input as its **withdraw input** (placeholder): a message that says "drop your work about
  this key". It is cooperative, as in every system read here: Temporal activities "must heartbeat to receive
  cancellations", Trio raises `Cancelled` "at its next checkpoint", Effect warns that "a Promise can keep running unless
  the operation honors cancellation". A long-lived step is never ended for being stale; it is told, and it decides.
- `stop open` on a split: when the split opens a new round, the flow sends the withdraw input, with the old key, to every
  step with open work in the old round. On a gate: when the gate decides, the same goes to every counted step that has
  not answered.
- The flow does not wait for a reply. Whatever the step answers later about that key is late. (Effect's `raceAll` and
  Java's scopes do wait for the losers' cleanup; Temporal lets the caller choose. Waiting is open.)
- When the flow reaches `done` or `stopped`, it ends every step it started: a `shutdown` exit signal, then `kill` after
  the shutdown time, which is kalfa's `terminateChild`. This is Temporal's default parent close policy (Terminate), and
  the rule of Trio's nurseries and Java's scopes that no child outlives its parent. No syntax.
- The flow **monitors** its steps and does not **link** to them. A step that dies reaches the flow as a `down` answer; it
  never takes the flow down. Erlang's links are two-way; a flow wants the one-way monitor.
- Undoing finished work (compensation) is not withdrawing. BPMN: "If an Activity is still active, it cannot be
  compensated, but rather needs to be canceled" (BPMN 2.0.2, 13.5.5). A flow that must undo routes to an undo input like
  any other. No automatic reverse order (sagas) in v1.

**Flow data (sketch).** `"stopOpen": true` on a round or a gate, and in the program's declaration
`"withdraw": "drop"` (placeholder) naming the input. The runner's memory already holds open work per round.

**Type rule.** With `stop open`, every step the split or gate covers must declare a withdraw input, and its payload must
fit `{ <key>: <key type> }`, built by the flow. Without it, nothing is checked.

**Errors (placeholders).**

- `flow/stop-needs-withdraw-input`: "stop open sends r2 a withdraw, but review.check declares no withdraw input. r2's old
  work would run to its end anyway; its answers are dropped as late. Remove stop open, or give review a withdraw input."
- `flow/withdraw-input-has-no-key`: "review's withdraw input `drop` takes `{ reason }`; the flow can only fill `push`."

**Cost.** Checker about 80 lines, runner about 130 (the sends, the end-of-flow shutdown), tests about 200. About 6 to 9
agent hours, plus a field in `@kalfa/program`'s declaration, which belongs to the variant A ticket.

**How sure.** About 85% that a flow ends its children on its own end and monitors rather than links. About 60% on an
opt-in, fire-and-forget withdraw input. The case for doing it automatically on every stale round is GitHub Actions,
where one pending run in a group always replaces the older one; the case against is that withdrawing is a program's
choice and must be visible on the line.

### The grammar change, all four together (placeholder)

```
statement = chain | joins | gate                                                  // gate is new
step      = program ("." input)? ("--" arg value)* ("as" name ("[" key "]")?)?   // a family key is new
            ("{" route ("," route)* "}")?
route     = case ("by" field)? ("stop" "open")? ("max" N)? "->" target ("&" target)*   // by and stop open are new
gate      = (N | "all") "of" "(" member ("," member)* ")" "." case "as" name ("stop" "open")? "{" route ("," route)* "}"
          | "first" "of" "(" member ("," member)* ")" "as" name ("stop" "open")? "{" route ("," route)* "}"
member    = name | name "[*]"
target    = "done" | "stopped" | name "." input | name "[" case "." field ("max" N)? "]" "." input
```

One thing worth deciding with it: whether the `&` join stays. `all of (r1, r2).approved` says everything `r1.approved &
r2.approved` says, plus `unmet`. Keeping both gives two ways to write one join, against the "one syntax" rule already
set. A lean, about 70%: `&` only splits, and every join is a gate.

---

## Ranked lessons

Ranked by how much each would change the design.

1. **steal: a round key on the split, and late answers dropped.** Raft counts replicas only for the current term and
   rejects stale terms ([Raft](https://raft.github.io/raft.pdf), 5.1, 5.4.2). GitHub dismisses approvals when "the diff
   changes from this state" ([rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)).
   GitHub Actions replaces a pending run in the same group ([concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)).
   Changes: rounds in flow data and memory, a checker rule for splits on cycles.
2. **avoid: a merge after a split with no memory.** It is a Multi-Merge (WCP-8), not a Simple Merge (WCP-5), so two
   changes on one push fire two fixes ([WCP-5](http://www.workflowpatterns.com/patterns/control/basic/wcp5.php),
   [WCP-8](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp8.php)). Changes: routes beside a
   gate on the same answer are an error.
3. **steal: one counting gate for all, some and first.** The workflow patterns rank AND join, partial join and
   discriminator as one family by n ([WCP-30](http://www.workflowpatterns.com/patterns/control/new/wcp30.php)); BPMN
   writes the count as `x1+x2+…+xm >= 3` (BPMN 2.0.2, 13.4.5); Java 25's preview API lets one `Joiner` decide when a scope is done
   ([JEP 505](https://openjdk.org/jeps/505)). Changes: `N of (...)` replaces the `&` join.
4. **steal: a gate answers both ways, met and unmet.** Step Functions fails a Map once failures pass a count or a
   percentage, with `States.ExceedToleratedFailureThreshold` ([Distributed Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html));
   **avoid** BPMN's complex gateway, which only activates and otherwise "MAY cause a deadlock of the entire Process"
   (BPMN 2.0.2, Table 13.5).
5. **steal: one vote per voter, newest per voter.** Gerrit counts with `label:Code-Review=+1&count>=2` and distinct
   voters with `distinctvoters` ([search](https://gerrit-review.googlesource.com/Documentation/user-search.html),
   [submit requirements](https://gerrit-review.googlesource.com/Documentation/config-submit-requirements.html)).
   **avoid** Petri net arc weights as a vote count: `w(p, t)` tokens enable a transition whoever sent them
   ([Petri nets: properties, analysis and applications, 1989](https://doi.org/10.1109/5.24143)).
6. **steal: name dynamic instances by key, and return results keyed by name.** Argo writes `task(index:item)`
   ([expansion.go](https://github.com/argoproj/argo-workflows/blob/main/workflow/controller/dag/expansion.go)); Airflow
   numbers them and renames with `map_index_template` ([dynamic task mapping](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/dynamic-task-mapping.html));
   BPMN has `loopCounter`. A record keyed by name has no order to get wrong; Nextflow says "Processes do not necessarily
   process items in the order that they are received" ([process](https://docs.seqera.io/nextflow/process)).
7. **steal: an empty list is its own answer, and a ceiling fails loudly.** Airflow marks an empty map `SKIPPED` and fails
   a list over `max_map_length` (1024); Camunda completes at once with an empty output ([multi-instance](https://docs.camunda.io/docs/components/modeler/bpmn/multi-instance/));
   GitHub caps a matrix at 256 jobs ([limits](https://docs.github.com/en/actions/reference/limits)); Temporal allows
   2,000 pending children ([limits](https://docs.temporal.io/workflow-execution/limits)).
8. **steal: stopping is a request the work must honor.** Temporal activities learn of it only by heartbeat
   ([activity execution](https://docs.temporal.io/activity-execution)); Trio at checkpoints ([reference](https://trio.readthedocs.io/en/stable/reference-core.html));
   Effect's race waits for finalizers but "a Promise can keep running" (effect 4.2.1, `Effect.raceAll`). Changes: a
   withdraw input, not a kill.
9. **steal: no child outlives the flow, and steps are monitored, not linked.** Temporal's default parent close policy is
   Terminate ([parent close policy](https://docs.temporal.io/parent-close-policy)); a Java scope's close cancels and
   waits ([JEP 505](https://openjdk.org/jeps/505)); Erlang links are two-way, monitors one-way
   ([processes](https://www.erlang.org/doc/system/ref_man_processes.html)).
10. **avoid: losers left running by default with nothing said.** `Promise.race` settles "in the same way as the first
    passed promise to settle" and stops nothing ([ECMA-262](https://tc39.es/ecma262/#sec-promise.race)); Kotlin's
    `select` example ends with "11 coroutines are still active" ([select](https://kotlinlang.org/docs/select-expression.html)).
    Our losers are dropped as late, which is safe, and `stop open` makes stopping visible.
11. **avoid: a collected output where the last one wins.** A matrix of reusable workflows gives "the output set by the
    last successful completing reusable workflow" ([reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)).
12. **avoid: work that runs on after a decision with no word for it.** "Step Functions may continue to run child
    workflows in a Map Run even after the tolerated failure threshold is exceeded"; Argo's fail-fast stops "scheduling
    new steps" and "waits until all DAG nodes are completed" ([workflow_types.go](https://github.com/argoproj/argo-workflows/blob/main/pkg/apis/workflow/v1alpha1/workflow_types.go)).
    The trace must show open work after a decision as open, and late answers as late.
13. **steal: cancel is not compensate.** BPMN cancels active work and compensates finished work (13.5.5); a saga runs
    `T1 … Tj, Cj … C1` ([Sagas, 1987](https://www.cs.princeton.edu/techreports/1987/070.pdf)). Only cancel now.
14. **open: a veto.** Gerrit blocks on the minimum vote (`-label:Code-Review=MIN`); GitHub blocks on "Request changes"
    until that person approves. A count alone outvotes one objection.
15. **open: gates over gates.** CODEOWNERS is "any one owner" per file, then all files; GitHub's required reviewers rule
    asks a count per team per file pattern. Neither fits one flat gate.

---

## The systems, one by one

### 1. The workflow patterns

The control-flow patterns of the Workflow Patterns Initiative (2006 revision) name every join and cancel this note
needs, with Petri net semantics and ratings for BPMN 1.0 and other products. The site's HTTPS fails with a TLS name
error; it was read over HTTP.

- **Partial joins.** WCP-30 Structured Partial Join fires "when n of the incoming branches have been enabled where n is
  less than m. Subsequent enablements of incoming branches do not result in the thread of control being passed on. The
  join construct resets when all active incoming branches have been enabled." Example: "Once two of the preceding three
  Expenditure Approval tasks have completed, trigger the Issue Cheque task." WCP-31 Blocking blocks the next round until
  reset; WCP-32 Cancelling: "Triggering the join also cancels the execution of all of the other incoming branches and
  resets the construct" ([WCP-30](http://www.workflowpatterns.com/patterns/control/new/wcp30.php),
  [WCP-31](http://www.workflowpatterns.com/patterns/control/new/wcp31.php),
  [WCP-32](http://www.workflowpatterns.com/patterns/control/new/wcp32.php)).
- **Discriminator.** WCP-9 is the 1-of-m join. Its issue: "failure to receive input on each of the incoming branches may
  result in the process instance ... stalling", because it resets only when all branches arrive. WCP-29 cancels the rest
  instead ([WCP-9](http://www.workflowpatterns.com/patterns/control/advanced_branching/wcp9.php)).
- **Multiple instances.** WCP-14: the count "is known before the task instances must be created"; WCP-15: "not known
  until the final instance has completed", so instances can be added while running. WCP-34: "Once n of the task
  instances have completed ... the next task in the process is triggered. Subsequent completions of the remaining m-n
  instances are inconsequential"; WCP-35 cancels them; WCP-36 lets a completion condition decide, after which "no new
  instances can be created" ([WCP-14](http://www.workflowpatterns.com/patterns/control/multiple_instance/wcp14.php),
  [WCP-15](http://www.workflowpatterns.com/patterns/control/multiple_instance/wcp15.php),
  [WCP-34](http://www.workflowpatterns.com/patterns/control/new/wcp34.php),
  [WCP-35](http://www.workflowpatterns.com/patterns/control/new/wcp35.php),
  [WCP-36](http://www.workflowpatterns.com/patterns/control/new/wcp36.php)).
- **Deferred choice.** WCP-16: "there is no explicit choice but rather a race between different branches. After the
  decision is made, execution alternatives in branches other than the one selected are withdrawn"
  ([WCP-16](http://www.workflowpatterns.com/patterns/control/state/wcp16.php)).
- **Cancel.** WCP-19 Cancel Task: "If the task has started, it is disabled and, where possible, the currently running
  instance is halted and removed." WCP-25 Cancel Region, WCP-26 Cancel MI Activity, WCP-27 Complete MI Activity ("any
  remaining instances are withdrawn and the thread of control is passed to subsequent tasks")
  ([WCP-19](http://www.workflowpatterns.com/patterns/control/cancellation/wcp19.php),
  [WCP-25](http://www.workflowpatterns.com/patterns/control/new/wcp25.php),
  [WCP-27](http://www.workflowpatterns.com/patterns/control/new/wcp27.php)).

- **steal:** "structured" is the safe context for every partial join: one split earlier, and the join merges all its
  branches. That is our "a gate is fed by its round's split".
- **steal:** the "reset" that these joins need (wait for the rest before the next round) is what a round key replaces.
  With keys, the next round never has to wait for the old one's stragglers; they are late.
- **avoid:** the ratings show the cost of a vague condition. BPMN 1.0 gets only partial support for WCP-9 and WCP-30
  because "it is unclear how the IncomingCondition expression on the COMPLEX-join gateway is specified". A count on the
  line must be a number, not an expression.

### 2. BPMN 2.0.2

Read from the OMG PDF ([BPMN 2.0.2](https://www.omg.org/spec/BPMN/2.0.2/PDF)). The survey covered the parallel,
exclusive and inclusive gateways; this is the rest.

- **Complex gateway (10.6.5, 13.4.5).** An `activationCondition` "could specify that tokens on three out of five incoming
  Sequence Flows are needed". Each incoming flow has an `activationCount`, and the spec advises counts only "in
  subexpressions of the form expr >= const". It has two phases, `waitingForStart` and waiting for reset: "If tokens arrive
  later on the two remaining Sequence Flows, those tokens cause a reset of the Gateway". To know whether to wait for them,
  it "uses the synchronization semantics of the Inclusive Gateway", a rule over paths in the whole diagram. If the
  condition never holds, the process may deadlock. It supports WCP-9, 28, 30 and 31.
- **Multi-instance (Table 10.29, 10.30, 13.3.7).** `isSequential`; either `loopCardinality` or `loopDataInputRef`, "one
  Activity instance per item in the collection"; `inputDataItem` and `outputDataItem` per instance into
  `loopDataOutputRef`; `completionCondition`, "a boolean predicate that is evaluated every time an instance completes.
  When evaluated to true, the remaining instances are canceled, a token is produced". Runtime counts: `loopCounter` per
  instance, and `numberOfInstances`, `numberOfActiveInstances`, `numberOfCompletedInstances`,
  `numberOfTerminatedInstances`, which "always sums up". `behavior` (`none`, `one`, `all`, `complex`) throws events per
  instance, on the first, or never.
- **Event-based gateway (13.4.4).** "Exactly one of the outgoing branches is activated afterwards ..., depending on which
  of Events of the Gateway configuration is first triggered. ... The first to complete causes all other branches to be
  withdrawn." It "cannot throw any exception."
- **Interrupting boundary events (Table 10.92).** `cancelActivity` is always true for Error and Cancel events, a choice
  for Message, Timer, Signal and Conditional. A non-interrupting event's flow runs beside the activity, and "care MUST be
  taken when this flow is merged into the main flow".
- **Cancel and compensation (10.3.5 Transaction, 13.5.5).** A Cancel End Event is allowed only inside a Transaction
  Sub-Process; cancelling runs compensation for finished inner activities. "Compensation employs a 'presumed abort
  principle'": only completed activities are compensated, and "compensation of a failed Activity results in an empty
  operation". Each multi-instance instance keeps its own data snapshot for compensation.

- **steal:** the count of instances is fixed when they start, and the runtime counts (`numberOfCompletedInstances` and
  the rest) are named and add up. Our trace should show the same four numbers per round.
- **steal:** the completion condition runs on every completion and cancels the rest. That is `1 of` and `N of` over a
  family, with `stop open`.
- **avoid:** the complex gateway's reset rule, which needs whole-diagram path analysis, the same thing the survey told us
  to avoid in the OR join.
- **avoid:** a race gateway with no answer for "nothing came". Ours has the reserved `timeout`.

### 3. Petri nets with arc weights

"A transition t is said to be enabled if each input place p of t is marked with at least w(p, t) tokens, where w(p, t) is
the weight of the arc from p to t", and firing removes `w(p, t)` tokens from each input place
([Petri nets: properties, analysis and applications, 1989](https://doi.org/10.1109/5.24143), read from a course copy).

A 2-of-3 join in this form puts all three branches into one place and gives the arc out weight 2. Two problems follow
from the rule itself. Tokens carry no sender, so two tokens from one branch enable it as well as one from each. And the
third token stays in the place after firing, where it can join the next round's first token.

- **avoid:** counting anonymous arrivals. Count per sender, newest per sender.
- **avoid:** leftovers that cross rounds. This is the per-push rule's reason to exist, seen from the token side.

### 4. AWS Step Functions: Parallel, Map, Distributed Map

From the [Amazon States Language](https://states-language.net/spec.html) and the
[Distributed Map](https://docs.aws.amazon.com/step-functions/latest/dg/state-map-distributed.html) guide.

- **Parallel.** If a branch fails, "the entire Parallel State is considered to have failed and all the branches are
  terminated." Output is an array in branch order.
- **Map.** One iteration per item from `ItemsPath` (JSONPath) or `Items` (JSONata), reshaped by `ItemSelector`. If an
  iteration fails, the Map "is considered to have failed and all the iterations are terminated". `MaxConcurrency`'s
  "default value is zero, which places no limit on invocation parallelism". Results keep the items' order.
- **Tolerated failures.** `ToleratedFailureCount` and `ToleratedFailurePercentage` both default to zero; "If you specify
  both values, the workflow fails when it exceeds either value", with `States.ExceedToleratedFailureThreshold`. The
  percentage is "the total number of failed or timed out items divided by the total number of items". And: "Step
  Functions may continue to run child workflows in a Map Run even after the tolerated failure threshold is exceeded, but
  before the Map Run fails."
- **Distributed Map.** Each item is a "child workflow execution" with its own history; a "Map Run" groups them, with an
  ARN that carries a `Label`. Without `MaxConcurrency`, "Step Functions ... runs 10,000 parallel child workflow
  executions". A Retry on the Map "applies to all the child workflow executions and not just the failed execution", and
  "When you retry a `Map` state, it creates a new Map Run."

- **steal:** the failure threshold as a count or a fraction, decided as items finish. Our `unmet` is the same test.
- **steal:** a timeout counts as a failure in the threshold. Our reserved answers count against a gate.
- **avoid:** a retry that reruns every item. A fix round resends only to the family's current keys, and each instance
  is the same long-lived process.

### 5. Temporal

Workflows are code, so a quorum or a fan-out is a loop the author writes; Temporal's own parts are children, activities,
cancellation scopes and limits.

- **Cancellation scopes** (TypeScript): "cancellation propagates from outer scopes to inner ones"; operations started in
  the root scope are not cancelled by an inner scope ("Does not cancel activity1 or activity2 as they're linked to the
  root scope"); "Cleanup logic must be in a nonCancellable scope"
  ([cancellation scopes](https://docs.temporal.io/develop/typescript/workflows/cancellation-scopes)).
- **Activities**: "Activities must heartbeat to receive cancellations from a Temporal Service"; an activity may let the
  cancellation propagate or "catch it and continue executing"; "Cancellation can only be requested a single time"
  ([activity execution](https://docs.temporal.io/activity-execution)).
- **Children**: Parent Close Policy is Abandon, Request Cancel or Terminate, Terminate by default, applied when the parent
  closes ([parent close policy](https://docs.temporal.io/parent-close-policy)). "A single Parent should not spawn more
  than 1,000 Child Workflow Executions" ([child workflows](https://docs.temporal.io/child-workflows)).
- **Limits**: 2,000 incomplete activities, children, signals or cancellation requests per execution by default; history
  capped at 51,200 events or 50 MB ([limits](https://docs.temporal.io/workflow-execution/limits)).

- **steal:** cancellation as a request the work answers, with cleanup that cannot itself be cancelled. Our withdraw input
  is the request; the program's handler is the cleanup.
- **steal:** a default for children when the parent ends, written down. Ours is Terminate, through `shutdown` and the
  shutdown time.
- **avoid:** the race written by hand in code, where forgetting to cancel a scope leaves the loser running. A line has
  no code to forget.

### 6. Airflow dynamic task mapping

From [dynamic task mapping](https://airflow.apache.org/docs/apache-airflow/stable/authoring-and-scheduling/dynamic-task-mapping.html):
`expand()` for mapped arguments, `partial()` for fixed ones. "Right before a mapped task is executed the scheduler will
create n copies of the task, one for each input." An empty list means "the mapped task will be marked as `SKIPPED`". Over
`[core] max_map_length` (1024) "it will result in that task failing." Instances get an index; `map_index_template` gives
names that "show up in the Airflow UI instead of '0' and '1'". A reducer gets a "lazy sequence".
`max_active_tis_per_dag` caps copies across all runs. The page does not say how one failed copy affects the reducer; it
falls to trigger rules, not read here.

- **steal:** fail the whole fan-out when the list is over the ceiling, never truncate.
- **steal:** skipped-on-empty is visible. We make it a routed answer instead of a state.
- **avoid:** numbers first, names as an opt-in template.

### 7. Argo Workflows

`withItems` takes a fixed list, `withParam` "a JSON array of items", so "the number and values used in the second step
are only calculated at runtime", and "The output of all iterations can be accessed as a JSON array, once the loop is
done"; a loop with no items shows a `Skipped` node ([loops](https://argo-workflows.readthedocs.io/en/latest/walk-through/loops/)).
Names come from `expandedTaskName`: `"%s(%d:%s)"`, with parentheses stripped from the item text "so the index can always
be recovered from the name" ([expansion.go](https://github.com/argoproj/argo-workflows/blob/main/workflow/controller/dag/expansion.go)).
A DAG's fail fast is on by default and "stop[s] scheduling new steps, as soon as it detects that one of the DAG nodes is
failed. Then it waits until all DAG nodes are completed before failing the DAG itself"; a template's `failFast` "will fail
this template if any of its child pods has failed ... useful for when this template is expanded with `withItems`";
`parallelism` bounds pods per workflow or per template ([workflow_types.go](https://github.com/argoproj/argo-workflows/blob/main/pkg/apis/workflow/v1alpha1/workflow_types.go)).

- **steal:** the item in the instance's name, so a failure report says which item failed.
- **avoid:** the index as the real key and the item as decoration. If the list changes order between rounds, index 2 is
  a different owner. Our key is the name.

### 8. GitHub Actions

From GitHub's docs source on `main` ([github/docs](https://github.com/github/docs)).

- **Matrix.** A matrix can come from an earlier job: `fromJSON(needs.define-matrix.outputs.colors)`
  ([job variations](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/run-job-variations)).
  "A job matrix can generate a maximum of 256 jobs per workflow run" ([limits](https://docs.github.com/en/actions/reference/limits)).
  `fail-fast` "applies to the entire matrix", defaults to true, and "will cancel all in-progress and queued jobs in the
  matrix if any job in the matrix fails"; `continue-on-error` exempts one job; `max-parallel` bounds how many run.
- **Matrix outputs.** For reusable workflows in a matrix, "the output will be the output set by the last successful
  completing reusable workflow of the matrix which actually sets a value"
  ([reuse workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)).
- **Concurrency.** By default a group has one running and one pending run (a newer `queue: max` option keeps up to 100
  pending); "any existing `pending` job or workflow in the same
  concurrency group will be canceled and the new queued job or workflow will take its place". "To also cancel any
  currently running job or workflow in the same concurrency group, specify `cancel-in-progress: true`." The usual group is
  `${{ github.workflow }}-${{ github.ref }}`
  ([concurrency](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency)).

- **steal:** a group key plus "newest replaces pending" plus an opt-in to stop the running one. That is our round key and
  `stop open`.
- **avoid:** many outputs collapsed to the last one. A gate returns every instance's answer, keyed.
- **open:** fail fast as the default. GitHub cancels the rest on first failure by default; for reviewers, the rest may
  still have useful notes. Our proposal leaves it to `stop open`.

### 9. GitHub reviews, rulesets and CODEOWNERS

From [rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)
and [about code owners](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners).
The [merge-gates research](./review-and-merge-gates.md) covers stale approvals and the merge queue; this adds counts and
owners.

- **A count, with a veto.** A pull request must be "approved by the required number of reviewers with write
  permissions". "If someone chooses the Request changes option in a review, then that person must approve the pull
  request before the pull request can be merged."
- **Required reviewers per team and path.** "You can specify up to 15 different teams, and for each team you can require
  a certain number of approvals from team members", from 0 to 10, each with gitignore-style file patterns. Zero means
  "added for visibility".
- **CODEOWNERS.** "the last matching pattern takes the most precedence"; the file is read from the base branch; "if code
  has multiple owners, an approval from any of the code owners will be sufficient"; a file over 3 MB "will not be loaded,
  which means that code owner information is not shown and the appropriate code owners will not be requested".

- **steal:** a count is per person, and a person can change their own vote: approving clears their own request for
  changes.
- **steal:** the owner set comes from the base branch, not the change. Our fan-out list should come from a step the change
  cannot rewrite, or the change picks its own reviewers.
- **open:** "any one owner per file" is a nested gate; "0 approvals, added for visibility" is a fan-out with no join,
  which our family-needs-a-gate rule forbids. If a flow needs "tell them, do not wait", that is a plain send, not a
  family.
- **avoid:** a silent skip when the owner file is too big. A fan-out source that fails must answer an error.

### 10. Gerrit

From [search operators](https://gerrit-review.googlesource.com/Documentation/user-search.html) and
[submit requirements](https://gerrit-review.googlesource.com/Documentation/config-submit-requirements.html).
`label:Code-Review=+1&count=2` matches "exactly two +1 votes"; `label:Code-Review=+1&count>=2` "two or more"; "The maximum
supported value for count is 5", and `count=0` is refused with 400. `distinctvoters:[Code-Review,Trust]&value=MAX&count>1`
counts distinct people across labels. The usual requirement is
`submittableIf = label:Code-Review=MAX,user=non_uploader AND -label:Code-Review=MIN`, with the note "A minimum vote is
blocking".

- **steal:** count with a number on a named case, as a query anyone can read. `2 of (...).approved` is the same shape.
- **steal:** distinct voters as an explicit rule.
- **open:** the veto (`-label:...=MIN`) beside the count. See proposal 1.
- **avoid:** a small hard cap with a 400 on zero. Our checker states the range at compile time.

### 11. Consensus quorums: Raft and Dynamo

- **Raft.** "A log entry is committed once the leader that created the entry has replicated it on a majority of the
  servers." "Each server will vote for at most one candidate in a given term, on a first-come-first-served basis." "Raft
  never commits log entries from previous terms by counting replicas. Only log entries from the leader's current term are
  committed by counting replicas." "If a server receives a request with a stale term number, it rejects the request"
  ([Raft](https://raft.github.io/raft.pdf), 5.1, 5.2, 5.3, 5.4.2).
- **Dynamo.** "R is the minimum number of nodes that must participate in a successful read operation. W is the minimum
  number of nodes that must participate in a successful write operation. Setting R and W such that R + W > N yields a
  quorum-like system", and latency "is dictated by the slowest of the R (or W) replicas"
  ([Dynamo](https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf), 4.5).

- **steal:** the term. Counting only in the current term is "an old yes never joins a new push", and Raft shows it
  is the rule that makes a majority safe, not a detail.
- **steal:** one vote per voter per term.
- **steal:** a quorum's speed is its slowest needed member, not its slowest member. A 2-of-3 gate moves on without the
  slowest reviewer; that is its point.

### 12. Nextflow

One task per item of a queue channel: "the process is executed three times: once for each value emitted"; "If the
channel is empty, the process will not launch any tasks"; "Processes do not necessarily process items in the order that
they are received" ([process](https://docs.seqera.io/nextflow/process)). `errorStrategy` defaults to `terminate`: "Pending
and running jobs are killed"; `finish`: "wait for submitted and running tasks to finish and then terminate"; `ignore` and
`retry` keep the run going, bounded by `maxRetries` and `maxErrors`
([error strategy](https://docs.seqera.io/nextflow/reference/process/directives/error-strategy)).

- **steal:** the two endings after a failure, kill the rest or let them finish, as named choices. Ours: `stop open` or not.
- **avoid:** order-dependent results. Keyed records avoid it.

### 13. Make and Ninja

GNU Make: on an error, "Normally make gives up immediately", but with `-k` "make continues to consider the other
prerequisites of the pending targets ... before it gives up and returns nonzero status"
([errors](https://www.gnu.org/software/make/manual/html_node/Errors.html)). Ninja: `-k N` keeps "going until N jobs fail
(0 means infinity) [default=1]" ([ninja.cc](https://github.com/ninja-build/ninja/blob/master/src/ninja.cc)); pools have a
`depth`, and "ninja will never run more concurrent jobs than the default parallelism"; `dyndep` files may add "additional
implicit inputs and/or outputs" found at build time, under strict rules ("No dyndep build statement may be omitted and no
extra build statements may be specified") ([manual](https://ninja-build.org/manual.html)).

- **steal:** Ninja's `-k N` is a tolerated failure count in one flag, with 1 as the default. The default "first failure
  decides" is what `all of` gives.
- **steal:** a per-pool ceiling that never raises the global one: a line may lower the host's ceiling, never raise it
  (survey lesson 5).
- **steal:** dynamic edges with strict rules on what may be added. A fan-out adds instances of one declared family, never
  new kinds of step.

### 14. Promises (ECMAScript)

`Promise.race` "returns a new promise which is settled in the same way as the first passed promise to settle";
`Promise.any` "is fulfilled by the first given promise to be fulfilled, or rejected with an AggregateError holding the
rejection reasons if all of the given promises are rejected"; `Promise.all` "rejects with the reason of the first passed
promise that rejects" ([ECMA-262, 27.2.4](https://tc39.es/ecma262/#sec-promise.race)). None stops the others; a promise
has no way to be stopped. A run on Node 26 shows the loser finishing after the race returned:

```
 22ms promise fast finished
 22ms Promise.race returned fast
 61ms promise slow finished
```

- **steal:** `any` versus `race`: first success versus first settle. That is `1 of (...).approved` versus `first of`.
- **steal:** `AggregateError` for "all failed": our `unmet` carries every answer, not the last.
- **avoid:** the loser running on with no record.

### 15. Effect

From the JSDoc in effect 4.2.1's `src/Effect.ts`, the version this repo installs. `raceAll`: "Early failures do not
finish the race; `raceAll` keeps waiting until one effect succeeds or every effect has failed. If one succeeds, any
still-running contenders are interrupted." "The returned effect completes only after the interrupted participants have
finished, including their finalizers." Gotchas: "If a losing effect enters its own uninterruptible region, the race waits
for that region to finish" and "a Promise can keep running unless the operation honors cancellation". `raceAllFirst`
completes "with the first effect to finish, whether it succeeds or fails". `Effect.all` with concurrency: "a failure
requests interruption of other effects that have already started", except with `mode: "result"`. The same run:

```
118ms effect slow interrupted, finalizer ran
118ms Effect.raceAll returned fast
```

- **steal:** first success (`raceAll`) and first finish (`raceAllFirst`) as two named things. Same split as `1 of` and
  `first of`.
- **steal:** "collect every result" (`mode: "result"`) as a named option beside fail fast. That is `unmet` carrying all
  answers.
- **open:** Effect waits for losers' cleanup. Across processes, waiting needs the step to answer "withdrawn". Not in v1.

### 16. Go

"If one or more of the communications can proceed, a single one that can proceed is chosen via a uniform pseudo-random
selection" ([spec, select](https://go.dev/ref/spec#Select_statements)). Nothing stops the senders that lost; that is the
job of a `context`. `errgroup`: "The derived Context is canceled the first time a function passed to Go returns a non-nil
error", `Wait` "returns the first non-nil error", and `SetLimit` "limits the number of active goroutines"
([errgroup.go](https://github.com/golang/sync/blob/master/errgroup/errgroup.go)).

- **avoid:** a random pick when two answers are ready. The flow handles one message at a time in journal order, so "two
  at once" does not exist for it: the first in the journal wins, and the trace shows why.
- **steal:** the group, the first error and the limit as one small thing. A gate over a family is the same.

### 17. Trio

A nursery's block "does not exit until all tasks have completed"; if a child fails, "the nursery immediately cancels all
the tasks inside the nursery" and errors come back as one exception group. A cancel scope raises `Cancelled` "at its next
checkpoint"; with `shield=True`, "the code inside this scope will not receive Cancelled exceptions from scopes that are
outside this scope". The docs' `race()` starts each function in a child, and the first to finish cancels the nursery's
scope ([reference](https://trio.readthedocs.io/en/stable/reference-core.html)).

- **steal:** a race is a scope: start the racers inside it, and leaving it ends them. Our round is the scope; `stop open`
  is leaving it.
- **steal:** shielded cleanup. A program's withdraw handler must be able to finish its cleanup.

### 18. Kotlin

"`select` is biased to the first clause. When several clauses are selectable at the same time, the first one among them
gets selected." The `onAwait` example over twelve deferreds prints "11 coroutines are still active" after the select
returns ([select](https://kotlinlang.org/docs/select-expression.html)).

- **steal:** a stated tie rule. Ours is journal order.
- **avoid:** a race that looks structured but leaves losers running.

### 19. Java structured concurrency (JEP 505)

"Close the scope ... This cancels the scope, if it is not already cancelled, thereby cancelling all of its remaining
subtasks and waiting for them to terminate." Built-in joiners: `anySuccessfulResultOrThrow()`, `allSuccessfulOrThrow()`,
`awaitAll()`, `awaitAllSuccessfulOrThrow()`, and `allUntil(isDone)`, which "when all subtasks complete successfully or
else a predicate on a completed subtask returns true, cancels the enclosing scope". A custom `Joiner`'s `onFork` and
`onComplete` "return a boolean to indicate whether the scope should be cancelled" ([JEP 505](https://openjdk.org/jeps/505)).

- **steal:** a small closed set of named joiners. Ours: `N of`, `all of`, `first of`. A custom joiner is code; a line has
  none, so the set stays closed and the checker can read every one.
- **steal:** "no subtask outlives its scope" as the default. Ours: no step outlives its flow.

### 20. Erlang links and monitors

"Links are bidirectional and there can only be one link between two processes." A linked process ends too when the exit
reason is not `normal`, unless it traps exits, in which case it gets `{'EXIT', SenderID, Reason}`. An explicit `kill`
signal ends the receiver "unconditionally". "Monitors are unidirectional", and the watcher gets
`{'DOWN', Ref, process, Pid2, Reason}`. Signals between two processes keep their order
([processes](https://www.erlang.org/doc/system/ref_man_processes.html)). kalfa already has all of these: `link`, `exit`
with `shutdown` or `kill`, `monitor` and the down message, `terminateChild` with the shutdown time
(`kalfa/program/src/Process.ts`).

- **steal:** the flow monitors its steps and owns their end. A link would let a reviewer's defect end the whole flow.
- **steal:** `shutdown` then `kill` after a time is how a flow ends its children, with parts kalfa already has.

### 21. Sagas

"The database management system guarantees that either all the transactions in a saga are successfully completed or
compensating transactions are run to amend a partial execution." For a saga `T1 … Tn` with compensations `C1 … Cn-1`,
the system runs either `T1, T2, … Tn` or `T1, T2, … Tj, Cj, … C2, C1`. A compensation undoes "from a semantic point of
view"; it does not restore the old state, since "other transactions could have run" in between
([Sagas, CS-TR-070-87](https://www.cs.princeton.edu/techreports/1987/070.pdf), pages 1 to 3, the tech report version
of the SIGMOD 1987 paper).

- **steal:** undo is a declared step, not magic. If a flow must undo a merge or a deploy, it routes to an undo input.
- **avoid:** automatic reverse-order undo in v1. Withdrawing open work covers the stale-review case; nothing finished
  needs undoing there.

---

## What this cannot tell us

- **Whether people and agents read `N of (...)` and families correctly.** No source measures it. A tryout can: hand a
  handful of agents and people the same flows with `&` joins and with gates, and count mistakes.
- **Whether `unmet` should fire fast or wait for every reviewer.** Fast saves money; waiting saves a fix round, since the
  builder gets every note at once. Only real runs with real reviewer costs can say which wins for us. The lean is fast,
  about 55%.
- **What a withdraw input costs to write.** For an agent reviewer, honoring a withdraw means stopping a model call in
  flight. Whether kalfa's Tool can stop one is not known here.
- **Whether one round key per split is enough.** A flow with two independent loops (CI on every push, and reviews only on
  "ready") may need two round keys. The proposal allows several rounds, but no real flow here has tested it.
- **The veto question.** We found how Gerrit and GitHub do it, not what our reviewers' answers should mean.
- **Absence is not proof.** "No system names instances by key alone" means none of the twenty read here.

## Sources not read, or read only in part

- **Read through a summarizing fetch tool, so short quotes may differ in small words:** the Amazon States Language spec,
  the Distributed Map guide, all Temporal pages, Airflow, Argo's loops page, Camunda, Nextflow, Ninja's manual, Trio,
  Kotlin and Erlang.
- **Read from raw text, quotes exact:** BPMN 2.0.2 (PDF to text), the workflow patterns (HTML over HTTP, since HTTPS
  fails), the 1989 Petri net tutorial (a course copy, `elearning.unimib.it`), Raft, Dynamo, the Go spec and `errgroup.go`, GitHub's docs
  source on `main` (rendered pages may differ under version flags such as `actions-nga`), Gerrit's HTML docs, ECMA-262's
  multipage HTML, effect 4.2.1's `src/Effect.ts`, Argo's `workflow_types.go` and `dag/expansion.go`, GNU Make's manual,
  Ninja's `ninja.cc`, JEP 505 (the fetch tool got 403; read with curl).
- **Read in part:** the Sagas tech report is a scan with no text layer; pages 1 to 6 were read as images, not the
  sections on parallel sagas or implementation. Temporal's pages did not cover the activity cancellation types
  (`TRY_CANCEL`, `WAIT_CANCELLATION_COMPLETED`, `ABANDON`). Nextflow's `maxForks` default and `tag` directive pages were
  not reached. Airflow's trigger rules for a reducer after a failed mapped copy were not read.
- **Not read:** Kotlin's cancellation page (it did not load), the 1979 weighted voting paper, the Paxos papers,
  GitHub's REST schema for ruleset counts, Temporal's Go `Selector`, Camunda 7's complex gateway behavior, the BPMN 1.x
  spec the workflow patterns rate, and the workflow patterns' own paper. The 2006 report was used only through its site.
- **Not run:** nothing but the `Promise.race` and `Effect.raceAll` timing above. No engine was run for BPMN, Step
  Functions, Temporal, Airflow, Argo or GitHub Actions.
