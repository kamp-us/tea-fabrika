---
summary: The running index of the flow language research, through round 5: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 5, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Eight fields reach this; round 5 adds Rust's non-exhaustive match (E0004), an error, not a warning.
2. A route fits when shapes fit structurally (receiver's fields only, extras pass), with a field map and a meaning word
   per field. Each program publishes one self-contained JSON declaration per version; a flow pins its digest. The
   scientific workflow languages type independent authors' tools the same way, and none puts meaning on plain values.
3. The whole line is checked before any step starts. Names, targets and cases are literals; `$arg` is a value. No
   expression sits in a route: CWL's `valueFrom` turns its type check off, and Nextflow dropped `|` and `&` when typed.
4. The flow hears every answer through one revision per child in its States, read from an answers stream the child
   writes only for answers. This is read from code and works with today's Ledger (ledgercursor, 85%). About 700 lines.
5. Every failure, cap and wait ends in a reserved, routable answer. One coordinator per run. The promise is: every run
   ends in `done`, `stopped` or `stalled`.
6. A person is a program with a reply door only that person can use, closed answers, stamped facts, and a deadline that
   is never a yes.
7. The flow's logic is one pure function: checker search, replay, fork and `project` reuse it. A run carries its
   caller's rights, checked at each send.
8. Learnability is a test. Agents: 38 of 39 lines right after one feedback round, but 22 of 42 lines left an answer
   unrouted, and 7 of 13 checker messages on plausible wrong lines name no cause and no fix. People: no data yet.

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): the line is new ground, its parts are not; answers closed, names
  not positions, loops capped.
- [flow-types.md](flow-types.md): structural fit from published declarations, field map, opposite evolution rules for
  inputs and outputs, blame at run time.
- [effect-workflow.md](effect-workflow.md): keep the runner on `@kalfa/program`; inputs declare a key; once per life
  is a keyed `started` message.
- [flow-gates.md](flow-gates.md): one idea, the round; count gate with `met` and `unmet`; late answers dropped; found
  the multi-merge bug.
- [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md):
  S5 got 26 of 28; Haiku and Sonnet wrote correct lines from 29 lines.
- [flow-delivery.md](flow-delivery.md): cursor per child plus doorbell, declared input key, answer versus progress,
  `gap` answer, "effectively once".
- [flow-patterns.md](flow-patterns.md): 43 patterns sorted; three-tier checker; every cycle capped; a `stalled` end.
- [flow-usability.md](flow-usability.md): test first contact with a timer; "and" is the hard part; errors stand alone.
- [flow-shells.md](flow-shells.md): the waist is published JSON; one declaration drives check, completion and hints.
- [flow-agents.md](flow-agents.md): graph as data pinned by hash, caps as named answers, a person as a typed step,
  replay as a fold; refuse model-picked routes.
- [flow-security.md](flow-security.md): no ambient authority; `needs` and `reads`; text never selects a route; the
  runner is the wall.
- [flow-tryout.md](flow-tryout.md): one sheet works for lines; `ask` versus `cannot` need sheet lines; checker gaps.
- [flow-hitl.md](flow-hitl.md): a person is a program with a reply door, closed answers, stamped facts, a deadline
  never yes; escalation inside the asked party.
- [flow-ecosystem.md](flow-ecosystem.md): `uses` table, lock with digest, a break is a new name, a meaning-word
  dictionary the checker never reads, type search.
- [flow-choreography.md](flow-choreography.md): one coordinator; projection as a pure function; promise run ends;
  linearity and a gate-waits-on-withdrawn rule.
- [flow-cwl.md](flow-cwl.md) (new): copy the declaration layer of CWL, WDL, Nextflow, Snakemake and Galaxy, not their
  run model; a word on any field saying what, not how; receiver lists words; warn when the sender states none;
  `needs` versus `hints`; a language version; a conformance file.
- [flow-ledgercursor.md](flow-ledgercursor.md) (new): cursor delivery works on today's Ledger with an answers stream
  and a keyed ring pushed by the child; about 24 rows per answer; the flow's hearing order is the one order; the key
  hash must hold the target's start; D1 is about 700 lines, D2 may vanish.
