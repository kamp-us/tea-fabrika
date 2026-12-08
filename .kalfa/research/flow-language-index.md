---
summary: The running index of the flow language research: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 1, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Every proven system that left "an answer with no route"
   open failed, so answers are a closed, declared set and a route block must cover them (prior art, types, patterns).
2. A route fits when the shapes fit structurally, with a field map on the route where names differ, and a `format` word
   per field as its meaning. Each program publishes its declaration as JSON; that JSON is the contract (types, compose).
3. The flow must hear every answer, not only the newest. The fix is cheap: a cursor into the child's output stream on
   the Ledger, and newest wins only for the wake. This changes the letter of 0121 and needs a ruling (delivery, patterns).
4. A repeat is guarded by a key the input declares. The runtime promises "effectively once", never "exactly once"
   (effect-workflow, delivery).
5. Joins need rounds keyed by the push, and two plain routes into one input after an AND split are a multi-merge that
   the checker must refuse. A count gate `N of (...)` covers join, quorum and first wins (gates, patterns).
6. `fabsh/check` runs three tiers before a flow starts: per route types, a graph pass, and a bounded search over the
   runner's own step function. A small model found a bug no earlier file traced (patterns).
7. Learnability is a test, not a taste. Copy the Quorum trial design (timed first contact, a sheet, a per-token
   score, a placebo), and run the same tasks on agents. Spellings of `|`, `&` and map braces stay open until then
   (usability).

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): shells, regex, jq, process calculi, statecharts, node editors. Answer:
  the line is new ground, its parts are not; answers closed and routed, names not positions, loops capped, routes fire on
  new answers only.
- [flow-types.md](flow-types.md): typing routes across independent authors. Answer: structural fit at the route from
  published declarations, an explicit total field map, opposite evolution rules for inputs and outputs, blame at run time.
- [effect-workflow.md](effect-workflow.md): Effect's Workflow and cluster Entity. Answer: keep the runner on
  `@kalfa/program`; an input declares a key for repeats; once per life is a keyed `started` message; setup read-only.
- [flow-gates.md](flow-gates.md): counts, fan-out, races, withdraw. Answer: one idea, the round; a count gate with `met`
  and `unmet`; family steps read only through a gate; late answers dropped; found the multi-merge bug.
- [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md)
  (branch `umut/prototype-program-entity`): 5 route rules on 28 ideas, 3 authors. Answer: S5 (structure, plus a map on
  the route, plus `format` meanings) got 26 of 28; Haiku and Sonnet wrote correct lines from a 29-line sheet.
- [flow-delivery.md](flow-delivery.md): delivery between long-lived processes. Answer: a cursor per child plus a doorbell
  that carries no value, a declared input key, answer versus progress marked per case, a `gap` answer, "effectively once".
- [flow-patterns.md](flow-patterns.md): the 43 workflow patterns and soundness. Answer: 12 said today, 15 by the gates
  proposal, 13 refused, 3 open; a three-tier checker; every cycle capped; a `stalled` end at run time.
- [flow-usability.md](flow-usability.md): learnability for people and models. Answer: test on first contact with a
  timer; meaning of "and" is the hard part; page 1 is levels 1 to 5; errors stand alone, use sheet words, flag hint safety.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **A route fires once per new answer, and no answer is lost.** Stream processing (Kafka offsets, Flink sequence
   numbers), control systems (Kubernetes level versus edge, Lustre `edge`), audio dataflow (Pure Data hot and cold),
   workflow theory (the "lost data" anti-pattern), and the prior-art survey all land here. Files: flow-delivery,
   flow-patterns (proposal 8), flow-line-prior-art (lesson 3, sketch error 6). Strongest result so far.
2. **Every answer names its subject (the push), and a decision uses only answers about one subject.** Consensus (Raft
   terms), code review (GitHub, Gerrit), the patterns' generalised AND-join, and the bounded search all found it.
   flow-patterns' model showed a worse bug than flow-gates traced: without a round key, the join fires on one reviewer's
   approval of push 1 and another's of push 2. Files: flow-gates, flow-patterns, flow-delivery (`answer-without-subject`),
   compose (finding 6, joins need a key per arm).
