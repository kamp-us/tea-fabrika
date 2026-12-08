---
summary: The running index of the flow language research, through round 4: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 4, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Seven fields reach this, for two reasons: correctness and safety (a closed answer is the only safe door out of
   a step that read outside text). Round 4 adds people (WS-HumanTask outcomes, "no" is an answer) and choreography
   theory (a choice is a closed label its owner picks).
2. A route fits when shapes fit structurally, with a field map and a meaning word per field. Each program publishes one
   self-contained JSON declaration per version; a flow pins its digest, and short names resolve only through a table
   the flow carries (ecosystem). The running program is never the source of its own contract.
3. The whole line is checked before any step starts. Names, targets and cases are literals; `$arg` is a value.
4. The flow hears every answer through a cursor, needs rounds keyed by subject, and refuses two writers into one input
   after a split. Choreography theory names this rule "linearity" and decides it on one unrolling of each loop.
5. Every failure, cap and wait ends in a reserved, routable answer. One coordinator per run makes that true; the theory's
   "deadlock free" is never promised. The promise is: every run ends in `done`, `stopped` or `stalled`.
6. A person is a program with a reply door only that person can use, closed answers, stamped `about`, `by` and `at`,
   and a deadline that is never a yes. Escalation lives inside the person step, because escalation as a route is the
   multi-merge bug.
7. The flow's logic is one pure function: checker search, replay, fork and a per-step `project` view all reuse it. A
   run carries its caller's rights, checked at each send.
8. Learnability is a test. Agents: 38 of 39 lines right after one feedback round. People: no data yet, for writing
   lines or for answering asks.

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): the line is new ground, its parts are not; answers closed and
  routed, names not positions, loops capped.
- [flow-types.md](flow-types.md): structural fit from published declarations, a field map, opposite evolution rules for
  inputs and outputs, blame at run time.
- [effect-workflow.md](effect-workflow.md): keep the runner on `@kalfa/program`; an input declares a key; once per life
  is a keyed `started` message.
- [flow-gates.md](flow-gates.md): one idea, the round; a count gate with `met` and `unmet`; late answers dropped; found
  the multi-merge bug.
- [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md):
  S5 got 26 of 28; Haiku and Sonnet wrote correct lines from 29 lines.
- [flow-delivery.md](flow-delivery.md): a cursor per child plus a doorbell, a declared input key, answer versus
  progress per case, a `gap` answer, "effectively once".
- [flow-patterns.md](flow-patterns.md): 43 patterns: 12 said today, 15 by gates, 13 refused, 3 open; a three-tier
  checker; every cycle capped; a `stalled` end.
- [flow-usability.md](flow-usability.md): test first contact with a timer; "and" is the hard part; errors stand alone.
- [flow-shells.md](flow-shells.md): the waist is published JSON; one declaration drives check, completion and hints;
  parse all before running; `describe` and `explain`.
- [flow-agents.md](flow-agents.md): copy graph as data pinned by hash, caps as named answers, a person as a typed step,
  replay as a fold; refuse model-picked routes and unkeyed joins.
- [flow-security.md](flow-security.md): no ambient authority; `needs` and `reads`; text never selects a route; two-point
  taint; the runner is the wall.
- [flow-tryout.md](flow-tryout.md): one sheet works for lines; `ask` versus `cannot` and a script's shape need sheet
  lines; the checker missed an unknown field and overlapping joins.
- [flow-hitl.md](flow-hitl.md): a person is a program with a reply door, closed answers, stamped facts and a deadline
  that is never yes; escalation, delegation and absence inside the asked party; a dead round closes the person's page.
- [flow-ecosystem.md](flow-ecosystem.md): resolve a short name through a `uses` table, pin full name, version and digest
  in a lock, a breaking change is a new name, a meaning-word dictionary the checker never reads, type search as the
  checker with a hole.
