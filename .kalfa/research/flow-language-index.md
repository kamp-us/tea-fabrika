---
summary: The running index of the flow language research, through round 14: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 14, 2026-12-08.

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
   form; the run pins `sha256` over its RFC 8785 bytes. The editor is a pure core on Effect's `Terminal`.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
7. One record per run; everything else is a fold of the pure step function over it. The hub appends `heard` first,
   plainly, then sends; any refusal is a defect (ran on a real Program at every crash cut).
8. A run hard-pins its flow data and soft-pins each declaration; only a logged `migrate` changes a live run's data.
9. A run's authority is minted once at start and only narrows.
10. **(r14) The model pilot ran** (12 runs, about $0.50, estimated: token counts were not logged). From one 45-line
   sheet, Haiku, Sonnet and Opus wrote right gate, family and race lines and asked on the two-readings task 23 of 23.
   Two gaps: the sheet never says a gate takes its members' other answers (Haiku `cannot`), and a pattern on an input
   reads as a refusal (Sonnet `cannot`). Unrouted answers: 1 of 6 runs under warn, 0 of 5 under error, too few to
   choose a severity. Repair from a message alone is still untested: only one run saw any message.

## Files

Older files, one clause each: [flow-line-prior-art.md](flow-line-prior-art.md) new ground, known parts;
[flow-types.md](flow-types.md) structural fit; [effect-workflow.md](effect-workflow.md) runner on `@kalfa/program`;
[flow-gates.md](flow-gates.md) round, count gate, multi-merge bug; the
[composition test](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md)
S5, 26 of 28 from a 29-line sheet; [delivery](flow-delivery.md) cursor plus doorbell; [patterns](flow-patterns.md) 43
patterns, three tiers; [usability](flow-usability.md) "and" is hard; [shells](flow-shells.md) the waist is published
JSON; [agents](flow-agents.md) graph as data pinned by hash; [security](flow-security.md) no ambient authority;
[tryout](flow-tryout.md) one sheet works; [hitl](flow-hitl.md) a person is a program with a reply door;
[ecosystem](flow-ecosystem.md) `uses` table, lock; [choreography](flow-choreography.md) one coordinator;
[cwl](flow-cwl.md) CWL's declaration layer; [ledgercursor](flow-ledgercursor.md) cursor on today's Ledger;
[tryout2](flow-tryout2.md) 22 of 42 lines leave an answer unrouted; [meaningcarrier](flow-meaningcarrier.md) keep
`format`; [parsing](flow-parsing.md) resilient hand-written parser; [tryout3](flow-tryout3.md) harness, $0.00;
[enduser](flow-enduser.md) sample data, honest end line; [algebra](flow-algebra.md) three bounds, no recursion;
[redteam](flow-redteam.md) five-layer taint trial; [caprouting](flow-caprouting.md) one permission word, grant at start;
[branchfail](flow-branchfail.md) a failed member never kills siblings; [familycutoff](flow-familycutoff.md) widths from
gates; [interactive](flow-interactive.md) one stamped `Analysis`, a hole `_`; [budgets](flow-budgets.md) three cap
answers, money move-only; [versioning](flow-versioning.md) hard pin on data, soft per declaration;
[programlife](flow-programlife.md) `down` is per name; [outputkinds](flow-outputkinds.md) a mark per case;
[hostgrant](flow-hostgrant.md) the host closes the child's world; [migratememory](flow-migratememory.md) narrow
`migrate`; [spec](flow-spec.md) rules with ids, ABNF, codes, cases; [provenance](flow-provenance.md) one record per
run; [diagplace](flow-diagplace.md) exclusive end, `typed` and `data` places; [normalform](flow-normalform.md) RFC 8785
plus SHA-256, names stay in; [recordtxn](flow-recordtxn.md) no shared transaction (superseded in part by cutstep).

- [flow-cutstep.md](flow-cutstep.md): a real hub step cut at every point on two Ledgers: record first, plain append,
  every refusal a defect, no fence. 80 to 95%. [flow-templates.md](flow-templates.md): a path-only template is a
  value, text and safe integers only. 80%. [flow-editorlib.md](flow-editorlib.md): a pure core on Effect `Terminal`,
  8 hours, 75%.
- (new) [flow-pilot.md](flow-pilot.md): the four measures on models, 2 runs per tier per condition: the sheet did the
  work; one gate sentence and one pattern sentence missing; severity not measurable; message repair seen in one run.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. Older support is in git
history; (r14) marks new support.

1. **Answers are a closed, declared set, and every case has a route.** Twelve fields. Files: prior-art, delivery,
   agents, shells, security, hitl, choreography, tryouts, algebra, enduser, branchfail, versioning, outputkinds.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, normalform.
