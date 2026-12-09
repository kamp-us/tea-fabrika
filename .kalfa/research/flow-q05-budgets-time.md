---
summary: "q05: a cap is a literal bound the checker counts and the runner enforces, never a default; hitting one ends in a reserved answer named by what ran out (count, time, money), a deadline is one instant minted once and passed on as time left, and money is enforced only by whoever holds the meter."
---

# q05: how caps, budgets, deadlines and timers are written, checked and enforced, and how a hit becomes an answer

Written 2026-12-08 for the systematic review. Built on the files the evidence map names and on two gap reads,
[flow-gap-enforce.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-enforce.md) and [flow-gap-racetimeout.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gap-racetimeout.md). The `capshape` gap
was not read. Every spelling below is a placeholder.

## Question

How are caps, budgets, deadlines and timers written, checked and enforced, and how does hitting one become an answer a
route must handle?

## Answer

1. **Three things run out: a route's count, time, and spendable stuff (money, tokens).** Each hit ends in a reserved
   answer named by what ran out (`limit`, `timeout`, and a proposed `over`), handled at the route table of whoever
   started the work. An unrouted one stops the flow and names the step.
2. **No bound means refused, never unlimited.** Count and time sit on a route (`max 2`, `within 30m`). Money is a
   `--budget` arg on a step start, split from the caller's pool and never copied. Every cycle must cross a capped route.
3. **The checker only counts.** A sends bound and a money floor are sums and mins over literal caps. Time adds no clock
   to the check: a `timeout` may fire any time after its send.
4. **The runner enforces time with Program's durable timer.** A deadline is one UTC instant minted once, fired late
   once and never early. The firing carries the instant it was set for. A step gets time left, never the instant.
5. **Order after an outage comes from the record, not from the timer.** Program fires due timers before waiting
   messages. So the flow, before it records a timeout, should hear the answers that reached the Ledger by `due`, and a
   tie goes to the answer. Program's own law stays as it is.
6. **Money is enforced only by whoever holds the meter.** A program's own `spent` is a claim and shows as "at least".
   The host mints a key whose ceiling is the share where a provider allows it, or makes the calls itself. The runner
   cannot cut one step and keep its process, so an `over` ends the step's process or comes from the handler itself.

**Certainty: moderate.** Parts 1, 3 and 4 rest on at least two independent A to C sources that agree, checked at the
source (the yellow paper and EIP-150, Program's source, Effect's source, two small count runs). Part 2's "refuse, never
default" rests on D docs plus one B source read as a warning. Part 5 rests on B code reads of three engines that agree
on record order, but the step that their servers record the timer at `due` is D only, and the drain rule is our own
idea. Part 6 rests on one B source read and one small run plus D docs; nobody ran a real key to its ceiling.

## Evidence

Stance: steal means build on it, avoid means do not repeat it, open means not known yet.

