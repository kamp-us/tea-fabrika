---
summary: The running index of the flow language research, through round 13: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 13, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, a route block covers
   them, and every case of an output is marked `answer` or `progress` by its author.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg, or name an instance in a family with a ceiling. It never picks an object of
   authority, and never computes a share of money. **Round 13:** a text template whose holes are only paths is a value
   fill: stored as parts, embeds only text and safe integers, never fills a field with a meaning word.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with `examples`, `needs`, meters and per-case marks.
4. The whole line is checked before any step starts. A diagnostic has a range with an end, a `typed` or `data` place,
   numbered labels, and a `fix` only when the flow data's hash is unchanged.
5. Text is the source of truth (or flow data, when an agent hands it over). The checker is the one door to one normal
   form; the run pins `sha256` over its RFC 8785 bytes, names included. **Round 13:** the terminal editor is built in
   house, a pure core over the one `Analysis`, on Effect's `Terminal`; Enter never accepts ghost text.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
7. One record per run; everything else is a fold of the pure step function over it. **Round 13, ran on a real Program:**
   the hub appends `heard:<delivery id>` first, plainly, then sends; any refusal is a defect; no revision fence. After
   every crash cut the record and States stayed within one step and no send went out twice.
8. A run hard-pins its flow data and soft-pins each declaration; only a logged `migrate` changes a live run's data.
9. A run's authority is minted once at start and only narrows. Learnability is still unmeasured: the tryout pilot
   ($0.20 to $0.56) waits on a key and a grader fix. Every round since 4 spent $0.00.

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
- [flow-migratememory.md](flow-migratememory.md): narrow `migrate`, identity by name, refuse the rest with a list.
  [flow-spec.md](flow-spec.md): rules with ids, ABNF, schemas, a code registry, JSON cases; a second build as the test.
  [flow-provenance.md](flow-provenance.md): one append-only record per run; graph, timeline, replay are folds.
- [flow-diagplace.md](flow-diagplace.md): an exclusive end, `typed` and `data` places, labels, `fix` beside
  `suggest`; columns in code points. [flow-normalform.md](flow-normalform.md): five rules, RFC 8785 plus SHA-256,
  names stay in; the entry goes by position. [flow-recordtxn.md](flow-recordtxn.md): no shared transaction; write
  `heard` inside the step; rerun repairs a cut (order and fence superseded by cutstep).
- (new) [flow-cutstep.md](flow-cutstep.md): a real hub step cut at X0 to X5, 128 tests, two Ledgers: holds with
  record first, a plain append, every refusal a defect, no States fence; init may append but not use a tool. 80 to 95%.
  [flow-templates.md](flow-templates.md): a path-only template is a value; parts; text and safe integers; never into a
  meaning word. 80%. [flow-editorlib.md](flow-editorlib.md): no Node library fits; a pure core on Effect `Terminal`,
  a 237-line tryout ran; 550 lines, 8 hours, 75%.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. (r13) marks new support.

1. **Answers are a closed, declared set, and every case has a route.** Twelve fields. Files: prior-art, delivery,
   agents, shells, security, hitl, choreography, tryouts, algebra, enduser, branchfail, versioning, outputkinds.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, normalform.
3. **Every answer and result names what it was computed for; a stale one is dropped and says why.** Reedline, LSP,
   Kubernetes, CloudEvents, Camunda, XState v6. Files: gates, delivery, agents, hitl, algebra, interactive, versioning,
   budgets, programlife, provenance, diagplace; (r13) editorlib P6 (a result stamped with the buffer version).
4. **Identity is a name an author chose, never a position or a generated number.** Flink, Camunda, XState, test262,
   Nix; Temporal shows the trap. Files: migratememory, spec, provenance, ecosystem, normalform. Breaks in two places:
   provenance's positional `route` (C57) and the entry step by first statement (C68).
5. **Untrusted text is passed as a value and never parsed a second time.** (new, r13) GitHub's script injection,
   Argo's workflow rewrite, server-side template injection and Kubernetes `args` share one cause; Mustache tests "not
   re-interpolated"; CWL scans once. Files: templates L2, L3; security P3; agents; redteam (D class); normalform.
6. **One spelling per meaning: the producer normalizes, the reader refuses a second spelling.** Nix, Bazel, Dhall,
   RFC 8785; SARIF is the anti-pattern. Files: normalform, diagplace, parsing P9, spec P4; (r13) templates P1 (stored
   as parts) and L6 (one written integer print rule: Python and Node disagree on `1.0` and `1e22`, ran).
