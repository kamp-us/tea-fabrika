# fabsh and flow · Outside review

## 1. Verdict

The shell, actors and rooms fit together. I would block shared, unattended runs for now.

The best idea is that a room can grow a program one line at a time.
The risk is that whoever adds a line can change what everyone else has agreed to run.

1. While Ada’s build runs, Noor can add a rule that asks to merge as Ada.
2. A crash can leave a real send behind and forget the decision that sent it.
3. The script can queue two commits for one ticket and report just one success.
4. The checker can print 3 for a loop that runs forever. The 12 in `land.fab` holds until the first question.

First, run one fixed copy of `land.fab` for one person, one ticket and one active commit.
Use the real hosted runner. Save each decision with its outgoing work and who allowed it.
Cut power between any two saves. Check for duplicate work, wrong answers and stray children.
Keep the room shared for talk. Open up shared wiring once changing it cannot borrow someone else's access.

## 2. Findings

**How to read the evidence.** Every file and line reference below is **checked** against this copy. Line numbers start at 1. [D](design/03-decided-since.md) wins over [F](design/01-flow-language.md) and [S](design/02-fabsh-words.md) per D 3–8. I use the new tree and spelling except when discussing the old parser. The three labels `Decided`, `Direction` and `Take` carry different weight. I flag where a conclusion depends on a proposal.

- `P/` is [prototype/](prototype/), `T` is its [supplied trace](prototype/trace.txt). `A1` through `G1` are [my results](notes/results.txt) from [these executable checks](notes/check.mjs). They run the pure parts of the TypeScript, including both counters. T is the authors' run.
- `K/` is [repo/kalfa/](repo/kalfa/), `Pgm/` is [its program/src/](repo/kalfa/program/src/), `L/` is [ledger/src/](repo/kalfa/ledger/src/). A numbered decision is the matching file in [repo/.kalfa/decisions/](repo/.kalfa/decisions/). Older decisions are defenses or integration constraints. A decision alone proves no runtime behavior.
- Other traces are small **predictions**. Where two answers fit, the choice itself is the finding. Fragments omit unrelated declarations and routes. Scores express confidence in my reading. I did not measure failure rates. External comparisons are marked **from memory**.

I use **turn** for one process handling one message, **step** for a named job in a flow, **journal** for the saved history used to recover a process, and **pid** for one life of that process. A **run** may span several lives. An **effect** is work another process or outside service can observe. The **head** is the particular commit being considered.