| Claim | Source | Grade | File | Stance |
| --- | --- | --- | --- | --- |
| A wait with no end is rejected, not defaulted: if you set neither timeout, the service rejects the activity; and fail closed: a store starts with 0 fuel and traps at once | [Temporal, Detecting Activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures), [Wasmtime Store](https://docs.wasmtime.dev/api/wasmtime/struct.Store.html) | D | flow-budgets.md | steal |
| Default unlimited is the trap: `maxIter` 0 means no limit, and a hit cap is silent | [Inngest agent-kit network.ts](https://github.com/inngest/agent-kit/blob/main/packages/agent-kit/src/network.ts) | B | flow-budgets.md | avoid |
| A cap hit is a value in the result, named by what ran out: `error_max_turns` and `error_max_budget_usd` | [Claude Agent SDK, agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop) | D | flow-budgets.md | steal |
| A timeout is in the type, `Effect<A, E \| TimeoutError, R>`, and the source effect is interrupted | [Effect.ts](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/Effect.ts) | B | flow-budgets.md | steal |
| Out of gas is reported to the spawning environment, which deals with it separately | [Ethereum yellow paper](https://ethereum.github.io/yellowpaper/paper.pdf) | A | flow-budgets.md | steal |
| A cap's handler needs its own reserve: a child gets at most all but one 64th of the caller's gas | [EIP-150](https://eips.ethereum.org/EIPS/eip-150) | A | flow-budgets.md | steal |
| Money is affine: a resource is used at most once, potential is never duplicated, leftover gas returns to the sender | [Linear Haskell](https://arxiv.org/abs/1710.09756), [Nomos](https://arxiv.org/abs/1902.06056) | A | flow-budgets.md | steal |
| An uncapped data-dependent cycle is where analysis dies; the workaround is an upper bound per arc | [Token Flow Model](https://ptolemy.berkeley.edu/publications/papers/93/tokenFlowICASSP93/tokenFlowICASSP93.pdf) | A | flow-algebra.md | steal |
| The count bound is a least fixed point of sums and mins; exact on one toy (6 and 6), one too high on another (4 against 3) until one joint rule | Two scratch runs described in flow-budgets.md (not kept) | B | flow-budgets.md | steal |
| With only upper bounds on a wait, "a timeout may fire any time after its send" is sound, so no clock is needed in the check | [Timed multiparty session types](https://mrg.cs.ox.ac.uk/publications/timed-multiparty-session-types/CONCUR14.pdf) | A | flow-budgets.md | steal |
| The outermost cap wins: a Job's deadline takes precedence over its retry limit | [Kubernetes Jobs](https://kubernetes.io/docs/concepts/workloads/controllers/job/) | D | flow-budgets.md | steal |
| Cross a boundary with time left: gRPC turns a deadline into a timeout with elapsed time deducted, so clock skew cannot matter | [gRPC Deadlines](https://grpc.io/docs/guides/deadlines/) | D | flow-timers.md | steal |
| A timeout says the caller stopped waiting: `DEADLINE_EXCEEDED` may come even if the work completed | [gRPC status codes](https://github.com/grpc/grpc/blob/master/doc/statuscodes.md) | D | flow-timers.md | steal |
| Program's `Timeout` is `{ ref, at }`, the point it was set for, never the time it fired; due means `at <= now` | [timers.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/timers.ts#L9-L10) | B | flow-timers.md | steal |
| Program fires every due timer before any waiting message, at boot and after each step | [process.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/process.ts#L543-L560), [timers.test-support.ts law T3](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/laws/timers.test-support.ts#L454-L496) | B | flow-gap-racetimeout.md | avoid for a flow |
| Temporal applies signals before timer fires in one activation, and its history is one ordered list | [sdk-core workflow_activation.proto](https://github.com/temporalio/sdk-core/blob/HEAD/crates/protos/protos/local/temporal/sdk/core/workflow_activation/workflow_activation.proto) | B | flow-gap-racetimeout.md | steal |
| Restate's `orTimeout` attaches the promise before the sleep, so a tie goes to the awaited answer | [Restate promises.ts](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/promises.ts) | B | flow-gap-racetimeout.md | steal |
| Azure takes history events one at a time, in order; `when_any` returns the first to complete | [durabletask-python worker.py](https://github.com/microsoft/durabletask-python/blob/main/durabletask/worker.py) | B | flow-gap-racetimeout.md | steal |
| A late callback gets `TaskTimedOut`: the sender is told at once | [AWS SendTaskSuccess](https://docs.aws.amazon.com/step-functions/latest/apireference/API_SendTaskSuccess.html) | D | flow-gap-racetimeout.md | steal |
| The Ledger keeps its own clock per entry (`arrivedAt`); `sentAt` is the writer's | [Entry.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/src/Entry.ts#L58-L68) | B | flow-gap-racetimeout.md | steal |
| Every ask must end, and silence must not mean yes: by default a wait for an event never ends; race a durable timer | [Azure Durable Functions, external events](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-external-events) | D | flow-hitl.md | steal |
| A restart policy counts again from zero, so it bounds neither time nor cost | [supervise.ts](https://github.com/kamp-us/tea-fabrika/blob/8ebecbdc0/kalfa/program/src/internal/supervise.ts#L120) | B | flow-programlife.md | avoid |
| A hard stop interrupts the step in flight and drops its writes; no call cuts one step and keeps the process | [Program failures reference](https://github.com/kamp-us/tea-fabrika/blob/110d87e5f557530f31c15785c1fa7f97065d1e27/kalfa/program/docs/reference/failures.md), `registry.ts`, and a search of `src` | B | flow-gap-enforce.md | open |
| An interrupt closed the connection only when the tool passed the abort signal (2 requests, 1 closed early) | Small local run described in flow-gap-enforce.md | B | flow-gap-enforce.md | steal |
| A door that reserves the worst case refuses before the provider; without its database the cap fails open; a refusal can carry limit and spend | [LiteLLM budgets](https://docs.litellm.ai/docs/proxy/users), [OpenRouter limits](https://openrouter.ai/docs/api-reference/limits) | D | flow-gap-enforce.md | steal |

Distinct primary sources in the table: 30, counting our two small runs (the count run and the abort run) as one source
each.

## What we verified

I picked the claims the answer leans on most and read each at its source on 2026-12-08.

1. **Held. Program fires due timers before waiting messages, and a firing carries the set point.** In `timers.ts` at
   `0a441d288`: `Timeout = Schema.TaggedStruct("timeout", { ref, at })`, commented "the point it was set for, never the
   time it fired", and `due` filters `timer.at <= now`. In `process.ts`, `fireDue` loops until no timer is due,
   reading the `Clock` before each, and the comment says the timers that fell due while down fire "before any new
   message"; `then` runs `fireDue` after every handled message. Source: the checkout of
   [kamp-us/tea-fabrika](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/process.ts#L543-L560).
2. **Held. A cap hit is a named result, and enforcement overshoots.** The agent loop page lists result subtypes
   `error_max_turns` and `error_max_budget_usd`, and says spend "can therefore pass the cap by up to the cost of that one
   response, plus anything that subagents still running at that moment spend before they stop. Leave headroom for
   this." Source: [Claude Agent SDK, agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop). Note: the
   page now also says spawning a subagent past the cap fails with `Budget limit reached` and running background
   subagents are stopped; this narrows the overshoot but does not change the claim.
3. **Held. A wait with no end is refused.** The page says "If you set neither timeout, the Temporal Service rejects the
   Activity." Source: [Temporal, Detecting Activity failures](https://docs.temporal.io/encyclopedia/detecting-activity-failures).
4. **Held (extra). Time crosses a boundary as time left, and a cap handler keeps a reserve.** gRPC: "gRPC converts the
   deadline to a timeout from which the already elapsed time is already deducted. This shields your system from any
   clock skew issues." EIP-150: a call gets "all but one 64th" of the parent's gas. Sources:
   [gRPC Deadlines](https://grpc.io/docs/guides/deadlines/), [EIP-150](https://eips.ethereum.org/EIPS/eip-150).

No claim failed, so no research file was corrected.

## Conflicts

**Resolved here.**

- **Budgets P7 says the runner interrupts a step over its share.** The enforce gap read Program's source: a hard stop
  ends the whole process, and no call cuts one step and keeps it (B, read; an absence found by search). Resolved: P7 as
  written cannot be built on today's Program. The `over` comes either from the handler racing its own calls, or from
  the runner killing the process and answering `over` for that name. Lean the kill, as the gap file does, 60%.
- **"Timers first" against "an answer in time wins" (index C87, timers P4).** Resolved in direction, not in method.
  Temporal, Restate and Azure all decide by record order, and none puts a ready timer ahead of a ready message by rule
  (B reads). Program's timers-first law is right for one process and stays. The flow drains by the Ledger's
  `arrivedAt <= due` before it records a timeout. The gates rule (late means a closed round) still decides which round
  an answer belongs to; the clock enters only at that one point.
- **"Ledger stamp" in timers lesson 4 and C87.** The Ledger's glossary uses "Stamp" for something else. The field is
  `arrivedAt`. A naming fix, no design change.
- **Budgets P8, "the host mints a key whose ceiling is the share".** Yes as the v1 rule where the provider or gateway
  can mint such a key by API (OpenRouter, LiteLLM, D). No for Anthropic direct, Cloudflare as a hard wall, and cloud
  billing, which are late or account-wide. Where the answer is no, the host makes the calls itself.

**Open, for the owner.**

- **One cap answer or three** (budgets P1 against flow-agents.md P2 and index D17; C48, Dec 58). The `capshape` gap was
  not read, so the evidence is D docs and the files' own reasoning. Decision 1 below.
- **A derived sends bound or a written run cap** (budgets P5 against flow-line-prior-art.md, flow-agents.md D17 and
  flow-patterns.md P2; C49, Dec 60). The ruling comment on
  [issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) lists as open "one per route
  (`max 3`) and one per run". Not overruled here. Decision 2 below.
- **The drain needs every output.** The ruling comment records, from an earlier ruling, that a newer output replaces
  one the parent has not taken, and lists as open whether a flow should hear every output. The drain before timeout
  works only if the flow hears the step's answers in order. Decision 3 below.
- **Time left at every start and restart** (budgets P4, timers P3) may clash with "args are fixed at start", which the
  budgets file calls settled. I did not find that phrase in the ruling comment. If it is a ruling, time left must be
  passed once, at the first start, and a restart reads `due` from memory instead.
- **Time zone or offset** (hitl P4 against timers P1; C82). Lean timers: `Z` or an offset only, the shell turns a local
  time into an offset. 75%.
- **Where the deadline lives** (budgets P7, flow memory as States, against timers P1 and P2, an instant in the record
  with memory as a fold; C63). The ruling comment leans "memory is States". Not overruled.
- **A cap's uses on a retarget** (migratememory, keyed on the send tuple, against namedkeys, keyed on the route; C84).
  Lean the route, 60%.
- **`due` from Program's `Clock` or from the Ledger's `arrivedAt`.** The second puts both sides of the drain's compare
  on one clock. Not checked whether they are one clock on each host.
- **A default limit across runs** (autooff P2, a platform default of 3, against index lesson 18, no limit by default;
  C86). Lean: `fabsh save` refuses a missing limit and hints one, 60%.

## Rules for @kalfa/flow

Every spelling is a placeholder.

1. **No spelling means "no limit".** A cycle with no capped route, an ask with no end, or a money step with no share is
   refused by the checker, never defaulted. A host ceiling is printed as an assumption. Certainty: moderate.
2. **A cap hit is a reserved answer named by what ran out:** `limit { route, uses, max }`, `timeout { after, due }`,
   `over { meter, cap, spent, counted }`. It is handled by the route table of whoever started the work. An unrouted
   one stops the flow and names the step. Whether this is three answers or one with a field is open (Decision 1).
   Certainty: moderate on named answers, low on the shape.
3. **Count and time on a route, money on a start:** `-> b.fix max 2 within 30m`, `build --budget 4usd as b`. A
   `within` on a send means the answer to this message is due. Certainty: low (no system writes a cap on the line
   between two steps; the 15 minute test has not run).
4. **The checker counts.** Delete capped routes; the rest must be acyclic (`fabsh/uncapped-cycle`). Then the sends
   bound is a least fixed point of sums and mins over literal caps, printed as "at most N sends". A callee publishes its
   bound and money floor so a caller never opens its body. Certainty: moderate (A source on the hazard, two toy runs).
5. **Time adds no clock to the check.** Every `timeout` may fire any time after its send. No cross-step time compare.
   A warning when written waits along the longest path exceed the call's deadline. Certainty: moderate (one A source,
   untested on a built checker).
6. **Money is move-only.** A pool splits into literal shares, one per step name. A meter arg reaching two steps is an
   error (`fabsh/meter-arg-copied`). The share belongs to the name, so a restart spends what is left. Leftover returns
   at the end. Granted equals spent plus returned. Certainty: moderate.
7. **A cap's handler is funded.** A route out of `over` or `limit` may not start a step with a money floor
   (`fabsh/over-handler-unfunded`). A start that asks for more than the pool has is refused with `over`, never
   clamped. Certainty: moderate.
8. **A deadline is one UTC instant, minted once through Program's durable timer**, kept with the run, fired late once
   and never early, and its firing is a recorded entry that carries `due`. Replay reads entries, never a clock. Never
   store a monotonic reading. Certainty: high (Program's source and Effect's cluster source agree; checked).
9. **A step gets time left, never the instant,** floored at zero; a start with none left is refused. The outermost
   deadline wins and the caller hears it once as the call's `timeout`. Certainty: moderate (D sources agree).
10. **Before recording a timeout, hear the step's answers that reached the Ledger by `due`, in record order, up to the
    first that closes the wait.** A tie goes to the answer. Leave Program's timers-first law alone. Certainty:
    moderate, and it needs Decision 3.
11. **A late answer is kept in the record, shown in the trace, and never makes a second decision.** A `timeout` from a
    person is never a yes. Certainty: moderate.
12. **Money is enforced by whoever holds the meter.** Tiers per step, printed at start: `claim` (the program's word),
    `key` (the host minted a provider key whose ceiling is the share), `host-sends` (the host makes each call). A door
    refusal is a typed tool error mapped to `over`, never a defect. A meter with no reading fails closed. Overshoot
    shows as "at least". Certainty: moderate on the rule, low on per-provider facts (docs only, no run).
13. **The runner cannot cut one step.** On `over` the runner kills the step's process and answers `over` for that name,
    or the handler races its own calls and answers `over` itself. Host tools pass Effect's abort signal to the call.
    Certainty: moderate (source read and one small run).
14. **A restart policy is not a bound.** A restart never resets a share or extends a deadline; the round needs its own
    `within`, and a spend cap is the only cost bound. Certainty: moderate.

## Decisions only the owner can make

1. **Should a hit cap be three reserved answers (`limit`, `timeout`, `over`) instead of one `limit` with a `which`
   field?** Recommend yes. Why: a spent route cap is local and an empty money pool is not, so a route often wants to
   handle them apart, and every system read keeps the names apart (Claude SDK, Kubernetes). Cost: two more reserved
   words to learn. How sure: 60%; the `capshape` read and the first-contact trial could flip it.
2. **Should the checker derive the run's sends bound, with a written per-run cap allowed only to lower it?** Recommend
   yes. Why: every cycle is already capped, so the bound is a cheap count, and a derived number cannot be set wrong.
   It answers the open "one cap per run" in the ruling comment without a new required word. Cost: about 120 lines, and
   a person must read a printed bound instead of a number they wrote. How sure: 65%.
3. **Should an answer that reached the Ledger by the deadline beat a timeout the flow hears later, which needs the
   flow to hear every output in order, not only the newest?** Recommend yes. Why: otherwise a person who answered at
   11:59 gets `timeout` after a host outage, and Temporal, Restate and Azure all decide by record order. Cost: about 70
   lines and a cut test, plus the open "hear every output" question. How sure: 65%.

## What would change this answer

- A `capshape` read showing that typed-error systems with one timeout type and a kind field (Temporal's `TimeoutType`)
  route as well and version better than separate names would flip Decision 1.
- A first-contact trial where people misread `max 2` as per push, or cannot learn three limit words in 15 minutes.
- A real flow with gates and families where the sum-and-min bound is far too loose, which would bring back a linear
  program or a written run cap.
- A run of a real provider key at its ceiling showing a large overshoot, or a provider that keeps billing after a
  disconnect; either weakens the `key` tier.
- Temporal's or Azure's server recording a timer's firing only when a worker polls; then their order is "heard time"
  and support for the drain rule gets weaker.
- A ruling that args are fixed at start, which would move "time left" to the first start only.

## Limits

- The `capshape` gap was not read. The one-or-three choice rests on D docs and the files' reasoning.
- No real model, provider key or engine ran. Overshoot sizes are the docs' words or our arithmetic. The tie behavior in
  Temporal, Restate and Azure is from code reads, not a run.
- The count bound was tested on two toy flows only, and tier 2 cost with a route out of `over` to a person is
  unmeasured.
- Program facts are from `main` at `0a441d288` and `110d87e5f`. The new `Build.toLayer` API on the prototype branch
  was not read, so handler facts are about the runtime under both.
- Whether Program's `Clock` and the Ledger's `arrivedAt` are one clock on each host is not checked.
- Learnability of any of these words is untested.
- flow-hardware.md may still be in progress; no read on hardware or PLC gates was made.
