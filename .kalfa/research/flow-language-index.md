---
summary: The running index of the flow language research, through round 11: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 11, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, a route block covers
   them, and every case of an output is marked `answer` or `progress` by its author.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg, or name an instance in a family with a ceiling. It never picks an object of
   authority, and never computes a share of money.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with `examples`, `needs`, meters and per-case marks.
4. The whole line is checked before any step starts, and each check says what it proved, assumed and left to the run,
   and which tier holds each need (`claim`, `lease`, `host-sends`).
5. Text is the source of truth (or flow data, when an agent hands it over). Completion, live checks and a read-only
   graph read one result stamped with the text version it came from.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
   `down` means the name ended, read from the facts stream after the restart policy decides.
7. **Round 11: one record per run, and everything else is a fold of the pure step function over it.** The live graph,
   the timeline, replay, `fork`, the check before a `migrate` and the conformance run cases all read the same recorded
   hearings. Identity across edits and across files is an author-given name, never a position.
8. A run hard-pins its flow data and soft-pins each declaration; only a logged `migrate` changes a live run's data.
   Round 11 leans to a narrow `migrate` in v1 that carries memory by name and refuses everything else with a full list.
9. A run's authority is minted once at start and only narrows. Learnability is still unmeasured: the tryout pilot
   ($0.20 to $0.56) and red-team handful ($0.80) wait on a key and a person. Every round since 4 spent $0.00 on models.

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): new ground, known parts. [flow-types.md](flow-types.md): structural
  fit. [effect-workflow.md](effect-workflow.md): runner on `@kalfa/program`. [flow-gates.md](flow-gates.md): round,
  count gate, multi-merge bug. The [composition test](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md):
  S5 got 26 of 28 from a 29-line sheet. [flow-delivery.md](flow-delivery.md): cursor plus doorbell, input key.
- [flow-patterns.md](flow-patterns.md): 43 patterns, three checker tiers. [flow-usability.md](flow-usability.md): "and"
  is hard. [flow-shells.md](flow-shells.md): the waist is published JSON. [flow-agents.md](flow-agents.md): graph as
  data pinned by hash. [flow-security.md](flow-security.md): no ambient authority; text never selects a route.
- [flow-tryout.md](flow-tryout.md): one sheet works. [flow-hitl.md](flow-hitl.md): a person is a program with a reply
  door. [flow-ecosystem.md](flow-ecosystem.md): `uses` table, lock. [flow-choreography.md](flow-choreography.md): one
  coordinator. [flow-cwl.md](flow-cwl.md): CWL's declaration layer. [flow-ledgercursor.md](flow-ledgercursor.md): cursor
  delivery on today's Ledger.
- [flow-tryout2.md](flow-tryout2.md): 22 of 42 lines leave an answer unrouted. [flow-meaningcarrier.md](flow-meaningcarrier.md):
  keep `format`. [flow-parsing.md](flow-parsing.md): resilient hand-written parser, one expected set.
- [flow-tryout3.md](flow-tryout3.md): harness in scratch, $0.00. [flow-enduser.md](flow-enduser.md): sample data, closed
  failure lists, honest end line. [flow-algebra.md](flow-algebra.md): three bounds, one shape rule, no recursion.
- [flow-redteam.md](flow-redteam.md): five-layer taint trial. [flow-caprouting.md](flow-caprouting.md): one permission
  word on one object; grant at start. [flow-branchfail.md](flow-branchfail.md): a failed member never kills siblings.
- [flow-familycutoff.md](flow-familycutoff.md): family widths from gates. [flow-interactive.md](flow-interactive.md):
  text is the truth, one stamped `Analysis`, a hole `_`. [flow-budgets.md](flow-budgets.md): three cap answers, money
  move-only. [flow-versioning.md](flow-versioning.md): hard pin on flow data, soft pin per declaration.
- [flow-programlife.md](flow-programlife.md): `down` is per name from the facts stream; first write wins.
  [flow-outputkinds.md](flow-outputkinds.md): a required mark per case. [flow-hostgrant.md](flow-hostgrant.md): the
  host closes the child's world; three tiers.
