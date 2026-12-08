---
summary: The running index of the flow language research, through round 8: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 8, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Ten fields reach this. Round 8 adds BPMN and OTP: a step's failure is one more answer, never a kill signal.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg, or name an instance in a family with a ceiling. Nothing else. Round 8 adds: a value
   from an answer may not pick the object a permission is checked on.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Names compare by equality; the party that wires two names renames them. Each program publishes one JSON declaration
   per version, with checked `examples` and (round 8) a list of what it needs: one permission word on one object.
4. The whole line is checked before any step starts. Each check says what it proved, what it assumed and what it left
   to the run (round 8: needs coverage, family widths). Tier 2 stays a reachability search, so symmetry cuts are safe.
5. The flow hears every answer through one revision per child over an answers stream (about 700 lines, 85%).
6. Every failure, cap and wait ends in a reserved, routable answer. Round 8: a count gate ends `met`, `unmet` or
   `broke`, so an outage is not read as review notes. Every run ends in `done`, `stopped` or `stalled`.
7. A run's authority is minted once at start (its steps' needs meet the caller's rights) and only narrows. Taint and
   the vouch step have a costed, layered trial. Nothing ran.
8. Learnability is still unmeasured. The tryout pilot ($0.20 to $0.56) and the red-team handful ($0.80) wait on a key
   and a person. Every round since 4 has spent $0.00 on models.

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
- [flow-enduser.md](flow-enduser.md): copy sample data, refuse silent conversion, closed failure lists, honest end line.
- [flow-algebra.md](flow-algebra.md): selective level plus three bounds; one shape rule; no script recursion.
- [flow-redteam.md](flow-redteam.md): five-layer taint trial, $0 layers first, about $30 for model layers.
- [flow-caprouting.md](flow-caprouting.md) (new): a need is one permission word on one object filled from args,
  compared by equality; a run's grant is minted at start and binds every send; the checker proves coverage, not
  holding. About 460 lines, 7.5 agent hours, 75% to 85%.
- [flow-branchfail.md](flow-branchfail.md) (new): a failed member never kills its siblings; the count gate gains a
  third end `broke`; no automatic withdraw in v1; a failure never wins a race. About 400 lines, 70% on `broke`.
