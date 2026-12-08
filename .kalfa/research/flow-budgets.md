---
summary: How caps, money, tokens, files touched and deadlines should be written, proved bounded by the checker, enforced by the runner and turned into named answers a route must handle, from linear, affine and quantitative types, resource-aware types, gas metering, timed automata, timed session types and today's agent and workflow systems.
---

# Budgets, caps and deadlines as types

Read on 2026-12-08. Papers and specs were read as raw text (PDF to text, HTML to text, source files), mostly the
abstract, the introduction and the passage each claim cites, not whole papers. Every spelling of ours is a placeholder.
Earlier files are named by file name. No model ran; the two small simulations below ran in a scratch folder.

## The answer first

**The field tells us to treat a limit as a thing you split and a name you handle, and to keep the checker to counting.**

1. **Three things run out, so give them three names.** A route's count runs out (`limit`, settled). Time runs out
   (`timeout`, settled). A step's money, tokens or other spendable stuff runs out (`over`, new placeholder). Each is a
   reserved answer a route can take, with a closed payload that says how much was used. Scope is the reason for three:
   a spent route cap is local, an empty money pool is not.
2. **Count and time sit on a send, money sits on a start.** A route gets `max N` and `within D`. A step start gets
   `--budget 4usd` as an ordinary arg. Args are fixed at start (settled), so a long-lived step's money cap is
   naturally for its whole life.
3. **Money is affine: split it, never copy it, leftover goes back.** Linear types force exact use, and unspent money is
   normal, so affine (at most once) fits. The checker refuses one money arg passed to two steps. This is the rule
   resource-aware types use against "an unsound duplication of potential".
4. **Time is shared, money is added.** A deadline passes down as "time left" (gRPC). Money passes down as a slice of a
   pool (gas, Nomos). Mixing the two rules is the common bug.
5. **The checker only counts.** With every cycle capped (settled), the most a flow can do is a sum and a min over
   literal caps. No linear program is needed, unlike the resource-aware papers, which bound cost by input sizes. I
   brute-forced two toy flows: the count bound was exact on one and one too high on the other, and a one-line rule
   fixed the second.
6. **The runner enforces, and the money meter belongs to whoever holds the credential.** A program's own reading is a
   claim. Cap checks are "at least": spend can pass the cap by one answer, and the word and the end line must say so.
   A cap that cannot read its meter fails closed, never open.
7. **A cap's handler needs its own reserve.** Gas has a 63/64 rule so the caller can still react. Ours: a route out of
   `over` may only start steps that spend nothing.
8. **Time needs no timed-automata machinery.** Only upper bounds, on one clock per wait. Tier 2 treats a `timeout` as
   "may fire any time after the send". That is sound for every real timing and adds only reserved cases.

**Cost.** About 800 lines in 6 to 8 files and 25 to 32 agent hours, on top of earlier files: checker about 330 lines
(bounds, floor, four tier 1 codes, one warning), runner about 250 (ledger in States, recorded timers, interrupt),
declaration schema and sheet about 60, tests about 200. Nobody has built it; sized against flow-patterns.md and
flow-gates.md. Needs one Program fact: can a running handler be interrupted?

**How sure.** 80% that the three-way split by what runs out is right. 65% that money gets its own answer `over`
instead of sharing `limit`. 70% on affine, move-only money args. 85% on "the checker only counts". 55% on the money
spellings (nobody has put money in a route). 30% on every spelling.

## Ranked lessons

Ranked by how much each changes our design. Tags: steal, avoid, open.

### 1. steal: a wait without an end is rejected or fails closed, never defaulted