- [flow-migratememory.md](flow-migratememory.md) (new): ship a narrow `migrate` (yes, 60%): identity by author-given
  name, carry what both sides name, refuse the rest all at once with a list, fire nothing, store the pairs in the fact,
  and check carried memory against a fold of h2 over the log (50%). About 1,100 lines with tests.
- [flow-spec.md](flow-spec.md) (new): the spec is five parts (rules with ids, ABNF, JSON Schemas, a code registry, JSON
  cases), cases compare code, severity and place but never message, four claims, and an agent-built second
  implementation as the acceptance test. About 45 files, 50 to 60 agent hours.
- [flow-provenance.md](flow-provenance.md) (new): one append-only record per run (`started`, `heard`, `migrated`,
  `ended`), one `heard` per hearing with a closed outcome; graph, timeline, replay and spans are folds of it; Chrome
  trace JSON first. About 1,300 lines.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. (r11) marks new support.

1. **Answers are a closed, declared set, and every case has a route.** Twelve fields. Files: prior-art, delivery,
   agents, shells, security, hitl, choreography, tryouts, algebra, enduser, branchfail, versioning, outputkinds;
   (r11) provenance (a closed outcome list per hearing, OpenLineage's closed run states).
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, interactive.
3. **Every answer and result names what it was computed for; a stale one is dropped and says why.** Reedline, LSP,
   Kubernetes, CloudEvents; (r11) Camunda and XState v6 stamp the source version, and a `late` entry carries `closedBy`.
   Files: gates, patterns, delivery, agents, hitl, cwl, algebra, branchfail, interactive, versioning, budgets,
   outputkinds, programlife, migratememory L8 (`stale-base`), provenance P2.
4. **(new, r11) Identity is a name an author chose, never a position or a generated number.** Flink ("sensitive to
   program changes"), Camunda (element id and type), XState key paths, test262 moving from section numbers to `esid`,
   OpenLineage facet names; Temporal shows the trap (position in the command sequence is identity, so edits are
   narrow). Matches the settled "nothing goes by position". Files: migratememory L1, L2, P1; spec P2 (rule ids never
   encode a section); provenance P1 (entry id from what was heard); ecosystem (a break is a new name). Breaks in one
   place: provenance's `route` field is a positional path (C57).
5. **(new, r11) Replay is a fold of the pure step function over recorded inputs, compared move by move.** Temporal's
   non-determinism check, WebAssembly's `Step: config ~> config`, Kubernetes' round-trip test. Files: migratememory P4,
   provenance L5 and P4, spec P6, agents P4, versioning L11, enduser. Rests on the settled lean that the flow's logic is
   one plain function (decision 6).
6. **A guarantee comes from the grammar or the host, never from a claim the author writes.** TLC, the EVM, WASI,
   Fuchsia, Deno, PEP 578. Files: familycutoff, caprouting, algebra, security, budgets, hostgrant, outputkinds.
7. **A runtime signal is a doorbell; decide from the durable record.** Kubernetes, Erlang monitors, Akka. Files:
   delivery, ledgercursor, programlife, outputkinds; (r11) provenance L1 (points are the truth, spans are views; a span
   reaches an exporter only after it ends).
8. **Nothing computed at run time picks a step, a choice, a type, an object of authority or a money share.** Files:
   shells, agents, security, cwl, algebra, enduser, caprouting, budgets, hostgrant; (r11) provenance P7 (a program's
   facet block is copied, never read or routed on).
9. **A failure is an answer, never a quiet success, a silent drop or a kill.** BPMN, OTP, Temporal; (r11) XState v5's
   silent skip is the anti-pattern, Camunda lists every failure. Files: delivery, agents, choreography, enduser,
   redteam, branchfail, versioning, budgets, programlife, migratememory L10, provenance P2 (a `late` answer is an
   entry). (r11) nuance: a handled outcome is not an error status (OpenTelemetry, provenance L10).
10. **No limit by default; a missing bound is refused or fails closed.** Temporal, Wasmtime fuel, Marlowe, Deno. Files:
    prior-art, patterns, agents, algebra, enduser, budgets, versioning, programlife; (r11) provenance L9 (Argo, Temporal
    and Step Functions cap history; we can print the bound before the run).
11. **A change reaches a running run only through an explicit, logged, all-or-nothing act at a boundary.** Restate,
    Step Functions, Kubernetes, Temporal; (r11) Camunda 8 ("all active elements or nothing", a wait state), OTP
    rollback, XState hot swap "leaving the actor unchanged". Files: versioning, interactive, agents, migratememory L3,
    L5, L9.
12. **Every check says what it proved, what it assumed and what it left to the run.** Files: algebra, caprouting,
    familycutoff, branchfail, patterns, budgets, hostgrant; (r11) migratememory P6 (carried, new, dropped, refused),
    spec L10 (say what is not specified; CEL's matrix says it comes from config, not runs).
13. **Errors stand alone, name the cause, carry the fix, do not cascade, and are compared by code, never by message.**
    Files: types, usability, shells, agents, security, tryout, ecosystem, cwl, tryout2, parsing, tryout3, interactive,
    outputkinds; (r11) spec L3 (test262 phase and type, WebAssembly's string "for documentation purposes", Gherkin as
    the warning), migratememory P3 (all errors in one reply).
14. "Every value" is the safe default (delivery, outputkinds, ledgercursor, budgets; (r11) provenance: every hearing
    gets an entry). 15. Every wait ends in a named answer (prior-art, patterns, gates, agents, hitl, choreography, cwl,
    enduser, redteam, budgets, programlife). 16. Authority and spendable things only narrow (security, caprouting,
    budgets, versioning, hostgrant; (r11) migratememory: spent never resets on a rename). 17. The declaration is the
    single source, views are derived (shells, agents, hitl, ecosystem, cwl, meaningcarrier, parsing, enduser,
    caprouting, interactive, outputkinds; (r11) spec P8, provenance L2). 18. Names compare by equality and the wirer
    renames (types, compose, shells, security, ecosystem, cwl, meaningcarrier, caprouting; (r11) migratememory P5).
19. Pin the contract by digest; hash only what decides fit (agents, security, types, ecosystem, cwl, caprouting,
    versioning, interactive; (r11) spec P9 pins the suite by tag). 20. The input author declares what makes two
    messages the same (effect-workflow, delivery, agents, hitl, ledgercursor, enduser, versioning, programlife;
    (r11) provenance P1, migratememory P10). 21. One normal form; order of parallel parts carries no meaning (parsing,
    tryout3, ecosystem, algebra, familycutoff, versioning, interactive, migratememory P1, spec P6). 22. Check the
    runner's own step function and reuse it (patterns, effect-workflow, agents, choreography, ledgercursor, enduser,
    familycutoff, budgets, versioning, programlife, spec P6). 23. A route fires once per new answer, and none is lost
    (delivery, patterns, prior-art, choreography, ledgercursor, enduser, versioning, outputkinds, programlife).
    24. A caller checks a callee's published boundary only (types, shells, algebra, caprouting, budgets). 25. Only
    declared, mapped fields cross a route (agents, security, types, tryouts, caprouting, hostgrant). 26. One coordinator
    holds the run (choreography, security, agents, branchfail, versioning, provenance P1). 27. Measure a guard by what it
    costs honest work; version the language (redteam, usability, enduser, cwl, versioning, outputkinds, spec P9).

## Design changes proposed

Rows D1 to D104 come from rounds 1 to 10 (reasons in git history and the files); rows marked (r11) are new.

| # | Change | Supported by | Sure | Ruling or decision it touches |
| --- | --- | --- | --- | --- |
| D1 to D8 | Answers stream, writer-side edges, marks per case, input key; rounds, count gate, families; `&` only splits; checker tiers; reserved list plus `broke` | delivery, ledgercursor, gates, patterns, algebra | 70 to 85% | Changes 0121, 3507; keeps 1765, 2126. Dec 1 to 9, 51. |
| D9 to D18 | Diagnostics shape; first-contact trial; static names; one expected set; hard pin; caps ending in `limit`; replay and fork as folds | usability, shells, parsing, hitl, agents, versioning | 70 to 85% | Dec 6 to 8, 16, 17, 57. |
| D19 to D37 | `needs`; text never routes; taint trial; grant at start; parse failure `error`; unknown-field lists; agent sheet; `uses` table and lock | security, redteam, caprouting, agents, tryouts, ecosystem, cwl | 55 to 85% | 0029, 0056, 0057, 0070. Dec 10 to 24, 49, 50. |
| D38 to D70 | One coordinator; meaning words; language version; conformance cases; resilient parser; normal-form hash; `examples`; templates; end line; no recursion | choreography, cwl, meaningcarrier, enduser, parsing, algebra | 50 to 85% | Dec 25 to 47, 52. |
| D71 to D91 | Needs coverage; failed member is its answer; family widths; soft pin; evolution table; `migrate` through the hub; three cap answers; money move-only; one `Analysis`; a hole `_` | caprouting, branchfail, familycutoff, versioning, budgets, interactive | 55 to 85% | Dec 49 to 64. |
| D92 to D100 | `down` means the name ended; reading rule on any ring; `Process.fate`; `gate-no-deadline`; write after confirm; stamp by pid; a mark per case; mark evolution rows; one route-on-progress rule | programlife, outputkinds | 60 to 85% | Dec 65 to 68. C53. |
| D101 to D104 | Enforcement tiers; guarded need only at `host-sends`; lease per step and round; closing recipe with a cheat test | hostgrant | 55 to 75% | Dec 69, 70. C54. |
| D105 | (r11) Narrow `migrate`: carry by name (step: name, program, args; route: source step and case, target step and input; round: opening route and key field; gate: name, case, members; ask: step and key hash); refuse the rest, every error in one reply; fire nothing; pairs and drops stored in `migrated`; idempotent with a `from` hash check | migratememory P1 to P3, P5, P9, P10, versioning P5 | 70% | Flips Dec 64's lean. C47. |
| D106 | (r11) Before applying, fold h2 over the run's log and compare with the carried memory; a difference is `history-differs` naming the first log position | migratememory P4, provenance P4, Temporal replay | 50% | May refuse too much; weaker form compares open memory only. |
| D107 | (r11) One record stream per run, four entry types, one `heard` entry per hearing with a closed outcome (`routed`, `held`, `late`, `repeat`, `capped`, `unrouted`), each with only its own fields; cause ids; ordered by revision, never clock | provenance P1, P2, enduser P5 (`why-not`), gates | 65% | Touches the settled lean "memory is States" (C63). Dec 72. |
| D108 | (r11) Replay drift check: fold over recorded outside inputs, switch flow data at each `migrated`, compare every move; first difference is one diagnostic whose place is a record entry | provenance P4, migratememory row 9, agents P4, versioning | 75% | Adds a place kind, like the settled "typed line" place. Topic `diagplace`. |
| D109 | (r11) Spans are derived: stamp handler spans with flow attributes; run and round spans written late with ids hashed from the run and round key; handled outcomes leave status unset | provenance P5, L10, otel-trace-across-log | 60% | None. Effect's late-start support unchecked. |
| D110 | (r11) Chrome trace JSON (Perfetto) as the first timeline; no timeline UI, PROV or OpenLineage in v1 | provenance P6 | 70% | AGENTS.md "standard tools first". |
| D111 | (r11) The spec is rules with stable ids, ABNF (RFC 5234 plus 7405), generated JSON Schemas, `codes.json`, and JSON case files; a coverage script fails on a rule or code with no case | spec P1 to P4, P8, cwl P8, parsing | 80% | Settled: schemas published, language part imports nothing from the runner. Dec 73. C60. |
| D112 | (r11) Cases compare code, severity and place start, never message or hint | spec L3, P4, P8, test262, WebAssembly | 80% | None. |
| D113 | (r11) Four claims (`read`, `check`, `check-all`, `run`) and optional features in their own files | spec P5, JSON Schema output levels, CEL | 60% | Refines D41 (conformance cases). |
| D114 | (r11) One shape for spec run cases, replay fixtures and golden histories: the record's `heard` entries with expected outcomes | spec P6, provenance P4, versioning P8 | 60% (cross-check's idea) | None. |
| D115 | (r11) Route identity in the record and in `migrate` is the named tuple (source step, case, target step, input), with the flow-data path only as a pointer for views | migratememory P1, settled "nothing by position" | 70% | Corrects provenance P2's `route` (C57). Dec 74. |
| D116 | (r11) Print "at most N record entries" with the check, from the sends bound | provenance P8, budgets D87 | 60% | None. |
| D117 | (r11) An agent-built second implementation of `read` and `check` before calling version 1 done | spec P11, compose test | 65% | Model run, waits on a key like Dec 27. Dec 76. |

## Contradictions and open questions

- **C1 to C9, C13, C23 (low stakes or settled).** Field map spelling and step separator: for the trial. C1 unmarked
  case default settled by outputkinds. C8 pin versus evolve: split by versioning (Dec 57). (r11) `max` placement drifts
  between files: before `->` in flow-spec.md's ABNF and flow-migratememory.md, after the target in flow-provenance.md.
  Spelling for the trial; the ABNF must pick one.
- **C10. The reserved list on page 1.** Seven words, plus `broke`, plus `over`. The trial must test the count.
- **C11 to C38, one line each.** C11 a planner's flow is a start. C12 taint versus learnability. C14, C15 punning and
  args. C16 unrouted answer warning or error (Dec 14). C17 to C19 quieting, a person's cases, case lists by arg (Dec
  21). C20 `format` settled. C21, C22, C24, C27 overlapping rounds; "catalog"; key lasts one start; warnings only with
  no errors. C25 gate and race payloads. C26 `$` on a family key (Dec 29). C28 two meanings of `needs` (Dec 34). C29
  "first of" (Dec 33, 52). C30, C31 syntax errors hide nothing; missing-token word. C32 validator view strict. C33
  script recursion (Dec 43). C34 templates (Dec 40). C35 private names per call. C36 relax guard or rule. C37 author
  role taint (Dec 47). C38 switch off a stalling flow (Dec 48).
