---
summary: The running index of the flow language research, through round 15: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

The systematic review at [flow-language-review.md](flow-language-review.md) is now the entry point; this file is the per-file list.

# Flow language research: the running index

The flow language is `@kalfa/flow`; its shell program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 15, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, a route block covers
   them, and every case of an output is marked `answer` or `progress` by its author.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg (a path-only template counts), or name an instance in a family with a ceiling. It
   never picks an object of authority, and never computes a share of money.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with `examples`, `needs`, meters and per-case marks.
4. The whole line is checked before any step starts. A diagnostic has a range with an end, a `typed` or `data` place,
   numbered labels, and a `fix` only when the flow data's hash is unchanged.
5. Text is the source of truth (or flow data, when an agent hands it over). The checker is the one door to one normal
   form; the run pins `sha256` over its RFC 8785 bytes. **(r15)** Structure in flow data is objects keyed by author
   words and only values are arrays, so a pointer is an identity and the sort rules go away.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
   **(r15)** A deadline is one instant minted once through Program's durable timer; a step gets time left, never the
   instant. A saved flow that keeps ending badly switches off loudly, on a closed list of bad ends.
7. One record per run; everything else is a fold of the pure step function over it. The hub appends `heard` first,
   plainly, then sends; any refusal is a defect. Order comes from the record, never a clock.
8. A run hard-pins its flow data and soft-pins each declaration; only a logged `migrate` changes a live run's data.
9. A run's authority is minted once at start and only narrows. **(r15)** A step in another language gets `claim` or,
   after the host passes a canary probe at start, `host-sends` (ran on macOS only).
10. The pilot: from one 45-line sheet, three model tiers wrote right gate, family and race lines; two sentences were
    missing; repair from a message alone is untested.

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
plus SHA-256, names stay in; [recordtxn](flow-recordtxn.md) no shared transaction (superseded in part by cutstep);
[cutstep](flow-cutstep.md) record first, plain append, every refusal a defect; [templates](flow-templates.md) a
path-only template is a value; [editorlib](flow-editorlib.md) a pure core on Effect `Terminal`;
[pilot](flow-pilot.md) the sheet did the work, two sentences missing.

New this round:

- [flow-timers.md](flow-timers.md): one UTC instant minted once by Program's timer, firing recorded with `due`, time
  left across a boundary; gap: after an outage a timeout beats an earlier answer (P4). 60 to 85%.
- [flow-closing.md](flow-closing.md): standard tools close a Python or Go child (ran macOS, not Linux); ship `claim`
  and `host-sends`, `lease` later, Wasm a spike. 60 to 85%.
- [flow-namedkeys.md](flow-namedkeys.md): every structural collection keyed by an author word, so a pointer is an
  identity; needs a duplicate-key refusal, name rules, named joins (ran). 60 to 85%.
- [flow-autooff.md](flow-autooff.md): switch a saved flow off on a closed list of bad ends, a streak from the record,
  loud, with notices and held starts. 40 to 85%.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. Older support is in git
history; (r15) marks new support.

1. **Answers are a closed, declared set, and every case has a route.** Twelve fields. Files: prior-art, delivery,
   agents, shells, security, hitl, choreography, tryouts, algebra, enduser, branchfail, versioning, outputkinds.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, normalform;
   (r15) namedkeys: every join is a named gate (V6: a join keyed by its wait set loses its identity).
3. **A failure is an answer, never a quiet success, a silent drop or a kill.** Files: delivery, agents, choreography,
   enduser, redteam, branchfail, versioning, budgets, programlife, recordtxn, cutstep, templates. (r15) Four fields reach
   "never a silent drop" on their own: a reader refuses a duplicate or bad key (namedkeys: RFC 8259, Effect `Record`); a
   bad frame ends the child (closing: Deno, sandbox-runtime); off holds starts (autooff: Zapier, Temporal); an answer
   that beat a deadline is heard (timers P4).