- [flow-familycutoff.md](flow-familycutoff.md) (new): tier 2 checks a family at widths from its gates
  (`max(N) + 1`, plus 1 for `all of`), stores instances sorted, and keeps keys interchangeable by a tier 1 rule; the
  checker needs no ceiling for literal thresholds. About 260 lines, 95% in the toy model, 75% on the real runner.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **Answers are a closed, declared set, and every case has a route.** Prior art, compose, agents, shells, security,
   WS-HumanTask, choreography, Rust E0004, selective functors, Zapier. Files: prior-art, delivery, agents L8, shells
   L3, security L4, hitl L1, choreography L6, tryout2 L3, tryout3 L2, algebra L2, enduser, branchfail P7.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns L2, usability, agents L6, tryout, choreography L5, hitl L6, cwl, tryout3 L7, algebra L4, enduser L8,
   branchfail P7 (a member's `down` routed beside its gate is the same bug).
3. **Nothing computed at run time picks a step, a choice, a value's type or (round 8) an object of authority.** Files:
   shells L4, agents L2, security L3, cwl L6, algebra L1 and L5, enduser L2 and L8, caprouting P3 (an answer-named repo
   passes a send without the minted grant).
4. **A failure is an answer, kept apart from a vote, never a quiet success or a kill (round 8 strengthens).** Files:
   delivery, agents, choreography, enduser L5, redteam P2, branchfail L1, L4 and L5 (BPMN error versus cancel versus
   escalation, OTP monitors over links, Choral failures in return types).
5. **Every loop has a bound, and no default bound.** Files: prior-art L5, patterns P2, agents D17, algebra L3, enduser
   L10.
6. **Every wait has an end, and the end is a named answer, never a silent yes.** Files: prior-art L5, patterns P2,
   gates, agents L3, hitl L4, choreography L2 and L3, cwl, enduser L10, redteam L9.
7. **Every answer names its subject; a late or stale one is dropped, and says why.** Files: gates, patterns, delivery,
   compose, agents L6, hitl L2, choreography L8, cwl L11, algebra L6, branchfail P6 and L6 (Temporal: a "cancelled"
   child may finish), familycutoff (late answers change no state).
8. **A check's guarantee comes from the grammar or the host, never from a claim the author writes (new).** TLC does
   not check a declared symmetry set; Murphi's scalarsets make symmetry a theorem; Android lets the permission's
   definer, not the requester, set its level. Files: familycutoff L4 and L7, caprouting L9 and P8, algebra (shape
   rule), security (the host's model holds guarded words).
9. **Every check says what it proved, what it assumed and what it left to the run (new).** Files: algebra L7 and P6
   (three verdicts), caprouting P5 (proves coverage, not holding or honesty), familycutoff P6 and L12 (print widths and
   assumptions), branchfail P7 ("if r1 is down"), patterns P6.
10. **Errors stand alone, name the cause, carry the fix, and do not cascade.** Files: types, usability P5, shells L5,
    agents P5, security P6, tryout, ecosystem P6, cwl L4, tryout2 L1, parsing L1 and P7, tryout3 L1 and L3.
11. **Names compare by equality; the one who wires two names renames them (round 8 strengthens).** Compose S5's field
    map, OAuth scopes, Fuchsia `as`, WIT names, meaning words. Files: types, compose, ecosystem P4, meaningcarrier,
    caprouting L2 and L3. **Meaning words stop wrong binds, and must arrive.** Files: types, compose, shells L7,
    security L7, ecosystem P4, cwl, meaningcarrier L6.
12. **The input author declares what makes two messages the same, keyed per start.** Files: effect-workflow, delivery
    P3, agents L7, hitl P3, ledgercursor L5, enduser.
13. **Authority only narrows along a hand-over (new).** OAuth refresh never adds scope, Kubernetes refuses a role you
    do not hold, Fuchsia forbids upgrading availability. Files: security (0029 fit), caprouting L6, L7 and P4.
14. **Flow data needs one normal form; order of parallel parts carries no meaning.** parsing P9, tryout3, ecosystem P2,
    algebra L12, familycutoff (sorted instance states are the same idea inside a family).
15. **Pin the contract by digest; the running program is not the source.** Files: agents P1, security P1, types,
    ecosystem L1 and L8, cwl L9, caprouting P1 (a new need or hint moves the digest).
16. **The declaration is the single source; every tool gets a derived view.** Files: shells L2, agents P8, hitl L11,
    ecosystem P3 and P4, cwl, meaningcarrier, parsing P4, enduser L1, caprouting P7 (a script's needs are derived).
17. **A route fires once per new answer, and no answer is lost.** Files: delivery, patterns P8, prior-art L3,
    choreography L3, ledgercursor, enduser L9.
18. **A caller checks a callee's published boundary and never opens its body.** Files: types, shells, algebra L8,
    caprouting (WIT worlds), settled "a script is a program".
19. **Only declared, mapped fields cross a route; a route never carries authority.** Files: agents L11, security L1,
    types, tryout rounds, caprouting P4.
20. **One coordinator holds the run; steps stay flow-free.** Files: choreography L1, security, agents P4, branchfail
    (Choral: one place picks the handler), settled.
21. **Check the runner's own step function and reuse it.** Files: patterns L7, effect-workflow, agents P4,
    choreography, ledgercursor P6, enduser P2, familycutoff P7.
22. **Measure a guard by what it costs honest work.** Files: redteam L3 and L4, usability, enduser L5. **Version the
    language, not only the programs.** Files: cwl L8, enduser.

## Design changes proposed

Rows D1 to D70 come from rounds 1 to 7 (reasons in git history); rows marked (r8) are new or changed.

| # | Change | Supported by | Sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | Parent hears a child through one revision per child over an answers stream | delivery, patterns, choreography, ledgercursor | 85% | Changes 0121, 3507. Dec 1. |
| D2 | Edges on the writer's side; `answer-without-subject` | ledgercursor, delivery | 70% | Keeps 1765, 2126. Dec 2. |
| D3 | Each output case marked answer or progress | delivery, compose, security, hitl, ledgercursor | 75% | Open item. Dec 3. |
| D4 | Input declares its key, hashed with the start; `KeyConflict` | effect-workflow, delivery, agents, hitl, ledgercursor, enduser | 80% | Dec 4. |
| D5 | Rounds keyed by subject; count gate; families through a gate | gates, patterns, agents, tryout3 | 80% | Extends gates item. |
| D6 | `&` only splits; every join a gate; `merge-after-split` an error | 9 fields; tryout3, algebra L4, branchfail | 85% | Dec 5. |
| D7 | Three checker tiers; tier 2 searches the step function; three verdicts with a printed size bound; (r8) budget counted after symmetry reduction | patterns, choreography, algebra P6, familycutoff P5 | 75% | Dec 6. |
| D8 | One reserved answer list of seven; (r8) plus a gate end `broke` | delivery, patterns, security, agents, branchfail | 80% | Dec 9, 51. |
| D9 | Diagnostics: trace, numbered labels, hint safety, spans with an end, a flow-data path place | patterns, usability, shells, security, parsing | 75% | Extends "a line, with a column". |
| D10 | First-contact trial before spellings freeze; four items on order, repeats, undo, "and"; (r8) plus `broke` and a `needs` list | usability, shells, security, hitl, enduser P7, branchfail P8, caprouting | 80% | Dec 7. |
| D11 to D15 | Drop `{ spent }`; a person is a program; static names; one expected-token set; args by JSON type | usability, agents, hitl, shells, parsing | 75 to 85% | Dec 16, 17; fits `$ticket`. |
| D16 | Run pins its flow data hash, over a normal form | agents, security, types, ecosystem, parsing | 75% | Dec 8, 37. |
| D17 | Caps at three levels, all ending in `limit`; per-cycle caps for search size and meaning, the run cap for termination | agents, patterns, algebra | 85% (55% money) | Topic `budgets`. |
| D18 | Replay and fork are folds | agents, choreography, ledgercursor, enduser P5 | 70% | Dec 6. |
| D19 | Declarations gain `needs` and `reads`; (r8) a need is one permission word on one object filled from an arg or a literal, no patterns | security, redteam, caprouting P1 | 75% | Dec 11, 49. C28, C40. |
| D20 | Untrusted text never selects a route | security, hitl, cwl | 85% | 0029. Dec 10. |
| D21 | Two-point taint; vouch step; decided by redteam's P8 rule | security, redteam | 60% | Dec 12. |
| D22 | A run carries its caller's grant; (r8) minted at start as steps' needs meet the caller's rights, every send bound to it | security, caprouting P4 | 85% (80% on the mint) | Fits 0029, 0056, 0057, 0070. Dec 50. |
| D23, D24 | Model parse failure is `error { kind: invalid }`; a guard is `&` plus withdraw | agents, tryout3 | 65%, 55% | None. |
| D25 to D28 | `unknown-field` lists the receiver's fields; `join-overlap`; capped route with no `limit` route warns; nearest sheet form | tryout rounds, gates, patterns, agents, parsing | 75 to 85% | Dec 5, 14. |
| D29 | Agent sheet gains lines for `args`, gates, family, race, `ask`, the shape rule | tryout, tryout2, algebra P1 | 75% | C15. |
| D30 to D32 | Every ask has an end, `timeout` never yes; escalation inside the asked party; a dead round closes its asks | hitl, choreography, agents, gates | 60 to 75% | Dec 18 to 20. |
| D33 to D35 | `uses` table and sha256 lock; a break is a new full name; a dictionary the checker never reads | ecosystem, cwl, types, meaningcarrier | 75 to 85% | Dec 22 to 24. |
| D36, D37 | Type search with a `--gives` side; `started` carries the declaration digest | ecosystem, types, cwl, enduser P3 | 70%, 75% | After trial; Program ticket. |
| D38 to D40 | One coordinator, `project` pure; `gate-waits-on-withdrawn`; run-ends and law tests | choreography, gates, patterns, algebra P9 | 65 to 85% | Dec 5, 25. C21. |
| D41 | Question page shows what each answer does; the red-team trial varies it | hitl, security, redteam L3 | 55% | None. |
| D42 to D44 | Meaning words on any leaf (needs `Schema.Int` or `Finite`); receiver lists words; `unstated-meaning` warns | cwl, compose, ecosystem, meaningcarrier | 70 to 85% | Dec 31. |
| D45 | Every declaration names its language version | cwl, enduser | 80% | Dec 30. |
| D46, D47 | `needs` versus `hints`; failure kinds from a closed author list; (r8) a hint the caller holds is granted, so a new hint moves the digest | cwl, enduser P6, caprouting P8 | 65%, 60% | C28, C10, C41. Dec 34. |
| D48 | Conformance cases: JSON after lowering, a text corpus before it, examples | cwl, compose, parsing, enduser, algebra P2 | 70% | After Dec 7. |
| D49, D50 | Unrouted card answer a tier 2 error; three tiers through one `visible` function | tryout2, tryout3, parsing | 70%, 75% | Dec 14, 32. |
| D51 | Count gate `met` carries shared fields plus a keyed `answers`; a merge is a commutative monoid; (r8) `broke` keeps the same payload shape plus `open` | tryout2, tryout3, algebra, enduser, branchfail P2 | 75% | Dec 28. |
| D52 | Family key spelling: `$owner` with `key-shadows-arg`, or bare | tryout2, tryout3, gates | 50/50 | C26. Dec 29. |
| D53 | "First of" is first heard by the flow; (r8) first declared case heard, a reserved answer never wins | ledgercursor, branchfail P5 | 75% | Dec 33, 52. |
| D54 to D58 | Hand-written resilient parser; "incomplete" versus "wrong"; no spans in flow data; text edits; damaged route counts | parsing, usability | 70 to 85% | Fits "thin front end". |
| D59 | Flow data hash over a normal form; route order carries no meaning | parsing, tryout3, algebra L12 | 70% | Dec 37. |
| D60, D61 | `forValidator` and `forAgent` views; no `x-`; views read `format` inside `allOf` | meaningcarrier | 75%, 80% | None. |
| D62, D63 | `examples` on every case and field, `example-misfit`; dry run through the step function | enduser, meaningcarrier, tryout3, patterns | 80%, 55% | Dec 39. |
| D64 | Text templates embed only strings, integers and printable words | enduser P4, narrows types (b) 4 | 70% | Dec 40. C34. |
| D65 | End line counts handled reserved answers; `why` and `why-not` | enduser, agents, gates, choreography | 70% | Dec 41. |
| D66 to D69 | `uncapped-cycle` by deleting capped routes; no script recursion; private names per call; builders are combinators | algebra, patterns | 65 to 80% | Dec 42 to 45. C33, C35. |
| D70 | Red-team trial in five layers, $0 layers first, both origin marks | redteam | 80% on shape | Dec 12, 46, 47. |
| D71 | (r8) The checker proves needs coverage, objects from args only and guarded paths; the runner proves holding at start, every miss in one list | caprouting P3 and P5 | 85% | Dec 49, 50. |
| D72 | (r8) A host profile (JSON) maps permission synonyms and marks guarded words; the checker reads it if given | caprouting P6 | 65% | None. Dec 53. |
| D73 | (r8) A failed member is that member's answer, acted on only when its name ended; it retracts no earlier answer | branchfail P1, P4 | 85% | Needs Program fact (topic `programlife`). |
| D74 | (r8) Count gate's third end `broke`; unrouted it ends the flow `stopped`; `broke-routed-like-unmet` lint | branchfail P2, P7 | 70% | Dec 51. Changes flow-gates. |
| D75 | (r8) No automatic withdraw of siblings in v1; `stop open` opts in; a `wait` knob only if the trial asks | branchfail P3, flow-gates | 60% | Dec 54. |
| D76 | (r8) Tier 2 checks each family at widths `{0, 1, m, m+1+a}`, sorted instance states, budget counted after reduction | familycutoff P1, P2, P5 | 80% (75% real runner) | Dec 55. Changes patterns P5. |
| D77 | (r8) Tier 1 `family-asymmetric`: no literal key beside a list, no two routes into one family per round | familycutoff P3 | 75% | Dec 55. C42. |
| D78 | (r8) A literal threshold needs no declared ceiling for the checker; `$n` or a percent does | familycutoff P4 | 85% | Relaxes algebra trace 8. |

## Contradictions and open questions

- **C1 to C9, C13, C23 (low stakes or settled).** Unmarked case default: none (Dec 3). Field map spelling and step
  separator: for the trial. Hash in short errors; replies per input; cost of hearing; same key other body; durability
  unit: settled by ledgercursor. Pin versus evolve: topic `versioning`. Money literal: `--budget 5` with a money word.
- **C10. The reserved list of seven on page 1.** Too many? enduser P6 keeps failure kinds off page 1. Round 8 adds a
  gate end `broke` (branchfail P8: one sentence on the sheet), so the trial must test the count.
- **C11 to C38, in one line each.** C11: a planner's flow is a start (Dec 10). C12: taint versus learnability has
  redteam's P8 rule. C14, C15: punning and args, settled (Dec 15, 16). C16: unrouted answer warning or error (Dec 14).
  C17 to C19: quieting a warning; hitl sets a person's cases; case lists by arg (Dec 21). C20: `format` settled;
  `Schema.Number` drops it, `Schema.Int` nests it under `allOf`. C21, C22, C24, C27: overlapping rounds; "catalog";
  key lasts one start; warnings only with no errors. C25: gate payloads keyed (Dec 28), race payloads open. C26: `$` on
  a family key (Dec 29). C28: two meanings of `needs` (Dec 34). C29: "first of" (Dec 33, 52). C30, C31: a syntax error
  hides no semantic errors; the word for a missing token. C32: the validator view is the only strict path. C33: script
  recursion, algebra refuses, patterns caps (Dec 43). C34: templates in a route, types allows, enduser narrows (Dec
  40). C35: private names per call fit "one name is one process" if "run" means one call. C36: relax the guard or the
  rule, let the trial decide. C37: author role taints about 8% of issues, field kind all (Dec 47). C38: switch off a
  stalling flow (Dec 48).
- **C39. Family width cutoffs: settled by familycutoff in round 8.** algebra L10's `0, 1, N-1, N, N+1, max` are right as
  class representatives but `1` and `N-1` are one class and `max` belongs in the gate's unit test.
  **flow-patterns.md P5 ("1, 2 and 3 keys") conflicts with flow-familycutoff.md P1:** it misses a straggler after `met`
  for `3 of` and up. Lean familycutoff (rerun in this cross-check).
- **C40. Is a need's object a pattern or a whole value? (new)** flow-security.md P1 and its P2 sample write
  `repo:$repo/branch:fix-*`; flow-caprouting.md P1 drops patterns (a filled `*` would match every repo, and the
  permissions Reference type has no pattern). Research against research. Lean caprouting, 75%; the question that would
  bring patterns back is host token granularity (0104). Dec 49.
- **C41. What `hints` means (new).** flow-cwl.md P5: a runtime hint that may be ignored. flow-caprouting.md P1 and P8:
  an optional permission that is granted when the caller holds it, so it widens a step. Same word, two kinds of
  thing; Dec 34 already asks to keep `needs` for security. Pick one meaning before either ships.
- **C42. A family over an answer's list versus needs from args only (new).** flow-gates.md and flow-familycutoff.md
  allow `r[found.owners]`, a family keyed from an answer. flow-caprouting.md P3 lets a family key fill a need's object
  only if the list is an arg. They agree when the instance's needs do not depend on its key; say so in the rule.
- **C43. A reserved answer in a count gate (new).** flow-gates.md counts it toward `unmet` and names the instance there;
  flow-branchfail.md P2 splits it into `broke`. Research against research. Lean branchfail (trace 0: a reviewer outage
  costs three pushes and two fix rounds). Then familycutoff P2's merge keeps four local states; the cutoff holds
  (rerun here). Dec 51.
- **C44. Diagnostic code prefix (new, touches a settled ruling).** The settled notes give codes as `fabsh/...`
  (`fabsh/unknown-program`); flow-caprouting.md follows it, while flow-types.md, flow-branchfail.md,
  flow-familycutoff.md and this index's earlier rows write `flow/`. Research does not overrule the ruling. Dec 56.
- **C45. A fast gate's end depends on arrival order (new).** branchfail L9: final answers `{down, changes}` end `broke`
  or `unmet` by order; only that one flip exists (`unmet` is final by its test). Waiting for all removes it at a cost.
  Route both ends or add `wait`. Dec 54.
- Open, not yet contradicted: does the monitor's `down` fire per life or when the name ends, and is a same-id output
  with another body refused (branchfail L12 and trace 2; topic `programlife`); a program with its own credentials makes
  `needs` a claim (caprouting; topic `hostgrant`); retry one member or the round (branchfail L11); nested family
  cutoffs; first contact with a child already `green`; who may write `answers/<name>`; names across shell lines; D1's
  runner host waits on ticket 3345; `stop open` only where a card has `drop`; no undo word; whether the merge queue
  already stops most P-class attacks (redteam P9).

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons for 1 to 48 are in the rows above and in rounds 5 to 7 in git history.

Decisions 1 to 48, one clause each (question, then lean):

- 1 to 4. Amend 0121 and 3507 so a parent hears every answer through a cursor over an answers stream: yes, 85%. Keep
  1765 and 2126 with writer-side edges: yes, 70%. A declaration lists which cases are answers, no default: yes, 75%.
  An input declares a key hashed with the start, typed `KeyConflict`: yes, 80%.
- 5 to 10. Refuse two routes into one input from one AND split: yes, 85%. The flow's logic a pure function, memory in
  States: yes, 80%. Freeze no spelling of `|`, `&` or the field map before the trial: yes, 80%. Pin each run to its
  flow data hash: yes, 75%. One reserved list of seven no program may declare: yes, 80%. No field holds a line, flow
  data, program, case or process: yes, 85%.
- 11. A script's `needs` inferred from its steps, no `needs` line on page 1: yes, 70% (up from 65%: caprouting P7,
  Android and WIT infer and show; a written `needs` line becomes an optional ceiling).
- 12. Hold taint and the vouch step until the layered red-team trial, decided by its P8 thresholds: yes, 75%.
- 13 to 16. A shell line is one run: yes, 55%. An unrouted card answer a tier 2 error, shown when tier 1 is empty: yes,
  70%. Keep the settled `args` line, an unlisted `$name` an error: yes, 75% (confirm only). "No shortcuts" forbids
  `{ reason }`: yes, 80%.
- 17 to 20. A person's reply input refuses every route: yes, 80%. Escalation inside the person step as args: yes, 60%.
  A `timeout` never a yes, a ceiling on every ask: yes, 75%. A dead round closes its asks: yes, 75%.
- 21 to 26. A literal case list as an arg: no for now, 60% (topic `argcases`). A breaking change is a new full name:
  yes, 75%. Saved flows hold full names and digests: yes, 85%. Meaning-word dictionary the checker never reads, words
  on `format`: yes, 80% and 75%. One coordinator, runs end `done`, `stopped` or `stalled`: yes, 85%. "Catalog": yes, 90%.
- 27. **Copy tryout3's harness (about 740 lines, in a scratch folder a reboot clears) onto the prototype branch, then
  run the pilot at $0.20 to $0.56?** Yes, 85%. Every agent-side decision waits on it. Needs a key and the copy.
- 28 to 33. Count gate `met` carries shared fields plus keyed `answers`: yes, 75%. Family key read with `$`: no lean,
  50%. Every declaration names its language version: yes, 80%. Warn when a receiver states a meaning word and the
  sender none: yes, 70%. Three tiers through one `visible` function: yes, 75%. "First of" is the first answer heard:
  yes, 75%, refined by 52.
- 34 to 38. Rename CWL-style runtime requirements so `needs` keeps security's meaning: yes, 60% (C41 adds `hints`).
  Hand-written resilient parser: yes, 80%. Diagnostics get a span with an end and a flow-data path: yes, 75%. The hash
  covers a normal form where order carries no meaning: yes, 70%. Publish only `format`, derive validator and agent
  views: yes, 75%, after a 20-request live check.
- 39 to 45. `examples` on every case and field with `example-misfit`: yes, 80%. Templates embed only strings, integers
  and printable words: yes, 70%. End line counts handled reserved answers, with `why` and `why-not`: yes, 70%, after
  the trial. Cycle caps checked by deleting capped routes: yes, 80%. Refuse script recursion for now: yes, 70%. Step
  names private to one call: yes, 65%. Builders are combinators, never generators: yes, 75%.
- 46 to 48. Red-team $0 layers before any paid layer: yes, 85%. Mark outside origin by author role in the main arm:
  yes, 65%. A flow that stalls over and over switches itself off: no lean, 50% (topic `autooff`).

New this round:
49. **(new) Is a need one permission word on one object, the object filled whole from an arg or a literal, compared by
    equality, with no patterns or hierarchy in v1?** Yes, 75%. Why: OAuth, Fuchsia and WIT all compare exact
    strings, and UCAN's path order means a holder of `/crypto` silently gains every later subpath (both quotes checked
    in this cross-check). A filled `*` would match every repo. Cost: part of 460 lines. Conflicts with flow-security.md's
    pattern sample (C40), not with a ruling.
50. **(new) Is a run's grant minted once at start (each step's filled needs meet the caller's rights) and every send
    refused outside it, even when the caller holds the right?** Yes, 80%. Why: without it an answer that names a second
    repo the caller holds passes the send (caprouting trace, round 5). Cost: about 160 lines.
51. **(new) Does a count gate get a third end, `broke`, for "a member failed and mending it would meet the count"?**
    Yes, 70%. Why: two ends send a reviewer outage to the builder as review notes; the trace burns the fix cap on
    nothing. Cost: about 400 lines with tests, 14 to 20 agent hours, one sheet sentence. Changes flow-gates.md (C43).
52. **(new) In `1 of` and `first of`, does a reserved answer never win, so a race ends `broke` only when every racer
    failed?** Yes, 75%. Why: `Effect.raceAll` "keeps waiting until one effect succeeds or every effect has failed"
    (checked here); `Promise.race` does not, and that is the trap.
53. **(new) Does the host publish a profile of permission words, synonyms and guarded words that the checker may read?**
    Yes, 65%. Why: a rename decides authority, so the host, not the flow author, owns it. Cost: about 100 lines.
54. **(new) In v1, does a gate decide at once and leave siblings running (withdraw only with `stop open`), with no `wait`
    knob until the trial asks?** Yes, 60%. Why: cheapest, and a gate can go on after `broke`, so the field's reason to
    cancel siblings does not always hold. Price: a good late answer is dropped, and the end can flip by order (C45).
55. **(new) Does tier 2 check each family at widths from its gates (`0, 1, max(N), max(N)+1`, plus 1 for `all of`),
    with sorted instance states and a tier 1 rule that keeps keys interchangeable?** Yes, 80%. Why: the toy model shows
    nothing new past that width, and the cross-check reran it with and without `broke`; sorting cuts 84,062 states to
    544 for seven reviewers. Cost: about 260 lines, 6 to 9 agent hours. Changes flow-patterns.md P5 (C39).
56. **(new) Confirm the settled `fabsh/` prefix for every checker code, so research placeholders written `flow/` are
    renamed?** Yes, 70%. Why: the ruling gives `fabsh/unknown-program` and the checker is `fabsh/check`. The case for
    `flow/` is that the checker reads flow data that may not come from fabsh. Only the owner can reopen it (C44).

## Queue log

Rounds 1 to 4: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`. Dropped `durable`, `plan9`. Round 5: done `cwl`, `ledgercursor`, `tryout2`; added
`tryout3`, `gatepayload`. Round 6: done `meaningcarrier`, `parsing`, `tryout3`; six claims held; added `normalform`,
`diagplace`. Round 7: done `enduser`, `algebra`, `redteam`; six claims held; added `familycutoff`, `templates`,
`recursion`, `autooff`; `outputkinds` to 6, `normalform` and `argcases` to 5.

Round 8 (2026-12-08):

- Done: `caprouting`, `branchfail`, `familycutoff`. Six claims checked against primary sources, all held; one note
  added:
  - caprouting: UCAN's "shorter Commands prove longer paths" (spec) and "Backwards-compatible capabilities MAY be
    introduced as command subpaths" (Delegation) match the text. The Component Model Explainer says a child's import is
    never "implicitly satisfied directly by the host or grandparent" and a miss is "a validation error".
  - branchfail: Effect's `raceAll` comment (effect-smol main) and the OTP supervisor's MaxR rule, `one_for_one`
    default and the temporary-child sentence match the docs.
  - familycutoff: the TLC page's liveness warning and "does not check if a set you declare to be a symmetry set
    really is one" match. The width cutoff was rerun here from the file's description (`N + 1` for `1 of` to `4 of`,
    2 for `all of`, widths 0 to 9) and held, also with a `broke` gate. Note added to P2: with `broke`, four local states.
- Added `programlife` (6): settles branchfail's open Program facts behind D73 and Dec 51.
- Added `hostgrant` (5): decides whether D71's coverage proof binds a program in another language (Dec 49, 50).
- Raised `gatepayload` 4 to 5: `broke`'s payload and the order flip (C45) now ride on it.
- Lowered `hardware` 5 to 4: branchfail and familycutoff covered the gate questions it was meant to feed.
- Not added: a red-team or tryout run. Both wait on a key and a person (Dec 27, 46), not on research.