- **C39 to C45.** C39 family widths: familycutoff over patterns. C40 a need's object is a whole value (hostgrant P7,
  Dec 49). C41 two meanings of `hints`. C42 family over an answer's list versus needs from args. C43 reserved answer in
  a count gate: `broke`. C44 code prefix: (r11) flow-spec.md P5 leans `fabsh/` for every code plus a `layer` column
  (`text` or `data`), 65%, which matches the settled `fabsh/unknown-program`; flow-migratememory.md (`migrate/`) and
  flow-provenance.md (`flow/replay-drift`) still use other prefixes (Dec 56). C45 a fast gate's end can flip by arrival
  order.
- **C46 to C50.** C46 money literal. C47 editing a live run: (r11) flow-migratememory.md flips the lean to a narrow
  `migrate` in v1, yes 60%, against the index's earlier no, 55% (Dec 64). C48 one `limit` or three cap answers (Dec 58).
  C49 written or derived run cap, touching the owner's open "one cap per run" (Dec 60). C50 meters in the evolution
  table.
- **C51 to C56 (round 10).** C51 share across lives: restarts never overlap; takeover open (topic `takeover`). C52 the
  `owed` fact comes after `down` (corrected in flow-branchfail.md). C53 stamp by start id (versioning P4) or pid
  (programlife P8), Dec 68; (r11) flow-provenance.md P2 stamps by pid. C54 check at use holds per tier (Dec 70). C55
  Effect programs bypass `needs` like Python does; D101's tier column fixes the wording. C56 `broke` reports an ended
  name, so a flapping step only ends by `timeout`.