4. **Every answer and result names what it was computed for; a stale one is dropped and says why.** Files: gates,
   delivery, agents, hitl, algebra, interactive, versioning, budgets, programlife, provenance, diagplace, editorlib;
   (r15) timers: a firing carries the `due` it was set for, never the time it fired (Program, Temporal).
5. **Identity is a name an author chose, never a position or a generated number.** Flink, Camunda, XState, test262,
   Nix; Temporal shows the trap. Files: migratememory, spec, provenance, ecosystem, normalform; (r15) namedkeys adds RFC
   6901 and 6902, Helm, Terraform `for_each`, Kubernetes list maps, CWL `mapSubject`, and measured it: 5 of 80
   positional pointers named another thing after an edit, 0 of 80 keyed. Closes C57. Still breaks at C68 (entry step).
6. **Order comes from the record; a clock only says when.** Lamport; Program's takeover "counted by opens and never by
   clock"; systemd and OTP counters that die with the process. Files: (r15) timers (lesson 11), autooff (lesson 3:
   the streak is a fold over durable ends), recordtxn, cutstep, provenance (C67). Was part of lesson 7.
7. **Untrusted text is a value, never parsed a second time.** templates, security, agents, redteam, normalform.
8. **One spelling per meaning; the reader refuses a second.** normalform, diagplace, parsing, spec, templates; (r15)
   namedkeys (an object set has no order), timers (one stored type for `--within` and `--until`).
9. **What identifies a thing holds only meaning: no clock, no description, no meaningless order.** normalform,
   recordtxn, versioning, programlife, cutstep, templates, (r15) namedkeys.
