---
summary: The running index of the flow language research, through round 6: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 6, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Eight fields reach this, Rust's E0004 among them.
2. A route fits when shapes fit structurally (receiver's fields only, extras pass), with a field map and a meaning word
   per field. The meaning word rides on JSON Schema `format` (round 6: Effect keeps `format` and drops `x-*` keys by
   default). Each program publishes one JSON declaration per version; tools and agent APIs get derived views of it.
3. The whole line is checked before any step starts. Names, targets and cases are literals; `$arg` is a value. No
   expression sits in a route.
4. The parser never fails: a hand-written recursive descent returns a lossless tree and every error in one round, tells
   "incomplete" from "wrong", and drives messages, completion and edits from one expected-token set (round 6).
5. The flow hears every answer through one revision per child in its States, read from an answers stream. About 700
   lines on today's Ledger (85%).
6. Every failure, cap and wait ends in a reserved, routable answer. One coordinator per run. Every run ends in `done`,
   `stopped` or `stalled`. A person is a program with a reply door, closed answers and a deadline that is never a yes.
7. Diagnostics print in three tiers: what the line says, what it leaves out, warnings. One structure mistake no longer
   prints four unrouted errors (tryout3).
8. Learnability is a test, and the models have still not been asked. The tryout harness is built and passes its own 13
   reference lines; the pilot ($0.20 to $0.56) needs a key and the harness moved out of a scratch folder. People: no data.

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
- [flow-delivery.md](flow-delivery.md): cursor per child plus doorbell, declared input key, answer versus progress.
- [flow-patterns.md](flow-patterns.md): 43 patterns sorted; three-tier checker; every cycle capped; a `stalled` end.
- [flow-usability.md](flow-usability.md): test first contact with a timer; "and" is the hard part; errors stand alone.
- [flow-shells.md](flow-shells.md): the waist is published JSON; one declaration drives check, completion and hints.
- [flow-agents.md](flow-agents.md): graph as data pinned by hash, caps as named answers, replay as a fold.
- [flow-security.md](flow-security.md): no ambient authority; `needs` and `reads`; text never selects a route.
- [flow-tryout.md](flow-tryout.md): one sheet works for lines; `ask` versus `cannot` need sheet lines; checker gaps.
- [flow-hitl.md](flow-hitl.md): a person is a program with a reply door, closed answers, stamped facts.
- [flow-ecosystem.md](flow-ecosystem.md): `uses` table, lock with digest, a break is a new name, a word dictionary.
- [flow-choreography.md](flow-choreography.md): one coordinator; projection a pure function; promise run ends.
- [flow-cwl.md](flow-cwl.md): copy CWL's declaration layer, not its run model; a language version; conformance cases.
- [flow-ledgercursor.md](flow-ledgercursor.md): cursor delivery works on today's Ledger; D1 is about 700 lines.
- [flow-tryout2.md](flow-tryout2.md): no model ran; 22 of 42 lines leave an answer unrouted; 2 of 13 messages pass.
- [flow-meaningcarrier.md](flow-meaningcarrier.md) (new): keep `format` (75%); derive a validator view and an agent
  view that folds unknown words into `description`; live API check not run.
- [flow-parsing.md](flow-parsing.md) (new): hand-written resilient parser, lossless tree plus all errors, one expected
  set, edits as text edits on spans, flow data with no spans. About 28 agent hours.
- [flow-tryout3.md](flow-tryout3.md) (new): harness built in scratch, no model ran ($0.00); three tiers; 26 of 26
  audited messages pass by the author's reading; `met` carries shared fields (70%); keep `$` on a family key (55%).

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **Answers are a closed, declared set, and every case has a route.** Prior art, compose, agent frameworks, shells,
   security, WS-HumanTask, choreography, Rust E0004. Files: prior-art, delivery, agents L8, shells L3, security L4,
   hitl L1, choreography L6, tryout2 L3, tryout3 L2.
2. **Two writers into one input after a split are a defect.** BPMN lint, Woflan, LangGraph, session types, hitl, CWL
   `pickValue`, Snakemake. Seven fields. Files: gates, patterns L2, usability, agents L6, tryout, choreography L5, hitl
   L6, cwl. tryout3 L7 built the check and found it must include the split's own step.
3. **Every wait has an end, and the end is a named answer, never a silent yes.** Files: prior-art L5, patterns P2,
   gates, agents L3, hitl L4, choreography L2 and L3, cwl.
4. **Every answer names its subject; a late or stale one is dropped.** Files: gates, patterns, delivery, compose 6,
   agents L6, hitl L2, choreography L8, cwl L11. tryout3's `met` payload rests on it (one push, one `commit`).
5. **Pin the contract by digest; the running program is not the source.** Go, Nix, Deno, Unison, OCI, MCP, CWL, WDL,
   Snakemake, nf-core's hash bugs. Files: agents P1, security P1, types, ecosystem L1 and L8, cwl L9.
6. **Errors stand alone, name the cause, carry the fix, and do not cascade (round 6 strengthens).** Files: types,
   usability P5, shells L5, agents P5, security P6, tryout, ecosystem P6, cwl L4, tryout2 L1, parsing L1 and P7,
   tryout3 L1 and L3. Two new fields reach "one mistake, one message": parser recovery (rust-analyzer, Roslyn,
   PowerShell's `ErrorStatementAst`) and compiler staging (TypeScript holds semantic errors behind syntax errors).
7. **Nothing computed at run time picks a step, a choice or a value's type.** Files: shells L4, agents L2, security
   L3, cwl L6.
8. **A route fires once per new answer, and no answer is lost.** Files: delivery, patterns P8, prior-art L3,
   choreography L3, ledgercursor.
9. **The input author declares what makes two messages the same, keyed per start.** Files: effect-workflow, delivery
   P3, agents L7, hitl P3, ledgercursor L5.
10. **The declaration is the single source; every tool gets a derived view (round 6 strengthens).** Files: shells L2,
    agents P8, hitl L11, ecosystem P3 and P4, cwl, meaningcarrier P2 and P4 (validator view, agent view), parsing P4
    (one expected set for three uses). The Anthropic SDK itself folds what an API refuses into `description`.
11. **The receiver checks; extra fields from the sender pass.** Files: types, compose, cwl L4. WDL is the outlier.
12. **Meaning words on fields stop wrong binds, and must arrive.** Files: types, compose, shells L7, security L7,
    ecosystem P4, cwl L1 and L2, meaningcarrier L6. A quiet drop turns S5 into S4 (meaningcarrier: 3 more of 28 routes
    silent); an optional word stays empty (nf-core, 232 of 353).
13. **One coordinator holds the run; steps stay flow-free.** Files: choreography L1, security, agents P4, settled.
14. **Only declared, mapped fields cross a route.** Files: agents L11, security L1, types, tryout, tryout2 U1; tryout3
    built `flow/unknown-field`.
15. **Flow data needs one normal form (new).** parsing P9 (hash over a normal form, sort routes), tryout3's grader
    (steps renamed, sends sorted, before comparing), ecosystem P2 (RFC 8785 for declarations). Two uses reach it alone:
    pinning and grading. RFC 8785 fixes key order, not list order, so the meaning of order is a decision (D59).
16. **Check the runner's own step function and reuse it.** Files: patterns L7, effect-workflow, agents P4,
    choreography P2 and P6, ledgercursor P6.
17. **Version the language, not only the programs.** cwl L8: CWL, WDL, Galaxy.

## Design changes proposed

D1 to D53 are from rounds 1 to 5; rows marked (r6) are new or changed this round.

| # | Change | Supported by | Sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | Parent hears a child by one revision per child in States over an answers stream | delivery, patterns, choreography, ledgercursor | 85% | Changes 0121, 3507. Dec 1. |
| D2 | Edges found on the writer's side; `flow/answer-without-subject` | ledgercursor L8, delivery P5 | 70% | Keeps 1765, 2126. Dec 2. |
| D3 | Each output case marked answer or progress | delivery, compose, security, hitl, ledgercursor | 75% | Open item. Dec 3. |
| D4 | Input declares its key; hash with target start; typed `KeyConflict` | effect-workflow, delivery, agents, hitl, ledgercursor | 80% | Dec 4. |
| D5 | Rounds keyed by subject; count gate; families through a gate | gates, patterns, agents; tryout3 built it | 80% | Extends gates item. |
| D6 | `&` only splits; every join a gate; `merge-after-split` an error, including routes back to the split's own step (r6) | 7 fields; tryout3 P5 | 85% | Dec 5. |
| D7 | Three checker tiers; tier 2 searches the step function | patterns, choreography | 75% | Dec 6. |
| D8 | One reserved answer list of seven | delivery, patterns, security, agents | 80% | Dec 9. |
| D9 | Diagnostics gain trace, numbered labels, hint safety, spans with an end, a flow-data path place (r6) | patterns, usability, shells, security, parsing P8 | 75% | Extends settled "a line typed into fabsh, with a column". |
| D10 | First-contact trial before spellings freeze | usability, shells, security, hitl | 80% | Dec 7. |
| D11 | Drop `{ spent }` shorthand | usability, agents, tryout2 | 85% | Dec 16. |
| D12 | A person is a program: `ask`, a `door: person` reply input | agents, patterns, security, hitl | 75% | Dec 17. |
| D13 | Static names; reserved words; habit-error table | shells, security, tryout2, tryout3 L3 | 85% | Fits `$ticket`. |
| D14 | Completion, messages and "incomplete" from one expected-token set plus rule name (r6) | shells P2, parsing P4 | 85% | None. |
| D15 | Args read by declared JSON type | shells P5 | 80% | C9. |
| D16 | Run pins its flow data hash, over a normal form (r6) | agents, security, types, ecosystem, parsing P9 | 75% | Dec 8, Dec 37. |
| D17 | Caps at three levels, all ending in `limit` | agents, patterns | 85% (55% money) | Topic `budgets`. |
| D18 | Replay and fork are folds | agents, choreography, ledgercursor | 70% | Dec 6. |
| D19 | Declarations gain `needs` and `reads` | security | 75% | Dec 11. C28. |
| D20 | Untrusted text never selects a route | security, hitl, cwl | 85% | 0029. Dec 10. |
| D21 | Two-point taint; passkey proof step | security | 60% | Dec 12. |
| D22 | A run carries its caller's grant | security | 85% | Fits 0029, 0056, 0057, 0070. |
| D23 | Model parse failure ends in `error { kind: invalid }` | agents | 65% | None. |
| D24 | A guard is `&` plus withdraw | agents; tryout3 L11 (only 2 of 6 cards have `drop`) | 55% | Needs a trace. |
| D25 | `flow/unknown-field` lists the receiver's fields | tryout, tryout2, agents, security, cwl; built in tryout3 | 85% | None. |
| D26 | `flow/join-overlap` | tryout, gates, patterns | 80% | Dec 5. |
| D27 | Capped route with no `limit` route warns | tryout, patterns, agents, tryout2; tryout3 found 5 of 42 | 75% | Dec 14. |
| D28 | Nearest sheet form on any unexpected token; habit table | tryout, shells, tryout2; built in tryout3, keyed by rule in parsing P5 | 85% | None. |
| D29 | Agent sheet gains lines for `args`, gates, family, race, `ask` | tryout, tryout2 | 75% | C15. |
| D30 | Every ask has an end; `timeout` never yes | hitl, choreography, agents | 75% | Dec 19. |
| D31 | Escalation lives inside the asked party | hitl | 60% | Dec 18. |
| D32 | A dead round closes its asks | hitl, choreography, gates | 75% | Dec 20. |
| D33 | `uses` table; lock with sha256 of RFC 8785 JSON | ecosystem, cwl | 85% | Dec 23. |
| D34 | A breaking change is a new full name | ecosystem, cwl | 75% | Dec 22. |
| D35 | Meaning-word dictionary the checker never reads; words ride on `format` (r6) | ecosystem P4, types, cwl, meaningcarrier P1 | 80% (75% on `format`, up from 55%) | Dec 24. C20 settled. |
| D36 | Type search `find --takes` | ecosystem | 70% | After trial. |
| D37 | `started` carries the declaration digest | ecosystem, types, cwl | 75% | Program ticket. |
| D38 | One coordinator; `project(flow, step)` pure | choreography | 85% | Dec 25. |
| D39 | `gate-waits-on-withdrawn`, `overlapping-rounds` | choreography, gates | 65% | Dec 5. C21. |
| D40 | Run-ends property test | choreography, patterns, ledgercursor | 80% | None. |
| D41 | Question page shows what each answer does | hitl, security | 55% | None. |
| D42 | A meaning word may sit on any leaf, numbers too | cwl P1, compose, ecosystem, meaningcarrier L11 | 85% | None. |
| D43 | Receiver lists words (`anyOf`); string equality | cwl P2, ecosystem; meaningcarrier L10 (agent view folds the list to text) | 80% | None. |
| D44 | `flow/unstated-meaning` warns | cwl P3 | 70% | Dec 31. C27. |
| D45 | Every declaration names its language version | cwl | 80% | Dec 30. |
| D46 | `needs` versus `hints` | cwl P5 | 65% | C28. Dec 34. |
| D47 | Wrapped command publishes failure kinds | cwl P7 | 50% | Maybe an adapter. |
| D48 | Conformance cases: JSON after lowering, a text corpus before it (r6) | cwl P8, compose, parsing P12 and L10 | 70% | After Dec 7. |
| D49 | Unrouted card answer is a tier 2 error with the fix in the hint | tryout2, tryout3 P2 | 70% | Dec 14. |
| D50 | Three tiers: tier 1 what the line says, tier 2 what it leaves out, tier 3 warnings; one `visible` function prints (r6) | tryout2 P4, tryout3 P1 and P6, parsing P7 | 75% | Dec 32. C30. |
| D51 | Count gate `met` carries shared fields plus `answers` | tryout2 P5, tryout3 P3 (checker run) | 70% (up from 55%) | C25. Dec 28. |
| D52 | Family key spelling: `$owner` with `key-shadows-arg` error, or bare | tryout2 P6 (bare), tryout3 P4 and gates (`$`) | 50/50 | Touches `$ticket`. C26. Dec 29. |
| D53 | "First of" is first heard by the flow | ledgercursor L7 | 75% | C29. Dec 33. |
| D54 | (r6) Hand-written resilient parser: total lexer, lossless tree, recovery sets on `{ }` `,` `\|` `;`, fuel counter | parsing P1 to P3 | 80% | Fits "thin front end". |
| D55 | (r6) Tell "incomplete" from "wrong"; the shell waits, an agent's whole line gets an error | parsing L7, shells | 85% | None. |
| D56 | (r6) Flow data holds no spans; lowering returns a path-to-span table; lowering takes only an error-free tree | parsing P9 | 70% | Fits "checker works on flow data". |
| D57 | (r6) A graph edit becomes text edits on spans; `print(flowData)` for graphs with no text | parsing P10 | 70% | Fits "one syntax". |
| D58 | (r6) A damaged route counts as routed, with a hole; no unrouted error for its case | parsing P7, usability P5 rule 8 | 75% | None. |
| D59 | (r6) Flow data hash over a normal form; route order carries no meaning | parsing P9, tryout3 grader | 60% | Dec 37. |
| D60 | (r6) `forValidator` and `forAgent` views; `meaning-words.json`; `program/custom-dialect` and `program/meaning-lost` | meaningcarrier P2 to P6 | 75% | Extends ecosystem P4. |
| D61 | (r6) No `x-` spelling for any future keyword | meaningcarrier L12, RFC 6648 | 80% | None. |

## Contradictions and open questions

- **C1. Default for an unmarked case.** Lean: no default (Dec 3).
- **C2. Field map spelling.** Parentheses or braces. For the trial.
- **C3. Step separator and newlines.** `|`, `;` or one step per line. parsing P3 adds: with only `;` to resync, a
  missing `;` swallows the next line, so a newline rule helps recovery. The prototype treats a newline as a space.
  For the trial.
- **C4, C5. Hash in the short error; declared replies per input.** Long form only; low stakes.
- **C6, C7, C13. Cost of hearing; same key, other body; durability unit.** Settled by ledgercursor (unmeasured).
- **C8, C23. Pin versus evolve; changing a flow mid-run.** Topic `versioning`.
- **C9. Money literal.** Lean: `--budget 5` with a money word.
- **C10. The reserved list of seven.** Too many for page 1?
- **C11. A planner whose answer is a flow.** A hand-over is a start. Dec 10.
- **C12. Taint versus learnability.** Topic `redteam`.
- **C14. Field punning versus "no shortcuts".** Settled ruling. Dec 16.
- **C15. Where a script's args come from.** Settled: an `args` line. Dec 15.
- **C16. Unrouted answer: warning or error.** tryout3 reframes it as "which tier, with what fix"; tier 2 removes the
  cascade. The agent half is still unmeasured. Dec 14.
- **C17, C18. Quieting a warning; who sets a person's cases.** Leans: once per flow, never a flag; hitl.
- **C19. Literal case lists set by an arg.** Dec 21.
- **C20. `format` as the meaning carrier: settled in round 6** by meaningcarrier. Both carriers throw in default Ajv;
  Effect 4.2.1 drops `x-*` keys unless `includeAnnotationKey` is passed (verified in this cross-check by running
  `toJsonSchemaDocument`); the spec allows custom formats "for agreement between parties" (verified). The spec's
  vocabulary advice is for validator interop, which the derived validator view covers. Open part: live agent API calls.
- **C21, C22. Tier of overlapping-rounds; "registry".** Lean: common shape tier 1; Dec 26.
- **C24. How long a key guards.** Lean: ledgercursor, one start.
- **C25. Count gate `met` payload.** Lean now tryout2 and tryout3 (shared fields plus `answers`), measured with the
  checker on T13. Left open for race (`first of`) payloads with different fields per member. Dec 28.
- **C26. `$` on a family key: now a three-way split.** flow-gates and tryout3 P4: keep `$owner`, refuse a key that
  shares a name with an arg. tryout2 P6 and round 5's lean: bare key, so `$` reads only args. Settled: "a script reads
  an arg as `$ticket`". Keeping `$` does not overrule that ruling, but gives `$` a second job; the owner must say which
  reading the ruling meant. Dec 29.
- **C27. How many warnings.** Lean: keep the warn tier, show it only with no errors (D50).
- **C28. Two meanings of `needs`.** Dec 34.
- **C29. "First of".** Dec 33.
- **C30. Does a syntax error hide semantic errors? (new)** parsing P7: no, semantic errors on clean routes show in the
  same round so an agent fixes everything at once. tryout3 L1 cites TypeScript, whose `GetDiagnosticsOfAnyProgram`
  asks for semantic errors only "if we didn't have any syntactic errors" (verified in this cross-check), yet tryout3's
  built tier 1 holds syntax and semantic errors together, which agrees with parsing. So the files agree on the build
  and differ only in the source cited. Lean: parsing, since an agent has one round; the pilot's arm A can count
  rounds. Not a settled-ruling conflict.
- **C31. The word for a missing token (new).** usability P5 rule 4 bans "expected"; parsing P5 writes "found X, needs
  Y" for tokens, which reuses `needs`, already the word for types and (C28) for authority. For the trial.
- **C32. Unlisted meaning words versus strict validators (new).** ecosystem P4 lets an author coin `acme.ticket` by
  use; meaningcarrier L8 shows TypeBox and Ajv refuse every value with an unregistered format. Not a contradiction in
  design (the validator view strips such words), but a host that skips the view breaks loudly. Lean: the view is the
  only supported path to a validator.
- Open, not yet contradicted: first contact with a child already `green`; a chatty answer field; who may write
  `answers/<name>`; a person's reply door on the same ring; family instances in the search; recursion; names across
  shell lines; field aliases (lean no); a shared `needs` list; `down` of one branch of `&` (topic `branchfail`);
  whether a first fetch of a declaration is honest (topic `caprouting`); D1's runner host waits on ticket 3345;
  newlines, parentheses, string escapes and non-BMP columns in the lexer (parsing); `stop open` only where a card has
  `drop` (tryout3 L11).

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Decisions 1 to 34 are compressed; their reasons are in the rows above and in round 5's text in git history.

1. Amend 0121 and 3507 so a parent hears every answer through a cursor over an answers stream? Yes, 85%. About 700 lines.
2. Keep 1765 and 2126 ("fires when it enters a case") with writer-side edges? Yes, 70%.
3. Must a declaration list which output cases are answers, with no default? Yes, 75%.
4. Does an input declare a key, hashed with the target's start, with a typed `KeyConflict`? Yes, 80%.
5. Refuse two routes into one input from branches of one AND split? Yes, 85%. tryout3 built it (about 25 lines).
6. Rule the flow's logic a pure function with memory in States? Yes, 80%.
7. Freeze no spelling of `|`, `&` or the field map until the first-contact trial? Yes, 80%.
8. Pin each run to its flow data hash and re-check changed declarations by evolution rules? Yes, 75%.
9. One reserved list of seven that no program may declare? Yes, 80%.
10. No field may hold a line, flow data, program, case or process? Yes, 80%.
11. A script's `needs` inferred from its steps, no `needs` line on page 1? Yes, 65%.
12. Hold taint and the vouch step until a red-team trial? Yes, 75%.
13. In the shell, is a line one run? Yes, 55%. A taste call.
14. **Is an unrouted card answer a tier 2 error, shown only when tier 1 is empty, with the fix in the hint?** Yes, 70%.
    Why: Rust makes it an error; tryout3's tiers remove the cascade that made it noisy. The agent half is unmeasured.
15. Keep the settled `args` line; a `$name` not on it is an error? Yes, 75%. Confirm only.
16. Does "no shortcuts" forbid `{ reason }`? Yes, 80%.
17. A person's reply input refuses every route? Yes, 80%.
18. Escalation inside the person step as args? Yes, 60%.
19. A `timeout` never a yes, with a ceiling on every ask? Yes, 75%.
20. A dead round closes its asks? Yes, 75%.
21. A literal case list as an arg? No for now, 60%. Topic `argcases`.
22. A breaking change is a new full name? Yes, 75%.
23. A saved flow holds full names and digests, short names only in `uses` and a lock? Yes, 85%.
24. **Is the meaning-word dictionary a pull-request folder the checker never reads, with words carried on `format`?**
    Yes, 80% on the folder, 75% on `format` (up from 55%). Why: Effect, the main authoring path, keeps `format` and
    quietly drops `x-*` keys; the composition test gives byte-identical results either way. Cost: the reader needs
    nothing new.
25. One coordinator per run, every run ends in `done`, `stopped` or `stalled`? Yes, 85%.
26. Call the list of published declarations a catalog? Yes, 90%.
27. **Copy tryout3's harness (about 740 lines, now in a scratch folder that a reboot clears) onto the prototype branch,
    then run the pilot at $0.20 to $0.56?** Yes, 85% (was "build it", now done). Why: every agent-side decision (14,
    28, 29, C16, C30) waits on it, and the scratch copy is the only copy. Needs a person: a key and the copy.
28. **Does a count gate's `met` carry shared fields plus `answers`?** Yes, 70% (up from 55%). Why: in tryout3's
    checker run on T13, the keyed record turns the natural "2 of 3" line into an error.
29. **Is a family key read with `$` (`--by $owner`), with a key that shares a name with a script arg an error?** No
    lean, 50%. Round 5 leaned bare (so `$` reads only args); tryout3 leans `$` (a bare word in args is already a
    literal). Both readings fit the settled `$ticket`. Why wait: tryout3's arm D measures what models write. Cost: about
    10 lines either way.
30. Every declaration names its language version? Yes, 80%.
31. Warn when a receiver states a meaning word and the sender none? Yes, 70%.
32. **Print diagnostics in three tiers (says, leaves out, warnings) through one `visible` function?** Yes, 75% (was
    two tiers at 70%). About 10 lines, done in scratch.
33. Is "first of" the first answer heard by the flow? Yes, 75%.
34. Rename CWL-style runtime requirements so `needs` keeps security's meaning? Yes, 60%.
35. **(new) Build the parser by hand as resilient recursive descent that always returns a tree and every error, with
    no generated parser, incremental parse or red-green tree?** Yes, 80%. Why: the grammar is tiny, the prototype
    parses a 114-character line in 65 microseconds, and messages need control a generator does not give. Cost: stage
    1 to 3 about 26 agent hours of the 28.
36. **(new) Should `@kalfa/diagnostics` gain a span with an end (UTF-16 offsets) and a place that is a path in flow
    data, beyond the settled "line typed into fabsh, with a column"?** Yes, 75%. Why: underlines, edits and numbered
    labels need an end; data from an agent has no text. Extends, does not overrule. Today's Place has `line` and
    `column` only, no end (verified in `kalfa/diagnostics/docs/reference/Diagnostic.md`). About 60 lines.
37. **(new) Does the flow data hash cover a normal form in which route order and the order of sends carry no meaning?**
    Yes, 60%. Why: two orders of the same routes should pin the same run, and the tryout grader already needs that
    form. Against: the printer must then match the normal order. Topic `normalform` would settle it.
38. **(new) Publish only `format` in declarations, and derive a validator view and per-API agent views that fold
    unknown words into `description`?** Yes, 75%. Why: Ajv and TypeBox refuse unknown formats, strict agent APIs list
    9 or 10 formats, and the Anthropic SDK already folds this way. About 250 lines. A 20-request live check (under 5
    cents) should run first; it needs a key.

## Queue log

Rounds 1 to 4: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`. Dropped `durable` and `plan9`.

Round 5: done `cwl`, `ledgercursor`, `tryout2`; six claims verified, none corrected. Added `tryout3`, `gatepayload`;
raised `parsing` to 8; lowered `outputkinds` to 5.

Round 6 (2026-12-08):

- Done: `meaningcarrier`, `parsing`, `tryout3`. Six claims verified against primary sources, all held:
  - meaningcarrier: Effect 4.2.1 `toJsonSchemaDocument` keeps `format` and drops `x-meaning` by default (run here,
    from the repo's install; `includeAnnotationKey` exists in `src/Schema.ts`); the JSON Schema 2020-12 validation
    quotes in 7.2.3 match the page.
  - parsing: `@effect/printer` `latest` is 0.51.0 and peers `effect ^3.22.1`, and no version peers Effect 4 (npm
    registry); `@kalfa/diagnostics` Place has `line` and `column` and no end.
  - tryout3: typescript-go's `GetDiagnosticsOfAnyProgram` adds semantic errors only when there are no syntax errors;
    Claude prices (Haiku 5.5 $0.10 and $0.50, Sonnet 5.5 $2 and $10, Opus 5.5 $4 and $20) and the 50% Batch discount
    match the pricing page, and the $0.20 and $0.56 pilot totals check by hand.
  - One fix, not a claim: tryout3 named an absolute scratch path; reworded to a relative one (public repo rule).
- Added `normalform` (6): what a flow data hash covers. Decides 37 and D16, D59.
- Added `diagplace` (6): SARIF, LSP and rustc JSON diagnostics as the model for places. Decides 36 and D9.
- Lowered `gatepayload` 6 to 4: tryout3 measured the count gate on the checker; only race payloads with mixed member
  fields are left.
- Lowered `interactive` 7 to 6: parsing covers "incomplete", the expected set and printing a graph back; what is left
  is the live view.
- Kept `spec` at 6: parsing P12 adds the tree's JSON Schema and a text corpus to its scope.
- Not added: a fourth tryout or a live API check. Both are blocked on a key and a person, not on research (Dec 27,
  Dec 38); a research round would return $0.00 again.