- **C57. A route's identity by position (new).** flow-provenance.md P2 and P3 store `route` as a flow-data path
  (`/routes/2`), and flow-interactive.md puts a flow-data path on spans. flow-migratememory.md lesson 1 and P1 say
  identity is never a position, and the settled notes say nothing goes by position. Failure: a `migrate` that adds a
  route shifts the indexes, so a record before the `migrated` entry and one after it name different routes by the same
  path, and a timeline lane or a replay compare pairs the wrong ones. Lean migratememory: the tuple is the identity,
  the path is a pointer valid only under one flow hash, 70% (D115, Dec 74).
- **C58. What `migrated` holds (new).** flow-provenance.md P1: old and new flow hash and who asked.
  flow-migratememory.md P5 and trace row 9: also the pairs and drops, or a replay by a newer checker pairs differently.
  Lean migratememory, 80%; a small fix to provenance P1.
- **C59. A restarted step's second answer (new).** flow-provenance.md trace row 7: r1 restarts and writes the same
  answer under a new revision, recorded `repeat`. flow-programlife.md D96 (checked in round 10): a rerun under the same
  id is `Resent` or a dropped `IdReused`, so no new revision exists. `repeat` still serves a second delivery in one
  round; row 7 is the wrong example. Lean programlife, 85%.