10. **Replay is a fold of the pure step function over recorded inputs.** Temporal, WebAssembly, Kafka Streams. Files:
    migratememory, provenance, spec, agents, versioning, recordtxn, cutstep; (r15) timers: a fold with a `Clock` that
    dies on a read (Temporal workflow time, Restate, Azure's ban on `DateTime.UtcNow`).
11. **A guarantee comes from the grammar or the host, never from a claim the author writes.** Files: familycutoff,
    caprouting, algebra, security, budgets, hostgrant, outputkinds, diagplace, templates, cutstep; (r15) closing: a tier
    is printed only when this host just passed the canary probe (Chromium: Apple changes what frameworks open).
12. **A runtime signal is a doorbell; decide from the record.** delivery, ledgercursor, programlife, outputkinds,
    provenance, recordtxn, cutstep; (r15) timers (an alarm is a wake, not proof time passed).
13. **Nothing computed at run time picks a step, type, authority or money share.** shells, agents, security, cwl,
    algebra, enduser, caprouting, budgets, hostgrant, templates.
14. **Errors stand alone, name the cause, carry the fix, and are compared by code.** types, usability, shells, agents,
    security, tryouts, ecosystem, cwl, parsing, interactive, spec, diagplace, templates, pilot; (r15) closing, autooff.
15. **Models copy the nearest example; a rule the examples do not show becomes a doubt, then a false `cannot`.** Files:
    tryout, tryout2, pilot, composition test. Use: every page-1 rule gets an example, and no example breaks a rule.
16. **Start from empty and add by name; authority and spendable things only narrow.** Files: security, caprouting,
    hostgrant, budgets; (r15) closing (Seatbelt `(deny default)`, bubblewrap's empty root, `--clearenv`), autooff (the
    author may tighten the limit; widening needs a grant).
17. **A pure core with a thin shell, tested without the world.** editorlib, cutstep, patterns, effect-workflow,
    ledgercursor; (r15) closing (the recipe is a pure function with golden argv).
18. Shorter, each still held: no limit by default; a missing bound is refused (C86 tests it). A change reaches a running
    run only through an explicit, logged act at a boundary. Every check says what it proved, assumed and left to the
    run. Every wait ends in a named answer. The declaration is the single source, views are derived. Names compare by
    equality and the wirer renames. Pin the contract by digest. The input author declares what makes two messages the
    same. A route fires once per new answer. Only declared, mapped fields cross a route. One coordinator holds the run.
    Sends are keyed and the receiver refuses a changed body.

## Design changes proposed

Rows before D146 come from rounds 1 to 14 (reasons in git history and the files); rows marked (r15) are new.

| # | Change | Supported by | Sure | Ruling or decision it touches |
| --- | --- | --- | --- | --- |
| D1 to D8 | Answers stream, writer-side edges, marks per case, input key; rounds, count gate, families; `&` only splits; checker tiers; reserved list plus `broke` | delivery, ledgercursor, gates, patterns, algebra | 70 to 85% | Changes 0121, 3507; keeps 1765, 2126. Dec 1 to 9, 51. |
| D9 to D18 | Diagnostics shape; first-contact trial; static names; one expected set; hard pin; caps ending in `limit`; replay and fork as folds | usability, shells, parsing, hitl, agents, versioning | 70 to 85% | Dec 6 to 8, 16, 17, 57. |
| D19 to D37 | `needs`; text never routes; taint trial; grant at start; parse failure `error`; unknown-field lists; agent sheet; `uses` table and lock | security, redteam, caprouting, agents, tryouts, ecosystem, cwl | 55 to 85% | 0029, 0056, 0057, 0070. Dec 10 to 24, 49, 50. |
| D38 to D70 | One coordinator; meaning words; language version; conformance cases; resilient parser; normal-form hash; `examples`; templates; end line; no recursion | choreography, cwl, meaningcarrier, enduser, parsing, algebra | 50 to 85% | Dec 25 to 47, 52. |
| D71 to D91 | Needs coverage; failed member is its answer; family widths; soft pin; evolution table; `migrate` through the hub; three cap answers; money move-only; one `Analysis`; a hole `_` | caprouting, branchfail, familycutoff, versioning, budgets, interactive | 55 to 85% | Dec 49 to 64. |
| D92 to D104 | `down` means the name ended; `Process.fate`; write after confirm; stamp by pid; a mark per case; enforcement tiers; lease per step and round; closing recipe | programlife, outputkinds, hostgrant | 55 to 85% | Dec 65 to 70. C53, C54. (r15) Lease: see D151, Dec 87. |
| D105 to D117 | Narrow `migrate`; history check; one record per run; replay drift check; derived spans; spec as rules, ABNF, schemas, codes, cases; route identity by tuple; a second build | migratememory, provenance, versioning, spec | 50 to 80% | Dec 64, 71 to 76. C47, C57, C60, C63. (r15) D115 refined by D153. |
| D118 to D123 | Exclusive end; `typed` and `data` places; code points; labels and numbered `related`; `fix` only if the hash is unchanged; claim compares code, severity, place kind and start | diagplace, parsing, SARIF, LSP, rustc, ESLint | 60 to 85% | Amends 0088. Dec 77, 78. C65. |
| D124 to D128 | Pin is `sha256` over RFC 8785 bytes with `flow: 1`; five normal-form rules; names stay in; fix tryout3's grader; entry step by first statement | normalform | 55 to 90% | Dec 27, 37, 79. D128 touches "nothing goes by position" (C68). (r15) Rules shrink to two: D155. |
| D129 to D134 | Hub appends `heard` first, plainly, then sends; no fence; body holds the decided move; record is the truth, States its cache; every refusal a defect; `started` a plain init append; cut tests become laws | cutstep, recordtxn | 65 to 85% | C63, C71, C72, C77. Dec 72, 80, 81. (r15) `started` with a deadline: C83. |
| D135 to D139 | Template is a value fill, text and safe integers only; fabsh editor a pure core on `Terminal` | templates, editorlib | 55 to 85% | C74 to C76. Dec 40, 82 to 84. |
| D140 to D145 | Page 1 says a gate takes its members' answers; a pattern on an input is not a misfit; one-question ask line; harness saves raw replies; measure 1 next; keep unrouted-answer error for people and CI | pilot, tryout2, tryout3 | 55 to 90% | Dec 14, 86. C78, C80, C81. |
| D146 | (r15) A wait's end is one UTC instant minted once through `Process.startTimer`; the firing is a `heard` entry carrying `due`; replay folds with a `Clock` that dies on a read; laws for each | timers (Program, Temporal, Restate, Azure, Effect cluster engine; checked: timers fire before messages, Effect splits sleeps at 2^31 - 1) | 80 to 85% | Agrees with budgets P4, P7, agents D18. C83. |
| D147 | (r15) A step start gets time left (`due - now`, floored at 0); none left means `timeout` without a start; a restart never extends `due` | timers, budgets P4, P10 (gRPC) | 85% | None. |
| D148 | (r15) Two spellings, one stored type: `--within <length>` and `--until <instant with Z or offset>`; `format: duration` and `date-time` in declarations; no `now`, no calendar words | timers, Step Functions, JSON Schema | 75% | C82 (hitl P4 says "a time zone"). |
| D149 | (r15) Drain before timeout: before recording a timeout, hear the step's answers stamped before `due` | timers only (its own idea; Temporal's drain before close is the nearest precedent) | 65% | C87: brings a Ledger stamp into "late". Topic `racetimeout`. |
| D150 | (r15) Program caps each in-process sleep at `recheck`; clock jumps are shown (`clock-jumped`), not repaired | timers, Effect, Azure, Erlang | 55 to 60% | A `@kalfa/program` ticket, not a flow rule. |
| D151 | (r15) v1 tiers for non-Effect steps are `claim` and `host-sends`; `lease` is a reserved word | closing (ran macOS; checked: `sandbox-exec` keeps env, runner-images PR 11489 closed unmerged, Landlock UDP only from ABI 10) | 75% | **Changes Dec 69, 70** and hostgrant P1, P9 (C88). Dec 87. |
| D152 | (r15) Closing recipe is one pure function (argv and profile text, golden tests); the channel is stdin and stdout as one socket pair; strict frames; a canary preflight at every host start, cached per host and recipe | closing, hostgrant P5, P6, caprouting P5 | 80% | Changes hostgrant P5 ("CI only") and caprouting P5's last row. |
| D153 | (r15) Structure is objects, values are arrays: sends keyed `step.input`, gate members an object, every join a named gate, rounds on the opening route; route = `/steps/c/on/red`, send = its `/to/b.fix` | namedkeys (ran: 0 of 80 keyed pointers moved), normalform P2(a), gates lean | 65 to 85% | Closes C57, narrows C66. Conflicts with gates' `to` and `rounds` sketch and spec's `joins` (C89). Settled "nothing goes by position" supports it. |
| D154 | (r15) Reader rules: a byte-level duplicate-key refusal; names start with a letter; `done` and `stopped` reserved; one namespace for steps and gates; a bad key is an error, never dropped | namedkeys (ran: 5 hosts keep the last key silently; `__proto__` vanished; Effect `Record` drops a bad key, checked), closing lesson 9 | 85% | Extends normalform P6. Fixes three silent drops the prototype has today. |
| D155 | (r15) Normal-form hash rules shrink to RFC 8785 plus the plain `-> stopped` drop; a `data` place needs `document` only when the pointer crosses an array | namedkeys | 70 to 80% | Relaxes diagplace P3 and normalform P2(b), P2(c). |
| D156 | (r15) A saved flow switches off on a closed list of bad ends (`stalled`; `stopped` on an unrouted `limit`, `over`, `timeout` not a person's, `down`, `error`, `drift`), as a streak folded from the record; the limit lives on the schedule | autooff (Zapier, Make, Power Automate, systemd, OTP; checked: Airflow sets the person's `is_paused` flag, default 0) | 55 to 65% | Dec 48, 89. C85, C86. |
| D157 | (r15) Off is its own state with reason, time and runs; sorted first in `ls`; a notice at N-1 and at off, keyed; a person's run neither counts nor resets; held starts are cursor positions | autooff, hitl P4, P5, delivery | 75 to 85% | Needs `Program.schedule` (designed, not built). |
| D158 | (r15) An off flow started as a step answers `down` with reason `off`, and that end does not count against the parent; a permanent kind goes off at the first end | autooff, programlife, branchfail, cutstep L11 | 70 to 80% | Adds a clause to programlife's `down`. |