7. **What identifies a thing holds only meaning: no clock, no description, no order that means nothing.** Files:
   normalform, recordtxn L6, versioning, programlife; (r13) cutstep L4 (the body holds the decided move, never a send's
   result), templates (no `{now}` hole). **(r13) Limit:** a rerun is a drift alarm only when the write reaches the
   Ledger; a `Tool`'s saved answer hides a changed body (cutstep L3; Temporal by design, Stripe the other way).
8. **Replay is a fold of the pure step function over recorded inputs.** Temporal, WebAssembly, Kafka Streams. Files:
   migratememory, provenance, spec, agents, versioning, recordtxn; (r13) cutstep L1 (52 cut cases on two Ledgers).
9. **A guarantee comes from the grammar or the host, never from a claim the author writes.** Files: familycutoff,
   caprouting, algebra, security, budgets, hostgrant, outputkinds, diagplace; (r13) templates L9 (no "unsafe"
   spelling), cutstep L2 (`E = never` held by a type test).
10. **A runtime signal is a doorbell; decide from the durable record.** Kubernetes, Erlang, Akka, outbox. Files:
    delivery, ledgercursor, programlife, outputkinds, provenance, recordtxn; (r13) cutstep L4 (outbox, with the
    Ledger's resend rule as the dedup).
11. **Nothing computed at run time picks a step, a choice, a type, an object of authority or a money share.** Files:
    shells, agents, security, cwl, algebra, enduser, caprouting, budgets, hostgrant; (r13) templates L5 (a template
    never fills a designator; RFC 6570's leading-hole scheme).
12. **A failure is an answer, never a quiet success, a silent drop or a kill.** Files: delivery, agents, choreography,
    enduser, redteam, branchfail, versioning, budgets, programlife, recordtxn; (r13) cutstep L2 (a typed record
    refusal let the hub keep sending with no record), templates L7 (a miss becomes empty text in four tools).
13. **Errors stand alone, name the cause, carry the fix, do not cascade, and are compared by code.** Files: types,
    usability, shells, agents, security, tryouts, ecosystem, cwl, parsing, interactive, spec, diagplace; (r13)
    templates P5.
14. **A pure core with a thin effectful shell, tested without the outside world.** (new, r13) Effect's
    `Prompt.Custom`, reedline's traits, Program's step function. Files: editorlib L1, P5; cutstep (pure `moveOf`, the
    global-order wrapper as a law); patterns, effect-workflow, ledgercursor (reuse the runner's step function).
15. Shorter, each still held (files in git history): no limit by default; a missing bound is refused. A change reaches
    a running run only through an explicit, logged act at a boundary. Every check says what it proved, assumed and
    left to the run. "Every value" is the safe default. Every wait ends in a named answer. Authority and spendable
    things only narrow. The declaration is the single source, views are derived ((r13) editorlib P2: slots are views
    over one `Analysis`). Names compare by equality and the wirer renames. Pin the contract by digest ((r13) a
    template hole counts as a read, templates P4). The input author declares what makes two messages the same. A route
    fires once per new answer, and none is lost. Only declared, mapped fields cross a route. One coordinator holds the
    run. Measure a guard by what it costs honest work ((r13) templates L10, editorlib's plain mode). Sends are keyed
    and the receiver refuses a changed body ((r13) cutstep L5: an old copy's `execute` still runs once after a
    takeover).

## Design changes proposed

Rows D1 to D117 come from rounds 1 to 11 and D118 to D131 from round 12 (reasons in git history and the files);
rows marked (r13) are new or changed.

| # | Change | Supported by | Sure | Ruling or decision it touches |
| --- | --- | --- | --- | --- |
| D1 to D8 | Answers stream, writer-side edges, marks per case, input key; rounds, count gate, families; `&` only splits; checker tiers; reserved list plus `broke` | delivery, ledgercursor, gates, patterns, algebra | 70 to 85% | Changes 0121, 3507; keeps 1765, 2126. Dec 1 to 9, 51. |
| D9 to D18 | Diagnostics shape; first-contact trial; static names; one expected set; hard pin; caps ending in `limit`; replay and fork as folds | usability, shells, parsing, hitl, agents, versioning | 70 to 85% | Dec 6 to 8, 16, 17, 57. |
| D19 to D37 | `needs`; text never routes; taint trial; grant at start; parse failure `error`; unknown-field lists; agent sheet; `uses` table and lock | security, redteam, caprouting, agents, tryouts, ecosystem, cwl | 55 to 85% | 0029, 0056, 0057, 0070. Dec 10 to 24, 49, 50. |
| D38 to D70 | One coordinator; meaning words; language version; conformance cases; resilient parser; normal-form hash; `examples`; templates; end line; no recursion | choreography, cwl, meaningcarrier, enduser, parsing, algebra | 50 to 85% | Dec 25 to 47, 52. |
| D71 to D91 | Needs coverage; failed member is its answer; family widths; soft pin; evolution table; `migrate` through the hub; three cap answers; money move-only; one `Analysis`; a hole `_` | caprouting, branchfail, familycutoff, versioning, budgets, interactive | 55 to 85% | Dec 49 to 64. |
| D92 to D104 | `down` means the name ended; `Process.fate`; write after confirm; stamp by pid; a mark per case; enforcement tiers; lease per step and round; closing recipe | programlife, outputkinds, hostgrant | 55 to 85% | Dec 65 to 70. C53, C54. |
| D105 to D117 | Narrow `migrate`; history check; one record per run; replay drift check; derived spans; spec as rules, ABNF, schemas, codes, cases; route identity by tuple; a second build | migratememory, provenance, versioning, spec | 50 to 80% | Dec 64, 71 to 76. C47, C57, C60, C63. |
| D118 to D123 | Exclusive end; `typed` and `data` places; columns in code points; labels and numbered `related`; `fix` only if the hash is unchanged, `suggest` first; claim compares code, severity, place kind and start | diagplace, parsing, SARIF, LSP, rustc, ESLint | 60 to 85% | Amends 0088. Dec 77, 78. C65. |
| D124 to D128 | Pin is `sha256` over RFC 8785 normal bytes with `flow: 1`; five normal-form rules, gates keyed by name; names stay in, a `shape` hash for tools; fix tryout3's grader; entry step by first statement | normalform, Nix, Bazel, Dhall | 55 to 90% | Dec 27, 37, 79. **D128 touches "nothing goes by position"** (C68). |
| D129 | **(r13) changed:** the hub appends `heard:<delivery id>` **first**, then sends, then sets States. A plain append in the step (or a tool whose answer carries a body digest). **No** expected revision from States. Body holds the decided move only: no clock, no send result | cutstep L1 to L6, P1 to P3 (ran on a real Program, two Ledgers); recordtxn L6; outbox | 80% (was 75%) | Supersedes recordtxn P1's order and fence (C71). Changes provenance P2's `sent.result` (C72). Dec 72, 80, 81. |
| D130 | The record is the truth and States the hub's cache with a `recorded` pointer; one-read boot check; drift stops with `record-drift`; repair is rollback or `fork`. **(r13):** a drift defect is never retried by a supervisor | recordtxn P2, P3; cutstep L11, P5; versioning | 65 to 70% | **Touches the settled lean "memory is States"** (a lean, not a ruling). C63. Dec 80. |
| D131 | D106 and D108 fold the record, not the answers streams | recordtxn P4, L8 | 75% | Refines D106, D108. |
| D132 | (r13) Every record refusal is a defect: `orDie` on `IdReused`, `RevisionConflict`, `Unreachable`, `StorageFailed`; the hub's step type is `E = never`, held by a type test | cutstep L2, P2 (checked: `isTyped` in `step.ts`; a typed error confirms the step `dropped`, `machine.ts`) | 85% | Dec 81. |
| D133 | (r13) `started` is a plain init append under a fixed id; init never uses a tool | cutstep L7, P4 (checked: `tool ... was used outside a step`, `internal/tool.ts`) | 80% | Answers part of the settled open item "init as a `started` message"; see C77. |
| D134 | (r13) The cut tests become permanent laws, audited from one global order of appends across both streams | cutstep L10, P6 | 80% | About 350 lines, 5 to 7 agent hours. |
| D135 | (r13) A template is a value fill: holes are paths only; flow data stores parts; a template sits only in a route's field map | templates P1, P4; CWL reference tier, Argo simple tags (checked); types (b) 4 | 80% | **Depends on whether "no expression in a route" is a ruling** (C75). Dec 40, 82. |
| D136 | (r13) A hole embeds only text and safe integers (plain decimal digits); booleans, fractions, optional fields, lists, objects and integers with a unit word are check errors | templates P2, L4, L6, L11; Dhall, Nix; enduser P4 | 55 to 75% | Refines enduser P4 (C74). Dec 83. |
| D137 | (r13) A template result is plain, tainted text; into a meaning-word field it is `text-into-designator`, even with closed holes; no "unsafe" spelling | templates P3, P7, L5, L9; security P4; RFC 6570 section 4 | 80 to 85% | Dec 83. |
| D138 | (r13) The fabsh editor: pure `step` and `render` over plain data, a thin shell on Effect `Terminal` (`make(() => false)`), `string-width`, `@xterm/headless` in tests, a plain mode by capability | editorlib P1 to P5 (checked: `defaultShouldQuit` ends on Esc, Ctrl-C, Ctrl-D; reedline has two validator values) | 75% | Changes interactive decision 5 (50%) and its 14 hours to 8 (C76). Dec 84. |
| D139 | (r13) Keys: Enter submits on `complete`, adds a line on `incomplete`, stays on `wrong`; Alt+Enter and Ctrl+J add a line; Right and End accept ghost text, Enter never does | editorlib P3, L6, L9; fish, prompt_toolkit, reedline | 70 to 85% | Spellings for the trial. Dec 84. |

## Contradictions and open questions

- **C1 to C9, C13, C23 (low stakes or settled).** Field map spelling and step separator: for the trial. C1 settled by
  outputkinds. C8 split by versioning (Dec 57). `max` placement drifts between files; the ABNF must pick one.
- **C10.** The reserved list on page 1: seven words, plus `broke`, plus `over`. The trial must test the count.
- **C11 to C38, one line each.** C11 a planner's flow is a start. C12 taint versus learnability. C14, C15 punning and
  args. C16 unrouted answer warning or error (Dec 14); (r12) under the error arm normalform's `-> stopped` drop is
  harmless but useless. C17 to C19 quieting, a person's cases, case lists by arg (Dec 21). C20 `format` settled. C21,
  C22, C24, C27 overlapping rounds; "catalog"; key lasts one start; warnings only with no errors. C25 gate and race
  payloads. C26 `$` on a family key (Dec 29). C28 two meanings of `needs` (Dec 34). C29 "first of" (Dec 33, 52). C30,
  C31 syntax errors hide nothing; missing-token word. C32 validator view strict. C33 script recursion (Dec 43). C34
  templates (Dec 40; (r13) see C74, C75). C35 private names per call. C36 relax guard or rule. C37 author role
  taint (Dec 47). C38 switch
  off a stalling flow (Dec 48).
- **C39 to C50.** C39 family widths: familycutoff over patterns. C40 a need's object is a whole value (Dec 49). C41 two
  meanings of `hints`. C42 family over an answer's list versus needs from args. C43 reserved answer in a count gate.
  C44 code prefix: spec leans `fabsh/` plus a `layer` column (Dec 56); (r12) the new files still mix `flow/`
  (normalform, recordtxn, diagplace, (r13) cutstep's `flow/record-drift`) and `fabsh/` (diagplace, normalform,
  (r13) templates). C45 a fast gate's end
  can flip by arrival order. C46 money literal. C47 editing a live run (Dec 64). C48 one `limit` or three cap answers
  (Dec 58). C49 written or derived run cap (Dec 60). C50 meters in the evolution table.
- **C51 to C56.** C51 share across lives; (r13) takeover answered by cutstep L5: the old copy's next journal save is
  refused, its record append is a resend or `IdReused`, and `RevisionConflict` on the record never came from a
  takeover (contradicts recordtxn trace X5); the old copy's `execute` still runs once. C52 `owed` after `down`
  (corrected). C53 stamp by start id or pid (Dec 68). C54 check at use per tier (Dec 70). C55 Effect programs bypass
  `needs`. C56 a flapping step only ends by `timeout`.
- **C57. A route's identity by position.** provenance P2 stores `route` as `/routes/2`. Lean: the tuple is the
  identity, the path a pointer valid under one hash, 70% (D115, Dec 74). normalform keys routes by case, and
  `merge-after-split` makes the tuple unique within a flow. diagplace's example `/routes/1/to/0` is still positional.
- **C58 to C61 (low).** `migrated` also holds pairs and drops (80%). A restarted step's second answer is `Resent`
  (85%). Many case files by area (65%). Stable OpenTelemetry names over GenAI ones.
- **C62. Where a failure's place goes.** A checker given text reports `typed`, one given data reports `data`, a
  `record` kind comes with the drift check. Still open: one place as written (diagplace P8) against a path plus a
  front-end span (migratememory P3, parsing L12). Lean diagplace, 60%.
- **C63. Is the run's memory its States or a fold of its record.** No shared transaction exists (checked). (r13)
  cutstep ran it: with record-first and Program's rerun, 0 States-ahead and at most 1 record-ahead in every cut, on
  two Ledgers. The two can now disagree only by a drift or a typed drop, both stops. Which one wins is still a design
  call, 65%, and touches the settled lean (Dec 80).
- **C64.** A step with no `as` named by its program forces an unplanned rename (Dec 75).
- **C65. The unit of a column.** diagplace: code points at the diagnostic edge; parsing P8: UTF-16 offsets inside.
  (r13) editorlib adds a third unit, display columns (`string-width`; a cursor inside an emoji otherwise). Three
  layers, three units, each needs a named conversion. Topic `colunits`. Dec 77.
- **C66. What a `data` pointer points into.** A pointer plus the hash of the input as given, or every collection keyed
  by name (topic `namedkeys`).
- **C67. A clock in the record body.** provenance gives every entry `at`; recordtxn and cutstep: no clock, the Ledger
  stamps time. Lean recordtxn, 85%. Fix provenance P1.
- **C68. The entry step goes by position.** normalform: reversing statements changed `start` in 13 of 13 lines with no
  error. The one leftover from "nothing goes by position" (Dec 79, topic `entrystep`).
- **C69, C70 (low).** Ends leave the conformance claim (diagplace L11). A child's answer is written after confirm,
  the hub's entry before, and (r13) a different second write is a defect for the record, a dropped resend for outputs:
  write both rules side by side (cutstep P7).
- **C71 (new). Record order and fence.** recordtxn P1 (round 12 D129): sends, then append, fenced by a revision from
  States; "a rerun is a free drift alarm". cutstep ran it: sends-first sent half old, half new text after an upgrade
  with no error; the fence never fired on a takeover and jammed three lives after a foreign write; a tool's saved
  answer hides a changed body. Lean cutstep (it ran), 80%. D129 changed.
- **C72 (new). A send's result in the record body.** provenance P2's `sent` list has a `result` per send; cutstep P1
  says the body is written before the sends, so it may hold only intended sends (a result differs between a first run
  and a rerun). Argued, not run. Lean cutstep, 75%.
- **C73 (new, open).** cutstep L8: after `step_ok` is kept, a rerun with new code is harmless, yet plain and checked
  appends stop the hub there; the tool passes it but misses real drift elsewhere. Accept the loud, cheap-to-undo stop.
- **C74 (new). Template type list.** templates P2: strings and safe integers, the `printable` mark only for numbers.
  enduser P4 reads `printable` as covering any field; types (b) 4 leaves the list open; the composition test left
  templates out on purpose. None is a ruling, none measured. Lean templates, 75%.
- **C75 (new). "No expression in a route" is called settled, but is not in the settled notes.** algebra, enduser and
  parsing call it settled; templates found, and the cross-check confirmed, that the working notes say "No `if`, `while`
  or `for`: routes, `max` and gates are the control flow" and "no shortcuts for now", nothing about expressions. It is
  a fair reading, not a quote. For the owner (Dec 82).
- **C76 (new, low). Editor cost and Enter on `wrong`.** interactive P6 and decision 5: 14 agent hours, 50%, no library
  read. editorlib built a 237-line tryout and reads 8 hours (6 to 12), 75%. editorlib adds "Enter on `wrong` stays";
  whether a second Enter prints every diagnostic is open.
- **C77 (new, low). How `started` is made.** The settled notes list as open "init as a `started` message the runtime
  sends once". cutstep P4 puts the hub's `started` record entry in init as a plain append. These are two different
  things (a Program input versus a record entry), but the same word; the glossary must split them.
- Open, not yet contradicted: `not_started` leaves the facts stream empty; a mark can be wrong; GitHub's shared rate
  limit; `git push` hides refs from a path-checking door; retry one member or the round; who may write
  `answers/<name>`; D1's runner waits on ticket 3345; no undo word; a `flaky -> c.check` route resends the same key;
  ghost text from a model; how often a live edit rewrites history; a held send under "a migrate fires nothing"; a
  refused migrate logged or not; days-long traces; a secret field in the record; NFC text literals; how often a safe
  `fix` exists; edits or hints for agents; whether the record copies an answer's fields. (r13) Three takeover cells
  where an upgraded new copy meets `IdReused` and the old copy is gone, so nobody is left (cutstep L5, topic
  `autooff`); a multi-timer cut; the Cloudflare runner; string content rules in templates (lone surrogates, control
  characters); screen readers and Windows for the editor (topic `editora11y`); typed-ahead keys lost between
  `Prompt.run` calls.

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons are in the rows above, the files and git history.

Decisions 1 to 76, one clause each (question, then lean):

- 1 to 10. Parent hears every answer through a cursor: yes, 85%. Keep 1765 and 2126 with writer-side edges: 70%. Every
  case marked, no default: 75%. Input key hashed with the start: 80%. Refuse two routes into one input from one AND
  split: 85%. Flow logic a pure function, memory in States: 80% (round 12: see Dec 80). Freeze no spelling before the
  trial: 80%. Pin each run to its flow data hash: 75%. One reserved list: 80%. No field holds a line, flow data,
  program, case or process: 85%.
- 11 to 26. A script's `needs` inferred: 70%. Hold taint until the red-team trial: 75%. A shell line is one run: 55%.
  Unrouted card answer a tier 2 error: 70%. Keep the settled `args` line: 75%. No `{ reason }`: 80%. A person's reply
  input refuses every route: 80%. Escalation inside the person step: 60%. A `timeout` never a yes: 75%. A dead round
  closes its asks: 75%. Literal case list as an arg: no for now, 60%. A break is a new full name: 75%. Saved flows hold
  full names and digests: 85%. Dictionary the checker never reads, words on `format`: 80%, 75%. One coordinator, three
  run ends: 85%. "Catalog": 90%.
- 27. **Copy tryout3's harness onto the prototype branch, fix its grader (D127), then run the pilot at $0.20 to
  $0.56?** Yes, 85%. Every agent-side decision waits on it. Needs a key and the copy. (r12) Without the fix, 6 of 13
  reference lines grade a correct rename as `silent-wrong`.
- 28 to 48. `met` with keyed `answers`: 75%. Family key with `$`: 50%. Language version: 80%. `unstated-meaning` warns:
  70%. One `visible` function: 75%. "First of" is first heard: 75%. Rename runtime requirements: 60%. Resilient parser:
  80%. Spans with an end and a flow-data path: 75% (r12: diagplace gives the shape, D118, D119). Hash over a normal
  form: **85%, up from 70%** (r12: normalform ran it, D124). Publish only `format`: 75%. `examples` with
  `example-misfit`: 80%. Templates embed plain values: 70% (r13: split into Dec 82, 83). End line counts reserved
  answers: 70%. Cycle caps by
  deleting capped routes: 80%. No script recursion: 70%. Private names per call: 65%. Builders are combinators: 75%.
  Red-team $0 layers first: 85%. Origin by author role: 65%. A stalling flow switches itself off: 50%.
- 49 to 63. A need is one permission word on one whole object: 80%. Grant minted at start: 80%. Count gate end
  `broke`: 70%. A reserved answer never wins a race: 75%. Host profile: 65%. No auto withdraw in v1: 60%. Family widths
  from gates: 80%. Confirm `fabsh/`: 70%. Two pins: 75%. Three cap answers: 60%. Money move-only: 70%. Checker derives
  the sends bound: 65%, touches the owner's open "one cap per run". Text is the truth, read-only graph first: 85%. A
  spelled hole `_`: trial arm only, 60%, **touches the settled "no shortcuts" ruling**. A held step waits only
  `--hold`: 55%.
- 64 to 70. Ship a narrow `migrate` in v1: yes, 55%. `down` means the name ended: 85%. Public fate read in
  `@kalfa/program`: 80%. Every case marked: 75%. Stamp by pid: 60%. Enforcement tiers per need: 75%. Lease per step and
  round: 70%.
- 71 to 76. History check before `migrate`, on open memory only: 55%. One append-only record per run: **80%, up from
  70%** (r13: cutstep ran it on a real Program). Spec as rules, ABNF, schemas, codes and cases: 80%. Route identity by
  tuple: 70%. A step with no `as` named by its program, a second one an error: 55%. An agent-built second
  implementation before version 1: 65%.
- 77 to 80. `@kalfa/diagnostics` gets an exclusive end, `typed` and `data` places, columns in code points: 75%
  (about 320 lines, 9 hours, amends 0088). A separate safe `fix` only when the normal-form hash is unchanged,
  `suggest` first: 65%. Keep "the first statement is the entry step", said on page 1, with a warning: 55%, **touches
  the settled "nothing goes by position"**. The record is the truth and States the hub's cache, a drift stops the
  hub: 65%, **touches the settled lean "memory is States"**; (r13) the mechanism now ran (C63), the choice is still a
  design call.

New this round:

81. **Should the hub append its `heard` entry first, plainly, before any send, with every Ledger refusal a defect and
    no revision fence from States?** Yes, 80%. Why: cutstep cut a real Program step at every point on two Ledgers;
    sends-first sent half old, half new text after an upgrade with no alarm, a typed refusal let the hub act with no
    record, and the fence only jammed. Cost about 40 lines plus 350 of laws, 5 to 7 agent hours. Price: C73.
82. **Is "no expression in a route" a ruling, and if so, is a template whose holes are only paths outside it?** Yes and
    yes, 80%. Why: the notes rule out `if`, `while` and `for`; a path-only hole picks and computes nothing, as in
    CWL's reference tier (checked) and Argo's simple tag. If no, the producer writes the sentence (templates P8).
83. **Do templates embed only text and safe integers, and never fill a field with a meaning word?** Yes, 75%. Why: Dhall
    and Nix refuse other types; four tolerant tools convert quietly and disagree; Python and Node print `1.0` and
    `1e22` differently (ran). Cost about 300 lines, 6 to 8 agent hours. Price: `branch: "fix/{ticket}"` fails.
84. **Build the fabsh editor in house as a pure core on Effect's `Terminal`, with `string-width` and `@xterm/headless`
    in tests, Enter never accepting ghost text, and a plain mode?** Yes, 75%. Why: no Node library carries the four
    slots plus multi-line (only reedline, in Rust); a 237-line tryout ran in tmux; Ink adds React and 23 packages.
    Cost about 550 lines plus 320 of tests, 8 agent hours. Unknown: screen readers, Windows (topic `editora11y`).

## Queue log

Rounds 1 to 12: 34 topics done (list in the Files section); dropped `durable`, `plan9`, `routeid`. Round 10 corrected
flow-hostgrant.md and flow-branchfail.md; rounds 11 and 12 checked twelve claims, all held.

Round 13 (2026-12-08):

- Done: `cutstep`, `templates`, `editorlib`. Six claims checked against primary sources. Held: `runUse` compares only
  `saved.tool !== tool.name`, and a tool outside a step dies with "was used outside a step" (`internal/tool.ts` at
  `8ebecbdc0`); a typed error confirms the step `dropped` and "it never runs again" (`machine.ts`), and only a defect
  ends the life (`isTyped` in `step.ts`); Effect's `defaultShouldQuit` ends on Esc, Ctrl-C, Ctrl-D and
  `escapeCodeTimeout: 50` (installed `@effect/platform-node-shared` 4.2.0; the file says 4.2.1, which is the `effect`
  package); reedline's `ValidationResult` has only `Incomplete` and `Complete`, and `Incomplete` inserts a newline
  (`validator/mod.rs`, `engine.rs`). **Corrected in flow-templates.md:** CWL's "must not perform computation on the
  contents" covers references and expressions alike, so the tier line rests on "designed to not require a Javascript
  engine" and expressions being optional (raw spec); Argo's "evaluated a[s] a literal part of the JSON-stringified
  template" is in issue 6441, not the advisory, and the issue is closed.
- Dropped `takeover`: cutstep L5 ran 24 takeover cells and answers it (the old copy's save is refused; its record
  append is a resend or `IdReused`); the leftover, three cells where nobody is left, moves to `autooff`.
- Raised `autooff` to 6: cutstep L11 shows a drift fails the same way every life, and L5 leaves runs with no live copy.
- Added `editora11y` (6): the editor's ghost text, menu and redraws under screen readers and on Windows, for Dec 84.
  Added `colunits` (4): one named conversion between UTF-16, code points and display columns (C65, D120).