- **C60, C61 (new, low).** C60 one case file (flow-cwl.md P8) or many by area (flow-spec.md P4): lean many, 65%. C61
  flow-provenance.md P5 uses the GenAI `invoke_workflow` name, still in Development; prefer stable names first.
- **C62. Where `migrate` and the drift check put a failure's place (new).** flow-migratememory.md P3 uses a flow-data
  path plus a span; flow-provenance.md P4 adds a record entry place; flow-spec.md P4 compares only a place's start. All
  three are the open `diagplace` topic, which is now the place to settle them.
- **C63. Is the run's memory its States or a fold of its record (new).** The settled notes lean "its memory ... is
  States, so a restart cannot fire a route twice". flow-provenance.md lesson 1 says points are the truth and every view
  is derived, and flow-migratememory.md P4 derives memory from the log to check it. If both are stored, a mismatch
  needs a winner. Lean: the record is the truth and States are a checked cache, 60%, only if the entry can be written in
  the same Ledger transaction as the States change (provenance is 55% on that, from glossaries). Touches a settled
  lean, not a ruling. New topic `recordtxn`.
- **C64. A step with no `as` (new, open).** flow-migratememory.md: if a step's default name comes from its program,
  adding a second step of that program forces an `as` on the first, an unplanned rename that `migrate` must refuse. The
  settled notes name steps by program (`review.check { changes -> build.fix }`) and say `as` names a new one. Dec 75.