## Contradictions and open questions

- **C1 to C10, C13, C23.** Low or settled; `max` placement and the reserved list size (seven plus `broke`, `over`;
  (r15) none added) go to the ABNF and the trial.
- **C11 to C38, one line each.** C11 a planner's flow is a start. C12 taint versus learnability. C14, C15 punning and
  args. C16 unrouted answer warning or error (Dec 14). C17 to C19 quieting, a person's cases, case lists by arg (Dec
  21). C20 `format` settled. C21, C22, C24, C27 overlapping rounds; "catalog"; key lasts one start; warnings only with
  no errors. C25 gate and race payloads. C26 `$` on a family key (Dec 29). C28 two meanings of `needs` (Dec 34). C29
  "first of" (Dec 33, 52). C30, C31 syntax errors hide nothing; missing-token word. C32 validator view strict. C33
  script recursion (Dec 43). C34 templates (C74, C75). C35 private names per call. C36 relax guard or rule. C37 author
  role taint (Dec 47). C38 switch off a stalling flow: (r15) answered by autooff, lean yes 65% (Dec 48).
- **C39 to C50.** C39 family widths: familycutoff over patterns. C40 a need's object is a whole value (Dec 49). C41 two
  meanings of `hints`. C42 family over an answer's list versus needs from args. C43 reserved answer in a count gate.
  C44 code prefix: spec leans `fabsh/` plus a `layer` column (Dec 56); files still mix `flow/` and `fabsh/` ((r15)
  autooff `flow/off`, timers and namedkeys `fabsh/`). C45 a fast gate's end can flip by arrival order. C46 money
  literal. C47 editing a live run (Dec 64). C48 one `limit` or three cap answers (Dec 58). C49 written or derived run
  cap (Dec 60). C50 meters in the evolution table.