3. **Two routes into one input after an AND split are a defect the reader cannot see.** BPMN practice (bpmnlint
   `fake-join`), Petri net tools (Woflan's AND/OR mismatch), notation research (error-proneness), and the gates trace.
   Files: flow-gates, flow-patterns (lesson 2), flow-usability (dimensions table). The reference answer to prototype task
   T3 has the bug in it.
4. **The input author declares what makes two messages the same.** Effect `primaryKey`, Stripe, Restate, Temporal, the
   end-to-end argument. Files: effect-workflow (lesson 1), flow-delivery (P3).
5. **A program declares which output cases are answers.** Occam protocols, GStreamer pads, Kubernetes, the compose
   test's measurement (a listed set was right for 9 of 9 programs). Files: flow-line-prior-art (lesson 1), compose
   (finding 8), flow-delivery (P2). The default for an unmarked case is contested (contradiction C1).
6. **Every cycle has a cap, and a hit cap is an answer a route can take.** Regex engines, Step Functions, workflow
   soundness (caps replace the fairness assumption). Files: flow-line-prior-art (lesson 5), flow-patterns (proposal 2),
   flow-gates.
7. **Nothing fails silently; every failure is a named answer.** Shells and jq as warnings, Kubernetes `410 Gone`, BPMN's
   implicit end as the trap. Reserved answers so far: `down`, `timeout`, `error`, `limit`, plus proposed `gap` and
   `stalled`. Files: flow-line-prior-art (lesson 6), flow-types, flow-delivery (P4.7), flow-patterns (proposal 4).
8. **Words for ideas, symbols only with one shared meaning.** Usability trials (`and` and `&` rated alike, `&&` worse,
   word loops scored better) and prior art (`?`, `|`, `.` each have several readings). Files: flow-usability (lesson 8,
   P4), flow-line-prior-art (sketch errors 1 to 3), flow-gates (`N of`).
9. **An error sits on the route, names both ends, and says how safe its hint is.** rustc, Elm, teaching-language
   studies, self-repair studies, and the compose test (its own hint picked a wrong field). Files: flow-types (section 8),
   flow-usability (P5), compose (finding 11).
10. **Check the runner's own step function, not a copy.** AWS's TLA+ experience (no tool links spec to code) and the
    settled leaning that the flow's logic is one plain function. Files: flow-patterns (lesson 7), effect-workflow (keep
    the runner on `@kalfa/program`).

## Design changes proposed

| # | Change | Supported by | How sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | A parent hears a child through a cursor into its output stream; newest wins only for the wake, which carries no value | flow-delivery P1, flow-patterns P8, flow-line-prior-art L3 | 80% | Conflicts with the letter of 0121 and the 3507 ruling (newest replaces one not taken). Goals kept. For the owner. |
| D2 | A route fires once per `(route, revision)`, not on entering a case by `Stream.changes` | flow-delivery lesson 6 and trace row 6 | 75% | Conflicts with the records rule from 1765 and 2126 (a route fires when its field enters a case; a repeat fires nothing). For the owner. |
| D3 | Each output case is marked answer or progress in the declaration | flow-delivery P2, compose finding 8, prior-art L1 | 70% on marking in the program; default open | Answers a listed open question. No conflict. |
| D4 | An input declares its key; same key and body keeps nothing new; same key, other body is refused `key_conflict` | effect-workflow, flow-delivery P3 | 80% | None. Fits 0121's "no repeat dropping in the runtime", since the author, not the runtime, decides. |
| D5 | Rounds keyed by subject; count gate `N of (...)` with `met` and `unmet`; family steps read only through a gate | flow-gates, flow-patterns (model variants A to C) | 75% | Extends the open gates item. Fits it. |
| D6 | Joins are structured: `&` only splits, every join is a gate fed by one split; `flow/merge-after-split` is an error | flow-patterns L1 to L2, flow-gates | 80% | Touches the open item where the owner wants to try BPMN's four gateways first: BPMN's XOR-join after an AND split is exactly the multi-merge. Ask. |
| D7 | Three checker tiers; tier 2 is a budgeted search over the runner's step function, with a shortest failing run | flow-patterns P1, P5 | 75% (65% on the budget numbers) | Needs the leaning "flow logic is one pure function, memory is States" to become a ruling. |
| D8 | Reserved answers grow `gap` (lost range) and `stalled` (no work, no end) | flow-delivery P4.7, flow-patterns P4 | 70% | None. |
| D9 | `@kalfa/diagnostics` gains a trace field, numbered labels, hint safety in words; hashes only in the long form | flow-patterns P7, flow-usability P5, flow-types | 75% | Fits "diagnostics serves every need of the ecosystem". |
| D10 | A timed first-contact test for people (3 rounds of 5) and a matrix for agents before spellings freeze; Wizard of Oz for new spellings | flow-usability P1, P2 | 80% on the method | None. |
| D11 | Drop the `{ spent }` shorthand | flow-usability P4 | 85% | Agrees with "one syntax, no shortcuts"; the compose README added it, against the ruling. |
| D12 | An operator may answer for a step, limited to its declared cases and logged | flow-patterns P9 | 40%, not designed | None. |

## Contradictions and open questions

- **C1. Default for an unmarked case.** flow-delivery: an unmarked case is an answer, so nothing is lost by forgetting.
  Compose test finding 8: "every case is an answer" was wrong for all 9 programs, and the settled notes say every line
  warns unless progress is marked. Both are right on their half: the safe default makes noise. Leaning: no default, the
  declaration lists its answers, and an Effect program infers the list from its State's default. Topic `outputkinds`
  asks what other systems do.