- Open, not yet contradicted: `not_started` leaves the facts stream empty; catch-up may merge lost steps into one
  `shown` entry; a mark can be wrong and no rule catches it; whether authors mark every case `answer`; GitHub's shared
  rate limit; `git push` hides refs from a path-checking door; retry one member or the round; who may write
  `answers/<name>`; D1's runner waits on ticket 3345; no undo word; a `flaky -> c.check` route resends the same key;
  ghost text from a model. (r11) How often a wanted live edit rewrites history (migratememory row 12; if most do, the
  narrow `migrate` is not worth it); whether a held send counts as owed under "a migrate fires nothing" (migratememory
  P8, 60%); whether a refused migrate is logged; whether trace stores handle a days-long trace (provenance L11); where
  a secret field's content goes in the record (provenance L12); whether an agent can build a checker from the spec.

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons are in the rows above, the files and git history.

Decisions 1 to 63 and 65 to 70, one clause each (question, then lean):

- 1 to 10. Parent hears every answer through a cursor: yes, 85%. Keep 1765 and 2126 with writer-side edges: 70%. Every
  case marked, no default (read with Dec 67): 75%. Input key hashed with the start: 80%. Refuse two routes into one
  input from one AND split: 85%. Flow logic a pure function, memory in States: 80% (round 11: see C63). Freeze no
  spelling before the trial: 80%. Pin each run to its flow data hash: 75%. One reserved list: 80%. No field holds a
  line, flow data, program, case or process: 85%.
