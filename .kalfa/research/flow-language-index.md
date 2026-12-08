---
summary: The running index of the flow language research, through round 7: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 7, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Nine fields reach this; round 7 adds the algebra: a branch over a closed set can be checked by taking every case.
2. **The shape rule (round 7):** everything that wires the flow is a literal in flow data. A value may pick a route by
   arriving as a declared case, fill an arg, or name an instance in a family with a ceiling. Nothing else. It restates
   the settled "no `if`, routes and gates are the control flow" as a law, and five fields reach it alone.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with checked `examples` (round 7); tools get derived views.
4. The whole line is checked before any step starts. The parser never fails, returns a lossless tree and every error
   in one round, and errors print in three tiers. Every cycle has a cap on a cut of its routes (round 7).
5. The flow hears every answer through one revision per child over an answers stream (about 700 lines, 85%).
6. Every failure, cap and wait ends in a reserved, routable answer. One coordinator per run. Every run ends in `done`,
   `stopped` or `stalled`, and the end line counts the failures it handled (round 7). A person is a program.
7. Taint and the vouch step have a costed, layered trial: $0 layers first (static mutants, a scripted compromised step),
   then about $30 of model runs. Nothing ran.
8. Learnability is still unmeasured. Both the tryout pilot ($0.20 to $0.56) and the red-team handful ($0.80) wait on a
   key and a person. Every round since 4 has spent $0.00 on models.

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): the line is new ground, its parts are not; answers closed, names.
- [flow-types.md](flow-types.md): structural fit, field map, opposite evolution rules for inputs and outputs.
- [effect-workflow.md](effect-workflow.md): runner on `@kalfa/program`; inputs declare a key; keyed `started`.
- [flow-gates.md](flow-gates.md): the round; count gate with `met` and `unmet`; late answers dropped; multi-merge bug.
- [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md):
  S5 got 26 of 28; Haiku and Sonnet wrote correct lines from 29 lines.
- [flow-delivery.md](flow-delivery.md): cursor per child plus doorbell, declared input key, answer versus progress.
- [flow-patterns.md](flow-patterns.md): 43 patterns; three-tier checker; every cycle capped; a `stalled` end.
- [flow-usability.md](flow-usability.md): test first contact with a timer; "and" is the hard part; errors stand alone.
- [flow-shells.md](flow-shells.md): the waist is published JSON; one declaration drives check, completion and hints.
- [flow-agents.md](flow-agents.md): graph as data pinned by hash, caps as named answers, replay as a fold.
- [flow-security.md](flow-security.md): no ambient authority; `needs` and `reads`; text never selects a route.
- [flow-tryout.md](flow-tryout.md): one sheet works for lines; `ask` versus `cannot` need sheet lines.
- [flow-hitl.md](flow-hitl.md): a person is a program with a reply door, closed answers, stamped facts.
- [flow-ecosystem.md](flow-ecosystem.md): `uses` table, lock with digest, a break is a new name, a word dictionary.
- [flow-choreography.md](flow-choreography.md): one coordinator; projection a pure function; promise run ends.
- [flow-cwl.md](flow-cwl.md): copy CWL's declaration layer, not its run model; a language version; conformance cases.
- [flow-ledgercursor.md](flow-ledgercursor.md): cursor delivery works on today's Ledger; about 700 lines.
- [flow-tryout2.md](flow-tryout2.md): no model ran; 22 of 42 lines leave an answer unrouted; 2 of 13 messages pass.
- [flow-meaningcarrier.md](flow-meaningcarrier.md): keep `format` (75%); validator view and agent view.
- [flow-parsing.md](flow-parsing.md): hand-written resilient parser, lossless tree plus all errors, one expected set.
- [flow-tryout3.md](flow-tryout3.md): harness built in scratch, $0.00; three tiers; `met` carries shared fields.
- [flow-enduser.md](flow-enduser.md) (new): eight no-code tool families say copy sample data in declarations, refuse
  silent conversion, closed failure lists, an honest end line and "why not"; 720 lines, 75% on direction.