- **C2. Field map spelling.** flow-types: call style `b.fix(notes: ...)`. Compose test and flow-usability: braces
  `-> b.fix { notes: [log] }`. flow-usability flags braces as a second meaning of `{`. Open, for the tryout.
- **C3. Step separator.** The sketch and the owner's line use `|`; the compose prompt used `;`; flow-line-prior-art says
  `|` reads as "run both at once"; flow-usability says A/B test `|`, `;` and one step per line. Open, for the tryout.
- **C4. Hash in the short error.** flow-types' sketch prints `sha256:...`; flow-usability cuts it to the long form.
  Small; flow-usability is likely right.
- **C5. Declared replies per input.** flow-patterns P6 proposes an optional list of replies to tighten tier 2.
  flow-types keeps declarations to cases and avoids behavior types. flow-patterns makes it opt-in, which keeps the
  independent-author bar. Open, low stakes.
- **C6. Cost of hearing every answer.** flow-patterns P8 says it "costs a queue per step" (55%). flow-delivery says no
  new storage: the output stream already is the log, and the cursor is one number. flow-delivery read the Ledger
  glossary; the cross-check confirmed its words. flow-delivery's reading is the stronger one, but neither sized a busy
  child's progress entries or a gate over two children's streams. Topic `ledgercursor`.
- **C7. Same key, other body.** Effect keeps the first and ignores; the Ledger and Stripe refuse. flow-delivery leans
  refuse, which closes effect-workflow's open question. Agreement now, noted so it is not reopened.
- Open, not yet contradicted: first contact with an already running child (flow-delivery lesson 12); does a key need the
  start id when a name restarts (effect-workflow, flow-delivery); whether family instances are interchangeable for the
  search (flow-patterns); recursion, a run-time count condition and a critical section (flow-patterns, 3 open patterns);
  whether agents hand over lines or data better (flow-usability lesson 12; 0029 stays).

## Decisions for the owner

Each is a yes or no question. None is decided here; a settled ruling is never overruled by research.

1. **Amend 0121 (and the 3507 ruling) so a parent hears a child's answers through a cursor, with newest wins only for
   the wake?** Recommend yes, about 80%. Why: three files and five fields say a missed answer is the bug, and the Ledger
   already has the stream and the reads. Cost: about 200 lines in the parent's hear option, plus the runner's cursor.
2. **Replace "a route fires when its field enters a case (`Stream.changes`)" with "a route fires once per answer
   revision"?** Recommend yes, about 75%. Why: a rerun's second `green` with equal fields is a real new answer, and
   `Stream.changes` drops it (flow-delivery trace row 6). Cost: small once D1 lands. This changes a records rule from
   1765 and 2126.
3. **Must a program's declaration list which output cases are answers, with no default?** Recommend yes, about 65%.
   Why: the compose test measured both defaults wrong; listing was right 9 of 9. Cost: one field per program, inferred
   for Effect programs.
4. **Does an input declare a key, and is the same key with another body refused?** Recommend yes, about 80%. Why: every
   system read lets the author define "the same", and a silent ignore hides a key bug. Cost: about 60 lines for the
   inbox id plus the declaration field.
5. **Refuse two routes into one input from branches of one AND split, so joins only happen in a gate?** Recommend yes,
   about 80%. Why: it is the BPMN XOR-join after a parallel split, the bug three files found; the gate covers every
   legitimate use. Cost: one tier 1 rule, about 50 lines. It narrows the BPMN gateway tryout the owner wants to run.
6. **Rule the flow's logic a pure function with memory in States, so the checker can search it?** Recommend yes, about
   75%. Why: it turns tier 2 into a reuse, not a second interpreter, and it is already the leaning. Cost: discipline in
   the runner; tier 2 itself about 350 lines.
7. **Freeze no spelling of `|`, `&` or the field map until the first-contact test has run once?** Recommend yes, about
   80%. Why: the strongest trial found familiar syntax no better than random for newcomers. Cost: about 10 to 14 agent
   hours for the harness, and volunteers' time.

## Queue log

Round 1 (2026-12-08):

- Done: `delivery`, `patterns`, `usability`.
- Added `ledgercursor` (8): cursor delivery on the Ledger, in code. Settles C6 and sizes D1 and D2.
- Added `outputkinds` (7): event versus state outputs in published declarations. Settles C1 and decision 3.
- Added `symmetry` (6): state space reduction for the tier 2 search. Decides whether D7 is feasible at real widths.
- Raised `tryout` 8 to 9: flow-usability gives the protocol, and C2, C3 and decision 7 wait on it.
- Raised `hitl` 7 to 8: the operator override (D12) and person deadlines need it.
- Lowered `budgets` 7 to 6: caps as routed answers are settled across three files; only deadlines as types remain.
- Lowered `hardware` 6 to 5: flow-gates and flow-patterns already cover joins and gates.
- Kept the rest. None was fully answered by this round.