- 11 to 26. A script's `needs` inferred: 70%. Hold taint until the red-team trial: 75%. A shell line is one run: 55%.
  Unrouted card answer a tier 2 error: 70%. Keep the settled `args` line: 75%. No `{ reason }`: 80%. A person's reply
  input refuses every route: 80%. Escalation inside the person step: 60%. A `timeout` never a yes: 75%. A dead round
  closes its asks: 75%. Literal case list as an arg: no for now, 60%. A break is a new full name: 75%. Saved flows hold
  full names and digests: 85%. Dictionary the checker never reads, words on `format`: 80%, 75%. One coordinator, three
  run ends: 85%. "Catalog": 90%.
- 27. **Copy tryout3's harness (about 740 lines, in a scratch folder a reboot clears) onto the prototype branch, then
  run the pilot at $0.20 to $0.56?** Yes, 85%. Every agent-side decision waits on it. Needs a key and the copy.
- 28 to 48. `met` with keyed `answers`: 75%. Family key with `$`: 50%. Language version: 80%. `unstated-meaning` warns:
  70%. One `visible` function: 75%. "First of" is first heard: 75%. Rename runtime requirements: 60%. Resilient parser:
  80%. Spans with an end and a flow-data path: 75%. Hash over a normal form: 70%. Publish only `format`: 75%. `examples`
  with `example-misfit`: 80%. Templates embed plain values: 70%. End line counts reserved answers: 70%. Cycle caps by
  deleting capped routes: 80%. No script recursion: 70%. Private names per call: 65%. Builders are combinators: 75%.
  Red-team $0 layers first: 85%. Origin by author role: 65%. A stalling flow switches itself off: 50%.
- 49 to 56. A need is one permission word on one whole object: 80%. Grant minted at start: 80% (split by Dec 70). Count
  gate end `broke`: 70% (narrowed by Dec 65). A reserved answer never wins a race: 75%. Host profile: 65%. No auto
  withdraw in v1: 60%. Family widths from gates: 80%. Confirm `fabsh/`: 70% (round 11: flow-spec.md agrees, with a
  `layer` column).
- 57 to 63. Two pins: 75%. Three cap answers: 60%. Money move-only, share owned by the name: 70%. Checker derives the
  sends bound: 65%, touches the owner's open "one cap per run". Text is the truth, read-only graph first: 85%. A spelled
  hole `_`: trial arm only, 60%, **touches the settled "no shortcuts" ruling**. A held step waits only `--hold`: 55%.
- 65 to 70. `down` means the name ended: 85%. Public fate read in `@kalfa/program`: 80%. Every case marked: 75%. Stamp
  by pid: 60%. Enforcement tiers per need: 75%. Lease per step and round: 70%.

Changed or new this round:

64. **(changed) Ship `migrate` in v1, only the narrow kind (carry by name, refuse the rest with a list, fire nothing,
    pairs in the fact)?** Yes, 55%. Was no, 55%; flow-migratememory.md says yes, 60%. Why: a held run's only other
    cures, stop or `fork`, lose the grant, the caps and every live step; Camunda 8's checked rules give a proven narrow
    shape. Lower than the file: its guard (D106) is 50%, and nobody knows how often the wanted edit rewrites history.
    Cost: about 1,100 lines with tests, 20 to 28 agent hours. Smaller bet: `--check` plus `fork`, 10 to 14 hours.
71. **Run the history check (D106) before every `migrate` apply?** Yes, only on open memory, 55%. Why: Camunda 8 says
    its migration "doesn't detect" unreachable states (checked), and our flow can, because it is a fold. The full form
    may refuse long-closed rounds. Cost about 100 lines.