- [flow-choreography.md](flow-choreography.md): the flow is a choreography run by one coordinator; projection only as a
  pure function; promise run ends, not deadlock freedom; borrow linearity, a gate-waits-on-withdrawn rule and a
  bystander hint.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **Answers are a closed, declared set, and every case has a route.** Prior art, compose, agent frameworks, shells,
   security, people (WS-HumanTask `possibleOutcomes`, Power Automate custom responses; four CI products that make "no"
   a failure are the anti-pattern), choreography (Choral's enumerated selections, session labels). Files: prior-art,
   delivery, agents L8, shells L3, security L4, hitl L1, choreography L6. Cost from tryout: as a warning, 18 of 42 lines
   left `b.stuck` unrouted (C16).
2. **Two writers into one input after a split are a defect.** BPMN lint, Woflan, notation research, LangGraph's
   `INVALID_CONCURRENT_GRAPH_UPDATE`, multiparty session types ("input conflict", linearity), and hitl's own trace:
   escalation written as a route makes the same bug. Files: gates, patterns L2, usability, agents L6, tryout T3,
   choreography L5, hitl L6. Now five fields.
3. **Every wait has an end, and the end is a named answer, never a silent yes.** Regex engines, Step Functions, agent
   SDKs, Durable Functions ("waits indefinitely by default" as the failure), PagerDuty's bounded repeat, Choral's "these
   assumptions usually do not hold". Files: prior-art L5, patterns P2, gates, agents L3, hitl L4, choreography L2 and L3.
4. **Every answer names its subject; a late or stale one is dropped, and a person is told.** Raft terms, code review
   (GitHub's stale approval), the AND-join, Step Functions' `TaskTimedOut`, BPEL correlation sets, AIOCJ's indexed
   constructs. Files: gates, patterns, delivery, compose 6, agents L6, hitl L2 and P6, choreography L8.
5. **Pin the contract by digest; a version number is a label; the running program is not the source.** Go, Nix, Deno,
   Unison, OCI, MCP's rug pull, LangGraph's resume-by-position bug. Files: agents P1, security P1, types (c) 1,
   ecosystem L1 and L8.
6. **Nothing computed at run time picks a step or a choice.** Shells (no `eval`), agents (run-time `Send`), security
   (CaMeL), people (Argo's run-time enum refused), names (a pasted line prints its resolution). Files: shells L4,
   agents L2, security L3, hitl P2, ecosystem P7.
7. **A route fires once per new answer, and no answer is lost.** Stream processing, control systems, workflow theory,
   LangGraph's append reducer; the theory's proofs assume reliable ordered delivery. Files: delivery, patterns P8,
   prior-art L3, choreography L3.
8. **The input author declares what makes two messages the same.** Effect `primaryKey`, Stripe, Restate, Temporal,
   Durable Functions' unique event ids, `ask` keyed by `about`. Files: effect-workflow, delivery P3, agents L7, hitl P3.
9. **One coordinator holds the run; steps stay flow-free.** Choreography (Choral's "some form of middleware", AIOCJ's
   coordinator per construct, Chorex's monitor), security (the runner is the wall), agents (replay as a fold). Files:
   choreography L1, security, agents P4, settled three layers.
10. **Meaning words on fields stop wrong binds and tainted text.** Compose S5, PowerShell ByPropertyName as the failure,
    Trusted Types. Files: types, compose, shells L7, security L7, ecosystem P4. Caveat: JSON Schema recommends a
    custom vocabulary over custom formats (C20).
11. **The declaration is the single source for check, completion, hints, forms and agent prompts.** Nushell, PowerShell,
    A2A skills, MCP's flat forms, WS-HumanTask forms from outcomes. Files: shells L2, agents P8, hitl L11, ecosystem P3.
12. **Only declared, mapped fields cross a route.** Files: agents L11, security L1, types; tryout found the checker
    does not hold it yet (D25).
13. **Errors stand alone, name both ends, carry hint safety.** Files: types, usability P5, shells L5, agents P5,
    security P6, tryout, ecosystem P6.
14. **Check the runner's own step function and reuse it.** AWS TLA+, LangGraph replay cost, choreography's `project`.
    Files: patterns L7, effect-workflow, agents P4, choreography P2 and P6.

## Design changes proposed

| # | Change | Supported by | Sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | A parent hears a child through a cursor; newest wins only for the wake | delivery P1, patterns P8, choreography L3 | 80% | Conflicts with the letter of 0121 and 3507. Decision 1. |
| D2 | A route fires once per `(route, revision)` | delivery L6 | 75% | Conflicts with 1765 and 2126. Decision 2. |
| D3 | Each output case is marked answer or progress | delivery P2, compose 8, security L4, hitl (`waiting`) | 70% | Answers an open item. Decision 3. |
| D4 | An input declares its key; same key, other body refused | effect-workflow, delivery P3, agents P3, hitl P3 | 80% | None. Decision 4. |
| D5 | Rounds keyed by subject; count gate `N of (...)`; families read through a gate | gates, patterns, agents L6 | 80% | Extends the open gates item. |
| D6 | `&` only splits; every join is a gate; `merge-after-split` is an error | patterns, gates, agents, choreography L5, hitl trace | 85% | Narrows the BPMN gateway tryout. Decision 5. |
| D7 | Three checker tiers; tier 2 searches the runner's step function | patterns P1, P5, choreography P6 | 75% | Needs decision 6. |
| D8 | One reserved answer list of seven, programs may not declare them | delivery, patterns, security, agents | 80% | Decision 9. |
| D9 | `@kalfa/diagnostics` gains trace, numbered labels, hint safety | patterns, usability, shells, security | 75% | Fits "serves every need". |
| D10 | First-contact trial before spellings freeze, with people | usability, shells, security, hitl P9 | 80% | Decision 7. |
| D11 | Drop the `{ spent }` shorthand | usability P4, agents P2 | 85% | Fits "no shortcuts". Decision 16. |
| D12 | A person is a program: `ask` with `question` in, a `door: person` reply input no route may target, closed answers, stamped `about`, `by`, `at` | agents P3, patterns P9, security P4, hitl P1 to P3 | 75% (up from 65%) | Fits "`@name` is a person". Decision 17. |
| D13 | Static names; reserved words cannot be program names; a habit-error table | shells, security P3.2 | 85% | Fits `$ticket`. |
| D14 | Completion from the parser's expected-token set; `describe` and `explain` share the printer | shells P2, P3 | 75% | None. |
| D15 | Args read by declared JSON type; no guess from spelling | shells P5 | 80% | Conflicts with agents' `5usd` (C9). |
| D16 | A run pins its flow data hash; changed declarations re-checked by evolution rules | agents P1, security P1, types, ecosystem P2 | 75% | Decision 8. |
| D17 | Caps at three levels, all ending in `limit { which, count }` | agents P2, patterns P2 | 85% (55% money) | Topic `budgets`. |
| D18 | Replay and fork are folds over recorded answers | agents P4, choreography L1 | 70% | Depends on decision 6. |
| D19 | Declarations gain `needs` and `reads` | security P1, P2 | 75% | Decision 11 for scripts. |
| D20 | Untrusted text never selects a route; no field holds a line, flow, program, case or process | security P3, hitl P2 | 85% | Touches 0029 (C11). Decision 10. |
| D21 | Two-point taint; guarded needs behind taint need a passkey proof step | security P4 | 60% | Decision 12. |
| D22 | A run carries its caller's grant, checked at each send; `denied` reserved | security P2, P6 | 85% | Fits 0029, 0056, 0057, 0070. |
| D23 | A model step's parse failure ends in `error { kind: invalid }` | agents P6 | 65% | None. |
| D24 | A guard is `&` plus withdraw | agents P7 | 60%, untraced | Needs a trace. |
| D25 | A mapped field the input lacks is `flow/unknown-field` | tryout T6, agents L11, security L1 | 85% | None. |
| D26 | Several gates into one input on overlapping answers, `flow/join-overlap` | tryout T3, gates, patterns | 80% | Part of decision 5. |
| D27 | A capped route with no `limit` route warns | tryout, patterns P2, agents L3 | 75% | Decision 14. |
| D28 | Habit errors with a fix (`name:` prefix, list into text, made-up literal) | tryout, shells | 80% | None. |
| D29 | The agent sheet gains six lines | tryout | 75% | Script lines touch C15. |
| D30 | Every ask has an end: a runtime ceiling, `--within`, reminders as progress; `timeout` never yes, `flow/silence-is-yes` warns | hitl P4, choreography L3, agents L3 | 75% | Settles agents P9 with no `late` answer. Decision 19. |
| D31 | Escalation, delegation and absence live inside the asked party (`--then`, `--after`); an empty audience ends at once | hitl P5, L6, L12 | 60% | None. Decision 18. |
| D32 | A dead round closes its pending asks; a late reply is refused to the person with the reason | hitl P6, choreography P3, gates | 75% | Extends "late answers dropped". Decision 20. |
| D33 | Short names resolve through a `uses` table; full names are location-shaped; a lock holds name, version and the sha256 of RFC 8785 canonical JSON | ecosystem P1 to P3 | 85% | Adds a `uses` line to scripts. Decision 23. |
| D34 | A breaking change to a declaration is a new full name (`/v2`); publish computes the bump; published files never change, retract instead | ecosystem L4, L7, P3 | 75% | None. Decision 22. |
| D35 | A meaning-word dictionary: a pull-request folder, first come first served, never read by the checker; declarations stay in the annotation vocabulary | ecosystem P4, types (b) 3 | 80% (55% on `format` as carrier) | None. Decision 24. C20. |
| D36 | Type search `find --takes`, `--from`: the route checker with one end open, as its own program | ecosystem P5 | 70% | None. After the first trial. |
| D37 | The `started` fact carries the declaration digest | ecosystem P9, types (c) 1 | 75% | Program ticket. |
| D38 | One coordinator per run; `project(flow, step)` is a pure function shared by tier 0, `explain` and a hub monitor; no code per step | choreography P1, P2 | 85% | Fits the three layers. Decision 25. |
| D39 | Checker rules `flow/gate-waits-on-withdrawn` (error without `unmet`), `flow/overlapping-rounds` (tier 1, one unrolling), a bystander hint | choreography P3 to P5, gates | 65% | Part of decision 5 (C21). |
| D40 | A run-ends property test for the runner: every checked flow reaches `done`, `stopped` or `stalled` | choreography P6, patterns | 80% | None. |
| D41 | The question page shows what each answer will do, from flow data | hitl P7, security P4 | 55% | None. |

## Contradictions and open questions

- **C1. Default for an unmarked case.** delivery: answer. Compose and settled notes: wrong 9 of 9. Lean: no default.
- **C2. Field map spelling.** types parentheses; others braces. Open, for the trial.
- **C3. Step separator.** `|`, `;` or one step per line. New in round 4: hitl's `--options ship|hold|kill` puts `|`
  inside an arg value, which collides with `|` as the step separator in the owner's line. Open, for the trial.
- **C4. Hash in the short error.** Keep hashes in the long form only. Ecosystem P6 agrees.
- **C5. Declared replies per input.** patterns P6 and choreography P7 opt-in; types avoids behavior types. Choreography
  adds one use (sense c, a step waiting for an input never sent). Low stakes.
- **C6. Cost of hearing every answer.** Leans to delivery's cursor. Topic `ledgercursor`.
- **C7. Same key, other body: refuse.** Agreed; noted so it is not reopened.
- **C8. Pin versus evolve.** Lean: pin flow data, re-check declarations by evolution rules. Ecosystem agrees and adds
  `/v2` names, so a break is visible in the name too. Topic `versioning`.
- **C9. Money literal.** agents `5usd` versus shells' typed args. Lean: `--budget 5` with a money `format`.
- **C10. The reserved list of seven.** Is seven too many for page 1? hitl keeps it at seven (no `late`) and adds
  `error { kind: nobody }`, a kind, not a new answer.
- **C11. A planner whose answer is a flow.** A hand-over is a start, never a route's answer. Decision 10.
- **C12. Taint versus learnability.** Topic `redteam`.
- **C13. Durability unit.** Cursor per child or checkpoint per super-step. Choreography's hub verdict favors one log per
  run. Topic `ledgercursor`.
- **C14. Field punning versus "no shortcuts".** Conflicts with a settled ruling. Decision 16.
- **C15. Where a script's args come from.** tryout infers from use; settled notes say an `args` line. Conflicts with a
  settled ruling. Decision 15. Ecosystem adds a second script line kind, `uses`, which the settled notes do not name.
- **C16. Unrouted answer: warning or error.** Decision 14.
- **C17. Quieting a warning.** Lean: once per flow, never behind a flag.
- **C18. Who sets a person's cases (new).** agents P3: the flow author's route list sets them, and a default case is
  required for timeout. hitl P1: cases come from the declaration, and `timeout` is the reserved answer. hitl is
  consistent with the settled "the declaration stands alone"; agents P3 is not. Lean: hitl.
- **C19. Literal case lists set by an arg (new).** hitl P2's `--options` makes a declaration's answers depend on an arg
  value. That bends the settled "the declaration stands alone, so fabsh type-checks against it", and ecosystem's
  digest then no longer names one contract. Listed for the owner (decision 21).
- **C20. `format` as the carrier of meaning words (new).** Compose S5 and ecosystem P4 use `format`. JSON Schema
  2020-12 says "it is RECOMMENDED to define additional keywords in a custom vocabulary rather than additional format
  attributes if interoperability is desired" (verified in cross-check), and OpenAI's strict mode lists the formats it
  accepts. flow-types used Effect's `identifier`, which compose found does not survive export. Topic `meaningcarrier`.
- **C21. Tier of the overlapping-rounds check (new).** choreography P5: tier 1, structural, one unrolling. patterns:
  tier 2 search. Lean: common shape in tier 1, rest in tier 2; unproven for arbitrary graphs.
- **C22. "Registry" (new).** shells and security say "program registry"; the Program glossary uses Registry for live
  processes. ecosystem: call the declaration list a catalog. Decision 26.
- **C23. Changing a flow mid-run (new).** choreography P8: a replaced flow applies only at a point with no open asks.
  decision 8 lets a changed declaration go on if compatible. They cover different changes (the flow versus a step's
  declaration); a pending person ask may never be quiescent. Topic `versioning`.
- Open, not yet contradicted: first contact with a running child; a key's start id after restart; family instances in
  the search; recursion and critical sections; lines or data for agents; names across shell lines; field aliases (lean
  no); a shared `needs` word list; a Permissions check per send; checker messages alone (topic `tryout2`); what `down`
  of one branch of `&` does to the others (choreography L10, topic `branchfail`); "different people across steps"
  (`distinct by`, hitl, security's correlated quorum); presence data for absence (hitl P5); whether a first fetch of a
  declaration is honest (ecosystem, topic `caprouting`); location names for local-only programs.

## Decisions for the owner

Each is a yes or no question. None is decided here; a settled ruling is never overruled by research.

1. **Amend 0121 (and 3507) so a parent hears a child through a cursor, newest wins only for the wake?** Yes, 80%. A
   missed answer is the bug three files found; the Ledger has the stream. About 200 lines.
2. **Replace "fires when its field enters a case" with "fires once per answer revision"?** Yes, 75%. A rerun's second
   `green` is a real answer `Stream.changes` drops. Changes 1765 and 2126.
3. **Must a declaration list which output cases are answers, with no default?** Yes, 70%. Listing was right 9 of 9.
4. **Does an input declare a key, and is the same key with another body refused?** Yes, 80%. About 60 lines.
5. **Refuse two routes into one input from branches of one AND split, so joins happen only in a gate?** Yes, 85% (up
   from 80%: session-type linearity and hitl's escalation trace reach it on their own). About 50 lines, plus 40 for
   overlapping rounds.
6. **Rule the flow's logic a pure function with memory in States?** Yes, 80%. Buys search, replay, fork and `project`.
7. **Freeze no spelling of `|`, `&` or the field map until the first-contact trial runs once?** Yes, 80%. Add a people
   arm for answering an ask (hitl P9). About 10 to 14 agent hours plus volunteers.
8. **Pin each run to its flow data hash, and on a changed declaration re-check by evolution rules?** Yes, 75%.
9. **One reserved list of seven that no program may declare, sent by a sender class programs cannot use?** Yes, 80%.
10. **No field may hold a line, flow data, program, case or process, so a hand-over (0029) is a start, never a route's
    answer?** Yes, 80%. Touches how 0029 is used.
11. **Does a script's declaration carry `needs` inferred from its steps, with no `needs` line on page 1?** Yes, 65%.
12. **Hold the taint path rule and vouch step until a red-team trial measures false alarms?** Yes, 75%. Topic `redteam`.
13. **In the shell, is a line one run, so `as` names do not live across lines?** Yes, 55%. A taste call.
14. **Is an unrouted answer an error once progress cases are marked?** Yes, 65%. 18 of 42 lines left one unrouted.
15. **Keep the settled `args` line, and make a `$name` not on it an error?** Yes, 75%. Not an overrule; confirm.
16. **Does "no shortcuts" also forbid `{ reason }` for `{ reason: reason }`?** Yes, 80%.
17. **Does a person's reply input (`door: person`) refuse every route, with the asked person as a second sender class
    beside the runtime?** Yes, 80%. Why: only the asked person (or a delegate) may answer, checked when saved, as 0052
    says for a deferred tool. Cost: a new input mark and one checker rule, about 60 lines.
18. **Does escalation (a backup after a delay) live inside the person step as args, with a `timeout` route to a second
    asker into the same join an error?** Yes, 60%. Why: as a route it is the multi-merge (decision 5). Against: a
    multi-level rota may not hide well inside one actor.
19. **Is a `timeout` never a yes, with a runtime ceiling on every ask and a warning when `timeout` and `yes` reach one
    input?** Yes, 75%. Why: two engines wait for ever by default and one product resumes on timeout; fail closed is the
    common safe default. About 120 lines.
20. **Does a dead round close its pending asks, and is a reply to a closed ask refused to the person with the reason?**
    Yes, 75%. Why: a person's time is the cost; Step Functions and Power Automate both do it. About 60 lines.
21. **Allow a literal case list as an arg (`--options a|b|c`) to set a step's answers?** No for now, 60%. Why: it makes
    a declaration depend on an arg value (C19), weakens the digest as the contract, and its `|` collides with the step
    separator (C3). Stock answer sets cover the tryout's person tasks. Revisit after topic `argcases`.
22. **Is a breaking change to a declaration a new full name (`.../v2`), as in Go?** Yes, 75%. Why: two majors can run in
    one flow and the name says what the checker promises. Cost: a rename loses old flows' names.
23. **Does a saved flow hold full names and digests, with short names only in a `uses` table and a committed lock?**
    Yes, 85%. Six systems agree and none needs a central server. About 250 lines.
24. **Is the meaning-word dictionary a pull-request folder the checker never reads?** Yes, 80%. A wrong word costs a
    hint, not a wrong bind.
25. **Is the flow program one coordinator per run, with projection only a pure function, and the promise "every run
    ends in `done`, `stopped` or `stalled`" instead of "deadlock free"?** Yes, 85%. Why: steps are flow-free (settled),
    and the theory's assumptions (foreign code ends, nothing blocks) do not hold for people and agents.
26. **Call the list of published declarations a catalog, since Registry already means live processes?** Yes, 90%. One
    word changes in shells and security.

## Queue log

Round 1: done `delivery`, `patterns`, `usability`. Added `ledgercursor` (8), `outputkinds` (7), `symmetry` (6).
Raised `tryout` 9, `hitl` 8. Lowered `budgets` 6, `hardware` 5.

Round 2: done `shells`, `agents`, `security`; six claims verified, all held; one limit added to flow-agents. Added
`versioning` (7), `redteam` (7), `caprouting` (7). Raised `hitl` 9, `budgets` 7, `parsing` 7, `interactive` 7.
Lowered `durable` 5.

Round 3: done `tryout`; two claims re-run against the prototype, both held; one count corrected in flow-tryout. Added
`tryout2` (8).

Round 4 (2026-12-08):

- Done: `hitl`, `ecosystem`, `choreography`. Verified six claims against primary sources. hitl: WS-HumanTask 4.4
  `possibleOutcomes` (held; the quoted list of controls was reworded, corrected in cross-check) and Step Functions'
  `TaskTimedOut` text (held). ecosystem: JSON Schema's advice against custom formats and "MUST NOT fail to collect
  unknown formats" (held); MCP registry `server.json` has no tool schemas and carries `fileSha256` (held). choreography:
  Choral's "these assumptions usually do not hold" and "some form of middleware" (held); MPST "linear iff its one-time
  unfolding is linear" and "input conflict at D" (held).
- Added `meaningcarrier` (8): `format` versus a custom vocabulary for meaning words, tested against real validators
  and agent APIs. Settles C20 and the 55% half of decision 24.
- Added `branchfail` (7): what `down` of one branch of an AND split does to the others. No file answers it; it decides
  a runner rule and a checker rule.
- Added `argcases` (6): declarations that depend on args. Decides decision 21 and the family size of D5.
- Dropped `durable`: agents L12, effect-workflow and choreography's hub verdict answer it; the memory unit is in
  `ledgercursor`.
- Dropped `plan9`: routing by rules is refused by D13, and supervision moves to `branchfail`.
- Lowered `versioning` 7 to 6: ecosystem answers names, pins and the `started` digest; only resuming with open asks
  (C23) is left.
- Lowered `budgets` 7 to 6: hitl answers typed durations, instants and the deadline ceiling; the money half is left.
- Kept the rest.
