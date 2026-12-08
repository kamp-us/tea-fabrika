---
summary: The running index of the flow language research, through round 9: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 9, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Eleven fields reach this; round 9 adds Protobuf: a new case in a closed set is the real breaking change.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg, or name an instance in a family with a ceiling. A value never picks an object of
   authority, and (round 9) never computes a share of money.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with `examples`, `needs` and (round 9) the meters it spends.
4. The whole line is checked before any step starts, and each check says what it proved, assumed and left to the run.
   Round 9: the checker also derives a bound on sends and a money floor, by counting only (no clock, no solver).
5. Text is the source of truth (or flow data, when an agent hands it over). Completion, live checks and a read-only
   graph all read one result stamped with the text version it came from. Graph edits come later, as text edits.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
   Round 9 proposes three cap answers by what ran out: `limit` (count), `timeout` (time), `over` (money).
7. A run hard-pins its flow data and soft-pins each declaration: a restart on a new digest is re-checked by evolution
   rules, a misfit holds that step as a routable `error`, and only a logged `migrate` changes the run's flow data.
8. A run's authority is minted once at start and only narrows. Learnability is still unmeasured: the tryout pilot
   ($0.20 to $0.56) and red-team handful ($0.80) wait on a key and a person. Every round since 4 spent $0.00 on models.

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
- [flow-caprouting.md](flow-caprouting.md): a need is one permission word on one object from args; grant minted at start.
- [flow-branchfail.md](flow-branchfail.md): a failed member never kills siblings; count gate end `broke`; no auto withdraw.
- [flow-familycutoff.md](flow-familycutoff.md): tier 2 checks a family at widths from its gates; sorted instances.
- [flow-interactive.md](flow-interactive.md) (new): text is the truth, the graph a view; one stamped `Analysis`;
  completion by fit; a hole `_` that never runs; layout derived, mirror kept. About 2,250 lines, 42 agent hours.
- [flow-budgets.md](flow-budgets.md) (new): three cap answers by what ran out; money affine, on a start; the checker
  only counts; the meter holder enforces; a cap handler needs a reserve. About 800 lines, 25 to 32 agent hours.
- [flow-versioning.md](flow-versioning.md) (new): hard pin on flow data, soft pin per declaration, re-checked only at
  a start or restart by a 28-row rule table; answers judged by their life. About 700 to 900 lines, 18 to 26 hours.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. (r9) marks round 9 support.

1. **Answers are a closed, declared set, and every case has a route.** Eleven fields, (r9) plus Protobuf: a new enum
   value breaks an exhaustive switch. Files: prior-art, delivery, agents, shells, security, hitl, choreography,
   tryouts, algebra, enduser, branchfail, versioning L5.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, interactive P5
   (the graph marks both arrows).
3. **Every answer and every result names what it was computed for; a stale one is dropped and says why (r9 adds two
   fields).** Reedline stamps a completion with its buffer, LSP has `ContentModified`, and versioning judges an answer
   by the digest of the life that made it. Files: gates, patterns, delivery, compose, agents, hitl, choreography, cwl,
   algebra, branchfail, familycutoff, interactive L2 and P1, versioning P4, budgets trace row 12.
4. **Nothing computed at run time picks a step, a choice, a type, an object of authority or (r9) a money share.**
   Files: shells, agents, security, cwl, algebra, enduser, caprouting P3, budgets P4 (no percent, no "the rest").
5. **A failure is an answer, never a quiet success or a kill.** BPMN, OTP monitors, Choral, (r9) OTP `soft_purge`
   over `brutal_purge`, Temporal failing the task not the run. Files: delivery, agents, choreography, enduser, redteam,
   branchfail, versioning L7 (hold, not kill), budgets L2.
6. **No limit by default; a missing bound is refused or fails closed (r9 strengthens).** Temporal rejects an activity
   with neither timeout, Wasmtime starts at zero fuel, Marlowe's `When` needs a timeout; Inngest's `0` means no limit
   and is the trap. Files: prior-art, patterns, agents, algebra, enduser, budgets L1 and L7, versioning P10.
