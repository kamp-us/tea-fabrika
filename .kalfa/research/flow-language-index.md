---
summary: The running index of the flow language research, through round 12: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 12, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, a route block covers
   them, and every case of an output is marked `answer` or `progress` by its author.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg, or name an instance in a family with a ceiling. It never picks an object of
   authority, and never computes a share of money.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with `examples`, `needs`, meters and per-case marks.
4. The whole line is checked before any step starts. Each check says what it proved, assumed and left to the run.
   **Round 12:** a diagnostic gets a range with an end, a `typed` or `data` place, numbered labels, and a `fix` that is
   safe only if it leaves the flow data's hash unchanged.
5. Text is the source of truth (or flow data, when an agent hands it over). **Round 12:** the checker is the one door
   that turns any spelling into one normal form; the run pins `sha256` over its RFC 8785 bytes, names included.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
7. One record per run, and everything else is a fold of the pure step function over it. **Round 12:** the hub writes
   its `heard` entry inside the step, before it confirms, under an id from the delivery id; a rerun repairs a cut.
   The record is the truth, States the hub's cache. Identity is an author-given name, with one leftover: the entry step.
8. A run hard-pins its flow data and soft-pins each declaration; only a logged `migrate` changes a live run's data.
9. A run's authority is minted once at start and only narrows. Learnability is still unmeasured: the tryout pilot
   ($0.20 to $0.56) waits on a key, and round 12 found its grader must be fixed first. Every round since 4 spent $0.00.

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
- [flow-diagplace.md](flow-diagplace.md) (new): four small additions to `@kalfa/diagnostics`: an exclusive end, two
  place kinds (`typed` line and column, `data` JSON Pointer plus document hash), a label and numbered `related`
  places, and `fix` (one, safe) beside `suggest` (a list) after ESLint. Columns count code points. About 620 lines, 70%.
- [flow-normalform.md](flow-normalform.md) (new): hash the checked flow data after five rules (keyed objects, a stable
  send sort, sorted sets, drop a plain `-> stopped`, no derived text), RFC 8785 plus SHA-256; names stay in. Ran on 13
  reference lines and 2,600 shuffles. Found the tryout3 grader is not name-proof and that the first statement is the
  entry by position. 85%.
- [flow-recordtxn.md](flow-recordtxn.md) (new): no one transaction across the journal and the record is reachable; write
  `heard:<delivery id>` inside the step, before confirm, with a body holding no clock; Program's rerun repairs a cut;
  the record wins a disagreement; D106 and D108 fold the record. Ledger probes ran on the memory Ledger. 75%.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. (r12) marks new support.

1. **Answers are a closed, declared set, and every case has a route.** Twelve fields. Files: prior-art, delivery,
   agents, shells, security, hitl, choreography, tryouts, algebra, enduser, branchfail, versioning, outputkinds,
   provenance.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, interactive;
   (r12) normalform ran it: `merge-after-split` refused every two-sends-to-one-step variant.
3. **Every answer and result names what it was computed for; a stale one is dropped and says why.** Reedline, LSP,
   Kubernetes, CloudEvents, Camunda, XState v6. Files: gates, patterns, delivery, agents, hitl, cwl, algebra,
   branchfail, interactive, versioning, budgets, outputkinds, programlife, migratememory, provenance; (r12) diagplace
   (edits are in the coordinates of the text that was checked, LSP; a `data` place carries its document hash).
4. **Identity is a name an author chose, never a position or a generated number.** Flink, Camunda, XState, test262,
   OpenLineage; Temporal shows the trap. Files: migratememory, spec, provenance, ecosystem; (r12) normalform (Nix keeps
   the name in its hash because a name is visible outside; Unison drops names only where nothing can see them). Breaks
   in two places: provenance's positional `route` (C57) and the entry step chosen by the first statement (C68).
5. **One spelling per meaning: the producer normalizes, the reader refuses a second spelling.** (new, r12) Nix's ATerm
   reader, Bazel's remote execution API ("MUST be lexicographically sorted"), Dhall, RFC 8785, Kubernetes list types;
   SARIF's two forms for one range and its defaults are the anti-pattern. Files: normalform L1, L3, L8, P6; diagplace
   L2 (one range form, the schema refuses `endLine` equal to `line`); parsing P9; spec P4. Two independent fields.