- [flow-tryout2.md](flow-tryout2.md) (new): no model ran ($0.00); replay finds 22 of 42 lines with an unrouted answer;
  2 of 13 checker messages pass place, cause and fix; a ready matrix with a control arm, about $4 to $12.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **Answers are a closed, declared set, and every case has a route.** Prior art, compose, agent frameworks, shells,
   security, people (WS-HumanTask), choreography, and now Rust E0004 ("alter your patterns so that every possible value
   of the input type is matched"). Files: prior-art, delivery, agents L8, shells L3, security L4, hitl L1,
   choreography L6, tryout2 L3. Cost: as a warning, 22 of 42 lines left an answer unrouted (tryout2, C16).
2. **Two writers into one input after a split are a defect.** BPMN lint, Woflan, LangGraph, session-type linearity,
   hitl's escalation trace, and now CWL's `pickValue: the_only_non_null` (a run-time error for "more than one active
   code path") and Snakemake's `AmbiguousRuleException`. Files: gates, patterns L2, usability, agents L6, tryout T3,
   choreography L5, hitl L6, cwl (Wiring, Snakemake). Seven fields. Today's checker still passes it (tryout2 R1).
3. **Every wait has an end, and the end is a named answer, never a silent yes.** Files: prior-art L5, patterns P2,
   gates, agents L3, hitl L4, choreography L2 and L3. CWL's 1.3 `loop` makes `when` mandatory; Nextflow's recursion
   has `.times(n)` (cwl, cycles).
4. **Every answer names its subject; a late or stale one is dropped.** Files: gates, patterns, delivery, compose 6,
   agents L6, hitl L2, choreography L8. nf-core moved identity out of an open `meta` map into typed records (cwl L11).
5. **Pin the contract by digest; the running program is not the source.** Go, Nix, Deno, Unison, OCI, MCP, LangGraph,
   and now CWL `dockerPull` digests, WDL, Snakemake commits, and nf-core's two bugs where a hash changed every run or
   missed a file. Files: agents P1, security P1, types, ecosystem L1 and L8, cwl L9.
6. **Nothing computed at run time picks a step, a choice or a value's type.** Shells, agents, security, hitl P2,
   ecosystem P7, and now CWL (`valueFrom` skips the type check) and Nextflow (typed mode refuses `|` and `&`).
   Files: shells L4, agents L2, security L3, cwl L6.
7. **A route fires once per new answer, and no answer is lost.** Files: delivery, patterns P8, prior-art L3,
   choreography L3, ledgercursor (shown in code: a cursor plus writer-side edges).
8. **The input author declares what makes two messages the same, and the key lives one start.** Effect, Stripe,
   Restate, Temporal, Durable Functions, `ask` keyed by `about`; ledgercursor adds the start. Files: effect-workflow,
   delivery P3, agents L7, hitl P3, ledgercursor L5.
9. **The receiver checks; extra fields from the sender pass.** S3 and S5, `cwltool`'s record check, Nextflow typed
   processes ("additional fields ... are ignored"). WDL is the strict outlier. Files: types, compose, cwl L4.
10. **One coordinator holds the run; steps stay flow-free.** Files: choreography L1, security, agents P4, settled.
11. **Meaning words on fields stop wrong binds.** Files: types, compose, shells L7, security L7, ecosystem P4, cwl L1
    and L2. Caveat from two sides: an optional word stays empty (nf-core, 232 of 353 empty; compose's silent fallback),
    and JSON Schema advises a custom vocabulary over custom formats (C20).
12. **The declaration is the single source for check, completion, hints, forms and prompts.** Files: shells L2,
    agents P8, hitl L11, ecosystem P3, cwl (Schema Salad does four jobs from one file; CWL `Operation`).
13. **Only declared, mapped fields cross a route.** Files: agents L11, security L1, types; tryout and tryout2 (U1)
    found the checker does not hold it yet (D25).
14. **Errors stand alone, name both ends, carry the fix.** Files: types, usability P5, shells L5, agents P5,
    security P6, tryout, ecosystem P6, cwl L4 ("expected a, b, c"), tryout2 L1, L2, L8 (detail beats "wrong").
15. **Check the runner's own step function and reuse it.** Files: patterns L7, effect-workflow, agents P4,
    choreography P2 and P6, ledgercursor P6 (a property test over `MemoryLedger`).
16. **Version the language, not only the programs (new).** CWL `cwlVersion`, WDL `version`, Galaxy `profile`. One file
    (cwl L8), three systems. A second axis beside ecosystem's pins.

## Design changes proposed

| # | Change | Supported by | Sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | A parent hears a child through one revision per child in States; the child writes `answers/<name>` and pushes a keyed ring per answer; stage 1 without the answers stream for the trial | delivery P1, patterns P8, choreography L3, ledgercursor P1 to P5 | 85% (up from 80%) | Changes the letter of 0121 and 3507. Decision 1. |
| D2 | Edges found on the writer's side, so "fires when it enters a case" holds; `flow/answer-without-subject` | ledgercursor L8, delivery P5 | 70% | Was a change to 1765 and 2126; now keeps them. Decision 2. |
| D3 | Each output case is marked answer or progress | delivery P2, compose 8, security L4, hitl, ledgercursor P1 | 75% | Answers an open item. Decision 3. |
| D4 | An input declares its key; id hashes tag, target start and key; checked at the door; typed `KeyConflict` | effect-workflow, delivery P3, agents P3, hitl P3, ledgercursor P4 | 80% | None. Decision 4. |
| D5 | Rounds keyed by subject; count gate `N of (...)`; families read through a gate | gates, patterns, agents L6 | 80% | Extends the open gates item. |
| D6 | `&` only splits; every join is a gate; `merge-after-split` is an error | patterns, gates, agents, choreography L5, hitl, cwl, tryout2 R1 | 85% | Narrows the BPMN gateway tryout. Decision 5. |
| D7 | Three checker tiers; tier 2 searches the runner's step function | patterns P1, P5, choreography P6 | 75% | Needs decision 6. |
| D8 | One reserved answer list of seven, programs may not declare them | delivery, patterns, security, agents | 80% | Decision 9. |
| D9 | `@kalfa/diagnostics` gains trace, numbered labels, hint safety | patterns, usability, shells, security | 75% | Fits "serves every need". |
| D10 | First-contact trial before spellings freeze, with people | usability, shells, security, hitl P9 | 80% | Decision 7. |
| D11 | Drop the `{ spent }` shorthand | usability P4, agents P2, tryout2 (0 of 78 used it) | 85% | Fits "no shortcuts". Decision 16. |
| D12 | A person is a program: `ask`, a `door: person` reply input, closed answers, stamped facts | agents P3, patterns P9, security P4, hitl | 75% | Fits "`@name` is a person". Decision 17. |
| D13 | Static names; reserved words cannot be program names; a habit-error table | shells, security P3.2, tryout2 L8 | 85% | Fits `$ticket`. |
| D14 | Completion from the parser's expected-token set; `describe` and `explain` share the printer | shells P2, P3 | 75% | None. |
| D15 | Args read by declared JSON type; no guess from spelling | shells P5 | 80% | Conflicts with agents' `5usd` (C9). |
| D16 | A run pins its flow data hash; changed declarations re-checked by evolution rules | agents P1, security P1, types, ecosystem P2 | 75% | Decision 8. |
| D17 | Caps at three levels, all ending in `limit { which, count }` | agents P2, patterns P2 | 85% (55% money) | Topic `budgets`. |
| D18 | Replay and fork are folds over recorded answers | agents P4, choreography L1, ledgercursor L4 | 70% | Depends on decision 6. |
| D19 | Declarations gain `needs` and `reads` | security P1, P2 | 75% | Decision 11. C28. |
| D20 | Untrusted text never selects a route; no field holds a line, flow, program, case or process | security P3, hitl P2, cwl L6 | 85% | Touches 0029 (C11). Decision 10. |
| D21 | Two-point taint; guarded needs behind taint need a passkey proof step | security P4 | 60% | Decision 12. |
| D22 | A run carries its caller's grant, checked at each send; `denied` reserved | security P2, P6 | 85% | Fits 0029, 0056, 0057, 0070. |
| D23 | A model step's parse failure ends in `error { kind: invalid }` | agents P6 | 65% | None. |
| D24 | A guard is `&` plus withdraw | agents P7 | 60%, untraced | Needs a trace. |
| D25 | A mapped field the input lacks is `flow/unknown-field`, listing the receiver's fields | tryout T6, tryout2 U1, agents L11, security L1, cwl L4 | 85% | None. |
| D26 | Several gates into one input on overlapping answers, `flow/join-overlap` | tryout T3, gates, patterns | 80% | Part of decision 5. |
| D27 | A capped route with no `limit` route warns | tryout, patterns P2, agents L3, tryout2 P3 | 75% | Decision 14. |
| D28 | Every unexpected token gets the nearest sheet form; habit table names habit and replacement | tryout, shells P1, tryout2 P1 and L8 | 80% | None. Before the matrix. |
| D29 | The agent sheet gains six lines, plus `args`, gates, family, race and the `ask` missing-name rule | tryout, tryout2 appendix | 75% | Script lines touch C15. |
| D30 | Every ask has an end; `timeout` never yes; `flow/silence-is-yes` warns | hitl P4, choreography L3, agents L3 | 75% | Decision 19. |
| D31 | Escalation, delegation and absence live inside the asked party | hitl P5, L6, L12 | 60% | Decision 18. |
| D32 | A dead round closes its pending asks; a late reply is refused with the reason | hitl P6, choreography P3, gates | 75% | Decision 20. |
| D33 | `uses` table; full names location-shaped; lock holds name, version, sha256 of RFC 8785 JSON; tests that a digest is stable across runs and host languages | ecosystem P1 to P3, cwl (nf-core hash bugs) | 85% | Adds a `uses` line. Decision 23. |
| D34 | A breaking change is a new full name (`/v2`); published files never change | ecosystem L4, L7, P3; cwl P4 (input gaining a word breaks) | 75% | Decision 22. |
| D35 | A meaning-word dictionary the checker never reads; "link to what it means" is its only gate | ecosystem P4, types, cwl (EDAM's curated gate too heavy) | 80% (55% on `format`) | Decision 24. C20. |
| D36 | Type search `find --takes`, `--from` | ecosystem P5 | 70% | After the first trial. |
| D37 | The `started` fact carries the declaration digest | ecosystem P9, types, cwl (nf-core "report each tool's version" is MUST) | 75% | Program ticket. |
| D38 | One coordinator per run; `project(flow, step)` a pure function | choreography P1, P2 | 85% | Decision 25. |
| D39 | `flow/gate-waits-on-withdrawn`, `flow/overlapping-rounds`, a bystander hint | choreography P3 to P5, gates | 65% | Part of decision 5 (C21). |
| D40 | A run-ends property test for the runner | choreography P6, patterns, ledgercursor P6 | 80% | None. |
| D41 | The question page shows what each answer will do | hitl P7, security P4 | 55% | None. |
| D42 | A meaning word may sit on any leaf and names what a value is, never its encoding | cwl P1, compose S5, ecosystem P4 | 85% | None. |
| D43 | A receiver lists the words it takes (`anyOf`); match is string equality; no subclass reasoning | cwl P2, ecosystem P4 | 80% | None. |
| D44 | `flow/unstated-meaning` warns when the receiver states a word and the sender none | cwl P3 | 70% | Decision 31. C27. |
| D45 | Every declaration names its language version; the checker refuses a newer one | cwl P6 and L8 | 80% | Decision 30. |
| D46 | `needs` (refuse to start) versus `hints` (may ignore); unknown fields need a prefix | cwl P5 | 65% | C28. Decision 34. |
| D47 | A wrapped command publishes `temporary` and `permanent` failure kinds | cwl P7 | 50% | Maybe an adapter, not core. |
| D48 | A conformance file of cases (flow data, declarations, expected diagnostics) | cwl P8, compose's 28 cases | 65% | After decision 7's trial. |
| D49 | The unrouted answer is an error for the card's own answers, with a fix in the hint; reserved ones stay under D27 | tryout2 P2, P3, L3 | 70% | Sharpens decision 14. |
| D50 | Print warnings only when there are no errors | tryout2 P4, L4 | 70% | Decision 32. C27. |
| D51 | A count gate's `met` carries the fields all counted answers share, plus `answers` | tryout2 P5 | 55% | C25. Decision 28. |
| D52 | A family key is written without `$`, so `$name` only reads an arg | tryout2 P6 | 60% | Keeps settled `$ticket`. C26. Decision 29. |
| D53 | "First of" means first heard by the flow, as its journal records | ledgercursor L7, trace row 8 | 75% | C29. Decision 33. |

## Contradictions and open questions

- **C1. Default for an unmarked case.** delivery: answer. Compose and settled notes: wrong 9 of 9. Lean: no default.
- **C2. Field map spelling.** types parentheses; others braces. Open, for the trial.
- **C3. Step separator.** `|`, `;` or one step per line; hitl's `--options ship|hold|kill` puts `|` in an arg. The
  tryout2 sheet uses `;`. Nextflow's typed mode dropped `|` as an operator. Open, for the trial.
- **C4. Hash in the short error.** Long form only. Ecosystem agrees.
- **C5. Declared replies per input.** patterns P6 and choreography P7 opt-in; types avoids behavior types. Low stakes.
- **C6. Cost of hearing every answer.** Settled by ledgercursor: about 24 rows written per answer with an answers
  stream; a busy child's progress costs the flow nothing. Unmeasured; nothing ran.
- **C7. Same key, other body: refuse.** Agreed; ledgercursor adds that today `sendOn` turns `IdReused` into a defect.
- **C8. Pin versus evolve.** Lean: pin flow data, re-check declarations by evolution rules. Topic `versioning`.
- **C9. Money literal.** agents `5usd` versus shells' typed args. Lean: `--budget 5` with a money word.
- **C10. The reserved list of seven.** Too many for page 1? tryout2 P3 treats `error`, `timeout`, `limit` apart from a
  card's own answers for the unrouted rule.
- **C11. A planner whose answer is a flow.** A hand-over is a start, never a route's answer. Decision 10.
- **C12. Taint versus learnability.** Topic `redteam`.
- **C13. Durability unit.** Settled by ledgercursor: one number per child in States, one journal per run.
- **C14. Field punning versus "no shortcuts".** Conflicts with a settled ruling. Decision 16.
- **C15. Where a script's args come from.** tryout infers; settled notes say an `args` line; tryout2's sheet uses the
  `args` line. Decision 15. Ecosystem adds `uses`, which the settled notes do not name.
- **C16. Unrouted answer: warning or error.** Corrected count: 22 of 42 (18 `b.stuck`, 4 `l.stopped`), re-run in
  cross-check round 5. None of the 22 was shown to a model. Decision 14.
- **C17. Quieting a warning.** Lean: once per flow, never behind a flag.
- **C18. Who sets a person's cases.** agents P3 versus hitl P1; hitl fits "the declaration stands alone". Lean: hitl.
- **C19. Literal case lists set by an arg.** Bends "the declaration stands alone". Decision 21.
- **C20. `format` as the carrier of meaning words.** Compose S5, ecosystem P4 and cwl P2 (`anyOf` of formats) use
  `format`; JSON Schema recommends a custom vocabulary. CWL uses its own key, so it does not settle this. Topic
  `meaningcarrier`.
- **C21. Tier of the overlapping-rounds check.** choreography P5 tier 1; patterns tier 2. Lean: common shape tier 1.
- **C22. "Registry".** Program's glossary uses it for live processes. Decision 26.
- **C23. Changing a flow mid-run.** choreography P8 versus decision 8; cwl adds a language version as a third thing
  that can change. Topic `versioning`.
- **C24. How long a key guards (new).** delivery P3: as long as the inbox stream. ledgercursor P4: one start, since a
  new life skips older mail and the Ledger answers `Resent` before admission (both read in code in cross-check).
  Lean: ledgercursor; without the start a restarted target waits for ever.
- **C25. A count gate's `met` payload (new).** flow-gates: a record keyed by step name. tryout2 P5: the fields all
  counted answers share, plus `answers`, since in "2 of 3" a step name may not be among the approvers. Decision 28.
- **C26. `$` for a family key (new).** flow-gates writes `--by $owner`. Settled: `$ticket` reads a script's arg.
  tryout2 P6 drops `$` from the key. The settled ruling stands; flow-gates' spelling is the one to change. Decision 29.
- **C27. How many warnings (new).** cwl P3 adds `flow/unstated-meaning`; tryout2 L4 cites Go ("if it's worth
  complaining about, it's worth fixing"); compose's README falls back silently. Lean: keep the warn tier, print it
  only with no errors (D50).
- **C28. Two meanings of `needs` (new).** security: authority a program needs. cwl P5: runtime features the runner must
  meet, else refuse to start. cwl P5 says it "agrees with D19", but these are different lists. Decision 34.
- **C29. "First of" (new).** flow-gates' race picks the first answer. ledgercursor: across two children there is no
  safe merge by Position, so the first is the first heard. Decision 33.
- Open, not yet contradicted: first contact with a child already showing `green` (ledgercursor L12, owner's call); a
  chatty field marked as an answer (10,000 rings, no rate cap); who may write `answers/<name>` (no admission restricts
  it, nor `outputs/`); a person's reply door on the same ring; family instances in the search; recursion; lines or
  data for agents; names across shell lines; field aliases (lean no); a shared `needs` word list; `down` of one
  branch of `&` (topic `branchfail`); "different people across steps"; presence data for absence; whether a first
  fetch of a declaration is honest (topic `caprouting`); location names for local-only programs; D1's runner host
  waits on ticket 3345.

## Decisions for the owner

Each is a yes or no question. None is decided here; a settled ruling is never overruled by research.

1. **Amend 0121 (and 3507) so a parent hears a child's answers in order, each once, through a cursor over an answers
   stream, with only the wake merging?** Yes, 85%. Why: a missed answer is the bug three files found, and ledgercursor
   read every part in today's code. Cost: about 700 lines with tests, 16 to 22 agent hours (not 200); stage 1 is 300.
2. **Keep 1765 and 2126 as they are ("fires when it enters a case"), by having the child's runner write one answer
   entry per move into a case?** Yes, 70%. Why: writer-side edges lose only an identical re-answer, which
   `flow/answer-without-subject` refuses. Was "replace with once per revision"; that amendment is no longer needed.
3. **Must a declaration list which output cases are answers, with no default?** Yes, 75%. Listing was right 9 of 9,
   and the answers stream needs the marks.
4. **Does an input declare a key, hashed with the target's start, and is the same key with another body a typed
   `KeyConflict`?** Yes, 80%. About 400 lines.
5. **Refuse two routes into one input from branches of one AND split, so joins happen only in a gate?** Yes, 85%.
   Seven fields reach it. About 50 lines, plus 40 for overlapping rounds.
6. **Rule the flow's logic a pure function with memory in States?** Yes, 80%.
7. **Freeze no spelling of `|`, `&` or the field map until the first-contact trial runs once?** Yes, 80%.
8. **Pin each run to its flow data hash, and on a changed declaration re-check by evolution rules?** Yes, 75%.
9. **One reserved list of seven that no program may declare?** Yes, 80%.
10. **No field may hold a line, flow data, program, case or process, so a hand-over (0029) is a start?** Yes, 80%.
11. **Does a script's declaration carry `needs` inferred from its steps, with no `needs` line on page 1?** Yes, 65%.
12. **Hold the taint path rule and vouch step until a red-team trial measures false alarms?** Yes, 75%.
13. **In the shell, is a line one run, so `as` names do not live across lines?** Yes, 55%. A taste call.
14. **Is an unrouted answer an error for the card's own answers, with a fix in the hint (`add stuck -> stopped`), while
    reserved answers stay under D27?** Yes, 70% (up from 65%). Why: Rust makes a non-exhaustive match an error, and 22
    of 42 lines left one unrouted. The agent half is unmeasured. About 40 lines.
15. **Keep the settled `args` line, and make a `$name` not on it an error?** Yes, 75%. Not an overrule; confirm.
16. **Does "no shortcuts" also forbid `{ reason }` for `{ reason: reason }`?** Yes, 80%. 0 of 78 answers used it.
17. **Does a person's reply input (`door: person`) refuse every route?** Yes, 80%. About 60 lines.
18. **Does escalation live inside the person step as args?** Yes, 60%.
19. **Is a `timeout` never a yes, with a runtime ceiling on every ask?** Yes, 75%. About 120 lines.
20. **Does a dead round close its pending asks, refusing a late reply with the reason?** Yes, 75%. About 60 lines.
21. **Allow a literal case list as an arg (`--options a|b|c`) to set a step's answers?** No for now, 60%. Topic
    `argcases`.
22. **Is a breaking change to a declaration a new full name (`.../v2`)?** Yes, 75%.
23. **Does a saved flow hold full names and digests, with short names only in a `uses` table and a lock?** Yes, 85%.
24. **Is the meaning-word dictionary a pull-request folder the checker never reads?** Yes, 80%.
25. **Is the flow program one coordinator per run, promising "every run ends in `done`, `stopped` or `stalled`"?**
    Yes, 85%.
26. **Call the list of published declarations a catalog?** Yes, 90%.
27. **Build the tryout 2 harness (about 800 lines, 12 to 16 agent hours, the first 450 shared with the gates work) and
    fix the syntax messages (D28) before any model run, then a pilot at $0.20 to $0.56?** Yes, 75% (new). Why: 7 of 13
    messages name no cause, so a run now would measure the messages, not the language. Full matrix $4 to $12.
28. **Does a count gate's `met` carry the fields all counted answers share, plus `answers`, not a record by step
    name?** Yes, 55% (new). Why: "2 of 3" cannot know which steps approved. Test: T13 in the matrix.
29. **Is a family key written without `$` (`as r[owner]`), so `$` only reads an arg?** Yes, 60% (new). Why: keeps the
    settled `$ticket` meaning single. Against: a step's arg must then read a bare key name.
30. **Does every declaration name the language version it was written for?** Yes, 80% (new). Why: CWL, WDL and Galaxy
    all needed it; Galaxy's list has six behavior changes in one release. About 20 lines.
31. **Warn (`flow/unstated-meaning`) when a receiver states a meaning word and the sender states none?** Yes, 70%
    (new). Why: an optional word stays empty (nf-core: 232 of 353); the warning fires only where a receiver cared.
    About 50 lines.
32. **Print warnings only when a line has no errors?** Yes, 70% (new). Why: the `a | b` habit line printed three
    warnings behind one error about answers the model could not route yet. About 15 lines.
33. **Is "first of" the first answer heard by the flow, recorded in its journal, with no cross-stream time order?**
    Yes, 75% (new). Why: a remote read has no snapshot; a safe merge needs a bound a quiet stream never moves.
34. **Rename CWL-style runtime requirements so `needs` keeps security's meaning (authority), with `hints` beside it?**
    Yes, 60% (new). Why: one word for two lists is the trap this research keeps naming. Spelling is a placeholder.

## Queue log

Rounds 1 to 3: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`. Added
`ledgercursor`, `outputkinds`, `symmetry`, `versioning`, `redteam`, `caprouting`, `tryout2`. Dropped none.

Round 4: done `hitl`, `ecosystem`, `choreography`; six claims verified, one quote reworded. Added `meaningcarrier` (8),
`branchfail` (7), `argcases` (6). Dropped `durable` (answered by agents, effect-workflow, choreography) and `plan9`
(refused by D13; supervision moved to `branchfail`). Lowered `versioning` and `budgets` to 6.

Round 5 (2026-12-08):

- Done: `cwl`, `ledgercursor`, `tryout2`. Verified six claims against primary sources, all held, no file corrected.
  cwl: `cwltool` `check_types` begins `if valueFrom is not None: return "pass"`, and `checker.py` has no format check
  (its four "format" hits are string formatting); CWL 1.2 `format` is "Only valid when type: File" and "may be tested
  by exact match". ledgercursor: the Cloudflare runner returns on `Parked` with no due timer, so a wake with no inbox
  entry runs nothing (`runner.ts`); the Ledger answers `Resent` or `IdReused` before any admission, and a new life
  skips mail placed before its start (`provider.ts`, `checks.ts`, `ledgerInbox.ts`). tryout2: the replay re-run gives
  22 of 42 (18 `b.stuck`, 4 `l.stopped`), per tier as the file says; Rust E0004 and the Go FAQ quotes match the raw
  pages. The Wilson interval 38% to 67% checks by hand.
- Added `tryout3` (8): build the harness and run the pilot and matrix. Decides 14, 27, 28, 29 and C16.
- Added `gatepayload` (6): what partial joins hand on. Settles C25 and decision 28 before the run.
- Raised `parsing` 7 to 8: 7 of 13 messages fail on cause and fix, and D28 needs nearest-form recovery first.
- Lowered `outputkinds` 7 to 5: ledgercursor settles the run-time side (answers are events, progress a level); only
  the declaration's spelling is left, and D3 covers most of it.
- Kept `meaningcarrier` at 8: cwl adds that optional words stay empty but does not settle the carrier (C20).
- Kept `versioning` at 6, with cwl's language version added to its scope.