72. **Give each run one append-only record (`started`, `heard`, `migrated`, `ended`), one `heard` per hearing with a
    closed outcome, and derive the graph, timeline, replay and spans from it?** Yes, 65%. Why: Temporal, Step Functions
    and Dagger reach one history with several views on their own, and OpenTelemetry calls a trace "a view constructed
    from the received spans" (checked). Cost about 1,300 lines, 35 to 40 agent hours. Hinges on C63.
73. **Write the spec as rules with stable ids, an ABNF grammar, generated schemas, a code registry and JSON cases that
    compare code, severity and place, never message?** Yes, 80%. Why: test262 names a failure by phase and type
    (checked: `parse`, `resolution`, `runtime`), WebAssembly treats its string as documentation, and Gherkin's message
    compare only works because every parser is generated. Cost about 45 files, 50 to 60 agent hours; the id and case
    skeleton (about 300 lines) can start now.
74. **Identify a route by (source step, case, target step, input) everywhere a route is named across hashes, never by
    its index in flow data?** Yes, 70%. Why: C57's failure after a route is added; supports the settled "nothing goes by
    position". Open: whether two routes can share that tuple (topic `routeid`).
75. **Name a step without `as` by its program, and make a second step of the same program an error until each has its
    own `as`?** Yes, 55%. Why: keeps the settled short form and turns the unplanned rename (C64) into a check error
    before the run, not a refused `migrate` during it. Price: one more error a newcomer meets.
76. **Require one agent-built second implementation of `read` and `check`, from the spec and cases only, before
    calling version 1 done?** Yes, 65%. Why: WebAssembly phase 4 and SCXML both need two implementations, and our bar
    says three friends in other host languages. Cost 4 to 6 agent hours plus a model run that waits on a key; try three
    cases first.

## Queue log

Rounds 1 to 4: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`; dropped `durable`, `plan9`. Round 5: done `cwl`, `ledgercursor`, `tryout2`; added
`tryout3`, `gatepayload`. Round 6: done `meaningcarrier`, `parsing`, `tryout3`; added `normalform`, `diagplace`. Round
7: done `enduser`, `algebra`, `redteam`; added `familycutoff`, `templates`, `recursion`, `autooff`. Round 8: done
`caprouting`, `branchfail`, `familycutoff`; added `programlife`, `hostgrant`. Round 9: done `interactive`, `budgets`,
`versioning`; added `migratememory`, `editorlib`, `timers`. Round 10: done `programlife`, `outputkinds`, `hostgrant`,
six claims checked (permission-table counts corrected in flow-hostgrant.md, flow-branchfail.md trace 1 corrected);
added `takeover`, `closing`; raised `timers` and `autooff`.

Round 11 (2026-12-08):

- Done: `migratememory`, `spec`, `provenance`. Six claims checked against primary sources, all held: Camunda 8's
  "all active elements or nothing", "All active elements require a mapping" and "doesn't detect these situations";
  XState `hotSwap.ts` returns `false` "leaving the actor unchanged"; test262 `negative` is `phase` plus `type`; JSON
  Schema 2020-12 section 12 "MUST also provide the 'flag' format"; OpenTelemetry 1.63.0 calls a trace "a view
  constructed from the received spans"; recording errors 1.45.0 leaves status unset and does not record handled errors.
- Added `recordtxn` (7): can the flow append its record entry in the same Ledger transaction as its States change,
  which decides C63, Dec 72 and the settled memory lean.
- Added `routeid` (6): what names a route across edits, and whether the tuple is unique (C57, Dec 74, D105, D115).
- Raised `normalform` 6 to 7: migrate identity (D105) and route identity (D115) both read from the normal form.
- Raised `diagplace` 6 to 7: three files now add place kinds (flow-data path, record entry, typed line), C62.
- Not added: a trial of how often a live edit rewrites history (no real stalled runs exist yet), and the
  second-implementation trial (a model run that waits on a key, like Dec 27).