[Access and irreversible work](#access-and-irreversible-work) · [What can stop the first run](#what-can-stop-the-first-run) · [Choices that change the result](#choices-that-change-the-result) · [Later features and the central claim](#later-features-and-the-central-claim)

### Access and irreversible work

#### 1. A room editor can change what Ada’s running job asks for

**Breaks the design · 97%** — D 22–29,40–48,124–127 (proposed access), F 85–96,158,227–247,269–273, S 37–48. P/fakes.ts:39–43,59–61,72–78,110–114, P/flow.ts:234–248. Check E4.

```text
Ada   ci as ci
Ada   merge as merger
Ada   build --ticket 7 as builder
Ada   @builder: pushed -> @ci.check
Noor  @builder: pushed -> @merger.queue
```

1. Ada sets up a slow build. Both people may add lines to the room's flow. Ada may queue. Give Noor no right to queue at the host, or simply no instruction to do so.
2. Place `pushed(a1)` just before Noor's edit. E4 sends only a check. Place it just after. E4 requests both the check and the merge, **before CI replies**. Both edges fit exactly. Neither person sends into a private step.
3. E4 tests only the routing. Now apply D 40 and F 233. Ada started the build. Both edges are *inside* the room flow, so both forward Ada. A check of Ada at the merger passes. No agent or false identity is needed. With only room-wide `use` there may be no way even to distinguish the two operations at the door.

**Best defense.** Everyone is trusted at first. The host can check the bot's own power. A real queue can refuse an unreviewed head. All three help. The example gets as far as an unintended *request*. Even a legitimate coworker can leave an old route active. The shared room differs from a script Ada chose to run. The proposed rule checks who caused an event and forgets who chose its use. This is a confused deputy, a program fooled into spending someone else's access.

**Small fix.** Treat a route change as a proposal. Save author, exact destinations, allowed operation, field sources and plan version. Each sender opts into that version or a narrower grant. By default a shared route can use only what both installer and sender may do. Check again at the effect. Editing creates a new version. Cost is prompts or blocked automation when people have different jobs.

#### 2. Wrapping a reviewer in a script can change who signs

**Breaks the design · 95%** — D 22–31,40–48,119–127, F 155,221,231–236,262–271, decisions 0026:3, 0029:3.

```text
// In a parent script Ada started
@t7: ready -> @merger.queue
// Inside t7
@reviewer: approved -> ready { head: head }
```

Noor makes the approval. Put the reviewer directly in the parent and `queue` acts as Noor under F 233. Wrap it in `t7`. Now `t7` is both a step of its parent and another flow. The inside-edge reading gives Noor. F 234 gives the parent's starter, Ada. A room flow started by the root may have no human starter at all. In a separate profile the switch is explicit. Ada can repeatedly trigger Noor's `@ada: sent_commit -> @git_buddy.analyzer` even after Ada loses access to the target.

**Best defense.** Noor meant to subscribe, and an event itself grants nothing. That is a perfectly good *different* operation. Read access allows observing data. It cannot by itself explain an enduring grant to act as Noor. The agent-plan ceiling in 0029 also has to survive wrapping.

**Small fix.** A child export keeps the cause and its limits. A separate subscription may act for its installer only by an explicit, revocable grant bound to source id, output shape, target id, action and limits. Record both the trigger and the grant. Never inherit the root's power. Cost is a second kind of subscription and a rule for its lifetime. Test that extracting an inner script cannot change who may pay or write.

#### 3. The older read rule defeats private rooms

**Two rules clash · 99%** — D 55–58,77–84,124–127, F 120,232,240,254, S 110–114. Decision 0076:27–31,37,43–46. L/transport/SignIn.ts:1–4,14–28, L/transport/internal/answer.ts:58–83, L/Ledger.ts:95–126, Pgm/internal/ledgerInbox.ts:131–139.

1. Ada limits room R. A private `fix` with notes goes into an inbox. The shell screen hides it from Noor.
2. Under 0076 a signed-in command client can list streams and read that inbox. The transport forwards reads, follows and lists. Write checks inside an append never see that read. Hiding R's name or serving it by id changes nothing.
3. Even if access was checked when Noor began following R, remove Noor and post again. The next delivered entry needs a decision too. A private error carrying the submitted line has the same problem.

**Best defense.** The older trade was deliberate so operators could diagnose broken apps. F 240 allows a project of fully trusted people. That buys a viable *public* pilot. It cannot promise private words, hidden state or a loser-only refusal on this path. I found a policy conflict. I have no evidence of exposed production data.

**Small fix.** Restrict raw log access to trusted services. Give clients filtered reads, lists, watches, output and error feeds, including a rule for old history, revocation and caches. Bind every stored record to its audience. Keep a separate audited recovery role. Operators now need special access to diagnose a broken app.

#### 4. An agent working for a teammate needs both identities

**Breaks the design · 98%** — D 40–48, F 231–245,251–256, S 119–126,148. K/identity/src/Sender.ts:1–25, K/permissions/src/Proof.ts:6–10,34–48, decisions 0073:3–10,21–27, 0085:7–12, 0113:19–24.

Noor lets Ada use Noor's Scout. Only Ada can read X. Only Noor can read Y. Both can read Z. Ada asks Scout to work in Z. Scout asks a helper. A timer retries the helper. Now a question opens.

- Carry only `agent(Scout, actsFor=Noor)` and the next read can pass for Y. Carry only Ada and X can pass. Dropping the agent marker also makes a proposed answer look human. Only Z is safe to read. The helper must still refuse to answer for a human.
- Merely recording `command` cannot establish a human was there. Decision 0073 names this exact problem. A person saying yes to version 1 of an edge has also said nothing about version 2.

**Best defense.** Identity can stamp the real caller. Permissions has intersections and uncopyable local proofs. Decision 0056:3,13 puts enforcement of the owner's ceiling in each app rule. Decision 0054:11 still attributes an agent's writes to the agent. Neither records the whole delegation. The prototype freely supplies `by` and explicitly says so (P/README.md:56–58). Even an honest authenticated sender alone loses information here.

**Small fix.** Store the initiating request, actual actor and owner, accumulated limits, room, plan and any human approval with the action. A fresh check must satisfy all relevant limits. Keep agent restrictions through helpers. A person can take a *new*, specific action. Bind presence to its exact bytes, target and question id as in 0073/0085, or refuse that operation on unattended clients. Cost is an approval path and more state per request. A local proof object cannot be mailed. Enforce the rule on the object being changed. A normal file write to an agent’s settings must face the same owner and human checks as `config`. Decisions 0075:15–18 and 0078:15–19,30–32 also require care with direct writes that skip the program guard.

#### 5. Permission to start a check may also let someone report the result

**Breaks the design · 96%** (if room `use` suffices) — F 124–141,231,296–301, D 124–127,135–136. Decisions 0052:3–11,34–37, 0113:3–7. Pgm/ViewAdmission.ts:61–82, Pgm/InboxLedger.ts:51–89,97–135, Pgm/Process.ts:251–263, Pgm/internal/machine.ts:159–168,180–196.

```text
@ci check --head a1
     finished(job1, a1, green)    // schematic result, same declared input set
```

The check requests slow work. Somebody who may ask for a check supplies a well-shaped result, or yesterday's real result arrives after a retry. If any valid input with `use` suffices, CI can go green before today's work ends. If only the worker may reply, the sending worker and the user for whom it acts are two different facts. When a timeout wins there may be no new human input at all.

**Best defense.** Decision 0052 already requires checking the answering party. Keep it. Live-name admission checks life. The optional view check verifies shape and bars `timeout`. The optional Program stamp links process and delivery. Supplied metadata survives replay, but a timer step starts with `{}` and a child does not inherit the creating step (Pgm/internal/step.ts:231–237). I found no end-to-end sender chain here. The fake CI omits `Finished` entirely (P/fakes.ts:72–87). This is a test for a future adapter.

**Small fix.** Split public requests, authenticated replies to outstanding work, and runner-only notices. Save a one-use request id with expected worker, run, head, original limits and expiry. Accept one result or timeout against it. Retrieve those limits for retries. Make the same gate cover raw sends and adapters. Cost is tracking unfinished work. It also gives `ps` something real to count.

K/program/GLOSSARY.md:152–157 describes the deferred tool, but Pgm/Tool.ts:53–85 supplies `make`. I found no `Tool.deferred` implementation there.

#### 6. One session per asker stops one leak and leaves two more

**Breaks the design · 96%** (for agent memory) — D 42–48,79–84, F 235,251–258,300, S 119–126. K/agents/GLOSSARY.md:9–16,22–30,54–61, K/identity/GLOSSARY.md:33–43,117–119.

- Monday, Ada and Scout's owner can both read file X. Scout summarizes X in Ada's session in room R. Tuesday, X's owner revokes Ada's access. Wednesday, Ada asks for yesterday's summary. Same agent, person and room, no fresh read of X. Recovery can restore exactly the history now in question.
- Replace Scout with a conventional shared analyzer. Ada gives it private notes. It remembers the most recent notes in process state. Noor sends `summarize` and it emits the notes into R, or they are already in a shared output. Every *new* read can pass. The destination has a wider audience than the source.

**Best defense.** Per-person sessions really prevent Noor from continuing Ada's chat. Revocation cannot erase what Ada already learned. But it can bar future release of previously unseen context. An agent logged in as its owner also needs a restricted work folder and tools. A session key alone doesn't provide those. The Agents glossary treats tool prompts as a courtesy.

**Small fix.** Pin the caller and readable scope to a worker with isolated storage. Reopen it empty or revalidate its retained inputs when that scope shrinks, including owner changes. Give shared processes a fixed data audience. Require explicit permission to publish beyond it. Define who pays for runs already in progress when access or effort changes. Cost is cold starts, less useful memory and fewer generic cross-room services.

#### 7. A send can escape a turn that never finishes

**Breaks the design · 98%** (with the current stand-in) — F 119–123,158,330–332, S 49. P/declare.ts:143–167, P/flow.ts:155–188, Pgm/internal/step.ts:287–319, Pgm/internal/machine.ts:199–204, Pgm/internal/tool.ts:131–174.

```text
on check(a1)     emit green(a1)     fail before saving state
on check(a2)     emit red(a2)
```

1. Start with sequence 6. The stand-in buffers 7 and its event in state and sends 7 to the listener as a tool. The parent can already send a review.
2. Exhaust retries after that send. No successful turn at the producer records 7. The parent has acted on an event the producer cannot replay to a new listener.
3. Run again from 6 with an alternative failure. If general handlers allow a typed failure (an expected error the process continues from), state stays at 6. The next input can send a *different* event 7. A listener that saw the first 7 drops the second. The fake handler type rules out that variant. The underlying runner supports it.

**Best defense.** T 1191–1227 actually retries the same push and the parent hears it once. T 792–801 survives a death between two sends. Those deaths happen after the tool returned, so its answer exists. The harder cases are a permanently abandoned turn and an expected error. Likewise P/declare.ts:150–153 keeps an event on listener loss but supplies no catch-up reader.

**Small fix.** Make `emit` append to the turn's pending writes. Save state, the position consumed, events, outgoing requests and outcome together or none. Publish from that saved list (a durable outbox) with stable ids. On failure either commit an explicit failure outcome or publish nothing from the attempt. Cost is storage, an extra delivery pass and retaining old events until readers catch up.

#### 8. A retry can turn “accepted” into “no process”

**Breaks the design · 98%** — S 37–49,104–115,130. Pgm/Process.ts:251–263, Pgm/internal/tool.ts:71–86,131–174, Pgm/internal/ledgerInbox.ts:39–62,120–159, L/internal/checks.ts:338–371.

```text
fabsh sends @t7 fix --notes "last one" under key k
inbox keeps k   →   sender loses reply   →   t7 takes k and ends
fabsh retries k →   NoProcess
```

The receiver can do the work once while the caller gets a refusal. `sendOn` asks if the name is alive **before** trying the append. When gone it never reaches the Ledger's correct same-id answer. A timeout waiting for a restart decision also gives `NoProcess`. A user told “nothing happened” can retry under a new line id.

**Best defense.** S 49's narrow promise survives this example. The internal send did not happen twice. Its *answer* changed. The hosted test R16 keeps the target alive during retry (Pgm/cloudflare/Runner.faults.test.ts:369–407). For an outside post, a host can accept it before a crash prevents `uses.keep`. Test U3 expects the same call to execute twice under one key. A fake receiver keeps one write (Pgm/Tool.test.ts:73–102). Pgm/Tool.ts:6–10,18–20 bounds the key to a process. I read those tests without running them.

**Small fix.** Look up a receipt tied to caller, run, target, input id and body before rechecking liveness for a new delivery. Recheck access to *read* the receipt. Distinguish pending, accepted, refused and unknown. Scope external ids beyond one process and ask the host for an existing operation before retrying, as K/ci/src/BuildHost.ts:64–81 requires for builds. Otherwise report uncertainty and stop automatic retries. Cost is a receipt store, retention limits and sometimes human inspection.

#### 9. A name can change hands halfway through one send

**Breaks the design · 99%** (on the current name-based runner) — F 187–190, D 73–84, S 66. Pgm/internal/streams.ts:1–5, Pgm/internal/ledgerFacts.ts:19–23, Pgm/internal/ledgerInbox.ts:92–95,120–139, Pgm/InboxLedger.ts:51–89, Pgm/cloudflare/internal/runner.ts:325–343.

1. An old edge resolves `@t7` to run A. The sender checks A, then pauses before the append.
2. A emits `done`, releases `t7`. B acquires `t7` for a different ticket, with the same input shape.
3. The append goes to `inbox/t7`. Admission finds **a** live process. The message was placed *after* B started so the filter that skips old mail lets it through. A late approval or private notes can reach B. A late `released` for A must not unbind B either.

G1 runs the real registry decision and the final live-name check on decoded facts. It allows a promised restart of A, a live second life of A and a fresh B equally. There is no expected run id in that decision. Actual delivery here is inferred.

**Best defense.** Test I5 rejects a send when the target dies and accepts it across a restart (Pgm/InboxLedger.send.test.ts:178–188,217–263). Test I8 excludes mail placed before a fresh start (Pgm/InboxLedger.test.ts:117–125,167–189). The missing combination is *resolve before A exits, append after a distinct B starts*. D's id rule solves this if it applies all the way down. Today's name can itself encode an opaque id, and `Started.journal` already distinguishes starts (Pgm/internal/facts.ts:7–17). Checking the current pid would reject legitimate delivery across a restart.

**Small fix.** Make one never-reused run id the actual inbox address, parent link, source of sequence numbers and target of existing edges. Names map to it. Reserve and release only against the expected binding. A pid identifies just one life for signals. Cost is another lookup for people and an explicit translation from names to ids in saved lines, including `stop`.

#### 10. One ticket can queue two versions and show one success

**Breaks the design · 99%** (for landing) — F 19–66,121, P/land.fab:10–25, P/fakes.ts:34–35,72–86,92–122, T 455–537,1354–1357.

```text
green(a1) #1, green(a1) #2 → changes(a1) twice
fix(notes), fix(notes)     → pushed(a2), pushed(a3)
approved(a2), approved(a3) → queue(a2), queue(a3)
merged(a2)                 → done!      merged(a3) is discarded
```

This is in T. Both queue requests happened before the second result was dropped. Even one event per input is insufficient. Ada can use public `fix` while a review is outstanding. Let green for a3 arrive first, then red for a2. Red carries no head in the declaration. `changes` has one but the route discards it. A stale review can spend a fix and refill CI for the wrong attempt. One global order will faithfully record that mistake.

**Best defense.** Duplicate *delivery* is handled. Distinct events with equal values should survive. The planned Delivery rules can reject stale work and require CI on the exact candidate (decision 0060:3–7, K/delivery/GLOSSARY.md:12–44,51–60,68–75). The fakes do not implement that. This trace proves two requests and a misleading success, never two real updates to main.

**Small fix.** Put a small ticket program in charge of the current attempt. Give checks, reviews, fixes and queue requests a ticket, attempt, head and request id. Record superseded results without routing them. Accept one winning result for the active attempt. Recheck the candidate and expected base at the final write. Cheapest first version allows only one outstanding round and refuses competing `fix`. Cost is less parallel work or explicit cancellation and reconciliation.

### What can stop the first run

#### 11. A cap limits one route while arrivals can keep refilling another

**Breaks the design · 99%** (for the general bound) — F 167–173, P/data.ts:142–148,175–184,359–369,376–426, P/fakes.ts:34–35,47–57, P/parse.ts:80–101. Checks D1–D5.

Add a silent audit step `a` with two inputs taking a commit. Use the prototype build and CI shapes, named `b` and `c`.

```text
@b: pushed -> @c.check
@b: stuck  -> stopped!
@c: green  -> @a.first { head: sha } max 1 then -> @a.other { head: sha }
@c: red    -> @b.fix { notes: log } max 1 per @c: green then -> stopped!
```

Each build pushes two heads. Each gets one CI result, in order. No more human input.

| Round | First head | Second head | Total sends via primary capped routes |
|---|---|---|---:|
| 1 | green a1 → first, red budget full | red a2 → fix | 2 |
| 2 | green a3 → other, red refilled | red a4 → fix | 3 |
| 3 | green a5 → other, red refilled | red a6 → fix | 4 |

The checker accepts this. Formula **3**, search **2**, actual **4 and growing**, excluding even the fallback sends. After round 1 the relevant counters repeat forever. The search chooses one reply per input and follows only the first send. The formula counts the times a refill route can take its primary branch. The runner refills on every *occurrence*, before choosing a branch.

**Best defense.** F 172 would forbid the simple uncapped fallback back into the loop (D2). Here the only return route is capped, green is capped, both audit branches are dead ends and the refill dependency has no cycle. Forbidding circular refills alone catches `red per red` (D3) but misses this. Assuming one reply silently adds a rule absent from the declarations and contradicted by the fakes.

D4 found two smaller parser problems. `max 3` works, but the equivalent `max 3 per flow` fails to parse. In `then -> @builder.fix then -> stopped!` the parser silently discards the second `then`. On the third change the builder receives another fix. If nested fallbacks are out, reject the whole line.

**Small fix.** Count requests for a named operation strictly before the first turn that asks or ends. For each refill source require a capped route that must stop or ask on overflow. Call it the guard. Forbid circular dependencies between guards. Check every path back, *including fallbacks*, after removing the now bounded sends. Print an upper bound and say when it might be unreachable. Otherwise say “unknown” and enforce a separate hard run budget. Cost is rejecting some safe scripts or printing fewer numbers. Exact counts for arbitrary handlers cannot come from field declarations alone.

#### 12. Two loop-free profiles can keep each other running

**Breaks the design · 96%** (for cross-flow loops) — F 71–80,121,155–160,167–172,232–234,270–271, D 29–31,88–93. P/data.ts:359–369 checks a graph within one flow only.

```text
// In Ada's profile
@noor: sent_commit -> sent_commit { sha: sha }
// In Noor's profile
@ada: sent_commit  -> sent_commit { sha: sha }
```

Assume two existing profiles with compatible exports and mutual read access. Each adds one listener. Ada pushes a1. Ada event 40 leads to Noor 8, Ada 41, Noor 9. Every event is fresh. A restart at 41 can correctly continue the loop. Add a paid analysis on either profile and the local estimate of capped sends can still be zero.

**Best defense.** “Every loop has a cap” could require a project-wide check. The design gives no operation that checks and installs a subscription against the current whole graph. Two simultaneous additions could each see no cycle. This is a test of the language rule. The prototype cannot parse outward events.

**Small fix.** First admit only acyclic subscriptions between independently owned flows. Check and install together. Also carry a shared finite work allowance across all descendants of one trigger, including branches, so a fresh event id cannot reset it. Cost is losing useful feedback between profiles and accounting across runs.

#### 13. A question has an id. Its answer needs one too

**Breaks the design · 99%** — D 22–26, F 122,157,170,236. P/data.ts:73–84,150–164,219–249,346–356, P/flow.ts:251–277. Checks C1–C3.

```text
inputs fix builder.fix
@reviewer: changes -> @builder.fix max 2 then -> ?
Ada   @t7 fix --notes "only a3"
Noor  @t7 fix --notes "also a3"
```

After changes 1 and 2, changes 3 and 4 leave questions for a3 and a4. Scout is rightly refused. Ada sends once and closes **both**. Noor sends again and closes none. Now change the route to `@reviewer: changes -> ?`. The checker gives no warning, Ada's input goes through and the question stays open forever. Its remembered target is null. A dead target can also leave only `stop` (T 1253–1267).

**Best defense.** T 1061–1098 separates questions for *different* steps. That does not pick between two for the same step. Even one answer can be marked closed while its send hits `NoProcess` and is merely printed. The design gives ownership to the right process, but leaves the matching rule out.

**Small fix.** A question stores the source event, edge, allowed answers, responder rule and status. Require `answer(q3, fix, …)` as a distinct public operation, with a prompt shortcut when unambiguous. Accept at most one answer against the open revision. Close on durable acceptance or mark delivery failed and recoverable. Support decline/abort even without a live target. Free-standing `fix` never closes anything. Cost is extra words and a pending state.

#### 14. A fresh start can inherit old children with none of the old limits

**Breaks the design · 99%** (in the prototype) — D 27–29,73–76,119–120, F 187–190,262–265, S 97–100. T 678–704,733–736,1168–1171. P/run.ts:275–295, P/flow.ts:133–151,188–199.

The changes cap is spent. The app kills `t7`, then starts the same name on a *new* journal. All four starts answer `already_started`. Ada's answer finds no question. The old builder emits **push 4**. The fresh parent charges **change 1 of 2**. Now change the ticket on that second start. Which ticket does the old builder own?

**Best defense.** This is distinct from the automatic crash restart that keeps the journal. Pgm/internal/registry.ts:433–444 records an optional parent, but 580–607 checks a live name without comparing the spec, and 632–654 checks parent **name** for termination. A crashed parent should indeed reconnect to its children. A new run using its name should not. Ending inside the prototype has cleanup code. Killing it bypasses that code.

**Small fix.** Define resume (same run and journal), start over (fresh run and children), and deliberate detach to the root. Save parent run id and child specification. On permanent parent loss the supervisor must finish or cancel outstanding work and reap children even if parent code never runs again. Reject reuse until ownership is resolved. Cost is cleanup that can itself restart and a visible “closing” state.

#### 15. The hosted runner cannot start this process tree yet

**Breaks the design · 99%** (on the first target host) — D 27–29,73–76,119–120, F 262–265,296–301, S 91–99. Decisions 0118:23–30, 0120:21–27. Paths without a prefix here are under Pgm/.

```text
root → room flow → t7 → builder
                      → ci      (fails during startup)
```

1. Register a supervised flow on Cloudflare. `cloudflare/RunnerObject.ts:102–121` rejects it. Strip supervision and try to start the room. `cloudflare/internal/process.ts:32–46` provides send and lookup, but starting, terminating, signaling and monitoring children are unavailable there.
2. Even where those calls exist, a child can fail **before** it has a live pid. P/flow.ts:133–151,208–212 watches only started or already-running children. A failed start gets neither a monitor nor a routed failure. T 459–465 already has a builder emitting during startup.
3. A live child later crashes. Distinguish a dead pid, a restart decision pending, restart promised after a delay, and permanently gone. P/flow.ts:103–115 can mistake a long delay for death. `ProcessLedger.ts:162–185` and `internal/facts.ts:76–116` expose only live entries via this registry read. D wants delayed processes in `/proc`. The read also walks streams one at a time. Read A, let A exit and B restart, then read B. The list can show two lives that never overlapped.
4. Try `stop` while the target is live, then `dismiss` during a restart delay. `Process.ts:146–151` sends to a single pid and a process can handle `shutdown` itself. The supervised stream retries defects and excludes an outside stop (`internal/supervise.ts:54–62,90–102`). A root that wants the behavior in S 99 needs a separate decision to bring a stopped service back, and a way to revoke that decision.

**Best defense.** `internal/supervise.ts:54–62,118–160` does retain a journal, delays restarts and resets its count after progress. `internal/facts.ts:7–47` has parent and restart facts. The Cloudflare runner recovers interrupted wakes and retries storage trouble. Its start record omits the parent (`cloudflare/internal/runner.ts:190–218,248–285,325–333`). The authors flagged missing supervision. It is a prerequisite for the *first line*, well before testing restart policy.

**Small fix.** Have the hosted runner record desired children and their status, including start failure and parent id. Recover outstanding starts, publish one final notice per run, and derive `/proc` from those records. Gate initial business messages until all required starts succeed, or cancel partial startup. Specify separate policies for a root service, a finite job and deliberate dismissal. `kill` targets one life, `dismiss` must cancel even a pending restart. Cost is a real supervisor and slower startup.

#### 16. Checking the file and running the file are different operations

**Breaks the design · 97%** (if the plan can change) — D 59–72,83–93,111–118, F 148–163. P/run.ts:13–26,70–85, P/flow.ts:71–86,133–151,215–231, P/parse.ts:155–197, P/data.ts:277–293,309–319. Check E1.

1. Ada checks version 8 of `land.fab`, ticket 7, Scout S, merge code H. The room receives a step with a name and arguments. Before it handles that step the file is edited or H replaced by H2.
2. If it reads the current file, it may start a route Ada never saw. If a restart repeats lookup, different children may even come from different versions. The room also starts script children by resolving the body again. There is no recursive file check on that path.
3. Delete all imports, borrow `ghost.missing`, default to `@missing`, or refill `per @ghost: ended`. Each edit in isolation gets zero diagnostics in my test. `ended` is supplied even when the purported source does not exist.

**Best defense.** The prototype registry is static. There is no demonstrated edit race in that run. A flow that already has its data and journal can recover without reading the file. F 162 is a good proposed rule. Checking only the names a file *mentions* is possible. Guaranteeing those processes stay alive or authorized is impossible.

**Small fix.** Check once against a consistent view of imports, scopes, file revisions, ids, argument defaults, values, code and schema hashes. Save that full plan or its retrievable immutable digest with the line before starting children. On recovery replay the plan. New room lines create ordered revisions affecting future events only, as T 823–842 suggests. Recheck live permissions at use. Cost is retained plans, plus a new check when adopting changes.

#### 17. A checked input loses its fields at the first script boundary

**Breaks the design · 99%** (in the prototype) — D 22–31, F 102,125,155–157. P/parse.ts:198–218, P/data.ts:296–306, P/flow.ts:42–47,62–86,119–121,164–170,234–246,251–266. Checks F1–F2.

```text
land --ticket 7 as t7
review --by @scout as r
@r: changes -> @t7.fix
```

The room resolves using just the ordinary program declarations. `land` is absent there, so the implicit field map becomes empty. The check then sees the *script* declaration, finds `notes` by default and passes. On `changes(a1,"retry 1")`, the send has only `{_tag:"fix"}`. Even a written mapping would leave the wrong message shape. A child flow accepts a `typed` envelope, no raw `fix` tag. Wrap it again as `inputs retry job.fix` and even the inherited field declaration disappears.

**Best defense.** The direct prompt case works. P/run.ts:57–67 constructs the special envelope. D's idea of one interface is sound. It needs to be true under an edge as well. The declared exports are incomplete too. P/parse.ts:63–77 supports no bare outward event, and P/flow.ts:46 adds a public `refused` and requires `why` where F 179 makes it optional.

**Small fix.** Resolve imports and compile child interfaces from the leaves up, rejecting recursion initially. Generate one receiver and one fully specified field map used by all callers. Declare each public event shape once. Check every branch emitting that name against it. Reserve lifecycle tags. Cost is a separate check before starting anything. Test that wrapping `land` twice preserves inputs, emitted fields, authority, outcome and diagnostics.

#### 18. An ordinary success can disable a room

**Two rules clash · 94%** — D 25–31, F 121–122,157,177–182,221,236,262–270, S 110–114. T 51–66,805–817,965–981,1332–1335. P/README.md:54–55,66–67.

1. `t7` completes. The room has no line for `done`, so the room gets a question. In the intended runner the child also exits normally. A step gone for good produces `ended(normal)`. If neither event has a route, that makes *two* questions. Handling `done` alone still leaves a question about a normal exit.
2. Scout tries to add a line to the room's flow. If D 26 applies, that flow must refuse agent inputs while even one question remains. A successful unrelated ticket can block every agent using that room flow. A refusal that itself becomes a room event adds yet another question in T.
3. In a separate run, C3 shows a third change refilling red before asking. Another red already on its way still causes work. “Waiting” blocks agents yet need not stop automatic sends.

**Best defense.** Separate room notifications, input failures, questions and runner notices and the problem goes away. The records use “hole” for all of them. The prototype cannot really exit on `done`, so the second notification is a prediction only. The checker does follow D over F 157. It requires a line for each declared program event, exempting the runner's `ended` (P/data.ts:337–345). Even a file with no `?` can therefore stop for a person.

**Small fix.** Deliver one business outcome and a separate final lifecycle fact tied to it. Default to a question only for *unexpected* loss. Display unmatched room events as notices. Reply privately to failed commands. For a ticket question pause new business sends in that run, retain intervening events in order, and allow control, replies and cancellation. Cost is specifying which work pauses and what to do with the backlog. Never make an entire room the unit of suspension.

### Choices that change the result

#### 19. One log still permits two answers

**Meaning not defined · 98%** — D 99–105,135–136, F 115–122,158,162, P/data.ts:124–148,190–191. L/Ledger.ts:57–82,95–126. Pgm/internal/registry.ts:129–139, Pgm/internal/ledgerInbox.ts:183–189,264–285, Pgm/cloudflare/internal/runner.ts:215–235.

| Order saved or produced | Possible observation | Effect |
|---|---|---|
| `pushed` 1 then 2 | a future live feed gives 2 before a recovery reader returns 1 | B1 drops 1 as “already handled” |
| `merged` then permanent death | a local Down notice is ready ahead of a stored inbox message | an `ended -> stopped!` route can win ahead of success |
| third `red` used, fourth red and `changes` now pending | red first vs changes first | `stopped!` vs two fixes, measured in F3 |
| reply saved before deadline, worker wakes late | due timer runs before inbox | timeout can beat the timely reply |

**Best defense.** A single ordered inbox prevents the first case if it is the *only* delivery path. I injected those orders directly. B2 even routed a late push from a step already marked gone. I did not observe today's inbox reordering. A log position orders entries across streams but `follow` follows one stream. A local mailbox gets priority on the Ledger runner. On Cloudflare timers run before the next inbox batch. These are different mechanisms.

**Small fix.** Choose a recorded order at the receiving flow, including edits, answers, restarts and terminal notices. Require a gap-free prefix per source run before advancing its bookmark. Start a listener at an explicit position. Put final death behind all committed events from that run. For deadlines decide whether save time or processing time wins. If promising project-wide source order, also build an ordered feed or a known complete prefix across streams. Cost is waiting for gaps and retaining history. A single receiver order is cheaper.

#### 20. A final event can start work and end its owner

**Meaning not defined · 99%** — F 155–158,177–183,187–190, D 27–31, P/both.fab:10–17, P/data.ts:156–190, P/flow.ts:167–199, T 792–821. Checks B3–B4, E3.

```text
@ci: green -> @reviewer.check { head: sha }
@ci: green -> done!
@ci: green -> stopped!
```

The first two are real. T shows `done` emitted, then the reviewer receiving the second check, then *both* approvals discarded. A send can race teardown. If a target is already gone a question can even open in the same turn that makes answering impossible. Add the third line and swap the endings. Both versions pass with warnings about unrelated questions. The first ending wins in B3. Only one order releases `until done`. Replace the third line with `@ci: green -> ?`. B4 produces a send, an open question and `done` in that turn. All later answers are refused.

**Best defense.** “Both fire” can reasonably mean both sends were requested. It says nothing about whether either had to be accepted or completed. A stable source order is an implementable tie-break. Silently changing success into failure on a reorder makes a poor contract for shared wiring.

**Small fix.** Reject co-occurring incompatible endings and unresolved questions mixed with a terminal outcome. Define source order for sends to the same target. Commit the full set of selected actions first. For v1 forbid sending to a child being torn down on that event. Require an explicit completion event for work that matters, or an independently owned recipient. Cost is another turn for the reviewer and a rewrite of `both.fab`.

#### 21. The same address means a public process and a private step

**Two rules clash · 95%** — D 22–31,53–58,73–76, F 86–93,187–191,221,269–272, S 40–48,64–66,84–99. P/run.ts:52–67, P/parse.ts:115–122, T 833–856.

Ada types `build --ticket 7 as builder` in the room. The room flow owns that step. Ada types `@builder fix …`. S sends directly there. D bars sending to a flow's steps. Even the canonical `@t7 fix` targets a *step of the room flow*. A slash ban only catches `@t7/builder`. Reaching the same id via `/proc` or a non-shell client must give the same answer.

Now start `build --ticket 8` without `as`. S gives it no address for wiring. The prototype supplies `build`. If it crashes in the intended design, `ps` has an id but control words are shown using names. Finally, `stopped!` leaves `t7` held and F calls for `release t7`, which S and D would parse as a program. A dead process is no longer in the running table.

**Best defense.** “From outside” can mean outside the current room flow, and a prompt can be a way into that flow. That is a useful interpretation. Define who is inside, especially for `exec`, profiles and another room. The room need not own the process.

**Small fix.** A room flow exports the public interfaces of named jobs it starts. A job exports only its own declared inputs. Resolve through an authenticated room-flow endpoint or issue a scoped reference at creation. Check visibility at receipt. Add id-based owner control distinct from sending, and a binding table for retained names with an explicit release input. Cost is a public/private distinction and a visible list of held names.

#### 22. The example command has no entry it can start

**Two rules clash · 98%** — D 55–72,88–95,131–134, F 102,148–150,154–155, S 54–67, P/run.ts:14–26,69–85.

```text
land --ticket 7 as t7
from /bin use flow
flow land.fab --ticket 7 as t7
```

Save only `land.fab` in the room. Under D the first line searches for a **program** among imports, `/bin` and packs. The file is none of these. Install a pack exporting `land`. Now the command can select executable code with a different author. Inside a script, implicitly introducing `flow` also evades the explicit import rule. And the longer form needs a positional file argument despite F 104 and 150.

**Best defense.** Sugar could be defined before lookup. The prototype uses a separate script table. That is an extra namespace with no collision, trust or lookup rules in D. A program and process both called `build` are fine because `build` and `@build` differ. A program named `from` is harder. It is outside the seven forbidden names but already starts an import. `args` and `inputs` similarly occupy script positions.

**Small fix.** Begin with `flow --file land.fab --ticket 7 as t7`, define the base room and forwarding of script flags, require `from /bin use flow` in files and pin the file revision. Reject duplicate bindings in one tier, even across two `use` lines. Define context keywords or escaping. Defer aliases. Cost is a longer first command and reserving a file flag.

#### 23. A route needs a rule for missing fields and meaning

**Meaning not defined · 98%** — F 105,125–138,150–157,179,222,323. P/declare.ts:16–36,68–70,173–194, P/fakes.ts:39–43,72–78,92–96, P/parse.ts:70–76,198–205, P/data.ts:235–241,296–306. Checks A2, E2.

```text
@ci: red     -> @builder.fix { notes: log }
@t7: stopped -> @noor.mention { text: why }
```

Give `fix.notes` the fake's required text type. If `Lines` is a list, two failed tests give a list where text is required. If it means text, the first route works. The record never defines it. The fake deliberately chose text. The second route fails if `text` is required and the flow emits `stopped!` without `why`. A field that may be absent cannot fill a required field. A run synthesizing a reason hides that error.

**Best defense.** The prototype correctly rejects count → text and missing `sha → head`. It does compare declared kinds. But `commit` and `text` have the same string representation, and a typed prompt dispatches its field bag straight to a handler. A mistaken explicit `{ haed: missing }` on `pushed -> check` silently uses `head`. Dropping spare event fields is useful. Dropping instructions is dangerous.

**Small fix.** Define a small portable schema for data on the wire. Each required target field must have exactly one guaranteed source of a compatible kind and representation. Require explicit handling of optional fields and conversion of lists. Reject unknown or duplicate mapping keys and conflicting aliases. Give brands (distinct meanings such as commit and branch) stable shared identities. Validate actual values at every public entry. Cost is fewer accepted TypeScript types and occasional adapter programs.

#### 24. A quiet terminal still needs a private receipt

**Meaning not defined · 98%** — S 37–49,104–115,119–132,148, F 116–122,236. Decision 0020:3. P/run.ts:97–126, P/flow.ts:215–231, T 775–779,969–975. Pgm/cloudflare/internal/outputs.ts:90–121.

Ada and Noor both submit `build --ticket 7 as builder`. Both appends succeed. The room processes Ada first and rejects Noor's taken name. Noor's terminal has already closed or its connection drops before it sees the answer. On reconnect, silent success, lost refusal and a receiver still working look alike. Broadcasting `refused { line, why }` violates loser-only visibility. Making that refusal a question also conflicts with S's immediate diagnostic.

**Best defense.** S already supplies a line id for races and distinguishes receiver rejection. A process can answer by id. The stand-in waits for the send, then its test harness waits for quiet. The hosted output path can skip writes without an output codec and can catch up a gap with one current view. A latest screen value cannot serve as a per-line answer.

**Small fix.** Store an authenticated private result keyed by caller and submission id, linked to the accepted command or exact rejection. `exec` waits for the receiver's decision, never job completion. Allow querying the same id after a timeout. Model confirmation as a separate input bound to a saved proposal and expected settings version. Define local successes like `help` as zero onward sends. Cost is a return path and explicit pending status even for a quiet shell.

#### 25. Skipping a profile line can connect the wrong service

**Meaning not defined · 93%** — F 71–80,148,160–163,187–190,264–265, D 42–46,59–84,88–93. K/identity/GLOSSARY.md:33–43. Pgm/internal/registry.ts:580–607.

```text
summon git_bot as git_buddy
@ada: sent_commit -> @git_buddy.analyzer
```

A different top-level program already owns `git_buddy` and accepts the same field. Noor logs in. The first line fails and is skipped. The second can resolve the existing top name and send it the next commit. On a second login even a successful quiet `summon` says nothing about duplicate edges. Two identical listeners are legal. A change of bot arguments, owner or code hash complicates “same program” again.

Try the same failure with `from /packs/team use build` in the profile. Yesterday `build` selected the imported program. Today the import fails. Skipping it can expose a different `/bin/build`, then a sole pack match if there is no built-in. Two pack matches correctly force a refusal. One unintended match is the dangerous case. A saved script requiring that explicit import would have to fail.

**Best defense.** A predeclared local binding that stays failed would prevent the first trace. Replacing the profile's routes as a set would prevent the second. Neither follows from skip-and-continue or from starting the same service only once. The prototype registry's `already_started` is weaker still.

**Small fix.** Predeclare profile bindings. Never fall through a failed or forbidden binding. Compare owner, exact version and normalized arguments on repeat. Reconcile routes by profile revision and stable line identity, preserving intentional duplicates. Cost is tracking dependencies and reporting skipped dependent lines. Login can still succeed.

#### 26. A room entry needs rules for names, moves and access

**Meaning not defined · 95%** — D 42–43,52–84,124–134, F 71–79,148,253,269–273, S 119–125. L/Ledger.ts:67–84,95–100,139–144.

- `from /users use ada` needs a process for `@ada`, but `/users/ada/agents/scout` needs `ada` to be a room. If Scout has a settings folder and is also callable, the problem repeats. Identity permits both people to have a Scout. A private room can have the same member label as another, or change its label tomorrow. None of those labels is a unique typed address.
- Move a file from private R to public U while a job holds its id. The id did not change. Which room now protects the old revision? A process can similarly outlive a rename or deletion of its room. `use` on “its room” needs an independent room id even though the room owns no processes.
- Two users concurrently move sibling rooms R under U and U under R. Each checks the old tree. Two writes in a total order can still leave a cycle. A move that removes one name and fails before adding the next can orphan a room.

**Best defense.** There is no need for a fifth kind. Object labels may live on objects, a service may be associated with a room without being owned by it, and a local Ledger transaction can reject the second move. The missing part is the invariant every operation checks.

**Small fix.** Use `name` as the unique lookup key within a directory, the id string in id-indexed rooms. Labels are display only. Give homes and agents explicit public service references. Separate lookup room, authority room and supervisor. Allow one parent per ordinary file or room, distinct system views, and explicit relocation policy for old content. Validate the live parent chain, source and destination permissions, versions and both entries in one transaction. Throw on a refused write so earlier writes roll back. Cost is no hard links initially and a trusted local move operation.

#### 27. Deleting the words leaves a second copy in the submitted line

**Two rules clash · 99%** (if saved verbatim) — D 99–107,131–133, F 159–162,272,284, S 37–49. Decisions 0015:3, 0036:3, 0037:3. L/Entry.ts:40–70, Pgm/internal/machine.ts:59–74, P/declare.ts:143–152, T 969–975.

```text
Ada   # please remove the customer's address from the report
Ada   @t7 fix --notes "the address is …"
```

Store the first line verbatim as a saved shell input. Put the room message in a deletable row. Delete that row. Rebuild the prompt and its original input still holds the words. The second line can also appear in an inbox, question, event, tool request and refusal. T actually echoes a refused line to the room. The same problem affects a removed script whose literals survive in a compiled plan.

**Best defense.** A saved input can be a reference. D already suggests it. An append-only log can perfectly well represent overwriting and removal from the current tree. What it cannot do is forget text previously appended in clear.

**Small fix.** Separate unlink, replace and erase. Assign immutable content versions before saving the first input. Keep only protected references in every durable copy that must support erasure, including history and errors. Replace by a conditional version change. For an active script, retain a disclosed protected execution copy or explicitly cancel on erasure. Never reopen the latest pathname on a retry. Handle missing bodies, backups and failed uploads. Keep secrets in the secret store. Cost is another store, cleanup and intentionally incomplete replay after erasure.

### Later features and the central claim

#### 28. An upgrade can change an unfinished conversation

**Meaning not defined · 97%** — D 111–118 (one-version migration is a Take), F 58,158,162. Pgm/cloudflare/internal/hosted.ts:11–31, Pgm/cloudflare/internal/runner.ts:168–206, Pgm/internal/step.ts:79–96, Pgm/internal/tool.ts:131–171, Pgm/Process.ts:251–263.

```text
H1 on pushed      send ci.check        send reviewer.check
H2 on pushed      send reviewer.check  send ci.check
```

H1 saves the first tool answer and crashes. Wake under H2. The first saved tool has the same call number and name `program.send`. The replay code returns its old answer without comparing parameters. The reviewer can be skipped and CI sent twice under distinct keys. Even unchanged code can do this if route order depends on live data. A state decoder can succeed and an old timer, deferred reply, or next event can still be incompatible with the pinned parent.

Now leave a question open at H1 until H3. H3 only accepts H2. Restart on H1 is still behind. Opening the old state with H3 skips a migration. Starting fresh loses the question, caps and potentially a pending charge.

**Best defense.** Respecting D's pin prevents the first trace. The current hosted row names a program and journal. A wake looks up the name. A deployment could encode hashes in those names. There is still no shown selection or retirement protocol. Lazy state decoding can discover a mismatch long after boot.

**Small fix.** Pin code *and* the checked plan for finite runs. Reject replay if the intended effect id, destination or payload digest differs. Upgrade only between committed turns with either no outstanding obligations or explicit translators for all of them. Keep old versions and one-step migrations for as long as referenced, or visibly freeze and offer explicit abort/new run. Cost is storage, operational support for old code and sometimes refusing an upgrade.

#### 29. A code hash cannot limit what a program does

**Meaning not defined · 95%** — D 65–72,111–118, F 244, decisions 0044:3–7, 0104:3–12, 0114:15–25, 0116:17–22, 0120:21–27. Pgm/cloudflare/internal/runner.ts:168–182. repo/fabrikalfa/app/src/Grant.ts:186–215,351–365 and repo/fabrikalfa/GLOSSARY.md:29–33.

A locked `review` declares a need to read a repository. Load identical bytes in two environments. One adapter gives it a narrow read operation. Another supplies a shared client with more host actions, or resolves an external dependency differently. Ask it to post a comment. Same hash, different possible answer. Next, a local path pack changes under an old project pin. Decision 0114 exempted path packs from a lock. Which bytes ran?

**Best defense.** The early service can link trusted code statically. The grant code checks the whole set the host would actually give. Its asker is still separate from the new end-user chain. Nothing here demonstrates an escape from an implemented sandbox. D supersedes older pack rules where they conflict.

**Small fix.** State the trust decision. Start with trusted, reproducibly built bundles. Lock executable dependencies, schema and host interface versions. Verify the bytes before loading. Bind only the intersection of declared needs, available operations, project policy, caller limits and host grant. For untrusted code, enforce isolation outside that code. Have each adapter pass the same send, restart, denial, cancellation and storage tests. Exclude mutable personal overrides from shared runs. Cost is losing some local convenience and delaying arbitrary packs.

#### 30. A join can outlive an approval

**Meaning not defined · 97%** (as an approval gate) — D 32–33, F 195–217,233–235. K/delivery/GLOSSARY.md:18–44.

```text
left(a1) → restart → left(a1) again → right(a1) → joined(a1)
right(a1) again → left(a1) again → ?
```

Clear both halves on success and the second pair produces a second join. Retain a permanent completed key and a legitimate new review of the same commit cannot complete. Add a policy change or withdrawal between left and right. The same head can have a stale approval. Reverse arrivals and F 216 changes the party asking to queue. That can change the permission result without changing either vote.

**Best defense.** Keying does prevent `left(a1)` from pairing with `right(b2)`. F explicitly acknowledges the last sender. The example is a fragment, and `land` does not use it. The trouble starts when arrival stands in for current consent. The generic word `key` also has to preserve the commit brand on the way out.

**Small fix.** Scope the key to a run, approval round and typed value. Store both sources and one completed mark through the retry window. Cancel abandoned keys explicitly. Let the queue check current independent approvals and its own permission separately. Cost is retained state and a policy owner. Keep `join` a program.

#### 31. A mount splits the permission decision as well as the log

**Meaning not defined · 96%** (for a later split) — D 79–84,99–105, F 231–235,274. Decisions 0014:3, 0116:17–22. L/Ledger.ts:67–84,95–100,135–144, L/LedgerAdmission.ts:19–27.

Ledger A owns room access. B owns a mounted job. A allows a command, then revokes Noor. The command was in flight when B starts the job. Recording its arrival at B orders it against B's events. It cannot decide whether A's revocation should win. A lost acknowledgement now causes a resend. A move across this boundary can also leave two names or no name if either side stops halfway.

**Best defense.** One log can order a permission change and an enqueue *if* the check and write happen together, inside admission or a local transaction. A remote read followed by append already lacks that property today. One expected revision protects just its stream. D correctly admits that separate logs lose the common order. A mounted subtree is a new authority boundary if either side needs facts from the other.

**Small fix.** Keep the first design single-log. Mark each remote worker's journal as local execution history, with one authoritative project decision. Across a future split use uniquely identified, retried requests and receipts. Put the final decision at the resource owner and define whether earlier grants survive revocation. Refuse atomic cross-mount moves and ordering promises. Cost is latency, possible unavailability during disconnection and explicit copy/delete semantics.

#### 32. The three borrowed models disagree about the unit of work

**Taste · 94%** — D 10–18,22–34,53–54, F 100–105,262–274, S 37–49,67–80,130.

Ada starts a ticket, closes the prompt, Noor edits the room, CI returns, the flow restarts, and a person asks what happened. The shell has finished its line. Several actors have finished many turns. The room still exists. *Which program did ticket 7 run, under whose permission, and what result is final?* None of those three lifetimes answers that question.

**Best defense.** This is a good division of labor. The shell gives an unambiguous way to ask. Actors give private state, a mailbox and independent failure. Rooms give an audience and collaborative editing. A small hosted operating system is a plausible description of the whole. But borrowing any one model whole won't settle who may edit a live computation. Even “Discord-shaped actor” blurs a room, a member and a process, three things the records themselves separate.

**My call.** Name the fourth thing, a durable run. A *coordination language* describes how independent programs exchange work. That is the interesting part of `flow`. A *workflow engine* remembers outstanding work, decisions, retries and completion across failures. Those duties exist even if `flow` is an ordinary program. Let the runner guarantee saved turns and identity. Let `flow` decide routing. Let Delivery own the meaning of landing. Cost is giving up the claim that the analogies alone specify the machine.

## 3. What holds under attack

| What I would keep | What I tried and where it held |
|---|---|
| Separate inputs, events and outputs | Change spend twice without a push, then emit two identical greens. Spend belongs in the newest view. Both greens must be observable. F 48–55,115–123 improves on using decision 0121:3–8,24–27 for everything. Pgm/Program.ts:232–244 and Pgm/internal/process.ts:387–405 support computing a view from state. |
| A pure routing function | Give one push to two edges and kill the parent after the first send. E3 produces both requested actions. T 792–821 shows each intended first check delivered once. Keep the pure function separate from saving and delivery. |
| Occurrence identity | B1 resends number 1 after a state copy and gets no new action. Same head with number 2 sends again. T 347–369 drops a copy of a question without replenishing the cap. This holds with ordered delivery and a stable source identity. |
| Field labels and explicit imports | Remove the rename from `green → check`, substitute a count for notes, omit `merged`, then remove the cap on the return path. A2 catches all four. `build` and `@build` coexist. Refusing two matching packs is safer than making installation order change the winner (D 88–95). |
| An ordinary top supervisor | Try making every child event a question at the top. An unhandled broadcast creates a decision with nobody to answer it. F 262 avoids that. Keep physical ownership separate from subscriptions and from room access. |
| Ids, a single local order and a conditional write | Rename R twice and create a new room at its old path. An existing reference to R still means R. Try two claims against the same observed head. Pgm/internal/ledgerFacts.ts:98–139 uses a conditional append for `startOnce`. A stale contender has to read again. Pgm/ProcessLedger.ts:141–155 and Pgm/internal/ledgerFacts.ts:73–75 also show why an ordinary unconditional start fact is weaker. |
| The host grant check | A requested action can open extra host actions. Decision 0104:3–12 and repo/fabrikalfa/app/src/Grant.ts:186–215 explicitly check what the host grants. Keep this check in addition to who authorized the request. |

### The exact scope of 12

A1 re-ran the two prototype calculations and separately explored the reachable counter states under arbitrary sequences of red, changes and conflict. For this script every other event either leaves those counters alone or stops progress. Ignoring such steps can only give more choices. The key argument is short.

- At most two `changes` can pass before the third opens a question. That third occurrence refills red but cannot spend any of the new red allowance *before* the question.
- Hence at most three groups of three red fixes, two change fixes and one conflict fix. There are no other automatic fix routes.
- `RRR C RRR C RRR M` reaches 12. R is red, C is green followed by changes, M is green then approved then conflict. Insert a fresh push after each fix. A final stuck builder ends it. T 1–26 and A1 supply the witnesses.

The number counts automatic fix requests through the three primary routes before the first question or end. It bounds neither checks nor time, charges, external retries or later manual fixes. That precise claim is worth printing.

**Why a narrower checker works.** In a fixed plan, a guard with bound `g` can let at most `g` occurrences through before its overflow asks or ends. An edge refilled by those occurrences has at most `1 + g` allowances, including the initial one. Multiply by its `max`, working from guards with no refill. Sum the bounds for all routes to `builder.fix`. Two edges hearing the same occurrence still count separately.

I implemented this small rule in D5. It declines uncapped fixes, fallback fixes, missing or ambiguous guards, circular refills and numbers too large for exact arithmetic. It returns 12 for `land`, 6 with no red refill, and “unknown” for D1, D2 and D3. Change D1's green overflow to `stopped!` and it gives **at most two red fixes**. One can come before the first green and one after it. The next green ends the run. This proves no limit on other operations, so checking all cycles is still a separate job.

### The smallest execution rule I would try

This is a proposal, **95%** confident about the need for these guarantees. It costs a saved decision per turn and a delivery loop. It can run inside one regular program plus runner support.

1. **Bind once.** Save the plan revision, run id, declared interfaces and child ids. Record who authorized the plan. Install the listeners before a child can publish. Make partial startup recoverable.
2. **Choose one cause.** Read one ordered item for this run. A repeated id with the same authenticated content returns the previous decision. A changed body is an error. A gap waits. Edits, human answers and final death are items too.
3. **Decide once.** In stable edge order, refill once per qualifying occurrence, take each eligible primary route and debit it once, otherwise take its fallback. Spend on a recorded attempt, even if later refused. An exhausted fallback spends no primary credit. A human answer is a separate input. Validate all resulting sends, exports, questions and the single possible ending.
4. **Save together.** With one expected journal revision, keep the next state, bookmark, pending effects, public events and decision. An effect id can be `(run, source run, source sequence, edge id, action index)` with the plan version recorded. Repeating the input after an edit must recover the previous choice. Publish only after that save.
5. **Deliver and settle.** Retry a pending effect under the same id. Check current authority before first acceptance, remember the result, and bring refusal back as a separate addressed outcome. Distinguish queued from finished. Stop new work on closing, account for children and outside requests, then record one terminal result and conditionally release names.

**A test I would require before sharing a room.** CI event 42 spends the third red fix and records a request for builder A. Crash before delivery. Revoke access. A fresh delivery must now fail visibly, with the count still 3. Move the crash to *after* A accepted the same request but before the reply was saved. Recovery must find that receipt and avoid both a second fix and a false denial. A new builder B taking the old name must never get the request.

I tried to break that rule with a [small executable model](notes/recovery.mjs). It tests all 360 orders of first send with lost reply, retry, revocation, replacement, file edit and duplicate CI event, with retry after send. [Results](notes/recovery.txt) count schedules that violate the expected inbox, answer or saved state.

| Change just this rule | Broken schedules out of 360 |
|---|---:|
| Proposed rule unchanged | 0 |
| Check current access and life before looking for a receipt | 120 |
| Resolve the name at delivery | 60 |
| Forget the receiver's receipt | 180 |
| Rebuild the pending request from the current file on retry | 240 |
| Remove duplicate protection at the sender | 360 |

These are counts of constructed cases. The model assumes the receiver checks, records a receipt and accepts work in one indivisible operation. It tests one delivery to an inbox. It says nothing about a network partition, the probability of failure or whether outside work ran once.

**Implementation constraint.** L/Ledger.ts:67–84,95–126,135–144 supports local synchronous transactions. Pgm/internal/ledger.ts:150–168 appends one journal record via the remote API. Put the pending work in that record or add a trusted local operation. Do not assume several remote appends form a transaction. L/internal/checks.ts:338–371 and L/internal/provider.ts:516–547 compare type and body and answer resends before admission. Metadata alone cannot distinguish two callers reusing a line id. Authenticate before returning a receipt and bind its key to the caller. Writes made inside an admission also skip further admissions, so a check that writes to a second inbox must enforce its rules explicitly.

## 4. What is missing

These are omissions in the three design records. The explicitly open sender, event storage, mount, secret, path, alias and terminal-identity questions are already on the authors' list.

| Missing contract | Test that forces it |
|---|---|
| Limits on queued work and slow readers | Stop a listener for a day while a child emits a million events. Who blocks, who pays for storage, what survives expiry, and how does the reader detect a gap? Preserve a way to cancel under load. K/program/GLOSSARY.md:395–403 already names quotas and a reserve for recovery. |
| Fairness and overload | A hot room generates follow-up work faster than it drains. Ada submits a stop to another room. Bound delay, queue depth, retries and runaway restarts per run and tenant. |
| Actual spending control | Two sessions on Noor’s bill each start a `$7` turn against `$10` remaining. Reserve before work, settle once, and define what an unknown final bill blocks. F 171 and 335 mention counting and measurement, which cannot enforce this. |
| Restore and duplicate retention | Restore yesterday's journal after today's external write. Which record stops another payment or post? Define how long receipts, completed joins and deleted binding ids must survive, and what an older restored writer is forbidden to do. |
| A stuck run's operator path | An invalid old message repeatedly crashes its handler. Give an authorized operator a way to inspect, quarantine, repair or abandon the exact item, with an audit record and an outcome for its caller. |
| Canonical names and data | Two editors use visually identical Unicode names or duplicate flag keys. Define equality, reserved words, quoting and exact signed bytes. Enter a URL in a field before using `//` as comments (P/parse.ts:52–59). |

## 5. What I would cut

| Cut for the first hosted run | Payoff and cost | Confidence |
|---|---|---:|
| Shared edits to a running ticket and automatic cross-profile actions | Removes implicit delegation and cross-run loops. Keep live room drafting and publish a reviewed version. A new route takes an extra step. | 98% |
| General “worst case” and recursive `then` clauses | A narrow verified bound plus a hard budget is honest. Some useful retry policies will need a program. | 99% |
| An automatic question for every unhandled room event | Success stops blocking work. Unmatched events need a visible activity history and explicit escalation. | 99% |
| Implicit script lookup, room-specific agent settings and a room copy as a configuration operation | Fewer hidden choices about code, billing and future sessions. People type `flow --file` and create a second agent when needed. | 94% |
| Live upgrades, arbitrary pack loading and writable cross-log mounts | Proves restart on one real host before multiplying failure modes. Old runs keep old bundles and cross-store moves wait. | 97% |

Keep explicit mappings, `?` for real decisions, separate public inputs, no pipe, and an ordinary `join` when a second reviewer actually needs it. No new loop syntax is needed.

## 6. Prior art worth reading

**Checked here.** These are local sources. I checked the retrospective itself. The earlier private code was unavailable.

- **Checked** · [fabsh prior systems](repo/.kalfa/research/fabsh-prior-systems.md), lines 53–66,88–94,157–161. A hash was present but ignored on reload, and reconnect replayed the cache without a bookmark.
- **Checked** · [CI facts](repo/kalfa/ci/src/Fact.ts), lines 6–8,95–106. Cancellation and completion share one terminal id for a build.
- **Checked** · [Program tool replay](repo/kalfa/program/src/internal/tool.ts), lines 126–174. Read the exact interval between doing work and saving its answer.
- **Checked** · [Ledger admission](repo/kalfa/ledger/src/internal/provider.ts), lines 516–547. Repeat detection runs before fresh-entry checks. An admission's own writes bypass further admissions.

**From memory.** I could not check the following sources in this folder.

- **From memory** · Erlang Reference Manual, *Processes*, signal ordering. Signals from one sender to one destination have an ordering guarantee. Independent senders need another rule.
- **From memory** · POSIX *Shell Command Language*, asynchronous lists and `wait`. Starting background work, identifying it and collecting its result are separate shell operations.
- **From memory** · Discord developer documentation, *Permissions*, category permission syncing. A synchronized child follows category changes. D 79–82 chooses a one-time copy, so moving or tightening the parent cannot serve as revocation.
- **From memory** · OTP Design Principles, *Supervision Principles*. Permanent, transient and temporary children have different restart policies. Supervisor intensity limits repeated restarts.
- **From memory** · Erlang/OTP `gen_server` and `sys` manuals. A call has a reply path, and a controlled code change has an explicit state conversion step. Neither solves an external write in flight.
- **From memory** · Plan 9 `bind(2)` and `intro(5)`. A process's name space can change while a conversation with a file server uses its own file identifiers. A pathname is only one way to find a thing.
- **From memory** · Inferno `sys-bind(2)` and *The Styx Architecture for Distributed Systems*. Local and remote resources can share a naming interface while operations still cross a message boundary.
- **From memory** · Saltzer and Schroeder, *The Protection of Information in Computer Systems*. Complete mediation means checking every way to reach a resource, including after access changes.
- **From memory** · Norm Hardy, *The Confused Deputy*. A program holding power for two purposes can be induced to apply the wrong one to a request.
- **From memory** · Gelernter and Carriero, *Coordination Languages and Their Significance*. Separate the rules for combining workers from the computations the workers perform.
- **From memory** · Birrell and Nelson, *Implementing Remote Procedure Calls*. Call identifiers and retained receiver state distinguish retries from new calls.
- **From memory** · Temporal documentation on workflow determinism. Replay must reproduce the command sequence in history. Changing the order of outside work can break compatibility even when data still decodes.
- **From memory** · *End-to-End Arguments in System Design*, Saltzer, Reed and Clark. Lower-layer duplicate suppression alone cannot decide whether a whole application action happened.
- **From memory** · van der Aalst and colleagues, *Workflow Patterns*. Read the synchronization, multiple-choice and cancellation patterns before promising what an ending does to concurrent branches.

## 7. Five questions that would change my verdict

1. Who authorizes a new room edge to spend Ada's access on her next input?
2. Will every client, including a signed-in command, lose raw access to other rooms' log entries?
3. What single saved record decides a turn's state, events, sends and answer after a crash?
4. Which component can reject an outdated ticket attempt at the final write to main?
5. Will the first hosted run pin one complete plan and child tree until it finishes or is explicitly abandoned?

## 8. What this review cannot tell you

I read the three records, prototype sources, both scripts, README and all 20 supplied scenarios. I checked the relevant package code, glossaries, older decisions and local retrospective. I did not audit every repository file, build the older frozen shell, inspect the linked branches or read outside this folder.

I ran `node notes/check.mjs` on Node 26.13.0. It strips types from the pure parser and reducer, extracts field kinds from the fakes, and tests selected pure declaration helpers with a text placeholder. D1 adds a silent observer. D5 tests my proposed rule. G1 runs just the registry function and the last admission branch with simple strings for results. These checks do not execute the actors, TypeScript compiler, Ledger transactions or deployed service. This copy has no installed Effect dependency and the prototype's relative imports assume its original package location (P/README.md:22–32, P/run.ts:3–11). T is supplied evidence.

I also ran `node notes/recovery.mjs`. That is my own model of a proposed contract. The permission, crash, upgrade and mount schedules are design tests. I did not test a production system, prove general termination, establish the real `Lines` or `mention` schema, or measure latency, cost or learnability. A stronger rule outside the supplied material could close some gaps. The decisive evidence would be the same hostile schedules passing on the hosted path.