- [flow-algebra.md](flow-algebra.md) (new): the language sits at the selective level plus three bounds; one shape
  rule; `flow/uncapped-cycle` by deleting capped routes; no script recursion; builders are combinators. 85% on the rule.
- [flow-redteam.md](flow-redteam.md) (new): a five-layer trial of taint arms A, B, C with paired replay; $0 layers
  carry most of it; about $30 for model layers; origin by author role moves noise about 10 times. Nothing ran.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **Answers are a closed, declared set, and every case has a route.** Prior art, compose, agents, shells, security,
   WS-HumanTask, choreography, Rust E0004, and now selective functors (`bindS` needs `Bounded` and `Enum`) and Zapier
   (users hand-write "two paths with opposite conditions"). Files: prior-art, delivery, agents L8, shells L3,
   security L4, hitl L1, choreography L6, tryout2 L3, tryout3 L2, algebra L2, enduser sources.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields: BPMN lint,
   Woflan, LangGraph, session types, hitl, CWL `pickValue`, Snakemake, monoidal categories (a merge is a monoid), and
   n8n's Merge (Input 2 wins by default). Files: gates, patterns L2, usability, agents L6, tryout, choreography L5, hitl
   L6, cwl, tryout3 L7, algebra L4, enduser L8.
3. **Nothing computed at run time picks a step, a choice or a value's type (round 7 strengthens).** Files: shells L4,
   agents L2, security L3, cwl L6, algebra L1 and L5 (applicative and selective versus monad; free applicative; dataflow
   scheduling), enduser L2 and L8 (silent coercion, hidden per-row runs).
4. **Every loop has a bound, and no default bound (round 7 strengthens).** Files: prior-art L5, patterns P2, agents
   D17, algebra L3 (an uncapped trace is "exists n", where analysis dies; bounded dataflow), enduser L10 (Power
   Automate's hidden default of 60, Node-RED's 9, n8n with none).
5. **Every wait has an end, and the end is a named answer, never a silent yes.** Files: prior-art L5, patterns P2,
   gates, agents L3, hitl L4, choreography L2 and L3, cwl, enduser L10, redteam L9 (a tired reader approves).
6. **Every answer names its subject; a late or stale one is dropped.** Files: gates, patterns, delivery, compose,
   agents L6, hitl L2, choreography L8, cwl L11, algebra L6 (late drop as a guard, no reset arc).
7. **Errors stand alone, name the cause, carry the fix, and do not cascade.** Files: types, usability P5, shells L5,
   agents P5, security P6, tryout, ecosystem P6, cwl L4, tryout2 L1, parsing L1 and P7, tryout3 L1 and L3.