Temporal rejects an activity with no timeout: "If you set neither timeout, the Temporal Service rejects the Activity."
Its schedule-to-close timeout defaults to infinity, which is why the rule is there
([activity timeouts](https://docs.temporal.io/encyclopedia/detecting-activity-failures)). Marlowe's `When` takes a
timeout in its type, so "a contract cannot wait indefinitely for an action"
([language guide](https://docs.marlowe.iohk.io/docs/platform-and-architecture/marlowe-language-guide)). Wasmtime starts
a store with no fuel: "By default a Store starts with 0 fuel ... (meaning it will immediately trap)"
([Store](https://docs.wasmtime.dev/api/wasmtime/struct.Store.html)). The opposite is the trap: Inngest's agent loop
sets `this.maxIter = maxIter || 0` and treats 0 as no limit
([network.ts](https://github.com/inngest/agent-kit/blob/main/packages/agent-kit/src/network.ts)); OpenAI's SDK lets
`max_turns=None` turn the limit off ([running agents](https://openai.github.io/openai-agents-python/running_agents/)).
Changes: no spelling means "no limit". Where the checker cannot prove a bound it asks for one (P1), and a host
ceiling is printed as an assumption (flow-hitl.md P4 has the same rule for asks).

### 2. steal: a cap hit is a value in the answer set, named by what ran out, handled by the one who spawned it

Effect puts the timeout in the type: `Effect<A, E | Cause.TimeoutError, R>`, and the source effect "is interrupted"
([Effect.ts](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/Effect.ts)). The Claude Agent SDK
ends in `error_max_turns` or `error_max_budget_usd`, two names for two things
([agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop)). Kubernetes keeps `BackoffLimitExceeded` and
`DeadlineExceeded` apart ([Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/)). The EVM reports
out-of-gas "to the execution agent (either the transaction processor or, recursively, the spawning execution
environment) which will deal with it separately" ([yellow paper](https://ethereum.github.io/yellowpaper/paper.pdf)).
Changes: three reserved answers by thing, each handled at the route table of the step or call that spawned the work
(P1). Conflicts with flow-agents.md P2 (one `limit` with a `which` field).

### 3. steal: money is split, never copied (affine, move-only)

A linear function "consumes its argument exactly once. (It is “affine” if it consumes it at most once.)"
([Linear Haskell](https://arxiv.org/abs/1710.09756)). In resource-aware types the budget is "potential", and
"referencing values more than once could lead to an unsound duplication of potential"
([AARA survey](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/9A47A8663CD8A7147E2F17865C368094/S0960129521000487a.pdf/two-decades-of-automatic-amortized-resource-analysis.pdf)).
Nomos makes a session type say who pays whom: the client pays potential to the contract, and "the leftover gas at the
end of transaction is returned to the sender" ([Nomos](https://arxiv.org/abs/1902.06056)). Move's linear resource types
add a conservation property for money ([Resources](https://arxiv.org/abs/2004.05106)). Exactly-once is wrong for us:
an unspent share is normal. Changes: a meter arg is move-only, one callee per slice, and a life's leftover returns to
its call (P4). Our conservation law: granted equals spent plus returned (P10).

### 4. steal: two kinds of budget, one shared and one added

gRPC sets an absolute deadline, then "converts the deadline to a timeout from which the already elapsed time is
already deducted", which avoids clock skew, and a server can pass the client's deadline on to the next call
([deadlines](https://grpc.io/docs/guides/deadlines/)). Gas is the other kind: each call gets a slice of the caller's
gas, and the caller keeps the rest. Time is a max over parallel work, money a sum. The semiring papers say the same in
algebra: usage grades come from a semiring, and "Suitable semirings include the zero-one-many semiring {0, 1, ω} ...
the natural numbers with addition and multiplication; and the boolean semiring"
([Quantitative Type Theory](https://bentnib.org/quantitative-type-theory.pdf)); Granule lets the grade be any semiring
([Granule](https://www.cs.kent.ac.uk/people/staff/dao7/publ/granule-icfp19.pdf)). A `max 2` route is grade 2 in the
naturals, and Bounded Linear Logic is exactly that ("quantifying non-linear use via an indexed-family of modalities",
same paper). An uncapped route is grade ω, which our `uncapped-cycle` rule (flow-algebra.md P3) bans inside a cycle.
Changes: money and tokens are the sum kind, a deadline is the shared kind; the declaration says which (P3).

### 5. steal: the bound is a sum and a min over literals, and it composes through a callee's summary

The resource-aware papers derive cost bounds by local rules plus a linear program, and their bounds "are now closed
under composition" ([multivariate analysis](https://www.cs.yale.edu/homes/hoffmann/papers/HAH12Toplas.pdf);
[C4B](https://cs.yale.edu/flint/certikos/publications/ccrb.pdf), abstract and introduction only). Their hard part is
bounds as functions of input sizes. Ours are constants: every cycle crosses a literal cap. So the checker needs a
least fixed point over `+` and `min`, not an LP. Trace section: flow 1 has a bound of 6 sends and brute force found 6;
flow 2 has a bound of 4 and brute force found 3. Changes: P5 computes bounds this way, prints them, and a callee
publishes its summary (a money floor, a sends bound) so a caller never opens the body (flow-algebra.md lesson 8).

### 6. steal: the party that holds the meter enforces; a program's own count is a claim

The Claude SDK says its cost fields "are client-side estimates, not authoritative billing data", computed from "a
price table bundled at build time" ([cost tracking](https://platform.claude.com/docs/en/agent-sdk/cost-tracking)).
LiteLLM puts budgets on the key at the proxy, nested personal, team and member, with resets by duration
([budgets](https://docs.litellm.ai/docs/proxy/users)). The EVM meters instructions itself, so a contract cannot lie
about its gas. This is index lesson 8 (a guarantee comes from the grammar or the host, never an author's claim).
Changes: the flow reads a declared `spent` field for routes and the end line, and a host that holds the model key
should enforce money there (P8). Open: what a program in another language does with no gateway.

### 7. avoid: a cap that fails open, or overshoots without saying so

LiteLLM's own page warns that without a database "none of them cap anything" and that `max_budget` "fails open there"
([budgets](https://docs.litellm.ai/docs/proxy/users)). The Claude SDK checks the cap after a response arrives, so
"spend can therefore pass the cap by up to the cost of that one response, plus anything that subagents still running
at that moment spend", and says "Leave headroom for this"
([agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop)). Changes: `over` carries `spent` and `cap`,
so an overshoot is visible. The checker prints the reserve (pool minus shares). A meter with no reading fails closed
(P7). Agrees with flow-agents.md ("at least, not at most").

### 8. steal: the handler of a cap needs its own reserve

EIP-150 caps what a child may take: "all but one 64th" of the caller's gas, and a request for more is clamped, not an
error, so the caller can still run its failure code ([EIP-150](https://eips.ethereum.org/EIPS/eip-150)). Marlowe ends
each contract with a close that refunds what is left ("any remaining money is returned"). Our version: if the pool is
empty, a route `over -> ask-the-owner` cannot start a step that needs money. Changes: tier 1 refuses an `over` or
`limit` route into a step with a money floor (P5). I refuse EIP-150's clamping for an author's `--budget`: the step
would believe it has more than it has. Refuse the start with `over` instead.

### 9. steal: a deadline is a progress rule, and time can be abstracted away in the checker

In a timed automaton a guard only allows a move. An invariant forces one: "The invariant is a progress condition ...
The system has no progress condition, just a new condition on the guard"
([Uppaal tutorial](https://homes.cs.aau.dk/~bnielsen/TOV07/material/uppaal-tutorial.pdf)). A deadline is the invariant,
and `timeout` is the forced exit. General clock constraints are costly: emptiness of a timed automaton is solved by a
PSPACE algorithm ([timed automata](https://homes.cs.aau.dk/~srba/courses/MCS-07/TA.pdf)), and timed session types need
two extra conditions, feasibility and wait-freedom, to keep progress
([timed multiparty session types](https://mrg.cs.ox.ac.uk/publications/timed-multiparty-session-types/CONCUR14.pdf)).
We only have upper bounds on a wait, each relative to its own send. Then "a timeout may fire any time after its send"
is a sound over-approximation, and tier 2 needs no clock (P6). Changes: no cross-step time comparisons, ever.

### 10. steal: the outermost cap wins, is reported once, and retries do not stack

Kubernetes: "a Job's .spec.activeDeadlineSeconds takes precedence over its .spec.backoffLimit"
([Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/)). Step Functions reports a whole-execution
timeout as `States.Timeout`, and a parent of a nested machine sees `States.TaskFailed`, a different name
([errors](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html)). Google's retry rules
cap retries per request at three and per client at 10%, and use an "overloaded; don't retry" error so that "requests
should only be retried at the layer immediately above" ([handling overload](https://sre.google/sre-book/handling-overload/)),
which avoids a "combinatorial retry explosion". Changes: a call's pool and deadline end the whole call and show to the
caller as `l.over` or `l.timeout`; a step's own cap shows in the script's routes (P4). The checker prints the product
of caps when calls nest inside a capped route.

### 11. avoid: promising a rollback we cannot give

Out-of-gas in the EVM restores state: "the state is reverted" ([yellow paper](https://ethereum.github.io/yellowpaper/paper.pdf)).
Our steps push branches and spend money in the world. Marlowe and Nomos work because their effects stay inside the
ledger. Changes: `over`, `limit` and `timeout` never claim an undo. The end line says what stays (flow-enduser.md row
8: "pushes stay") and what was spent.

### 12. open: may a step see its remaining budget, and what about distinct-count meters

LangGraph hands a node a read-only `RemainingSteps`, `scratchpad.stop - scratchpad.step`
([source](https://github.com/langchain-ai/langgraph/blob/main/libs/langgraph/langgraph/managed/is_last_step.py)). A cost
calculus argues the other way: cost-aware programs should enjoy "an internal noninterference property:
input/output behavior cannot depend on cost" ([calf](https://arxiv.org/abs/2107.04663)). Our `over` answer is a
controlled leak of cost into behavior, which is why it is a named case and not a hidden branch. Not settled here
(P11). "Files touched" is a set, not a sum (touching a file twice is one file), so it cannot share the additive pool.
No source I read pools set meters across processes.

## Per source area

### Linear, affine and quantitative types

[Linear Haskell](https://arxiv.org/abs/1710.09756) gives the plain definitions (read: abstract, introduction). [I Got
Plenty o' Nuttin'](https://personal.cis.strath.ac.uk/conor.mcbride/PlentyO-CR.pdf) and [Quantitative Type
Theory](https://bentnib.org/quantitative-type-theory.pdf) put usage in a semiring with 0 (erased), 1 (once) and ω
(plenty) (read: abstract, introduction, the semiring passage). [Granule](https://www.cs.kent.ac.uk/people/staff/dao7/publ/granule-icfp19.pdf)
generalizes the grade (read: abstract, introduction). What this tells us: the useful pieces are the word for a limit as
a grade, and the rule that a resource is moved or split, not copied. We do not need a type theory. We need the move-only
check on meter args and the reading "capped route is grade N". QTT's 0 has an echo: a `format` word is checker-only and
erased at run time, but I did not push that further.

### Resource-aware types

AARA attaches potential to data, derives bounds with local rules and an LP, and is checked against a cost semantics
([survey](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/9A47A8663CD8A7147E2F17865C368094/S0960129521000487a.pdf/two-decades-of-automatic-amortized-resource-analysis.pdf):
abstract, potential, sharing, session types). The survey says "processes can store potential and that potential can be
transferred between processes" and that session-typed protocols "can contain payment schemes where processes have to
send potential to cover the cost that is incurred at the receiving process by sending a certain message". Nomos uses
this for gas: types state "the upper bound on the gas usage", ruling out "out-of-gas vulnerabilities"
([Nomos](https://arxiv.org/abs/1902.06056): abstract, section 1). What this tells us: a cost declaration on an input
(a per-message price) would let the checker prove a total. That is a claim by the program author, so it stays open
(P11). The part we copy is the shape: local rules, a summary per callee, soundness against the runner's own step
function.

### Gas metering

The EVM checks up front that the gas limit covers a base cost and that the sender can pay ("the sender account balance
contains at least the cost, v0, required in up-front payment"), then "Code execution depletes gas, and gas may not go
below zero" ([yellow paper](https://ethereum.github.io/yellowpaper/paper.pdf): validity, execution, exceptional halting).
EIP-150 adds the 63/64 cap on a child's share ([EIP-150](https://eips.ethereum.org/EIPS/eip-150): specification).
Wasmtime meters with fuel and traps at zero ([Store](https://docs.wasmtime.dev/api/wasmtime/struct.Store.html)). What
this tells us: check affordability before a start (our floor), meter in the layer the program cannot bypass, and keep a
reserve for the failure path. What does not carry over: revert, and a per-instruction price list.

### Timed automata and timed session types

[Timed automata](https://homes.cs.aau.dk/~srba/courses/MCS-07/TA.pdf) (abstract) and the
[Uppaal tutorial](https://homes.cs.aau.dk/~bnielsen/TOV07/material/uppaal-tutorial.pdf) (guards versus invariants).
[Timed multiparty session types](https://mrg.cs.ox.ac.uk/publications/timed-multiparty-session-types/CONCUR14.pdf)
(abstract, feasibility, wait-freedom, related work) give us two checks in spirit: feasibility ("for each partial
execution allowed by a TG there is a correct complete one") and wait-freedom ("if all senders respect their time
constraints, then no receiver has to wait for a message"). Our versions are cheap: every gate member has an end time, and
the sum of written waits along the longest path is printed against the call's deadline. The companion monitor paper
([timed runtime monitoring](https://arxiv.org/abs/1408.5979), abstract and violation handling) is the runtime view: on a
violation the monitor "throws a time error" or "triggers recovery actions", a missed deadline raises a timeout, and a
timed-out computation can proceed "while considering the result of the function as ‘partial’". That last idea suggests
a `timeout` that carries the last progress fields (P7).

### Agent systems

Claude Agent SDK: turns and a dollar budget, closed result subtypes, subagents count toward the budget, estimates not
billing ([loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop),
[cost](https://platform.claude.com/docs/en/agent-sdk/cost-tracking)). OpenAI Agents SDK: `max_turns`, and
`error_handlers` that turn a cap into a normal final output
([running](https://openai.github.io/openai-agents-python/running_agents/)). LangGraph: a recursion limit that raises
`GraphRecursionError`, default 10,007 ([graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)). The
building-agents essay says stopping conditions are common ([essay](https://www.anthropic.com/engineering/building-effective-agents)).
flow-agents.md has the full table of these; I re-read the three docs above and the Inngest source. No system writes a
cap on the line between two steps, and none ties money to a route.

### Workflow engines and infrastructure

Temporal's four timeouts split by phase and reject a task with none; Step Functions has `TimeoutSeconds`,
`HeartbeatSeconds`, a retry with `MaxAttempts`, `BackoffRate` and `MaxDelaySeconds`, and catchers by error name
([Temporal](https://docs.temporal.io/encyclopedia/detecting-activity-failures),
[Step Functions](https://docs.aws.amazon.com/step-functions/latest/dg/concepts-error-handling.html)). Effect writes a
retry cap as `Schedule.recurs(times)` and a deadline as `Effect.timeout`
([Schedule.ts](https://github.com/Effect-TS/effect-smol/blob/main/packages/effect/src/Schedule.ts)). Marlowe is the
nearest relative of our idea: a contract language where every wait has a timeout and a finite life
([guide](https://docs.marlowe.iohk.io/docs/platform-and-architecture/marlowe-language-guide)). The retry-budget advice
is in the [SRE chapter](https://sre.google/sre-book/handling-overload/).

## A trace that tries to break it

Real shape: a fix loop with `max 2`, a money share, a send deadline, a call deadline, a restart, a repeat and a late
answer. Minutes and dollars. Placeholder line:

```
land-ticket --ticket 7 --budget 5usd --within 2h as l     // the call, caller's side
// inside land-ticket (args --ticket --budget --within):
build --ticket $ticket --budget 4usd as b { over -> stop }
  | ci.check within 20m as c { red max 2 -> b.fix within 30m, limit -> stop, timeout -> stop }
```

What the checker prints before anything runs (all derived, none written): sends at most 6; money floor 4.00 of the
call's 5.00, reserve 1.00; longest written wait path unknown, because `build` has no `within` on its first run, so
`fabsh/deadline-can-fire` (warning) says the call's 2h can run out first and where to add `within`. Assumed: every
`timeout` may fire any time after its send. Left to the run: real spend.

| # | t | Event | b spent | What the flow does |
| --- | --- | --- | --- | --- |
| 1 | 0 | call starts, floor 4.00 fits 5.00; deadline 120 stored as an absolute time in flow memory | 0.00 | b starts, share 4.00 |
| 2 | 16 | b answers `pushed p1` | 1.50 | sends `c.check p1`, due 36 |
| 3 | 16 | b's `spent` goes 1.50 to 1.55, no new answer | 1.55 | nothing fires (settled: a change in another field fires nothing) |
| 4 | 31 | c answers `red p1` | | route use 1 of 2, sends `b.fix`, due 61 |
| 5 | 40 | b crashes, its restart policy restarts it | 2.10 | flow hears nothing; the share belongs to the name `b`, so 1.90 is left, not a fresh 4.00; the deadline is still 120 |
| 6 | 52 | b answers `pushed p2` | 3.30 | sends `c.check p2`, due 72 |
| 7 | 52 | b repeats `pushed p2` after the restart | 3.30 | same push: no send, no use of anything |
| 8 | 70 | c answers `red p2` | | use 2 of 2, sends `b.fix`, due 100 |
| 9 | 78 | b's in-flight model call ends, reading is 4.21 | 4.21 | handler interrupted; b answers `over { cap 4.00, spent 4.21 }`; `over -> stop` ends the flow |

End line: `stopped: b over budget (4.21 of 4.00 usd, at least). Spent 4.21 of 5.00. 78 of 120 min. red 2 of 2. Pushes p1 p2
stay.` The overshoot of 0.21 was absorbed by the reserve of 1.00. With a pool of exactly 4.00 the same row breaks the
caller's allowance by 0.21, so the design holds only because the reserve exists and the end line shows the overshoot.

Variant from row 6, cheaper builds (b is at 1.60 at t=52 and 2.10 at t=70; rows 6 to 9 do not happen):

| # | t | Event | What the flow does |
| --- | --- | --- | --- |
| 10 | 78 | b answers `pushed p3` (2.60) | sends `c.check p3`, due 98 |
| 11 | 98 | c is silent | `c.timeout` for p3; `timeout -> stop` ends the flow |
| 12 | 101 | c answers `red p3` | dropped, reason `late`, named in the end line; no use of `red`, no fix sent |
| 13 | | | `stopped: c timeout (p3, due 20m). dropped: 1 late answer (c p3). Spent 2.60 of 5.00.` |

Second variant, `--within 60m` on the call: at t=60 the call's deadline fires, all of its steps are withdrawn, b's
handler is interrupted, and the caller hears `l.timeout { spent <the reading at that moment> }`. The script's own routes never see
`b.timeout`. Outermost wins (lesson 10).

**What the trace found.** (a) A fresh share per life would let a flapping b spend 4.00 per restart, so the share must
belong to the name. (b) Row 3 shows why `spent` must be marked progress and never an answer. (c) Row 12 needs the late
rule from flow-gates.md. (d) If `over -> stop` pointed at a step that bills money (a notifier that costs tokens), an
empty pool would refuse it: lesson 8 and `over-handler-unfunded`.

### Two small runs

Scratch Python, not kept in the repo. **Count bound.** Flow 1 is the line above without the money. Sends are the start,
each `b -> c` push and each fix. The fixed-point bound is 6; brute force over every red or green sequence found 6.
Flow 2: one step answers `a` or `b` to each message, with `a max 2 -> x` and `b max 2 -> x`, fed 3 messages. Summing
each route's own bound gives 4; brute force found 3, because one message gives one answer. The joint rule "sends out of
one step never exceed its messages" gives 3. So a sum with one joint rule is enough here; an LP is not needed yet.
**Search size.** The toy of flow 1 has 13 reachable states with only `limit`. Adding `over` on b and `timeout` on c, both
routed to `stop`, gives 15. A reserved answer routed to `stop` adds an end state. One routed onward (`over -> ask a
person`) would add real search; I did not measure it.

## Proposals for our language

Every spelling is a placeholder. The checker prefix follows the settled ruling (`fabsh/`); flow-language-index.md C44
says several files write `flow/`.

**P1. Three reserved answers, one per thing that runs out.** `limit { route, uses, max }` for a route's `max N`.
`timeout { after, due }` for time (settled name; flow-hitl.md P4 already carries `after`). `over { meter, cap, spent }`
for a spendable meter. All three are in the closed reserved list; an unrouted one stops the flow and names the step
(flow-types.md). A count gate counts `over` with `down`, `error`, `timeout` and `gap` toward `broke` (flow-branchfail.md
P2). *Agrees with* flow-algebra.md P2 and flow-hitl.md. *Conflicts with* flow-agents.md P2 and index D17 ("all ending in
`limit`" with a `which` field): the reason is scope, lesson 2. If the trial shows the list of reserved words is too
long (index C10), fall back to one `limit` with a closed `which` and give up routing money apart from counts. 65%.

**P2. Where each is written.** A send carries count and time. A start carries money and its own time.

```
-> b.fix max 2 within 30m          // route suffixes: count, then time
build --budget 4usd --within 1h    // start args (placeholder: --within for a life)
land-ticket --budget 5usd --within 2h as l
```

`within` on a send is "the answer to this message is due"; the answer is keyed (flow-delivery.md) and a late one is
dropped. `max` stays settled. The sheet gains three sentences: what each word limits, its reserved answer, and that
nothing unlimited can be written. Agrees with flow-hitl.md P4 (`--within`), flow-gates.md (`max 10` on a family, which
also ends in `limit`). 70%.

**P3. A declaration names its meters.** A program that spends says so in JSON, and the flow reads only this:

```json
{ "args":    { "budget": { "type": "integer", "format": "usd" } },
  "outputs": { "spent":  { "type": "integer", "format": "usd", "role": "progress" } },
  "meters":  { "usd": { "kind": "sum", "ceiling": "budget", "reading": "spent" } } }
```

Money is an integer in the smallest unit (the yellow paper prices gas as a scalar number of Wei; the Claude SDK's float
`total_cost_usd` is the thing to avoid). The `format` word is the unit; two words never add and never convert (flow-enduser.md, refuse
silent conversion). `kind` is `sum` (money, tokens, turns) or `deadline` (shared time). A set meter such as files
touched is not supported in v1: the program takes an ordinary arg such as `--max-files 20`, enforces it, and answers
its own case. The meters list joins the declaration digest, like `needs` (flow-caprouting.md P1). 70%.

**P4. Pool, share, name.** A call's `--budget` is a pool. Each step's literal `--budget` is a share drawn from it at
the step's first start. The share belongs to the name `as b`, not to a life, so a restart spends from what is left
(settled leaning: one name is one process for the run). Leftover returns to the pool at the end. A meter arg is
move-only: `fabsh/meter-arg-copied` (error) when `$budget` reaches two steps. Passing `$budget` whole to one inner call
is fine and is how wrappers compose. No percent and no "the rest": both compute a value, and the shape rule
(flow-algebra.md) allows a value only to fill an arg or pick a case. A deadline is passed as time left at each start
(gRPC), computed from one absolute time stored in flow memory. A call's pool or deadline ending ends the whole call and
the caller hears `l.over` or `l.timeout`. Agrees with flow-choreography.md (one coordinator, run ends `done`,
`stopped`, `stalled`). 70%.

**P5. What the checker proves.** All counting, all on flow data (the checker is `fabsh/check`).
- *Sends bound* (tier 1, about 120 lines). Delete capped routes; the rest must be acyclic (already
  `fabsh/uncapped-cycle`, flow-algebra.md P3). Then take the least fixed point of: sends into an input are the sum of
  its routes' fires; a capped route fires at most `min(cap, source messages)`; sends out of one step never exceed its
  messages. Printed as "at most 6 sends". A family multiplies by its ceiling. A script call multiplies its callee's
  published bound. This replaces the written run cap `moves 20` (flow-line-prior-art.md, flow-agents.md D17) with a
  derived number; a written `moves` can only lower it. Mildly conflicts with those two files.
- *Money floor* (about 70 lines). Sum of literal shares, times family ceilings, is the script's floor, published in its
  declaration. `fabsh/budget-below-floor` (warning) at a call site whose literal pool is under the callee's floor,
  naming the first step that would be refused. An error only when no step can start.
- *Handlers are funded* (about 30 lines). `fabsh/over-handler-unfunded` (error): a route out of `over` or `limit` into a
  step whose declaration has a meter.
- *Waits* (about 60 lines). `fabsh/within-beyond-outer` (error) when an inner `within` exceeds its call's; a warning
  `fabsh/deadline-can-fire` when the longest path of written waits, with caps counted, exceeds the call's deadline or
  includes a step with no `within` (the host ceiling is printed as an assumption). Every gate member has an end time.
- *Verdict* has the three parts from flow-algebra.md P6: proved (sends, floor), assumed (host ceilings, meters trusted),
  left to the run (real spend, real time).

Agrees with flow-patterns.md (every cycle capped, a routed cap answer) and flow-caprouting.md (proves coverage, not
holding). 85% on counting; 60% on the waits warning being worth its noise.

**P6. Tier 2 adds no clock.** Every `limit`, `over` and `timeout` is an ordinary case a step may give at any point
after its send. The existing step function handles them (flow-patterns.md lesson 7: check the runner's own function).
Money and time are not state. The verdict says so. This cannot prove that a timeout fires after a normal answer would
have, and does not try. *Agrees with* flow-familycutoff.md (widths unchanged). 80%.

**P7. Runner.** Counters, ledger readings per name, and the absolute deadline live in States, so a restart cannot count
twice (flow-delivery.md). A deadline firing is a recorded event: replay is a fold and never reads a clock
(flow-agents.md D18). A step over its share is interrupted; once exhausted it answers every later message `over` at
once and spends nothing (Wasmtime's zero fuel). A meter whose first answer carries no reading is
`error { kind: bad-answer }` (fail closed). `timeout` and `over` carry the last progress fields, so the route can say
what was done. About 250 lines. Needs: can a Program handler be interrupted (Effect can, `Effect.timeout` does)?

**P8. Who counts money.** The flow's check is the declared `spent`, "at least". A host that holds the model key should
mint a key with the share as its ceiling and let that key refuse, so a lying program cannot overspend. Keep the number
out of `needs`: `needs` compares by equality (flow-caprouting.md P1), a ceiling needs `<=`. That is topic `hostgrant`.
Open, 50%.

**P9. End line.** Add meters beside the route uses and drops (flow-enduser.md P6): spent of pool with "at least" when
over, minutes of deadline, `red 2 of 2`, late answers dropped, and "pushes stay". 80%.

**P10. Law tests.** (1) The static sends bound is at least tier 2's worst on every corpus flow, and equals it on the
running example (my toy did). (2) Conservation: granted equals spent plus returned, through restarts. (3) A restart
never extends a deadline or a share. (4) A repeated answer never consumes a cap. About 120 lines.

**P11. Open, not proposed.** A step reading its remaining budget (LangGraph does; calf argues against). A per-input
cost declaration (Nomos), which is an author's claim. Pooling a set meter such as files touched. A `wait` knob.

## What this cannot tell us

- **Learnability.** Nothing here measured whether a person learns three limit words in 15 minutes, or whether `max 2`
  reads as per run or per push. The first-contact trial (flow-usability.md, index decision 27) should test both.
- **Real spend.** No model ran. The overshoot numbers in the trace are invented. The Claude SDK says the real overshoot
  is up to one response plus running subagents; I know no typical size.
- **Tier 2 cost with routes that continue.** My toy routes the new answers to `stop`. A real flow routes `over` to a
  person, which adds real states. Unmeasured.
- **Bound tightness on real flows.** Two toys only. A real flow with gates and families may need the LP I skipped.
- **Whether a Program handler can be interrupted** and whether a gateway can enforce a per-step key. Both are host
  facts, not language ones.
- **Clock behavior.** I assume one flow-host clock. Several hosts, or a flow resumed on another machine, change that.
- **Money units across providers.** Cached tokens, batch discounts and price changes make `usd` an estimate; the
  Claude SDK says as much. A program in another language may meter differently.

## Sources not read, or read only in part

No page went through a summarizing fetch. I downloaded each file and converted it to text myself (`pdftotext`, a small
HTML stripper), then read the passages cited. Web search was used only to find URLs.

Read in part (abstract, introduction and the cited passages only): [Quantitative Type Theory](https://bentnib.org/quantitative-type-theory.pdf),
[I Got Plenty o' Nuttin'](https://personal.cis.strath.ac.uk/conor.mcbride/PlentyO-CR.pdf), [Linear Haskell](https://arxiv.org/abs/1710.09756),
[Resources (Move)](https://arxiv.org/abs/2004.05106), [Granule](https://www.cs.kent.ac.uk/people/staff/dao7/publ/granule-icfp19.pdf),
[calf](https://arxiv.org/abs/2107.04663), [multivariate analysis](https://www.cs.yale.edu/homes/hoffmann/papers/HAH12Toplas.pdf)
(abstract only), [C4B](https://cs.yale.edu/flint/certikos/publications/ccrb.pdf) (abstract and introduction),
the [AARA survey](https://www.cambridge.org/core/services/aop-cambridge-core/content/view/9A47A8663CD8A7147E2F17865C368094/S0960129521000487a.pdf/two-decades-of-automatic-amortized-resource-analysis.pdf),
[Nomos](https://arxiv.org/abs/1902.06056), the [yellow paper](https://ethereum.github.io/yellowpaper/paper.pdf)
(validity, execution and halting sections), [timed automata](https://homes.cs.aau.dk/~srba/courses/MCS-07/TA.pdf)
(abstract), the [Uppaal tutorial](https://homes.cs.aau.dk/~bnielsen/TOV07/material/uppaal-tutorial.pdf) (invariant
section), [timed multiparty session types](https://mrg.cs.ox.ac.uk/publications/timed-multiparty-session-types/CONCUR14.pdf)
(abstract, feasibility, wait-freedom, related work), [timed monitoring](https://arxiv.org/abs/1408.5979) (abstract,
violation handling).

Read in the part I cite: the HTML and source pages for Marlowe, Temporal, Step Functions, gRPC, Kubernetes Jobs, the SRE
chapter, Claude Agent SDK loop and cost pages, OpenAI running agents, LangGraph graph API, LiteLLM budgets, Wasmtime
`Store`, EIP-150, Effect `Effect.ts` and `Schedule.ts`, the Inngest `network.ts`, the LangGraph `is_last_step.py` source and
the building-agents essay.

**Not read:** the original linear logic paper, the survey chapter on substructural type systems, the LICS 2018
resource-aware session types paper (known only through the survey and Nomos), the Resource Aware ML tool and its
manual, the Marlowe papers and its Isabelle proofs (so I cannot say what its static analysis proves; I only read the
guide), EIP-1559 and the fee market, Solana's compute budget, Idris 2's multiplicities, the Anthropic API spend-limit
and rate-limit pages, and Finagle's retry budget beyond a search snippet. I took the earlier files' settled facts
(reserved answers, `max`, keyed answers, late answers dropped) as given and did not recheck their sources.