3. **Every answer and result names what it was computed for; a stale one is dropped and says why.** Reedline, LSP,
   Kubernetes, CloudEvents, Camunda, XState v6. Files: gates, delivery, agents, hitl, algebra, interactive, versioning,
   budgets, programlife, provenance, diagplace, editorlib.
4. **Identity is a name an author chose, never a position or a generated number.** Flink, Camunda, XState, test262,
   Nix; Temporal shows the trap. Files: migratememory, spec, provenance, ecosystem, normalform. Breaks in two places:
   provenance's positional `route` (C57) and the entry step by first statement (C68).
5. **Untrusted text is passed as a value and never parsed a second time.** GitHub's script injection, Argo, template
   injection, Kubernetes `args`; Mustache, CWL. Files: templates, security, agents, redteam, normalform.
6. **One spelling per meaning: the producer normalizes, the reader refuses a second spelling.** Nix, Bazel, Dhall,
   RFC 8785; SARIF is the anti-pattern. Files: normalform, diagplace, parsing, spec, templates.
7. **What identifies a thing holds only meaning: no clock, no description, no order that means nothing.** Files:
   normalform, recordtxn, versioning, programlife, cutstep, templates. Limit: a rerun is a drift alarm only when the
   write reaches the Ledger (cutstep L3).
8. **Replay is a fold of the pure step function over recorded inputs.** Temporal, WebAssembly, Kafka Streams. Files:
   migratememory, provenance, spec, agents, versioning, recordtxn, cutstep (52 cut cases, two Ledgers).
9. **A guarantee comes from the grammar or the host, never from a claim the author writes.** Files: familycutoff,
   caprouting, algebra, security, budgets, hostgrant, outputkinds, diagplace, templates, cutstep.
10. **A runtime signal is a doorbell; decide from the durable record.** Kubernetes, Erlang, Akka, outbox. Files:
    delivery, ledgercursor, programlife, outputkinds, provenance, recordtxn, cutstep.
11. **Nothing computed at run time picks a step, a choice, a type, an object of authority or a money share.** Files:
    shells, agents, security, cwl, algebra, enduser, caprouting, budgets, hostgrant, templates.
12. **A failure is an answer, never a quiet success, a silent drop or a kill.** Files: delivery, agents, choreography,
    enduser, redteam, branchfail, versioning, budgets, programlife, recordtxn, cutstep, templates.
13. **Errors stand alone, name the cause, carry the fix, do not cascade, and are compared by code.** Files: types,
    usability, shells, agents, security, tryouts, ecosystem, cwl, parsing, interactive, spec, diagplace, templates;
    (r14) pilot: a hint holding the exact text to add was copied 11 of 11 times (one run).
14. **(r14, new) Models copy the nearest example; a rule the examples do not show becomes a doubt, and a doubt
    becomes a false `cannot`.** tryout: models voiced the 40-hex pattern as a doubt on all 18 ci lines; pilot: Sonnet
    turned the same pattern into `cannot` (2 of 3 under error), Haiku turned the unstated gate rule into `cannot` (4
    run-rounds); examples that route every answer cut unrouted lines from 52% (tryout2) to 9 of 54 (pilot); family
    and race lines were close copies. Files: tryout, tryout2, pilot, composition test. Use: every page-1 rule gets an
    example, and no example breaks a rule.
15. **A pure core with a thin effectful shell, tested without the outside world.** Effect's `Prompt.Custom`,
    reedline, Program's step function. Files: editorlib, cutstep, patterns, effect-workflow, ledgercursor.