8. **A failure is an answer, never a quiet success (new).** Files: delivery, agents, choreography, enduser L5 (Make's
   Skip marks a run successful; Power Automate's `?` returns null), redteam P2 ("the model refused" is not a stop).
9. **The input author declares what makes two messages the same, keyed per start.** Files: effect-workflow, delivery
   P3, agents L7, hitl P3, ledgercursor L5, enduser (IFTTT's `meta.id`, shipped at scale).
10. **Flow data needs one normal form, and order of parallel parts carries no meaning (round 7 strengthens).** parsing
    P9, tryout3's grader, ecosystem P2, algebra L12 (coherence theorem: equal up to diagram isomorphism).
11. **Pin the contract by digest; the running program is not the source.** Files: agents P1, security P1, types,
    ecosystem L1 and L8, cwl L9.
12. **The declaration is the single source; every tool gets a derived view.** Files: shells L2, agents P8, hitl L11,
    ecosystem P3 and P4, cwl, meaningcarrier P2 and P4, parsing P4, enduser L1 (examples drive cards, hints, dry run).
13. **A route fires once per new answer, and no answer is lost.** Files: delivery, patterns P8, prior-art L3,
    choreography L3, ledgercursor, enduser L9 (event versus state is users' top bug class).
14. **A caller checks a callee's published boundary and never opens its body.** Files: types, shells, algebra L8
    (operad of wiring diagrams, open Petri nets), settled "a script is a program".
15. **The receiver checks; extra fields pass.** Files: types, compose, cwl L4. **Meaning words stop wrong binds, and
    must arrive.** Files: types, compose, shells L7, security L7, ecosystem P4, cwl, meaningcarrier L6.
16. **Only declared, mapped fields cross a route.** Files: agents L11, security L1, types, tryout, tryout2, tryout3.
17. **One coordinator holds the run; steps stay flow-free.** Files: choreography L1, security, agents P4, settled.
18. **Check the runner's own step function and reuse it.** Files: patterns L7, effect-workflow, agents P4,
    choreography, ledgercursor P6, enduser P2 (dry run reuses it).
19. **Measure a guard by what it costs honest work, not only what it stops.** Files: redteam L3 and L4 (CaMeL, FIDES),
    usability (silent wrong), enduser L5. **Version the language, not only the programs.** Files: cwl L8, enduser.

## Design changes proposed

Rows D1 to D61 come from rounds 1 to 6 (reasons in git history); rows marked (r7) are new or changed.

| # | Change | Supported by | Sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | Parent hears a child through one revision per child over an answers stream | delivery, patterns, choreography, ledgercursor | 85% | Changes 0121, 3507. Dec 1. |
| D2 | Edges on the writer's side; `flow/answer-without-subject` | ledgercursor, delivery | 70% | Keeps 1765, 2126. Dec 2. |
| D3 | Each output case marked answer or progress | delivery, compose, security, hitl, ledgercursor | 75% | Open item. Dec 3. |
| D4 | Input declares its key, hashed with the start; `KeyConflict` | effect-workflow, delivery, agents, hitl, ledgercursor, enduser | 80% | Dec 4. |
| D5 | Rounds keyed by subject; count gate; families through a gate | gates, patterns, agents, tryout3 | 80% | Extends gates item. |
| D6 | `&` only splits; every join a gate; `merge-after-split` an error, including the split's own step | 9 fields; tryout3, algebra L4 | 85% | Dec 5. |
| D7 | Three checker tiers; tier 2 searches the step function; (r7) three verdicts with a printed size bound | patterns, choreography, algebra P6 | 75% | Dec 6. |
| D8 | One reserved answer list of seven | delivery, patterns, security, agents | 80% | Dec 9. |
| D9 | Diagnostics: trace, numbered labels, hint safety, spans with an end, a flow-data path place | patterns, usability, shells, security, parsing | 75% | Extends "a line, with a column". |
| D10 | First-contact trial before spellings freeze; (r7) four items on order, repeats, undo, "and" | usability, shells, security, hitl, enduser P7 | 80% | Dec 7. |
| D11 | Drop `{ spent }` shorthand | usability, agents, tryout2 | 85% | Dec 16. |
| D12 | A person is a program: `ask`, a `door: person` reply input | agents, patterns, security, hitl | 75% | Dec 17. |
| D13 | Static names; reserved words; habit-error table | shells, security, tryout2, tryout3 | 85% | Fits `$ticket`. |
| D14 | Completion, messages and "incomplete" from one expected-token set | shells, parsing | 85% | None. |
| D15 | Args read by declared JSON type | shells | 80% | C9. |
| D16 | Run pins its flow data hash, over a normal form | agents, security, types, ecosystem, parsing | 75% | Dec 8, 37. |
| D17 | Caps at three levels, all ending in `limit`; (r7) per-cycle caps are for search size and meaning, the run cap for termination | agents, patterns, algebra trace 4 | 85% (55% money) | Topic `budgets`. |
| D18 | Replay and fork are folds | agents, choreography, ledgercursor, enduser P5 | 70% | Dec 6. |
| D19 | Declarations gain `needs` and `reads` | security, redteam (precondition) | 75% | Dec 11. C28. |
| D20 | Untrusted text never selects a route | security, hitl, cwl | 85% | 0029. Dec 10. |
| D21 | Two-point taint; vouch step; (r7) decided by redteam's P8 rule | security, redteam | 60% | Dec 12. |
| D22 | A run carries its caller's grant | security | 85% | Fits 0029, 0056, 0057, 0070. |
| D23 | Model parse failure ends in `error { kind: invalid }` | agents | 65% | None. |
| D24 | A guard is `&` plus withdraw | agents, tryout3 | 55% | Needs a trace. |
| D25 to D28 | `unknown-field` lists the receiver's fields; `join-overlap`; capped route with no `limit` route warns; nearest sheet form on an unexpected token | tryout rounds, gates, patterns, agents, parsing | 75 to 85% | Dec 5, 14. |
| D29 | Agent sheet gains lines for `args`, gates, family, race, `ask`; (r7) the shape rule as one sentence | tryout, tryout2, algebra P1 | 75% | C15. |
| D30 to D32 | Every ask has an end, `timeout` never yes; escalation inside the asked party; a dead round closes its asks | hitl, choreography, agents, gates | 60 to 75% | Dec 18 to 20. |
| D33, D34 | `uses` table and sha256 lock; a breaking change is a new full name | ecosystem, cwl | 85%, 75% | Dec 22, 23. |
| D35 | Meaning-word dictionary the checker never reads; words on `format` | ecosystem, types, cwl, meaningcarrier | 80% (75% `format`) | Dec 24. |
| D36 | Type search `find --takes`; (r7) a `--gives` side for converter hints | ecosystem, enduser P3 | 70% | After trial. |
| D37 | `started` carries the declaration digest | ecosystem, types, cwl | 75% | Program ticket. |
| D38 | One coordinator; `project(flow, step)` pure | choreography | 85% | Dec 25. |
| D39 | `gate-waits-on-withdrawn`, `overlapping-rounds` | choreography, gates | 65% | Dec 5. C21. |
| D40 | Run-ends property test; (r7) plus law tests: fit transitive, normal form idempotent, inline equals nest, merge order-free | choreography, patterns, ledgercursor, algebra P9 | 80% | None. |
| D41 | Question page shows what each answer does; (r7) the red-team trial varies it | hitl, security, redteam L3 | 55% | None. |
| D42 | A meaning word may sit on any leaf, numbers too; (r7) needs `Schema.Int` or `Schema.Finite`, since `Schema.Number` drops `format` | cwl, compose, ecosystem, meaningcarrier, cross-check | 85% | None. |
| D43, D44 | Receiver lists words (`anyOf`), string equality; `flow/unstated-meaning` warns | cwl, ecosystem, meaningcarrier | 80%, 70% | Dec 31. |
| D45 | Every declaration names its language version | cwl, enduser (Make renamed handlers) | 80% | Dec 30. |
| D46, D47 | `needs` versus `hints`; (r7) failure kinds from a closed author list, line writers see `error` | cwl, enduser P6 | 65%, 60% (was 50%) | C28, C10. Dec 34. |
| D48 | Conformance cases: JSON after lowering, a text corpus before it; (r7) examples and a corpus of values in name slots join it | cwl, compose, parsing, enduser L12, algebra P2 | 70% | After Dec 7. |
| D49, D50 | Unrouted card answer a tier 2 error; three tiers through one `visible` function | tryout2, tryout3, parsing | 70%, 75% | Dec 14, 32. |
| D51 | Count gate `met` carries shared fields plus a keyed `answers`; (r7) a merge must be a commutative monoid | tryout2, tryout3, algebra L4 and P7, enduser L8 | 75% (up from 70%) | Dec 28. |
| D52 | Family key spelling: `$owner` with `key-shadows-arg`, or bare | tryout2, tryout3, gates | 50/50 | C26. Dec 29. |
| D53 | "First of" is first heard by the flow | ledgercursor | 75% | Dec 33. |
| D54 to D58 | Hand-written resilient parser; "incomplete" versus "wrong"; no spans in flow data; graph edits as text edits; a damaged route counts as routed | parsing, usability | 70 to 85% | Fits "thin front end". |
| D59 | Flow data hash over a normal form; route order carries no meaning | parsing, tryout3, algebra L12 | 70% (up from 60%) | Dec 37. |
| D60, D61 | `forValidator` and `forAgent` views; no `x-` spelling; (r7) views must read `format` inside `allOf` | meaningcarrier, cross-check | 75%, 80% | None. |
| D62 | (r7) `examples` on every case and field; `flow/example-misfit` error, `flow/no-example` warning | enduser P1, meaningcarrier, tryout3 | 80% | Dec 39. |
| D63 | (r7) Dry run over the examples through the runner's step function | enduser P2, patterns L7 | 55% | Dec 39. |
| D64 | (r7) Text templates embed only strings, integers and printable words | enduser P4, narrows types (b) 4 | 70% | Dec 40. C34. |
| D65 | (r7) End line counts handled reserved answers; `why` and `why-not` with a closed reason list | enduser P5, agents, gates, choreography | 70% | Dec 41. |
| D66 | (r7) `flow/uncapped-cycle`: delete capped routes, the rest must be acyclic | algebra P3, patterns L3 | 80% | Dec 42. |
| D67 | (r7) `flow/script-cycle`: no script recursion for now | algebra P4 | 70% | Dec 43. C33. |
| D68 | (r7) Private names per script call; tier 2 tries a callee at two overlapping starts | algebra P5 and L9 | 65% (60% on the check) | Dec 44. C35. |
| D69 | (r7) TypeScript builders are combinators returning flow data, never generators | algebra P8 and L5 | 75% | Dec 45. |
| D70 | (r7) Red-team trial in five layers, $0 layers first, paired replay, both origin marks | redteam P1 to P8 | 80% on shape | Dec 12, 46, 47. |

## Contradictions and open questions

- **C1 to C9, C13, C23 (low stakes or settled).** Unmarked case default: none (Dec 3). Field map spelling and step
  separator: for the trial (parsing: a newline rule helps recovery). Hash in short errors; replies per input; cost of
  hearing; same key other body; durability unit: settled by ledgercursor. Pin versus evolve and mid-run change: topic
  `versioning`. Money literal: `--budget 5` with a money word.
- **C10. The reserved list of seven on page 1.** Too many? enduser P6 keeps failure kinds off page 1 (author page).
- **C11. A planner whose answer is a flow.** A hand-over is a start. Dec 10.
- **C12. Taint versus learnability.** Now has a measurable rule (redteam P8). Dec 12.
- **C14, C15. Field punning versus "no shortcuts"; where args come from.** Settled rulings. Dec 15, 16.
- **C16. Unrouted answer: warning or error.** Tier 2 removes the cascade; agent half unmeasured. Dec 14.
- **C17, C18, C19.** Quieting a warning once per flow; hitl sets a person's cases; literal case lists by arg (Dec 21;
  algebra P10: closed for cost, not principle).
- **C20. `format` as the meaning carrier: settled in round 6.** Round 7 cross-check adds: `Schema.Number` drops
  `format`, `description` and `examples` on export, and `Schema.Int` nests them under `allOf` (run on Effect 4.2.1).
  So a meaning word on a number needs `Int` or `Finite`, and every view must walk `allOf`. Open: live agent API calls.
- **C21, C22, C24, C27.** Overlapping-rounds tier; "catalog"; key lasts one start; warnings shown only with no errors.
- **C25. Count gate `met` payload.** Lean keyed record, now with algebra's reason (commutative merge). Race payloads
  with mixed member fields still open. Dec 28.
- **C26. `$` on a family key.** gates and tryout3 keep `$owner`; tryout2 leans bare. Both fit the settled `$ticket`;
  keeping `$` gives it a second job. Dec 29.
- **C28. Two meanings of `needs`.** Dec 34. **C29. "First of".** Dec 33.
- **C30. Does a syntax error hide semantic errors?** parsing says no; tryout3 cites TypeScript, which says yes, but
  builds no. Lean parsing. **C31.** The word for a missing token ("expected" banned; "needs" taken). For the trial.
- **C32. Unlisted meaning words versus strict validators.** The validator view is the only supported path.
- **C33. Script recursion (new).** flow-algebra.md P4 refuses it (`flow/script-cycle`); flow-patterns.md allows it with
  a depth cap. Not a settled-ruling conflict: the settled "a script is a program" says nothing on recursion. Lean
  algebra until a real flow needs it; a depth cap can be added later like a route cap. Topic `recursion`. Dec 43.
- **C34. Is a text template an expression in a route? (new)** flow-types.md (b) 4 allows `"CI is red: {failed}"`;
  flow-enduser.md P4 narrows it to strings and integers. The settled rulings forbid `if`, `while` and `for` and say
  "no shortcuts", but say nothing on templates. The algebra allows them (a template fills a value, it picks nothing).
  The open risk is injection through a template, as GitHub Actions' `${{ }}` shows. Topic `templates`. Dec 40.
- **C35. Private names per call versus "one name is one process for the run" (new).** algebra P5 makes a script's step
  names private to one call; the leaning (not ruled) note says a name is one process for the run. They agree if "run"
  means one call's run. Say which in the rule. Dec 44.
- **C36. Relax the guard or weaken the rule? (new)** flow-security.md P4: if users hit false alarms, relax guarded
  permissions, never weaken the rule. flow-redteam.md P8: if the measured price is too high, ship the path rule as a
  tier 3 warning. Both files are research; no settled ruling. Lean: let the trial decide, with redteam's thresholds.
- **C37. Where origin is marked (new).** flow-security.md marks by program (`reads: outside`) and field; redteam L7
  counts 108 member and 10 unassociated authors among the 118 issues in this repo's 200 newest items (verified in this
  cross-check), so field-kind marking taints every issue and author-role marking about 8%. Dec 47.
- **C38. Should a flow that keeps stalling switch itself off? (new)** enduser lesson 6: Zapier, Make and Power Automate
  all do; no file decides. Topic `autooff`. Dec 48.
- **C39. Family width cutoffs (new).** algebra L10 tests widths `0, 1, N-1, N, N+1, max` by its own reasoning, with no
  source. Topic `familycutoff`.
- Open, not yet contradicted: first contact with a child already `green`; a chatty answer field; who may write
  `answers/<name>`; a person's reply door on the same ring; recursion inside families; names across shell lines; field
  aliases (lean no); `down` of one branch of `&` (topic `branchfail`); whether a first fetch of a declaration is honest
  (topic `caprouting`); D1's runner host waits on ticket 3345; lexer edge cases (parsing); `stop open` only where a
  card has `drop`; no undo word (enduser L9: the sheet must say pushes stay after `stopped`); whether the repo's merge
  queue and required reviews already stop most P-class attacks (redteam P9's uncosted fifth arm).

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons for 1 to 38 are in the rows above and in rounds 5 and 6 in git history.

1. Amend 0121 and 3507 so a parent hears every answer through a cursor over an answers stream? Yes, 85%.
2. Keep 1765 and 2126 ("fires when it enters a case") with writer-side edges? Yes, 70%. enduser L9 backs it.
3. Must a declaration list which output cases are answers, with no default? Yes, 75%.
4. Does an input declare a key, hashed with the target's start, with a typed `KeyConflict`? Yes, 80%.
5. Refuse two routes into one input from branches of one AND split? Yes, 85% (nine fields now).
6. Rule the flow's logic a pure function with memory in States? Yes, 80%.
7. Freeze no spelling of `|`, `&` or the field map until the first-contact trial? Yes, 80%.
8. Pin each run to its flow data hash and re-check changed declarations by evolution rules? Yes, 75%.
9. One reserved list of seven that no program may declare? Yes, 80%.
10. No field may hold a line, flow data, program, case or process? Yes, 85% (up from 80%: the shape rule).
11. A script's `needs` inferred from its steps, no `needs` line on page 1? Yes, 65%.
12. **Hold taint and the vouch step until the layered red-team trial, decided by its P8 thresholds?** Yes, 75%. Why:
    redteam shows the rule's stops are a unit test and its price is what needs measuring. Cost: $0 for layers 0 and 1,
    about $30 (ceiling $45) for the model layers, 2.5 person hours for real readers.
13. In the shell, is a line one run? Yes, 55%.
14. Is an unrouted card answer a tier 2 error, shown only when tier 1 is empty, with the fix in the hint? Yes, 70%.
15. Keep the settled `args` line; a `$name` not on it is an error? Yes, 75%. Confirm only.
16. Does "no shortcuts" forbid `{ reason }`? Yes, 80%.
17. A person's reply input refuses every route? Yes, 80%.
18. Escalation inside the person step as args? Yes, 60%.
19. A `timeout` never a yes, with a ceiling on every ask? Yes, 75%.
20. A dead round closes its asks? Yes, 75%.
21. A literal case list as an arg? No for now, 60%. Topic `argcases`.
22. A breaking change is a new full name? Yes, 75%.
23. A saved flow holds full names and digests, short names only in `uses` and a lock? Yes, 85%.
24. Meaning-word dictionary as a pull-request folder the checker never reads, words on `format`? Yes, 80% and 75%.
25. One coordinator per run, every run ends in `done`, `stopped` or `stalled`? Yes, 85%.
26. Call the list of published declarations a catalog? Yes, 90%.
27. **Copy tryout3's harness (about 740 lines, in a scratch folder a reboot clears) onto the prototype branch, then
    run the pilot at $0.20 to $0.56?** Yes, 85%. Why: every agent-side decision waits on it. Needs a key and the copy.
28. Does a count gate's `met` carry shared fields plus a keyed `answers`? Yes, 75%.
29. Is a family key read with `$`, with a key that shares a name with a script arg an error? No lean, 50%.
30. Every declaration names its language version? Yes, 80%.
31. Warn when a receiver states a meaning word and the sender none? Yes, 70%.
32. Print diagnostics in three tiers through one `visible` function? Yes, 75%.
33. Is "first of" the first answer heard by the flow? Yes, 75%.
34. Rename CWL-style runtime requirements so `needs` keeps security's meaning? Yes, 60%.
35. Hand-written resilient recursive-descent parser, no generator or incremental parse? Yes, 80%.
36. Give `@kalfa/diagnostics` a span with an end and a flow-data path place, beyond "a line, with a column"? Yes, 75%.
37. Does the flow data hash cover a normal form where route and send order carry no meaning? Yes, 70% (up from 60%:
    algebra L12 gives the theorem behind it).
38. Publish only `format`, derive a validator view and per-API agent views? Yes, 75%. A 20-request live check first.
39. **(new) Add JSON Schema `examples` to every case and field, checked by `flow/example-misfit`?** Yes, 80%. Why: every
    no-code tool maps fields on sample data, and examples feed cards, hints and conformance cases. Cost: 80 lines, 3
    agent hours. The dry run on top (250 lines) waits for the trial, 55%.
40. **(new) May a text template on a route embed only strings, integers and printable meaning words?** Yes, 70%. Why:
    it is the one place the field map converts a type (Make's and Zapier's worst bugs are quiet conversions). About 20
    lines. Topic `templates` checks the injection side.
41. **(new) Must the end line count handled reserved answers, and should fabsh answer `why` and `why-not` from a closed
    reason list?** Yes, 70%. Why: Make's "Skip is success" hides failures; the Whyline result cut debugging time to
    about an eighth. About 240 lines. After the trial.
42. **(new) Is "every cycle is capped" checked by deleting capped routes and requiring the rest to be acyclic?** Yes,
    80%. Why: the weaker "some route in the cycle has a cap" passes a capped fix loop with an uncapped sibling (algebra
    trace 3). About 40 lines.
43. **(new) Refuse a script that calls itself, directly or through others, for now?** Yes, 70%. Why: nothing needs it
    yet and a depth cap grows the search exponentially; a cap can be added later. Conflicts with flow-patterns.md's
    lean (C33), not with a ruling.
44. **(new) Are a script's step names private to one call, so two calls never share a step?** Yes, 65%. Why: a sound
    script can break its caller when run twice at once (workflow nets). The two-start check is 80 lines, 60%.
45. **(new) Are the TypeScript builders combinators that return flow data, never `Effect.gen`-style generators?** Yes,
    75%. Why: a generator lets a value decide the structure, which the checker cannot see. Programs keep
    `Build.toLayer(Effect.gen(...))`. Cost: a README rule and one type test.
46. **(new) Run the red-team trial's $0 layers (static mutants, scripted compromised step) before any paid layer?**
    Yes, 85%. Why: they answer "what the rule stops" exactly; only noise and the reader need money.
47. **(new) Mark outside origin by author role, not by field kind, in the trial's main arm?** Yes, 65%. Why: in this
    repo it moves the taint share from all issues to about 8%. The trial runs both.
48. **(new) Should a flow that stalls over and over switch itself off?** No lean, 50%. Topic `autooff`.

## Queue log

Rounds 1 to 4: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`. Dropped `durable`, `plan9`. Round 5: done `cwl`, `ledgercursor`, `tryout2`; added
`tryout3`, `gatepayload`. Round 6: done `meaningcarrier`, `parsing`, `tryout3`; six claims held; added `normalform`,
`diagplace`; lowered `gatepayload` to 4 and `interactive` to 6.

Round 7 (2026-12-08):

- Done: `enduser`, `algebra`, `redteam`. Six claims checked against primary sources, all held; two notes added:
  - enduser: Effect 4.2.1 `toJsonSchemaDocument` keeps `examples` on a struct, a string and `Schema.Int` and drops them
    on `Schema.Number` (run here). Note added: `Number` also drops `format` and `description`, and `Int` nests them
    under `allOf`. The trigger-action bug paper's 83.6% against 22.4% on ambiguous order, and the 51.4% and 37.1%
    figures, match its text.
  - algebra: `bindS` is "a restricted version of monadic bind" requiring `Bounded` and `Enum`, and `Over` and `Under`
    exist (`Control/Selective.hs`, main branch). Workflow net soundness theorem 6.1 and the "no form of soundness is
    decidable" rule of thumb match the paper. Note added: the paper ties undecidability to cancellation with unbounded
    places.
  - redteam: CaMeL table 8 (no attack) gives 33.87% and 53.23%, table 9 (under attack) 26.54% and 45.34%. This repo's
    200 newest items hold 118 issues, 108 by members and 10 with no association (`gh api`, today).
- Added `familycutoff` (7), replacing `symmetry`: both are about keeping tier 2's search small, and cutoffs decide
  algebra L10's test widths.
- Added `templates` (6): settles C34 and Dec 40.
- Added `recursion` (5): settles C33 and Dec 43.
- Added `autooff` (4): settles C38 and Dec 48.
- Raised `outputkinds` 5 to 6: enduser L9 shows event versus state is users' top bug class.
- Lowered `normalform` 6 to 5: algebra L12 settles that order carries no meaning; only hash details remain.
- Lowered `argcases` 6 to 5: algebra P10 and trace 8 settle the principle (a declared finite domain is checkable).
- Not added: a red-team or tryout run. Both wait on a key and a person (Dec 27, 46), not on research.