- **C51 to C56.** C51 share across lives: takeover answered by cutstep L5. C52 `owed` after `down` (corrected). C53
  stamp by start id or pid (Dec 68). C54 check at use per tier (Dec 70; (r15) moot for `lease` if Dec 87 is yes). C55
  Effect programs bypass `needs`. C56 a flapping step only ends by `timeout`; (r15) autooff finds the same blind spot
  one level up (every run `done (handled: restart 1)`), guarded only by the handled count in `ls`.
- **C57. A route's identity by position.** (r15) Closed in lean by namedkeys: with sends and members as objects, the
  pointer `/steps/c/on/red` is the route and `/steps/c/on/red/to/b.fix` the tuple of D115; provenance P2's `/routes/2`
  and diagplace's `/routes/1/to/0` become keyed pointers. 75%.
- **C58 to C61 (low).** `migrated` holds pairs and drops; a rerun's second answer is `Resent`; case files by area;
  stable OpenTelemetry names.
- **C62. Where a failure's place goes.** One place as written (diagplace P8) against a path plus a front-end span
  (migratememory P3, parsing L12). Lean diagplace, 60%. (r15) autooff P4 is the first user of a `record` place.
- **C63. Is the run's memory its States or a fold of its record.** cutstep ran it: they can disagree only by a drift or
  a typed drop, both stops. Which wins is a design call, 65%, and touches the settled lean (Dec 80).