16. Shorter, each still held: no limit by default; a missing bound is refused. A change reaches a running run only
    through an explicit, logged act at a boundary. Every check says what it proved, assumed and left to the run.
    "Every value" is the safe default. Every wait ends in a named answer. Authority and spendable things only narrow.
    The declaration is the single source, views are derived. Names compare by equality and the wirer renames. Pin the
    contract by digest. The input author declares what makes two messages the same. A route fires once per new
    answer, and none is lost. Only declared, mapped fields cross a route. One coordinator holds the run. Measure a
    guard by what it costs honest work. Sends are keyed and the receiver refuses a changed body.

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
| D129 to D134 | Hub appends `heard` first, plainly, then sends; no States fence; body holds the decided move only; the record is the truth, States its cache, drift stops (never retried); every record refusal a defect, `E = never`; `started` a plain init append, no tool; the cut tests become laws | cutstep (ran, two Ledgers), recordtxn, outbox | 65 to 85% | D129 supersedes recordtxn P1 (C71), changes provenance P2 (C72). D130 **touches the lean "memory is States"** (C63). Dec 72, 80, 81. C77. |
| D135 to D137 | A template is a value fill: path-only holes, stored as parts, only in a field map; embeds only text and safe integers; its result is tainted text, never a meaning-word field | templates; CWL, Argo, Dhall, Nix, RFC 6570; security P4 | 55 to 85% | **Depends on C75.** Refines enduser P4 (C74). Dec 40, 82, 83. |
| D138, D139 | fabsh editor: pure `step` and `render` on Effect `Terminal`, `string-width`, `@xterm/headless` tests, plain mode; Enter submits on `complete`, Right and End take ghost text, Enter never does | editorlib, interactive; fish, reedline | 70 to 85% | Changes interactive decision 5 (C76). Dec 84. |
| D140 | (r14) Page 1 says: "A gate takes every answer of its members; they need no route of their own" | pilot (4 Haiku run-rounds wrote `cannot`; checked: a count gate line with no member routes gives 0 unrouted, `pilot/cli.ts grade`); gates; lesson 14 | 80% | **Rests on Dec 86** (C80): the settled "most explicit, no shortcuts" may want written member routes. |
| D141 | (r14) Page 1 says a pattern on an input is checked when the message arrives and is not a misfit; or the fit check drops patterns from cards a model reads | pilot (Sonnet `cannot` on P8, P10); tryout change 4 (dropped from the pilot sheet); tryout2 lesson 3 | 55% | Topic `refinefit` (C81). |
| D142 | (r14) The ask line reads "ask: <one question that names the two readings>" | pilot (Sonnet's open two-part questions, 4 of 4) | 60% | None. |
| D143 | (r14) The harness saves each raw reply and its `usage` as it comes; the grader has a strict view that counts an unrouted answer as wrong | pilot (no reply on disk; two scratch generators disagree; cost only estimated); AGENTS.md cost rule | 90% | Before any matrix. |
| D144 | (r14) Measure 1 next: feed each tier the audited wrong lines of tryout3 with the checker's real output, count fixes per code, with a bare-retry arm | pilot, tryout2, tryout3 | 80% | The queued pilot run, not a new topic. |
| D145 | (r14) Unrouted-answer severity: keep tier 2 error for people and CI on the Rust E0004 and Go grounds; ship it only with D140 | tryout2 lesson 3; pilot (no agent gap; error wording 4 of 11 false `cannot` against 2 of 12, p = 0.37, checked) | 65% | Dec 14 (C16, C78). |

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
- **C71. Record order and fence.** recordtxn P1 (sends, then append, fenced by a revision) against cutstep (ran:
  sends-first sent half old, half new text with no error; the fence jammed). Lean cutstep, 80%. **C72.** provenance
  P2's `sent.result` against cutstep P1 (only intended sends; argued). Lean cutstep, 75%. **C73 (open).** After
  `step_ok`, a rerun with new code stops the hub; accept the loud, cheap stop.
- **C74. Template type list.** templates P2 (text and safe integers) against enduser P4 (`printable` on any field);
  none measured. Lean templates, 75%. **C75. "No expression in a route" is called settled, but is not in the settled
  notes,** which say only "No `if`, `while` or `for`" and "no shortcuts for now". For the owner (Dec 82).
- **C76 (low).** Editor cost: interactive 14 hours, 50%; editorlib 8 hours, 75%, ran. Whether a second Enter on
  `wrong` prints every diagnostic is open. **C77 (low).** `started` is both a Program input (settled open item) and a
  record entry (cutstep P4); the glossary must split them.
- **C78 (new). Does an error cut unrouted answers?** tryout2 predicted error at most 30% against warn near 50%, on
  Rust and Go grounds. pilot: 0 of 5 runs under error against 1 of 6 under warn (Fisher p = 1.0, checked), and the
  new sheet's examples, not the word, moved the rate (52% to 9 of 54). The error wording led to more false `cannot`,
  4 of 11 run-rounds against 2 of 12 (p = 0.37, checked): a lead. Lean: severity is a product call, not an agent one
  (D145, Dec 14).
- **C79 (new, low). Does Opus ask?** tryout3 predicted Opus asks 3 of 5 or fewer and keeps `cannot`; pilot: 8 of 8,
  no false ask. The tryout3 prediction was wrong.
- **C80 (new). Who takes a gate member's other answers?** The checker: the gate, silently (checked: members' answers
  join the `consumed` set). The sheet's rule "an answer no route takes ... the run stops there" reads the other way,
  and Haiku added `{ no -> stopped }` on its own 4 times. The settled "one syntax, the most explicit one, with no
  shortcuts" could argue for written member routes. For the owner (Dec 86); topic `gateowns`.