7. **Every wait has an end, and the end is a named answer, never a silent yes.** Files: prior-art, patterns, gates,
   agents, hitl, choreography, cwl, enduser, redteam, budgets L9 (a deadline is a progress rule).
8. **A change reaches a running run only through an explicit, logged act at a boundary (new, r9).** Restate keeps old
   deployments for in-flight calls, Step Functions keeps the old definition and role, Kubernetes never converts stored
   objects on its own, Temporal pins and moves a run only by an act, live programming's level 4 is refused. Files:
   versioning L2, L3, L10, interactive L4, agents P1.
9. **A guarantee comes from the grammar or the host, never from a claim the author writes.** TLC, Murphi, Android,
   (r9) the EVM meters gas itself, the Claude SDK calls its costs "client-side estimates", LiteLLM enforces at the proxy.
   Files: familycutoff, caprouting, algebra, security, budgets L6 and P8.
10. **Every check says what it proved, what it assumed and what it left to the run.** Files: algebra P6, caprouting
    P5, familycutoff, branchfail, patterns, budgets P5 (sends and floor proved, meters assumed, spend left).
11. **Authority and spendable things only narrow or split along a hand-over (r9 strengthens).** OAuth, Kubernetes,
    Fuchsia, (r9) Nomos and Move (potential is moved, not copied), AWS pins the role with the definition. Files:
    security, caprouting L6 and P4, budgets L3 and P4, versioning P7 (`needs-grew` refused).
12. **Errors stand alone, name the cause, carry the fix with its safety, and do not cascade.** Files: types,
    usability, shells, agents, security, tryout, ecosystem, cwl, tryout2, parsing, tryout3, interactive L10 (LSP
    `isPreferred`, `needsConfirmation`).
13. **Names compare by equality; the one who wires two names renames them. Meaning words stop wrong binds.** Files:
    types, compose, shells, security, ecosystem, cwl, meaningcarrier, caprouting.
14. **The declaration is the single source; every tool, view and the graph are derived (r9 strengthens).** Enso and
    Kestra keep text at rest and send graph edits back as text; lenses give the laws. Files: shells, agents, hitl,
    ecosystem, cwl, meaningcarrier, parsing, enduser, caprouting P7, interactive L1 and P2.
15. **Pin the contract by digest, hash only what decides fit, and never read a hash as a verdict (r9 refines).**
    Avro's canonical form keeps seven attributes and drops `doc`, yet leaves out `default`. Files: agents P1, security,
    types, ecosystem, cwl, caprouting, versioning L6, interactive P1 (stamp by declaration digests).
16. **The input author declares what makes two messages the same, keyed per start.** Files: effect-workflow, delivery,
    agents, hitl, ledgercursor, enduser, versioning (a key change is a hold).
17. **Flow data needs one normal form; order of parallel parts carries no meaning.** Files: parsing, tryout3,
    ecosystem, algebra, familycutoff, versioning P1 (no digests inside), interactive P4 (a reorder keeps the hash).