- **C64.** A step with no `as` named by its program forces an unplanned rename (Dec 75).
- **C65. The unit of a column.** Code points at the edge, UTF-16 inside, display columns in the editor. Build detail.
- **C66. What a `data` pointer points into.** (r15) Narrowed by namedkeys P6: `document` is needed only for a pointer
  that crosses an array (a value) and is otherwise a stale check. Relaxes diagplace P3's "never without `document`".
  70%.
- **C67. A clock in the record body.** provenance gives every entry `at`; recordtxn and cutstep: no clock, the Ledger
  stamps time. Lean recordtxn, 85%. (r15) timers agrees: `due` in a body is a value minted by a recorded use, not a
  clock read, so it does not break the rule.
- **C68. The entry step goes by position.** Reversing statements changed `start` in 13 of 13 lines. (r15) namedkeys
  does not touch it; still the one leftover from "nothing goes by position" (Dec 79, topic `entrystep`).
- **C69 to C73.** Ends leave the conformance claim. Record order: cutstep over recordtxn, 80%; `sent.result`: cutstep
  over provenance P2, 75%; a rerun with new code after `step_ok` stops the hub (accept).
- **C74. Template type list.** templates over enduser P4, 75%. **C75. "No expression in a route" is called settled, but
  is not in the settled notes.** For the owner (Dec 82).
- **C76, C77 (low).** Editor cost 8 hours (ran). The glossary must split `started` the input from the entry.
- **C78. Does an error cut unrouted answers?** pilot: 0 of 5 under error, 1 of 6 under warn (p = 1.0). The examples,
  not the word, moved the rate. Severity is a product call (D145, Dec 14). **C79 (low).** Opus asked 8 of 8; tryout3's
  prediction was wrong.
- **C80. Who takes a gate member's other answers?** The checker: the gate, silently. The sheet reads the other way.
  For the owner (Dec 86); topic `gateowns`. (r15) namedkeys makes members an object under the gate, which fits "the
  gate takes them".
- **C81. A pattern on an input.** Whether a pattern belongs in the fit check (topic `refinefit`).
- **C82 (r15). Time zone or offset.** hitl P4: "`instant`, with a time zone"; timers P1: `Z` or an offset only, so no
  file needs DST rules. Lean timers, 75%: the shell turns a local time into an offset.
- **C83 (r15). A run deadline minted in init.** cutstep D134: `started` is a plain init append, no tool; `timers.ts`:
  an init timer "is minted at the call and kept only with the init's writes" (checked). A cut can give one `started`
  two `due` values. Lean: arm it in the first step after `started`, 60%; one cut test settles it.
- **C84 (r15). A cap's `uses` on a retarget.** migratememory P1 keys them on the send tuple (checked), so a retarget
  resets the count; namedkeys P4 keys them on the route, so it carries. Lean route, 60% (Dec 88).
- **C85 (r15). What `stalled` means.** patterns proposal 4: only when no step, timer or person is pending; enduser P5
  prints `stalled: waiting on @scout, 2 days` (both checked). Lean patterns, 80%; fix enduser. It matters now, since
  `stalled` counts toward switching a flow off.
- **C86 (r15). A default limit across runs.** autooff P2: a platform default of 3; lesson 18: "no limit by default; a
  missing bound is refused". Third way: `fabsh save` refuses a missing `--off-after`, hint `--off-after 3`. Lean the
  third way, 60% (Dec 48).
- **C87 (r15). What "late" means.** gates: late means it names a closed round, no clock; budgets P6: tier 2 adds no
  clock. timers P4: an answer stamped before `due` beats a timeout heard after an outage, so two clocks meet. Lean
  timers, 65%; topic `racetimeout`.
- **C88 (r15). Tiers in v1.** hostgrant P1, P9: three; closing P1: two, since an honest `lease` needs a domain-level
  door (a proxy and a Go trust hole, reproduced). Lean closing, 75% (Dec 87).
- **C89 (r15). `to` and joins.** namedkeys: `to` keyed `step.input`, no `joins`; gates sketch: an array and top-level
  `rounds`; spec ABNF: `joins`. Lean namedkeys, 80%.
