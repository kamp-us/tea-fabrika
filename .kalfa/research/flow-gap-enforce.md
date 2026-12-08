---
summary: Can the runner cut a Program handler that is mid-call, and what enforces a money share for a step that is not an Effect program with no gateway the flow controls, read from our program source, a run, per-key spend ceilings (LiteLLM, Anthropic, Cloudflare, OpenRouter), cloud billing kill switches (AWS, GCP) and gas meters (EIP-1559, Solana).
---

# Who enforces a money share, and can a running handler be cut

Read on 2026-12-08. Every spelling of ours is a placeholder. Question q05, gap read for the budgets file
([flow-budgets.md](flow-budgets.md) P4, P7, P8, lessons 6 to 8), the tiers in [flow-hostgrant.md](flow-hostgrant.md)
(lesson 11, P1) and `host-sends` in [flow-closing.md](flow-closing.md). I did not overrule any settled ruling.

## The answer first

**1. Can a running handler be interrupted? Yes, but only the whole process, not one step.** A hard stop interrupts the
step in flight "at once, its writes are dropped, and nothing is shown or reported"
([failures](https://github.com/kamp-us/tea-fabrika/blob/110d87e5f557530f31c15785c1fa7f97065d1e27/kalfa/program/docs/reference/failures.md)).
The runner has no call to cut one step and keep the process: `Process.exit(pid, "kill")` ends the process as `killed`
and a supervised process ended by a signal is not restarted; `terminateChild` lets the step in flight finish first. A
step that interrupts itself is a defect that ends the process. So a typed `over` from inside the handler is the only
way to cut a call and keep the process alive. Whether the call itself stops depends on the tool: I ran it, and an
interrupt closed the connection only when the tool passed Effect's abort signal to `fetch`.

**2. What a cut does to a half-spent step: the program forgets, the meter does not.** The step keeps no writes. A tool
use that was cut keeps no answer and runs again with the same key. The money the cut call spent is in no journal. So
the program's own `spent` is "at least", and a restart can spend the same call twice. Only a meter outside the step
sees the truth. This is the strongest result, and it backs flow-budgets lesson 6.

**3. Who enforces a share for a step that is not an Effect program, with no gateway the flow controls?** Only a party
holding the meter, and there are three: (a) a provider or gateway key the host minted with a ceiling, (b) the host
itself when it makes the call (`host-sends`), (c) nobody, at tier `claim`. Cloud billing meters (AWS, GCP) are hours
late and account-wide, so they are a backstop, not a share. A step's own count, the Claude SDK's included, is a claim.

**4. Does "the host mints a key whose ceiling is the share" hold? Yes, as the v1 rule, with limits.**
- Yes where a key can be made by API with a ceiling and the door refuses before the provider: OpenRouter (key limit,
  read) and LiteLLM (virtual key `max_budget`, read, self hosted, needs its database).
- No for Anthropic direct: spend limits are per workspace, monthly, and the page I read sets them in the Console. The
  Spend Limits API is for Enterprise members only.
- No for Cloudflare as a hard wall: the bucket comes from a header the caller sets, unless Cloudflare Access names the
  caller. Cloudflare says concurrent requests can pass the limit.
- No for AWS and GCP billing: budget data refreshes up to three times a day, 8 to 12 hours apart (AWS).
- Where the answer is no, the host holds the provider key itself and counts (`host-sends`), or routes through a yes.

**How sure.** Moderate (about 65%) on the yes: several D sources agree (LiteLLM, OpenRouter) and nobody ran a real key
to a ceiling. 85% that a step's own count cannot be the enforcer. High on process-level interruption (source, test
file and a run agree). Moderate on "no per-step cut" (an absence I checked by searching the non-test files in `src`). Budgets P8 moves from
50% to about 65%.

**Cost.** About 250 lines and 8 to 10 agent hours on top of budgets P7: a money door per provider (key mint, reading,
refusal to `over`), the kill path, the tier word. No model run is needed for tests; a fake door is enough.

## Method

Fixed before reading: three source groups from the brief, one claim per source, grade by the rubric, no page read
through a summarizing fetch. I downloaded each page with `curl`, stripped HTML to text in a scratch folder, and read the
passage each claim cites. Where a site blocked a bot check (Solana's), I read the markdown source of the same page on
GitHub. I ran one small test (Effect 4.2.1, Node 26, a local server, no money). Sources: our program package, one run, and the pages cited below.

## Enforcers, by where the meter sits

Overshoot is how far real spend can pass the ceiling. "Refuse" means the next request is turned away; "cut" means a
running call is stopped. No door meter I read cuts a running call.

| Enforcer | Meter sits | Overshoot | Refuse or cut | What the caller hears |
| --- | --- | --- | --- | --- |
| Step's own count (Claude SDK `max_budget_usd`) | In the program, after each response | One response plus running subagents | Ends the loop | A result subtype `error_max_budget_usd` |
| Task budget (Claude API beta) | In the model, advisory | Unbounded, "soft hint, not a hard cap" | Neither | Nothing; `max_tokens` is the hard limit |
| LiteLLM virtual key | Gateway, with a reservation | About 0 on token-priced routes; lag for unpriced routes, stale counter, or reservation off | Refuse before the provider | An error with `ExceededTokenBudget` text; 503 when unverifiable and fail closed is on |
| OpenRouter key limit | Provider, per key | Not stated; a guardrail budget example in the doc reads "$52.00 of $50.00 used" | Refuse before the provider | 402 or 403 with `limit_source`, `limit_usd`, `spend_usd` |
| Anthropic workspace spend limit | Provider, per workspace, monthly | Not stated | Refuse | 400 `invalid_request_error` for a limit you set; 429 `enforced_spend_limit_reached` for the tier cap |
| Cloudflare AI Gateway policy | Gateway, cost recorded after completion | Concurrent requests can pass the cap; changes take up to 15 min | Refuse | 429, the same code as a rate limit |
| AWS Budgets action (IAM or SCP deny) | Billing data | Hours: refresh up to 3 times a day. AI budgets: minutes | Refuse new requests; running work goes on (Bedrock block) | Not read |
| GCP budget kill switch | Billing notifications | A delay, size not stated; "no guarantee" | Disables billing for the whole project | Services stop |
| EIP-1559 gas | Inside the VM | 0: balance must cover limit times max fee, unused is refunded | Cut at the limit | The transaction halts |
| Solana compute budget | Inside the runtime | 0 inside the limit; the fee is kept on failure | Cut at the limit | The transaction fails, state rolls back |
| `host-sends` (our closing recipe) | In the host, per request | One request, or 0 if the host reserves first | Refuse at the host | Whatever our typed error says |

## Evidence

Stance: steal, avoid or open. Grades by the brief's rubric.

| # | Claim | Source | Grade | Stance |
| --- | --- | --- | --- | --- |
| 1 | A hard stop interrupts the step in flight at once, drops its writes, reports nothing | [failures](https://github.com/kamp-us/tea-fabrika/blob/110d87e5f557530f31c15785c1fa7f97065d1e27/kalfa/program/docs/reference/failures.md), tests G2 and G3 in `Stop.test.ts` (read, not run) | B | steal |
| 2 | A step that interrupts itself is a defect and ends the process | `src/internal/process.ts` `classify`, `src/internal/step.ts` `isTyped` | B | avoid |
| 3 | A typed error in a step is reported and the process goes on; the step keeps no writes | failures, `isTyped` | B | steal |
| 4 | A tool use cut by an interrupt keeps no answer and runs again with the same key | `src/internal/tool.ts` `answerOf`, [about-recovery](https://github.com/kamp-us/tea-fabrika/blob/110d87e5f557530f31c15785c1fa7f97065d1e27/kalfa/program/docs/explanation/about-recovery.md) | B | open |
| 5 | A typed error a tool lists is kept on the journal, so a refusal replays the same way | `src/internal/tool.ts` `runUse` | B | steal |
| 6 | `terminateChild` waits for the step in flight, then kills after the shutdown time (5 s default); `exit(pid, "kill")` ends it at once; a signal-ended supervised process is not restarted | `src/internal/registry.ts` `stop`, [Process](https://github.com/kamp-us/tea-fabrika/blob/110d87e5f557530f31c15785c1fa7f97065d1e27/kalfa/program/docs/reference/Process.md) | B | steal |
| 7 | No call cuts one step and keeps the process | search of the non-test files in `src` for interrupt, kill, cut | B | open |
| 8 | `Effect.tryPromise` makes an abort signal only when the callback takes a parameter, and aborts it on interrupt | `effect/src/internal/effect.ts` 1215 to 1310 (installed 4.2.1) | B | steal |
| 9 | Interrupt with the signal closed the connection early; without it the server finished the answer | my run: 2 requests, 1 closed early, 1 finished | B | steal |
| 10 | LiteLLM budgets need a database and fail open without one | [budgets](https://docs.litellm.ai/docs/proxy/users) | D | avoid |
| 11 | LiteLLM reserves the estimated maximum cost before the request, refuses before the provider, and swaps in the actual cost after; no token price means no reservation | same | D | steal |
| 12 | A stale Redis counter can let spend pass; `fail_closed_budget_enforcement` rejects with 503 when spend cannot be verified | same | D | steal |
| 13 | LiteLLM writes spend to its database in batches (10 s default) | same | D | open |
| 14 | OpenRouter makes a key with `limit` and `limit_reset` by API, using a management key | [management keys](https://openrouter.ai/docs/guides/overview/auth/management-api-keys), [create key](https://openrouter.ai/docs/api/api-reference/api-keys/create-a-new-api-key) | D | steal |
| 15 | An OpenRouter budget block fails "before it reaches a provider", with `limit_source`, `limit_usd`, `spend_usd` | [limits](https://openrouter.ai/docs/api-reference/limits) | D | steal |
| 16 | OpenRouter's in-flight hold is account level and only for some prepaid accounts; the page says nothing of when a key limit is checked | same | D | open |
| 17 | Anthropic workspace spend limits are monthly and set in the Console; 1,000 workspaces by default | [workspaces](https://platform.claude.com/docs/en/manage-claude/workspaces) | D | open |
| 18 | Anthropic's limit you set returns 400; the tier cap returns 429 with no `retry-after`, and SDK retries fail | [rate limits](https://platform.claude.com/docs/en/api/rate-limits) | D | avoid |
| 19 | Anthropic's Spend Limits API is for Enterprise members, not Console organizations | [spend limits API](https://platform.claude.com/docs/en/manage-claude/spend-limits-api) | D | avoid |
| 20 | Task budgets are advisory; `max_tokens` is the enforced limit | [task budgets](https://platform.claude.com/docs/en/build-with-claude/task-budgets) | D | avoid |
| 21 | The SDK checks `max_budget_usd` after responses; spend can pass by one response plus running subagents; cost is a client-side estimate | [agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop), [cost](https://platform.claude.com/docs/en/agent-sdk/cost-tracking) | D | avoid |
| 22 | Cloudflare spend limits are deprecated for policies; cost is recorded after completion and concurrent requests can pass the cap; the actor can come from a caller-set header | [spend limits](https://developers.cloudflare.com/ai-gateway/features/spend-limits/), [policies](https://developers.cloudflare.com/ai-gateway/features/policies/) | D | open |
| 23 | AWS Budgets refreshes up to three times a day, 8 to 12 hours apart; AI cost budgets within minutes | [managing budgets](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html) | D | avoid |
| 24 | AWS blocks new Bedrock requests through an SCP deny at 100 percent, not running work, account level, created from the management account, whose own usage is not blocked | [block Bedrock](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-action-block-bedrock.html) | D | open |
| 25 | GCP's kill switch disables billing for the project, has a delay and no guarantee | [disable billing](https://cloud.google.com/billing/docs/how-to/disable-billing-with-notifications) | D | avoid |
| 26 | An EIP-1559 transaction is admitted only if balance covers `gas_limit * max_fee_per_gas`; the limit is taken up front and unused gas is refunded | [EIP-1559](https://eips.ethereum.org/EIPS/eip-1559) | A | steal |
| 27 | Solana takes the fee first; an exhausted compute limit halts the transaction; only the fee stays | [fees](https://github.com/solana-foundation/developer-content/blob/main/docs/core/fees.md) | D | steal |

## Our program source

Read at commit 110d87e5f on main, where the shipped API is today's pipe. The settled ruling replaces it with
`Build.toLayer`; I did not read the prototype branch, so the handler facts below are about the runtime under both.

**What the runtime does.** A process is a stream. Stopping it is Effect's stopping: end the input (gentle) or interrupt
the fiber (hard), or wrap the run in `Effect.timeout`. Tests G2 and G3 plant mutations (make the step cell
uninterruptible, save in `onInterrupt`) and expect red, so the interrupt-safe step is a tested property. `terminateChild`
ends the input, lets the step in flight finish, and kills after the shutdown time; `registry.ts` `stop` is a timeout
race then `Fiber.interrupt`. `Process.exit(pid, "kill")` is `killed` even when the process traps exits.

**What a cut does to a half-spent step.** Four rules from the docs and `tool.ts`: writes are dropped; a tool answer is
kept before the use ends only for a success or a typed error the tool lists; an interrupt keeps none; the rerun gets the
same key. The key is built from the delivery id and the use number, and the docs say to hand it to the outside service
"as its key for a resend". I read no provider that takes that key as a money guard. Whether a provider bills a request
whose client disconnected is not read.

**Where the cut is not.** A per-step cut needs a new call. Today the only cut that keeps the process is the handler
cutting its own call and failing with a typed error (a race against a budget signal). A handler that calls
`Effect.interrupt` on itself kills the process as a defect.

## The run: does an interrupt stop the call

Effect's `tryPromise` builds an `AbortController` only if the callback has a parameter. I tested that: a local server
answers after 600 ms and counts early closes. Two fibers, each interrupted at 150 ms: one `fetch` with the signal, one
without. Result: 2 requests arrived, 1 closed early, 1 finished. So the runner interrupting a handler is not the same as
the provider stopping work. A tool that ignores the signal keeps spending after the cut. This is a small run, a
connection only, no provider; it says nothing about what a provider bills after a disconnect.

## Per-key ceilings at the door

**LiteLLM** ([budgets](https://docs.litellm.ai/docs/proxy/users)). The most careful door I read. Budgets per key, team
and member; spend is checked "before sending it to the provider"; the estimate uses `max_tokens` or the model's limit,
and is replaced by the real cost after. Three holes it names itself: no database means no cap; routes without token
prices (some image and audio) fall back to recorded spend; a Redis snapshot reloaded older can let a key pass its cap.
Fail closed is one setting. Reading `spend` is by key info; recorded spend lags by the batch write.

**OpenRouter** ([limits](https://openrouter.ai/docs/api-reference/limits), [management keys](https://openrouter.ai/docs/guides/overview/auth/management-api-keys)).
The cleanest caller message: the refusal carries the budget source, the limit and the spend as fields. A key's `limit`
resets daily, weekly or monthly. The page does not say how late the key's own spend is counted. Its in-flight budget is
account level.

**Anthropic** ([rate limits](https://platform.claude.com/docs/en/api/rate-limits), [workspaces](https://platform.claude.com/docs/en/manage-claude/workspaces)).
A key is scoped to one workspace, so a workspace per share is the nearest thing to a share key. Limits are monthly. The
page I read sets a workspace limit in the Console and lists no call to set it, which I take as "not found", not "not
there". The limit you set returns 400, the same class as a malformed request, so a client must match the message prefix.

**Cloudflare AI Gateway** ([spend limits](https://developers.cloudflare.com/ai-gateway/features/spend-limits/),
[policies](https://developers.cloudflare.com/ai-gateway/features/policies/)). Buckets split by `agent_id` or any header
value. A program that sets its own header picks its own bucket, so this is a claim unless Cloudflare Access names the
caller. Fine as a second wall. A gateway token per share might work (service tokens carry `cf.common_name`); I read no
page that says so.

## Billing-data kill switches

**AWS** ([budget actions](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-controls.html)). An action
can apply an IAM policy or an SCP when a budget trips. The data is up to 8 to 12 hours old, so the overshoot is the
spend of that window. AI cost budgets update within minutes and block new Bedrock requests, from the management
account; they do not stop running work. This is a bill guard, not a share.

**GCP** ([disable billing](https://cloud.google.com/billing/docs/how-to/disable-billing-with-notifications)). The pattern:
a budget notification triggers a function that detaches billing. The page warns that resources may be irretrievably
deleted, and "doesn't guarantee that you won't spend more than your budget". Right for a throwaway project per run,
wrong for one step in a flow.

## Meters inside the machine

**EIP-1559** admits a transaction only if the balance covers `gas_limit * max_fee_per_gas`, takes
`gas_limit * effective_gas_price` first, and refunds the unused part. **Solana** deducts the fee first, halts at the
compute limit, rolls state back, and keeps the fee. The two share one shape: the caller names its ceiling in the request,
the door reserves the worst case, the meter is the thing that runs the code, and settle happens after. LiteLLM's
reservation and OpenRouter's in-flight hold are the same shape for tokens. What does not carry over: the revert (a model
call has no undo), and a meter that sees every instruction (a provider sees only requests).

## A trace that tries to break it

Real shape: step `b`, share 4.00, a worst-case reservation of 0.80 a call, a crash mid call, a restart, three calls at
once. The key `K_b` belongs to the name `b`, so a restart reuses it (budgets P4). Two door styles.

| # | Event | Program's own `spent` | Door spend | What happens |
| --- | --- | --- | --- | --- |
| 1 | b starts; host mints `K_b`, ceiling 4.00 | 0.00 | 0.00 | the flow reads the door |
| 2 | call A answers, cost 0.50 | 0.50 | 0.50 | fine |
| 3 | b crashes mid call B; no abort signal reached the connection; the provider finishes, cost 0.60 | 0.50 | 1.10 | the journal kept nothing of B |
| 4 | restart; B runs again with the same key, cost 0.60 | 1.10 | 1.70 | a double spend only the door sees |
| 5 | door has settled 3.60; call C asks, reservation 0.80 | 3.60 | 3.60 | reservation door: 3.60 + 0.80 is over 4.00, refused up front |
| 6 | b hears the refusal as a typed `Over`, answers `over { cap 4.00, spent 3.60 }` | | 3.60 | `over -> stop`; overshoot 0 |

Variant, a door that checks recorded spend only: at row 5, three calls arrive together. Each sees 3.60 below 4.00, all
three are admitted, each costs 0.80, the door ends at 6.00. Overshoot 2.00. My arithmetic, shaped like Cloudflare's "can
briefly exceed": overshoot is at most the calls in flight times the biggest call.

**What it found.** (a) The program's `spent` was wrong twice (rows 3 and 4) and only the door's reading was right. (b)
A restart that reuses the name's key gets the remaining share for free: the door is already the name-keyed ledger the
budgets file asked for. (c) A reservation door refuses a call the real cost would have fit (row 5): the price of
reserving is spare share you cannot use. (d) The reserve in the pool must be sized by door style: about 0 for a
reservation door, calls in flight times the biggest call for a recorded-spend door, and 12 hours of spend for billing
data. The budgets reserve of 1.00 holds for the first style only. (e) The program's cut at row 3 did not stop the call.

## What this means for our language

Every spelling is a placeholder.

**M1. Money has three tiers, printed per step on the start fact.** `claim`: the program holds its own key, nothing
enforces, `spent` is the program's word. `key`: the host minted a provider key with the share as its ceiling and the
program has no other money key. `host-sends`: the host makes each call and counts. The host picks the tier, never the
program. Extends flow-hostgrant.md P1 (it had no money row). *Agrees with* its lesson 11; *refines* flow-budgets P8
(50% to about 65%). The end line repeats the lowest tier.

**M2. The flow reads `spent` from the door when there is one.** The meter declaration gains a source, for example
`"reading": "program"` or `"reading": "door"`. A door reading wins. `over` carries who counted:
`over { meter, cap, spent, counted: "door" | "program" }`. Budgets P1 gives the first three fields; `counted` is new.

**M3. A refusal is a typed tool error, not a defect.** The host's model tool lists `Over` in its error schema, so the
door's 402, 403 or 429 is kept on the journal (evidence row 5) and replays the same. The handler maps it to the answer
`over`. The mapping reads the structured fields where they exist (OpenRouter's `limit_source`) and the message text
where they do not (Anthropic's 400). A 429 without a spend code stays a rate limit. A caller that cannot tell money
from rate fails closed with `error`, not `over`.

**M4. Budgets P7 must change.** P7 says a step over its share "is interrupted" and later answers every message `over`.
The runner cannot cut one step and keep the process. Choose one: (a) the handler races its tool calls against the door's
refusal and answers `over` itself (works for Effect programs); (b) the flow runner kills the process with `kill` on an
`over` reading and answers `over` for that name on its own, since later sends find no process; (c) a new per-step cut
in `@kalfa/program`. (b) needs nothing new and ends the name for good, which matches the move-only share. I lean (b)
for v1, 60%, and (a) as the polite path.

**M5. The checker prints the door's overshoot kind and sizes the reserve by it.** One new word per door in the host
profile: `reserves`, `after`, or `billing`. A check, `fabsh/reserve-below-overshoot` (warning): the pool minus the
shares is under the door's kind. Money at tier `claim` gets `fabsh/money-claim-only` (warning), so nobody reads a
claimed `spent` as a guarantee.

**M6. The ceiling is the share, with the reserve outside it.** Do not set a key ceiling to share minus a guess. Set it to
the share, and keep the reserve in the pool, as budgets lesson 7 says. A start is refused when the door cannot reserve
the call's worst case under the remaining share (`weight_exceeds_budget` is the OpenRouter name for it).

**M7. Pass the abort signal.** The host's model tool must use `Effect.tryPromise` with the signal parameter, with a law
test like my run: interrupt a call and see the connection close.

## What this cannot tell us

- **Real overshoot.** No provider ran. The overshoots above are the docs' words or my arithmetic, not measurements.
  Anthropic and OpenRouter state none for a key or workspace limit.
- **Provider billing after a disconnect.** I know the connection closed, not that the provider stopped billing. A
  streamed answer cut midway is a likely case and not read.
- **Idempotency.** I found no provider that treats our tool key as a money guard, so a restart can double spend.
- **Per-key ceilings by API.** OpenRouter and LiteLLM read from docs, not run. Anthropic's "no API to set a workspace
  limit" is an absence in the pages I read. The Admin API reference may differ.
- **What AWS and GCP tell the caller.** I did not read the error a denied call gets.
- **Non-Effect programs.** Whether the closing recipe keeps a program from using a second key is flow-closing.md's run
  on macOS, not rechecked here; Linux was never run.
- **The new API.** `Build.toLayer` is on the prototype branch, which I did not read.

## Sources not read, or read only in part

No page went through a summarizing fetch. Read in the part I cite: LiteLLM's budgets page (I did not read the virtual
keys page past a search); OpenRouter's limits page and management keys page (the create-key reference only for the
limit fields); Anthropic's rate limits, workspaces, spend limits API (overview only), task budgets, agent loop and cost
pages; Cloudflare's spend limits and policies pages; AWS's budget actions, managing budgets and block Bedrock pages;
GCP's disable billing page text (not the script or Pub/Sub format); EIP-1559 (transaction validity and gas accounting,
not the base fee rules).

**Not read:** Solana's live site (a bot check blocked it; I read the same page's source in a GitHub docs repo, which may
be older), and the Agave source it links; the yellow paper again (I rely on the budgets file's reading); AWS's IAM
action page (the fetch returned only navigation); Anthropic's Admin API pages for workspace spend limits and the Rate
Limits API; Cloudflare's Access and service token pages; LiteLLM's agent budget page; Effect's `Effect.timeout` and
`Scope` sources; `kalfa/program/prototype/` on the prototype branch; and the earlier research files' own sources
(taken as stated).