18. **Check the runner's own step function and reuse it.** Files: patterns, effect-workflow, agents, choreography,
    ledgercursor, enduser, familycutoff, budgets P6, versioning P6 (search from the run's present memory).
19. **A route fires once per new answer, and no answer is lost.** Files: delivery, patterns, prior-art, choreography,
    ledgercursor, enduser, versioning trace row 8 (an old life's late answer is kept).
20. **A caller checks a callee's published boundary and never opens its body.** Files: types, shells, algebra,
    caprouting, budgets L5 (a callee publishes its money floor and sends bound).
21. **Only declared, mapped fields cross a route; a route never carries authority.** Files: agents, security, types,
    tryouts, caprouting.
22. **One coordinator holds the run; steps stay flow-free.** Files: choreography, security, agents, branchfail,
    versioning L8 (one inbox removes OTP's mixed-code gap).
23. **Measure a guard by what it costs honest work. Version the language, not only the programs.** Files: redteam,
    usability, enduser, cwl L8, versioning P8 (golden histories in CI).

## Design changes proposed

Rows D1 to D78 come from rounds 1 to 8 (reasons in git history and the files); rows marked (r9) are new or changed.

| # | Change | Supported by | Sure | Ruling or decision it touches |
| --- | --- | --- | --- | --- |
| D1 to D4 | Answers stream with one revision per child; writer-side edges; answer or progress per case; input key | delivery, ledgercursor, effect-workflow | 70 to 85% | Changes 0121, 3507; keeps 1765, 2126. Dec 1 to 4. |
| D5, D6 | Rounds keyed by subject, count gate, families; `&` only splits, `merge-after-split` | gates, patterns, algebra, branchfail | 80 to 85% | Dec 5. |
| D7 | Three checker tiers, tier 2 searches the step function, three verdicts, budget after symmetry | patterns, algebra, familycutoff | 75% | Dec 6. |
| D8 | One reserved answer list of seven, plus gate end `broke` | delivery, patterns, security, agents, branchfail | 80% | Dec 9, 51. (r9) C48. |
| D9 to D15 | Diagnostics shape; first-contact trial; drop `{ spent }`; static names; one expected set; args by JSON type | usability, shells, parsing, hitl | 75 to 85% | Dec 7, 16, 17. |
| D16 | (r9 changed) Run hard-pins its flow data hash, normal form, no declaration digests inside | agents, parsing, versioning P1 | 80% | Dec 8, 57. Changes agents P1. |
| D17 | Caps at three levels ending in `limit` with `which` | agents, patterns, algebra | 85% (55% money) | (r9) C48, C49; budgets replaces. |
| D18 | Replay and fork are folds; (r9) the fold switches flow data at a `migrated` fact | agents, choreography, versioning P5 | 70% | Dec 6. |
| D19 to D22 | `needs` and `reads`; text never selects a route; taint trial; a grant minted at start | security, redteam, caprouting | 60 to 85% | 0029, 0056, 0057, 0070. Dec 10 to 12, 49, 50. |
| D23 to D32 | Parse failure `error { kind: invalid }`; guard; unknown-field lists; join-overlap; agent sheet lines; asks end | agents, tryouts, gates, hitl | 55 to 85% | Dec 14, 18 to 20. |
| D33 to D37 | `uses` table and lock; a break is a new name; dictionary; type search; `started` carries the digest | ecosystem, cwl, types | 70 to 85% | Dec 22 to 24. |
| D38 to D48 | One coordinator; `gate-waits-on-withdrawn`; question page; meaning words; language version; `needs` versus `hints`; conformance cases | choreography, cwl, meaningcarrier, enduser | 55 to 85% | Dec 25, 30, 31, 34. |
| D49 to D53 | Unrouted card answer tier 2; one `visible` function; gate payloads; family key; "first of" | tryout2, tryout3, ledgercursor, branchfail | 50 to 75% | Dec 28, 29, 32, 33, 52. |
| D54 to D59 | Resilient parser; incomplete versus wrong; text edits; damaged routes; hash over a normal form | parsing, usability, algebra | 70 to 85% | Dec 35 to 37. |
| D60 to D70 | Validator and agent views; `examples`; dry run; templates; end line; cycle caps; no recursion; private names; builders; red-team layers | meaningcarrier, enduser, algebra, redteam | 55 to 85% | Dec 38 to 47. |
| D71 to D78 | Needs coverage; host profile; failed member is its answer; `broke`; no auto withdraw; family widths; `family-asymmetric`; literal thresholds | caprouting, branchfail, familycutoff | 60 to 85% | Dec 49 to 55. |
| D79 | (r9) Soft pin per declaration: a start or restart on a new digest runs `compat(pinned, new, use)`; misfit holds the step as `error { kind: incompatible }` | versioning P2, P3, ecosystem, types | 75% | Dec 57. Resolves C8. |
| D80 | (r9) A 28-row evolution table; a new closed case, a removed field a map reads, a key change hold; `needs-grew` refused | versioning rule table, types (c) | 75% | Dec 57. C50 (meters missing). |
| D81 | (r9) Answers stamped by life; facts `repinned`, `held`, `migrated`; golden histories replayed in CI | versioning P4, P5, P8 | 70 to 80% | Needs `programlife`. |
| D82 | (r9) A `migrate` message through the hub carries memory by route id | versioning P5, agents P1 | 70% | Dec 64. C47. New topic `migratememory`. |
| D83 | (r9) Three cap answers `limit`, `timeout`, `over`, each with a closed payload of how much was used | budgets P1, L2 | 65% | Dec 58. Conflicts D17 (C48). |
| D84 | (r9) Count and time on a send (`max N`, `within D`); money as a start arg; meters in the declaration | budgets P2, P3 | 55 to 70% | Dec 7, 59. C46. |
| D85 | (r9) Money args move-only, share owned by the name, leftover returns; deadline passed as time left | budgets P4 | 70% | Dec 59. Leaning "one name is one process". |
| D86 | (r9) Checker derives a sends bound and a money floor; a written `moves` only lowers the bound | budgets P5, P10 | 85% on counting | Dec 60. C49. Owner's open "one cap per run". |
| D87 | (r9) `over-handler-unfunded`; a meter with no reading fails closed; caps checked "at least" | budgets L7, L8, P7 | 75% | None. |
| D88 | (r9) One stamped `Analysis` feeds highlight, validator, hints, completion, diagnostics and graph | interactive P1, parsing P4, P9 | 80% | Dec 61. |
| D89 | (r9) Completion has a `place`, three results (items, none, unknown) and fit groups after `->` | interactive P2, shells P2 | 70% | Changes shells P2's `->` row. |
| D90 | (r9) A spelled hole `_`: parses, draws, never runs, tier 0 `fabsh/hole` listing fits | interactive P3, parsing P7 | 70% | Dec 62. Touches "no shortcuts", Dec 7. |
| D91 | (r9) Read-only graph first; layout derived in text order, mirror kept; graph edits a fixed op list under lens laws | interactive P4, P5 | 60 to 80% | Dec 61. |

## Contradictions and open questions

- **C1 to C9, C13, C23 (low stakes or settled).** Unmarked case default: none. Field map spelling and step separator:
  for the trial. Hash in short errors; replies per input; cost of hearing; same key other body; durability unit:
  settled by ledgercursor. **C8 pin versus evolve:** flow-versioning.md splits it (hard flow pin, soft declaration
  pin), which keeps both sides (Dec 57).
- **C10. The reserved list on page 1.** Seven words, plus `broke` (round 8), plus `over` (round 9, budgets P1). The
  trial must test the count. flow-versioning.md P3 deliberately adds no eighth word.
- **C11 to C38, one line each.** C11 a planner's flow is a start. C12 taint versus learnability, redteam P8. C14, C15
  punning and args. C16 unrouted answer warning or error (Dec 14). C17 to C19 quieting, a person's cases, case lists by
  arg (Dec 21). C20 `format` settled. C21, C22, C24, C27 overlapping rounds; "catalog"; key lasts one start; warnings
  only with no errors. C25 gate and race payloads. C26 `$` on a family key (Dec 29). C28 two meanings of `needs` (Dec
  34). C29 "first of" (Dec 33, 52). C30, C31 syntax errors hide nothing; missing-token word. C32 validator view strict.
  C33 script recursion (Dec 43). C34 templates (Dec 40). C35 private names per call. C36 relax guard or rule. C37 author
  role taint (Dec 47). C38 switch off a stalling flow (Dec 48).
- **C39 to C45 (round 8).** C39 family widths: familycutoff over patterns P5. C40 a need's object a pattern or a whole
  value: lean caprouting, whole (Dec 49). C41 two meanings of `hints` (cwl P5 versus caprouting P8): pick one. C42 a
  family over an answer's list versus needs from args: agree if needs do not depend on the key. C43 a reserved answer
  in a count gate: lean branchfail's `broke` (Dec 51). C44 code prefix `fabsh/` (settled) versus `flow/` in several
  files (Dec 56). C45 a fast gate's end can flip by arrival order (Dec 54).
- **C46. The money literal (new).** flow-budgets.md P2 writes `--budget 4usd`; its own P3 says money is an integer in
  the smallest unit with `format: usd`; this index's C1 to C9 row said `--budget 5` with a money word. Lean: integer plus
  a `format` word in the declaration, and the literal spelling goes to the trial. Low stakes but must be one rule.
- **C47. Editing a live run (new).** flow-interactive.md lesson 4 said an edit of a running flow makes a new run;
  flow-versioning.md P5 and flow-agents.md P1 allow an explicit, logged `migrate` that moves a live run and carries its
  memory. Corrected in flow-interactive.md this round; what remains open is whether `migrate` is in v1 and who may send
  it (Dec 64).
- **C48. One `limit` or three cap answers (new).** flow-agents.md P2 and D17: every cap ends in `limit` with a `which`
  field. flow-budgets.md P1: `limit`, `timeout`, `over`, because an empty money pool is not local to a route. Research
  against research. Lean budgets, 60%, with its own fallback if the trial finds the list too long (Dec 58).
- **C49. A written run cap or a derived one (new).** flow-line-prior-art.md and flow-agents.md D17 write `moves 20`;
  flow-budgets.md P5 derives the bound and lets a written `moves` only lower it. Touches the settled notes' open item
  "one cap per route and one per run", which the owner has not ruled (Dec 60).
- **C50. Meters are in the digest but not in the evolution table (new).** flow-budgets.md P3 puts `meters` in the
  declaration digest; flow-versioning.md's rule table has no row for them. Lean: a new meter or a changed `kind` holds
  (like a required arg), a dropped meter fits. Add the rows before either ships.
- **C51. Who owns a share across lives (new, an agreement that needs one Program fact).** flow-budgets.md P4 ties a
  money share to the name, so a restart spends what is left; flow-versioning.md P4 judges each answer by its life's
  digest, and two lives of one name may overlap in a slow roll. Both fit "one name is one process" (a leaning), and both
  need topic `programlife` to say what a life is and whether two can overlap.
- Open, not yet contradicted: `down` per life or per name (topic `programlife`); a program with its own credentials
  makes `needs` and `spent` claims (topic `hostgrant`; budgets P8 adds a per-step model key); retry one member or the
  round; nested family cutoffs; who may write `answers/<name>`; names across shell lines; D1's runner host waits on
  ticket 3345; no undo word; whether the merge queue stops most P-class attacks; the hold default of zero ends many runs
  `stalled` at a 3 a.m. rolling deploy (versioning P10, ties to Dec 48); one host clock assumed (budgets); the pinned
  run's graph must fold `repinned` and `migrated` facts (interactive trace step 7 and versioning); a `flaky -> c.check`
  route resends the same key, so CI never reruns (versioning, unsolved on the flow side); ghost text from a model
  (interactive, under 50%).

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons are in the rows above, the files and git history.

Decisions 1 to 56, one clause each (question, then lean):

- 1 to 4. Parent hears every answer through a cursor over an answers stream: yes, 85%. Keep 1765 and 2126 with
  writer-side edges: yes, 70%. Declaration lists which cases are answers, no default: yes, 75%. Input declares a key
  hashed with the start, `KeyConflict`: yes, 80%.
- 5 to 10. Refuse two routes into one input from one AND split: yes, 85%. Flow logic a pure function, memory in States:
  yes, 80%. Freeze no spelling of `|`, `&` or the field map before the trial: yes, 80%. Pin each run to its flow data
  hash: yes, 75% (round 9 proposes to replace this with Dec 57). One reserved list no program may declare: yes, 80%. No
  field holds a line, flow data, program, case or process: yes, 85%.
- 11 to 16. A script's `needs` inferred, no `needs` line on page 1: yes, 70%. Hold taint until the red-team trial: yes,
  75%. A shell line is one run: yes, 55%. Unrouted card answer a tier 2 error: yes, 70%. Keep the settled `args` line:
  yes, 75%. "No shortcuts" forbids `{ reason }`: yes, 80%.
- 17 to 20. A person's reply input refuses every route: yes, 80%. Escalation inside the person step: yes, 60%. A
  `timeout` never a yes: yes, 75%. A dead round closes its asks: yes, 75%. 21 to 26. Literal case list as an arg: no for now, 60%. A break is a new full name: yes, 75%. Saved flows hold full
  names and digests: yes, 85%. Dictionary the checker never reads, words on `format`: yes, 80% and 75%. One
  coordinator, three run ends: yes, 85%. "Catalog": yes, 90%.
- 27. **Copy tryout3's harness (about 740 lines, in a scratch folder a reboot clears) onto the prototype branch, then
  run the pilot at $0.20 to $0.56?** Yes, 85%. Every agent-side decision waits on it. Needs a key and the copy.
- 28 to 33. `met` carries shared fields plus keyed `answers`: yes, 75%. Family key with `$`: 50%. Declarations name a
  language version: yes, 80%. `unstated-meaning` warns: yes, 70%. One `visible` function: yes, 75%. "First of" is
  first heard: yes, 75%.
- 34 to 38. Rename runtime requirements so `needs` keeps security's meaning: yes, 60%. Resilient parser: yes, 80%.
  Spans with an end and a flow-data path: yes, 75%. Hash over a normal form: yes, 70%. Publish only `format`: yes, 75%.
- 39 to 48. `examples` with `example-misfit`: yes, 80%. Templates embed only plain values: yes, 70%. End line counts
  reserved answers: yes, 70%. Cycle caps by deleting capped routes: yes, 80%. No script recursion: yes, 70%. Private
  names per call: yes, 65%. Builders are combinators: yes, 75%. Red-team $0 layers first: yes, 85%. Origin by author
  role: yes, 65%. A flow that stalls over and over switches itself off: 50%.
- 49 to 56 (round 8). A need is one permission word on one object, filled whole, no patterns: yes, 75%. A run's grant
  minted at start binds every send: yes, 80%. Count gate end `broke`: yes, 70%. A reserved answer never wins a race:
  yes, 75%. A host profile of permission words: yes, 65%. Gates decide at once, no auto withdraw in v1: yes, 60%.
  Family widths from gates with sorted states: yes, 80%. Confirm the settled `fabsh/` prefix: yes, 70%.

New this round:

57. **Replace Dec 8 with two pins: a hard pin on the flow data hash (no declaration digests inside), and a soft pin per
    declaration that a start or restart re-checks by evolution rules, holding only a misfit step?** Yes, 75%. Why:
    Temporal's own advice is to pin by default, and Restate, Step Functions and Kubernetes all leave running work on the
    old contract (checked in this cross-check). A hard pin on declarations stops a run on a doc typo; Avro's canonical
    form drops `doc` for that reason (checked). Cost: about 700 to 900 lines, 18 to 26 agent hours. Changes
    flow-agents.md P1. No settled ruling touched.
58. **Do caps end in three reserved answers by what ran out (`limit`, `timeout`, `over`) instead of one `limit` with a
    `which` field?** Yes, 60%. Why: a spent route cap is local, an empty money pool is not, and the Claude SDK and
    Kubernetes also keep two names. Price: one more reserved word on page 1 (C10). Fallback if the trial balks: one
    `limit` with a closed `which`, and money not routed apart.
59. **Is a money arg move-only (one callee per share, leftover returns, the share owned by the name so a restart does
    not refill it)?** Yes, 70%. Why: Nomos and Move treat cost as potential that is moved, not copied; the budgets trace
    shows a fresh share per life lets a flapping step spend 4.00 per restart. Rests on topic `programlife`.
60. **Does the checker derive the sends bound and money floor, so a written run cap (`moves`) can only lower it?** Yes,
    65%. Why: every cycle is capped (settled lean), so the bound is a sum and a min over literals; two toys matched brute
    force after one joint rule. Touches the owner's own open item "one cap per run", not a ruling. Cost: about 330
    checker lines.
61. **Is text (or agent-handed flow data) the source of truth, with a read-only graph first and graph edits later as
    named operations that become text edits?** Yes, 85%. Why: Enso's notes say "The LS is authoritative for file
    contents at rest" (checked), Kestra and Droplet agree, and MPS's tree storage needs special diff and merge tools.
    Fits the settled "thin front end". Cost: options A and B, about 1,600 lines, 33 agent hours.
62. **Add a spelled hole `_` as a legal draft route target that never runs?** Yes as a trial arm only, 60%. Why:
    Hazel, GHC and rust-analyzer make "not done" a named state; the cost is 60 lines. **Touches a settled ruling:** "one
    syntax, the most explicit one, with no shortcuts for now". It is a new spelling, not a shortcut, but only the owner
    can say so. Also Dec 7.
63. **Does a held step wait only as long as a `--hold` the run states, with a default of zero?** Yes, 55%. Why: no
    default bound (lesson 6). Price: a rolling deploy at night ends many runs `stalled`; ties to Dec 48 and topic
    `autooff`.
64. **Is `migrate` in v1, sent only by the run's owner through the hub's inbox, carrying memory by route id?** No for
    v1, 55%: start a new run instead, and keep `migrate` for when a run's memory is worth carrying. Why: the trace shows a
    migrate must carry caps by route id or the fix cap resets, and route identity across edits is not yet defined (new
    topic `migratememory`). Settles C47.

## Queue log

Rounds 1 to 4: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`; dropped `durable`, `plan9`. Round 5: done `cwl`, `ledgercursor`, `tryout2`; added
`tryout3`, `gatepayload`. Round 6: done `meaningcarrier`, `parsing`, `tryout3`; added `normalform`, `diagplace`. Round
7: done `enduser`, `algebra`, `redteam`; added `familycutoff`, `templates`, `recursion`, `autooff`. Round 8: done
`caprouting`, `branchfail`, `familycutoff`, six claims held; added `programlife` (6), `hostgrant` (5); `gatepayload` to
5, `hardware` to 4.

Round 9 (2026-12-08):

- Done: `interactive`, `budgets`, `versioning`. Six claims checked against primary sources, all held:
  - interactive: Enso's ydoc server notes ("emits `text/applyEdit`", "The LS is authoritative for file contents at
    rest") and reedline's `CompletionResult` (`Fresh`, `Stale`, `Pending`; "the line moved on") match the source.
  - budgets: Temporal "If you set neither timeout, the Temporal Service rejects the Activity" and the Claude SDK's
    "Spend can therefore pass the cap by up to the cost of that one response" match the pages.
  - versioning: Temporal's "Worker Versioning should be the default recommendation" and "runs entirely on the Worker
    Deployment Version where it started", and Avro's [STRIP] list (seven attributes, `doc` and `aliases` stripped,
    `default` not kept) match the sources.
  - One cross-reference corrected in flow-interactive.md lesson 4 (an edit makes a new run, unless an explicit migrate).
- Added `migratememory` (7): route identity across an edit and which memory a `migrate` carries (Dec 64, C47).
- Added `editorlib` (6): build the terminal editor in house or on a library (interactive Dec 5, 14 agent hours, 50%).
- Added `timers` (5): durable deadlines across restarts and host moves (budgets P4, P7; versioning hold).
- Raised `programlife` 6 to 8: budgets P4 (share per name) and versioning P4 (answers per life) both rest on it (C51).
- Raised `hostgrant` 5 to 7: budgets P8 needs a host-minted money key, not only permissions.
- Raised `outputkinds` 6 to 7: budgets marks `spent` progress, and versioning holds on an answer turning progress.
- Raised `normalform` 5 to 6: Dec 57's hard pin is only as good as what the normal form covers.
- Not added: a red-team or tryout run. Both wait on a key and a person (Dec 27, 46), not on research.