- Open, not contradicted: empty facts on `not_started`; a wrong mark; GitHub's rate limit; `git push` refs; retry a
  member or the round; who writes `answers/<name>`; ticket 3345; undo; `flaky` resends; model ghost text; held sends
  in a migrate; secrets in the record; NFC literals; agent hints; three takeover cells with nobody left (autooff did not
  cover them); multi-timer cut; template string rules; typed-ahead keys; a race on ci; `$owner` against `$ticket`.
  (r15) Linux closing not run; `system.sb`'s Mach services unaudited; agents and keyed `to` (pilot arm); a streak
  misses an alternating flow; saved-flow owner (`savedowner`); clock skew between hosts.

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons are in the rows above, the files and git history.

Decisions 1 to 86, one clause each (question, then lean):

- 1 to 10. Parent hears every answer by cursor: 85%. Keep 1765, 2126 with writer-side edges: 70%. Every case marked:
  75%. Input key hashed with the start: 80%. Refuse two routes into one input from one split: 85%. Flow logic pure,
  memory in States: 80% (Dec 80). No frozen spelling before the trial: 80%. Pin runs to the data hash: 75%. One
  reserved list: 80%. No field holds a line, data, program, case or process: 85%.
- 11 to 26. A script's `needs` inferred: 70%. Hold taint until the red-team trial: 75%. A shell line is one run: 55%.
  Unrouted card answer a tier 2 error: 70% for people and CI (D145). Keep the settled `args` line: 75%. No
  `{ reason }`: 80%. A person's reply input refuses every route: 80%. Escalation inside the person step: 60%. A
  `timeout` never a yes: 75%. A dead round closes its asks: 75%. Literal case list as an arg: no for now, 60%. A break
  is a new full name: 75%. Saved flows hold full names and digests: 85%. Dictionary the checker never reads, words on
  `format`: 80%, 75%. One coordinator, three run ends: 85%. "Catalog": 90%.
- 27. Run the pilot: done (flow-pilot.md).
- 28 to 47. `met` with keyed `answers`: 75%. Family key with `$`: 50%. Language version: 80%. `unstated-meaning` warns:
  70%. One `visible` function: 75%. "First of" is first heard: 75%. Rename runtime requirements: 60%. Resilient parser:
  80%. Spans with an end and a flow-data path: 75%. Hash over a normal form: 85%. Publish only `format`: 75%.
  `examples` with `example-misfit`: 80%. Templates embed plain values: 70% (split into 82, 83). End line counts
  reserved answers: 70%. Cycle caps by deleting capped routes: 80%. No script recursion: 70%. Private names per call:
  65%. Builders are combinators: 75%. Red-team $0 layers first: 85%. Origin by author role: 65%.
- 48. **A stalling flow switches itself off: 65%, up from 50%** (r15, autooff), only with the notice and held starts.
  Sub-leans: streak not ratio 60%; a person's run neither counts nor resets 75%; probation 1 55%; limit required at
  save (C86) 60%.
- 49 to 63. A need is one permission word on one whole object: 80%. Grant minted at start: 80%. Count gate end
  `broke`: 70%. A reserved answer never wins a race: 75%. Host profile: 65%. No auto withdraw in v1: 60%. Family widths
  from gates: 80%. Confirm `fabsh/`: 70%. Two pins: 75%. Three cap answers: 60%. Money move-only: 70%. Checker derives
  the sends bound: 65%, touches the owner's open "one cap per run". Text is the truth, read-only graph first: 85%. A
  spelled hole `_`: trial arm only, 60%, **touches the settled "no shortcuts" ruling**. A held step waits only
  `--hold`: 55%.
- 64 to 70. Ship a narrow `migrate` in v1: 55%. `down` means the name ended: 85%. Public fate read in
  `@kalfa/program`: 80%. Every case marked: 75%. Stamp by pid: 60%. Enforcement tiers per need: 75% ((r15) two tiers
  in v1, Dec 87). Lease per step and round: 70% ((r15) later, Dec 87).