6. **What identifies a thing holds only meaning: no clock, no description, no order that means nothing.** (new, r12)
   Bazel keeps timeouts in the action key and the progress message out; the Ledger refuses the same id with a new body
   (`IdReused`), which ran in recordtxn P2d when a body gained `at`. Files: normalform L4, L11; recordtxn L6;
   versioning; programlife (first write wins). This is what makes a rerun a free drift alarm.
7. **Replay is a fold of the pure step function over recorded inputs, compared move by move.** Temporal, WebAssembly,
   Kubernetes. Files: migratememory, provenance, spec, agents, versioning, enduser; (r12) recordtxn L4 (Kafka Streams
   restores a store from its changelog: the log is the truth, the store a cache) and L8 (fold the record, not answers
   streams).
8. **A guarantee comes from the grammar or the host, never from a claim the author writes.** Files: familycutoff,
   caprouting, algebra, security, budgets, hostgrant, outputkinds; (r12) diagplace P6 (safe means the hash test passes,
   not the author's flag; rustc's "be conservative" is a claim, ESLint's two fields are structure).
9. **A runtime signal is a doorbell; decide from the durable record.** Kubernetes, Erlang, Akka. Files: delivery,
   ledgercursor, programlife, outputkinds, provenance; (r12) recordtxn (outbox flipped: idempotent write first).
10. **Nothing computed at run time picks a step, a choice, a type, an object of authority or a money share.** Files:
    shells, agents, security, cwl, algebra, enduser, caprouting, budgets, hostgrant, provenance.
11. **A failure is an answer, never a quiet success, a silent drop or a kill.** Files: delivery, agents, choreography,
    enduser, redteam, branchfail, versioning, budgets, programlife, migratememory, provenance; (r12) recordtxn (a hub
    that cannot record stalls; a changed move stops with `record-drift`).
12. **Errors stand alone, name the cause, carry the fix, do not cascade, and are compared by code, never by message.**
    Files: types, usability, shells, agents, security, tryout, ecosystem, cwl, tryouts, parsing, interactive,
    outputkinds, spec, migratememory; (r12) diagplace L5, L11 (rustc wants a primary label that makes sense alone;
    rustc's UI tests attach an error to a line, never a column, and leave ends out).
13. Shorter, each still held: no limit by default; a missing bound is refused or fails closed (prior-art, patterns,
    agents, algebra, enduser, budgets, versioning, programlife, provenance). A change reaches a running run only through
    an explicit, logged, all-or-nothing act at a boundary (versioning, interactive, agents, migratememory). Every check
    says what it proved, assumed and left to the run (algebra, caprouting, familycutoff, branchfail, patterns, budgets,
    hostgrant, migratememory, spec). "Every value" is the safe default (delivery, outputkinds, ledgercursor, budgets,
    provenance). Every wait ends in a named answer (prior-art, patterns, gates, agents, hitl, choreography, cwl,
    enduser, redteam, budgets, programlife). Authority and spendable things only narrow (security, caprouting, budgets,
    versioning, hostgrant, migratememory). The declaration is the single source, views are derived (shells, agents,
    hitl, ecosystem, cwl, meaningcarrier, parsing, enduser, caprouting, interactive, outputkinds, spec, provenance).
    Names compare by equality and the wirer renames (types, compose, shells, security, ecosystem, cwl, meaningcarrier,
    caprouting, migratememory). Pin the contract by digest; hash only what decides fit (agents, security, types,
    ecosystem, cwl, caprouting, versioning, interactive, spec; (r12) normalform P7 extends it to declarations). The
    input author declares what makes two messages the same (effect-workflow, delivery, agents, hitl, ledgercursor,
    enduser, versioning, programlife, provenance, migratememory). Check the runner's own step function and reuse it
    (patterns, effect-workflow, agents, choreography, ledgercursor, enduser, familycutoff, budgets, versioning,
    programlife, spec). A route fires once per new answer, and none is lost (delivery, patterns, prior-art,
    choreography, ledgercursor, enduser, versioning, outputkinds, programlife). A caller checks a callee's published
    boundary only (types, shells, algebra, caprouting, budgets). Only declared, mapped fields cross a route (agents,
    security, types, tryouts, caprouting, hostgrant). One coordinator holds the run (choreography, security, agents,
    branchfail, versioning, provenance, recordtxn). Measure a guard by what it costs honest work; version the language
    (redteam, usability, enduser, cwl, versioning, outputkinds, spec, normalform's `flow: 1` inside the hash).

## Design changes proposed

Rows D1 to D117 come from rounds 1 to 11 (reasons in git history and the files); rows marked (r12) are new.

| # | Change | Supported by | Sure | Ruling or decision it touches |
| --- | --- | --- | --- | --- |
| D1 to D8 | Answers stream, writer-side edges, marks per case, input key; rounds, count gate, families; `&` only splits; checker tiers; reserved list plus `broke` | delivery, ledgercursor, gates, patterns, algebra | 70 to 85% | Changes 0121, 3507; keeps 1765, 2126. Dec 1 to 9, 51. |
| D9 to D18 | Diagnostics shape; first-contact trial; static names; one expected set; hard pin; caps ending in `limit`; replay and fork as folds | usability, shells, parsing, hitl, agents, versioning | 70 to 85% | Dec 6 to 8, 16, 17, 57. |
| D19 to D37 | `needs`; text never routes; taint trial; grant at start; parse failure `error`; unknown-field lists; agent sheet; `uses` table and lock | security, redteam, caprouting, agents, tryouts, ecosystem, cwl | 55 to 85% | 0029, 0056, 0057, 0070. Dec 10 to 24, 49, 50. |
| D38 to D70 | One coordinator; meaning words; language version; conformance cases; resilient parser; normal-form hash; `examples`; templates; end line; no recursion | choreography, cwl, meaningcarrier, enduser, parsing, algebra | 50 to 85% | Dec 25 to 47, 52. |
| D71 to D91 | Needs coverage; failed member is its answer; family widths; soft pin; evolution table; `migrate` through the hub; three cap answers; money move-only; one `Analysis`; a hole `_` | caprouting, branchfail, familycutoff, versioning, budgets, interactive | 55 to 85% | Dec 49 to 64. |
| D92 to D104 | `down` means the name ended; `Process.fate`; write after confirm; stamp by pid; a mark per case; enforcement tiers; lease per step and round; closing recipe | programlife, outputkinds, hostgrant | 55 to 85% | Dec 65 to 70. C53, C54. |
| D105 to D110 | Narrow `migrate` by name; history check before apply; one record per run with a closed outcome per `heard`; replay drift check; derived spans; Chrome trace JSON | migratememory, provenance, versioning | 50 to 75% | Dec 64, 71, 72. C47, C63. |
| D111 to D117 | Spec as rules, ABNF, schemas, codes, JSON cases; compare code, severity, place start; four claims; one case shape; route identity by tuple; print the record bound; a second build | spec, provenance, migratememory | 60 to 80% | Dec 73, 74, 76. C57, C60. |
| D118 | (r12) A range gets an exclusive end; an empty range is an insertion point; one form, no defaults | diagplace P1, L1, L2; parsing P8; SARIF, LSP, rustc agree | 80% | Settled typed place stays true. Dec 36, 77. |
| D119 | (r12) Two new place kinds: `typed` (line, column, end; holds no text) and `data` (RFC 6901 pointer plus document hash); never store a pointer without its document | diagplace P2, P3; parsing P8 | 75 to 85% | Implements the settled new place. Amends decision 0088 (four kinds). Breaks two `Place.match` callers in `kalfa/config` (checked). |
| D120 | (r12) A column counts Unicode code points, one-based; the parser keeps UTF-16 inside and converts at the edge | diagplace L10, P1; rustc JSON (checked: "Unicode Scalar Values") | 65% | Conflicts with parsing P8 on the unit at the edge (C65). Dec 77. |
| D121 | (r12) `label` plus numbered `related` places; `carry` must copy the new fields | diagplace P4; usability P5; types (d) | 75% | `carry` copies exactly message, place, hint today (checked). |
| D122 | (r12) `fix` (at most one, safe) and `suggest` (a list) as two fields; safe means the normal-form hash is unchanged, held by a corpus law; build `suggest` first | diagplace P5, P6; ESLint (checked), rustc `MachineApplicable` (checked); normalform P1 | 60 to 70% | Only warnings can have a `fix`. Dec 78. |
| D123 | (r12) The conformance claim compares code, severity, place kind and start; never ends, labels or fixes | diagplace P7; D112; rustc UI tests | 80% | Settles flow-spec.md P4's open end. |
| D124 | (r12) The run pin is `sha256:` over RFC 8785 bytes of checked, normalized flow data, with `flow: 1` inside and no declaration digests | normalform P1, P6; parsing P9; versioning P1; Nix, Bazel, Dhall | 85% | Raises Dec 37 from 70%. Corrects agents P1 (digests moved to the lock). |
| D125 | (r12) Five normal-form rules; gates keyed by name; joins keyed by sorted wait set; the derived join `key` removed | normalform P2, P10, L11; algebra L12 | 80% | Gates gain identity by name (lesson 4). |
| D126 | (r12) Names stay in the pin; a second, names-out `shape` hash only for tools (grader, rename diff, `migrate` pair hints) | normalform P3; Nix, Unison | 80% in, 55% shape | Mild conflict with algebra L12. |
| D127 | (r12) Fix tryout3's grader before the pilot: no name length in gate labels, no tie break by written order | normalform experiment | 90% (ran) | Part of Dec 27. |
| D128 | (r12) The entry step is the first statement: keep it and say so, or spell it | normalform P4; bash, SCXML | 55% keep | **Touches the settled "nothing goes by position".** Dec 79. C68. |
| D129 | (r12) The hub appends `heard:<delivery id>` inside its step after its sends and before confirm, with an expected revision from States; the body holds no clock or random | recordtxn P1, L3, L6; outbox; Ledger probes P2, P4 | 75% | Changes provenance P1 (no same transaction; no `at` in the body, C67). Dec 72, 80. |
| D130 | (r12) The record is the truth and States the hub's cache with a `recorded` pointer; a one-read check at the first step after a start; drift stops the hub with `record-drift`; repair is `fork` | recordtxn P2, P3, L4, L7; provenance L1; migratememory P4 | 65% | **Touches the settled lean "memory is States"** (a lean, not a ruling); the next step still reads States. C63. Dec 80. |
| D131 | (r12) D106 and D108 fold the record, not the answers streams; answers streams are the cross-check | recordtxn P4, L8; ledgercursor | 75% | Refines D106, D108. |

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
  templates (Dec 40). C35 private names per call. C36 relax guard or rule. C37 author role taint (Dec 47). C38 switch
  off a stalling flow (Dec 48).
- **C39 to C50.** C39 family widths: familycutoff over patterns. C40 a need's object is a whole value (Dec 49). C41 two
  meanings of `hints`. C42 family over an answer's list versus needs from args. C43 reserved answer in a count gate.
  C44 code prefix: spec leans `fabsh/` plus a `layer` column (Dec 56); (r12) the new files still mix `flow/`
  (normalform, recordtxn, diagplace) and `fabsh/` (diagplace, normalform's `fabsh/not-normal`). C45 a fast gate's end
  can flip by arrival order. C46 money literal. C47 editing a live run (Dec 64). C48 one `limit` or three cap answers
  (Dec 58). C49 written or derived run cap (Dec 60). C50 meters in the evolution table.
- **C51 to C56.** C51 share across lives; takeover open (topic `takeover`; (r12) recordtxn trace X5 says an old copy's
  append is a resend or a `RevisionConflict`, untested). C52 `owed` after `down` (corrected). C53 stamp by start id or
  pid (Dec 68). C54 check at use per tier (Dec 70). C55 Effect programs bypass `needs`. C56 a flapping step only ends by
  `timeout`.
- **C57. A route's identity by position.** provenance P2 stores `route` as `/routes/2`. Lean migratememory: the tuple
  is the identity, the path a pointer valid under one hash, 70% (D115, Dec 74). (r12) normalform makes routes an object
  keyed by case under each step, and `merge-after-split` refuses two sends to one step, so within one flow the tuple
  is unique by rule. A pointer like `/steps/c/on/red` is then name-based; diagplace's example `/routes/1/to/0` is not.
- **C58.** What `migrated` holds: also the pairs and drops (migratememory over provenance, 80%).
- **C59.** A restarted step's second answer is `Resent`, not a new revision (programlife over provenance, 85%).
- **C60, C61 (low).** Many case files by area, 65%. Prefer stable OpenTelemetry names over GenAI ones.
- **C62. Where a failure's place goes.** (r12) Mostly settled by diagplace: a checker given text reports `typed`, one
  given data reports `data`, and a `record` kind comes with the drift check (agrees with provenance P4 and recordtxn
  P3, three files). Still open: diagplace P8 (one place, as the author wrote it) against migratememory P3 and parsing
  lesson 12 (the checker reports a path; the front end adds the span). Lean diagplace, 60%.
- **C63. Is the run's memory its States or a fold of its record.** (r12) recordtxn settles the mechanism: no shared
  transaction exists (checked: the journal adapter throws on "more than one record at once"), but record-first plus
  Program's rerun keeps them within one step, and the resend check answers before the head check (checked in the
  Ledger core). Lean: the record is the truth, States the cache the next step reads, 65%. Still touches the settled
  lean; for the owner (Dec 80). The 75% rests on crash tests not yet run (topic `cutstep`).
- **C64. A step with no `as`.** Default name from its program forces an unplanned rename (Dec 75).
- **C65 (new). The unit of a column.** diagplace P1 says code points at the diagnostic edge; parsing P8 keeps UTF-16
  offsets. diagplace keeps UTF-16 inside and converts, about 10 lines. Low stakes once the doc names the unit; Dec 77.
- **C66 (new). What a `data` pointer points into.** diagplace P3: a pointer plus the hash of the document. normalform
  P6: the hub stores only normal bytes, sends and set lists are re-sorted, and a source map must key on pre-normal
  paths. An agent's handed-over data and its normal form differ in array order, so a pointer to `sends/0` can name
  different sends in each, while the normal hash is the same for both. Rule needed: a pointer names the bytes the
  checker was given and `document` is that input's own hash, or every collection becomes keyed by name (topic
  `namedkeys`).
- **C67 (new). A clock in the record body.** flow-provenance.md says every entry has `at` and an id from (step,
  revision). flow-recordtxn.md L6 ran it: a rerun that recomputes `at` gets `IdReused`, so the body must hold no clock;
  the Ledger stamps its own time. Its id comes from the delivery id. Lean recordtxn, 85% (it ran). Fix provenance P1.
- **C68 (new). The entry step goes by position.** normalform: reversing statements changed `start` in 13 of 13 lines
  with no error. The settled "nothing goes by position" has this one leftover. For the owner (Dec 79).
- **C69 (new, low).** diagplace trace row 7 argues ends leave the claim because a whitespace edit moves them; a space
  moves starts too. The real reason is its lesson 11: two correct recovering parsers differ on ends. D123 holds.
- **C70 (new, low).** programlife P5 writes a child's answer only after confirm; recordtxn writes the hub's entry
  before confirm. Both hold (an agent step can answer differently on rerun; the hub's move is pure). Write both rules
  side by side (recordtxn P6), or someone will "fix" one.
- Open, not yet contradicted: `not_started` leaves the facts stream empty; a mark can be wrong and no rule catches it;
  GitHub's shared rate limit; `git push` hides refs from a path-checking door; retry one member or the round; who may
  write `answers/<name>`; D1's runner waits on ticket 3345; no undo word; a `flaky -> c.check` route resends the same
  key; ghost text from a model; how often a live edit rewrites history; whether a held send counts as owed under "a
  migrate fires nothing"; whether a refused migrate is logged; days-long traces; a secret field's content in the
  record. (r12) Whether `init` may use a tool (recordtxn L11); whether text literals should be NFC (normalform P10);
  how often a safe `fix` exists; whether agents do better with edits than with a hint; whether the record copies an
  answer's fields or points at them.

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
  `example-misfit`: 80%. Templates embed plain values: 70%. End line counts reserved answers: 70%. Cycle caps by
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
- 71 to 76. History check before `migrate`, on open memory only: 55%. One append-only record per run: **70%, up from
  65%** (r12: recordtxn found a mechanism, D129). Spec as rules, ABNF, schemas, codes and cases: 80%. Route identity
  by tuple: 70% (r12: unique within a flow by rule, C57). A step with no `as` named by its program, a second one an
  error: 55%. An agent-built second implementation before version 1: 65%.

New this round:

77. **Add to `@kalfa/diagnostics` an exclusive end, a `typed` and a `data` place, and count columns in code points?**
    Yes, 75%. Why: SARIF, LSP and rustc agree on exclusive ends (rustc rechecked here); three friends in three
    languages cannot negotiate a unit as LSP does; rustc counts Unicode scalar values. Cost: about 320 lines, 9 agent
    hours, plus the two `kalfa/config` callers and an amended 0088. Ship labels next (100 lines) and fixes last.
78. **Make "safe to apply" a separate `fix` field, allowed only when applying it leaves the normal-form hash
    unchanged, and build `suggest` first?** Yes, 65%. Why: ESLint splits `fix` and `suggest` by structure (checked:
    fixes that are not "appropriate to be automatically applied" go to `suggest`), and a hash test is a guarantee from
    the host, not the author (lesson 8). Price: no error ever has a `fix`; agents get `suggest` almost always.
79. **Keep "the first statement is the entry step" as the one place where position means something, said on page 1,
    with a warning when a later step has no route into it?** Yes, 55%. Why: a spelled entry adds a word the 15-minute
    bar has little room for, and bash and SCXML use first position. **This touches the settled ruling "nothing goes by
    position"**; the other path is a spelled entry. Topic `entrystep` can raise or drop this lean.
80. **Let the run's record be the truth and States the hub's cache: the hub appends `heard:<delivery id>` before its
    step confirms, and stops with `record-drift` when the two disagree by more than one step?** Yes, 65%. Why: no
    transaction spans the journal and the record (checked in code), the Ledger's resend rule makes the rerun repair a
    cut (ran on the memory Ledger), and a changed body is refused, which is a free drift alarm. **Touches the settled
    lean "memory is States, so a restart cannot fire a route twice"**: that benefit stays, since the next step still
    reads States. Cost about 360 lines, 8 to 12 agent hours. Run topic `cutstep` first.

## Queue log

Rounds 1 to 10: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`, `cwl`, `ledgercursor`, `tryout2`, `meaningcarrier`, `parsing`, `tryout3`, `enduser`,
`algebra`, `redteam`, `caprouting`, `branchfail`, `familycutoff`, `interactive`, `budgets`, `versioning`,
`programlife`, `outputkinds`, `hostgrant`; dropped `durable`, `plan9`. Round 10 corrected permission counts in
flow-hostgrant.md and trace 1 in flow-branchfail.md. Round 11: done `migratememory`, `spec`, `provenance`; six claims
checked, all held; added `recordtxn`, `routeid`; raised `normalform`, `diagplace`.

Round 12 (2026-12-08):

- Done: `diagplace`, `normalform`, `recordtxn`. Six claims checked against primary sources, all held, no file
  corrected. diagplace: `carry` copies exactly message, place and hint, and `Place.match` is used in
  `kalfa/config/src/internal/check.ts` and `error.ts` (read in the repo); ESLint says to avoid fixes that "change the
  runtime behavior" and sends them to `suggest` (raw `custom-rules.md`); rustc's `column_end` is "1-based,
  exclusive" over Unicode Scalar Values and `MachineApplicable` "maintains the exact meaning" (raw sources).
  normalform: Nix's fingerprint "includes ... the name" (raw `store-path.md`); Kubernetes treats custom resource lists
  as atomic and `set` and `map` equality "ignores element order" (raw pages); RFC 8785 "array element order MUST NOT be
  changed" and sorts by UTF-16 code units (raw RFC). recordtxn: the journal adapter throws "more than one record at
  once" (`kalfa/program/src/internal/ledger.ts`), and "a resend, a reused id and a moved head answer before any
  admission" (`kalfa/ledger/src/internal/provider.ts`).
- Dropped `routeid`: normalform answers its uniqueness half (routes keyed by case, two sends to one step refused);
  its identity half moves into `namedkeys`, which also settles C66.
- Added `namedkeys` (6): can every collection in flow data be keyed by an author name, so a pointer is an identity
  (C57, C66, D115, D119). Added `cutstep` (7): the crash-window tests for D129 and D130 on a real Program in a scratch
  copy (Dec 72, Dec 80, C63). Added `entrystep` (5): how other languages pick the entry, for Dec 79 and C68.
- Kept `takeover` at 6: recordtxn trace X5 depends on it but did not run it.