- **C81 (new). A pattern on an input.** tryout change 4 said put "`route-refine` is fine" on the sheet; the pilot
  sheet dropped it and hid `route-refine` from round 2, and Sonnet answered `cannot` on the same pattern. Whether a
  pattern belongs in the fit check at all is open (topic `refinefit`).
- Open, not yet contradicted: `not_started` leaves the facts stream empty; a mark can be wrong; GitHub's shared rate
  limit; `git push` hides refs from a path-checking door; retry one member or the round; who may write
  `answers/<name>`; D1's runner waits on ticket 3345; no undo word; a `flaky -> c.check` route resends the same key;
  ghost text from a model; how often a live edit rewrites history; a held send under "a migrate fires nothing"; a
  refused migrate logged or not; days-long traces; a secret field in the record; NFC text literals; how often a safe
  `fix` exists; edits or hints for agents; whether the record copies an answer's fields. (r13) Three takeover cells
  where an upgraded new copy meets `IdReused` and the old copy is gone, so nobody is left (cutstep L5, topic
  `autooff`); a multi-timer cut; the Cloudflare runner; string content rules in templates (lone surrogates, control
  characters); screen readers and Windows for the editor (topic `editora11y`); typed-ahead keys lost between
  `Prompt.run` calls. (r14) A gate built from words, not from an example; a race on ci; the `$owner` against
  `$ticket` clash; one empty reply with no known cause.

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
- 77 to 80. Diagnostics with an exclusive end, `typed` and `data` places, code points: 75% (amends 0088). A safe `fix`
  only when the hash is unchanged: 65%. Keep "the first statement is the entry step" with a warning: 55%, **touches
  the settled "nothing goes by position"**. The record is the truth, States its cache: 65%, **touches the settled lean
  "memory is States"**.
- 81 to 84. The hub appends `heard` first, plainly, refusals are defects, no fence: 80%. "No expression in a route" is
  a ruling and a path-only template is outside it: 80% (C75). Templates embed only text and safe integers, never a
  meaning-word field: 75%. Build the fabsh editor in house on Effect's `Terminal`: 75%.
- (r14) 27 is done: the pilot ran (flow-pilot.md). 14 holds at 70% for people and CI, not on agent data (D145).

New this round:

85. **Count the agent half of "learnable from one prompt" as met for the gate, family, race and ask spellings, and keep
    the message-repair half and the person half open?** Yes, 65%. Why: three tiers wrote them right from one example
    each (family and race 23 of 23, ask 23 of 23); but every task was one hop from its example, two runs per cell, and
    only one run ever saw a checker message. Cost: none now; the queued measure-1 run (D144) is about $0.50.
86. **Should a gate take every answer of its members, so a member needs no route of its own, and page 1 say so?** Yes,
    70%. Why: a member's `no` or `changes` already counts toward `unmet`; writing `no -> q` on each member repeats the
    gate and adds a second place to get wrong. The pilot's only real sheet gap was this sentence missing (D140).
    Against: the settled "most explicit, no shortcuts" reading. Price: a reader must know which steps are members.

## Queue log

Rounds 1 to 12: 34 topics done (list in the Files section); dropped `durable`, `plan9`, `routeid`. Round 10 corrected
flow-hostgrant.md and flow-branchfail.md; rounds 11 and 12 checked twelve claims, all held.

Round 13: done `cutstep`, `templates`, `editorlib`; six claims checked, two corrected in flow-templates.md (CWL's
"no computation" covers references too; the Argo quote is in issue 6441). Dropped `takeover` (cutstep L5); raised
`autooff` to 6; added `editora11y` (6) and `colunits` (4).

Round 14 (2026-12-08):

- Done: `pilot`. Four claims checked against the pilot harness on the prototype branch (`9b208112e`,
  `pilot/cli.ts`) and by hand. Held: a count gate takes its members' answers (a P1 line with no member routes grades
  `right`, 0 unrouted); the sheet's own example sends `head` to `c.run { sha: head }` and ci's card carries the 40-hex
  pattern; Fisher p = 1.0, 0.37 and 0.14 (computed). **Corrected in flow-pilot.md:** the `unrouted-limit` hint ends
  "to c" because that is the checker's whole text, not a log cap. **Added:** the raw replies are not on disk, and two
  hand-built answer generators in the scratch folder disagree on which runs failed.
- Added `gateowns` (6): who takes a gate member's other answers (C80, Dec 86). Added `refinefit` (5): does a pattern
  belong in the fit check (C81, D141).
- Dropped `colunits`: a named conversion between three column units is build detail; C65 stays open for the build.