- 71 to 76. History check before `migrate`, on open memory only: 55%. One append-only record per run: 80%. Spec as
  rules, ABNF, schemas, codes and cases: 80%. Route identity by tuple: 70% ((r15) refined: the route is source and
  case, the send is the tuple, both as keyed pointers, 75%). A step with no `as` named by its program: 55%. An
  agent-built second implementation before version 1: 65%.
- 77 to 80. Diagnostics with an exclusive end, `typed` and `data` places, code points: 75% (amends 0088). A safe `fix`
  only when the hash is unchanged: 65%. Keep "the first statement is the entry step" with a warning: 55%, **touches
  the settled "nothing goes by position"**. The record is the truth, States its cache: 65%, **touches the settled lean
  "memory is States"**.
- 81 to 84. The hub appends `heard` first, plainly: 80%. "No expression in a route" is a ruling and a path-only
  template is outside it: 80% (C75). Templates embed only text and safe integers: 75%. Build the fabsh editor in house
  on Effect's `Terminal`: 75%.
- 85. Count the agent half of "learnable from one prompt" as met for gate, family, race and ask: 65%.
- 86. A gate takes every answer of its members, and page 1 says so: 70%; touches "most explicit, no shortcuts".

New this round:

87. **Ship only `claim` and `host-sends` in v1, with `lease` a reserved word until a per-name door passes the
    canary?** Yes, 75%. Why: an honest `lease` needs a domain proxy that cannot say "this repository" plus `trustd`, a
    leak path (reproduced); `host-sends` ran with standard tools. Cost: net +190 lines, +5 agent hours. Against: steps
    that `git push` themselves stay `claim`. Changes Dec 69, 70.
88. **When a `migrate` retargets a capped route, does the count carry over?** Yes, 60%. Why: `max` sits on the route,
    and a reset lets an edit buy more rounds of spent money. Against: a new target is arguably a new decision.
89. **Is a saved flow's owner the person whose grant it runs under (told at off, may turn it on)?** No lean: no file
    defines it (topic `savedowner`). It decides who is told and whose authority a scheduled start mints.

## Queue log

Rounds 1 to 12: 34 topics done (list in Files); dropped `durable`, `plan9`, `routeid`. Round 10 corrected hostgrant
and branchfail; rounds 11 and 12 checked twelve claims, all held. Round 13: done `cutstep`, `templates`, `editorlib`;
two corrections in templates; dropped `takeover`; added `editora11y`, `colunits`. Round 14: done `pilot`; four claims
checked, one corrected in pilot; added `gateowns` (6), `refinefit` (5); dropped `colunits` (build detail).

Round 15 (2026-12-08):

- Done: `timers`, `closing`, `namedkeys`, `autooff`. Eight claims checked, all held, no correction: Program fires due
  timers before new messages and `arm` sleeps in one piece (`process.ts` at `8ebecbdc0`); Effect splits sleeps at
  `2 ** 31 - 1`; `sandbox-exec` passes env through (ran); runner-images PR 11489 closed unmerged; Landlock UDP from ABI
  10 (`landlock.rst`); Effect `Record` drops `{"bad/key"}` unless `onExcessProperty: "error"` (ran); migratememory keys
  uses on the tuple; Airflow 3.0.2 pauses via `is_paused`, owner "scheduler", default 0.
- Added `savedowner` (6): who owns a saved flow and whose grant a scheduled start runs under (Dec 89, autooff P5).
  Added `racetimeout` (5): when an answer and a deadline race across an outage, which wins (C87, D149).
- Lowered `recursion` to 4: algebra and Dec 43 already lean no; only a new precedent would move it. Dropped `hardware`:
  it names no decision; the open gate rules are carried by `gateowns` and `gatepayload`.
