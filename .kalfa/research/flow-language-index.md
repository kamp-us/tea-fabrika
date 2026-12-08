---
summary: The running index of the flow language research, through round 10: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 10, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set, and a route block covers
   them. Round 10: every case of an output carries `answer` or `progress`; the author must mark it, a reader treats a
   missing mark as `answer`, and nothing infers it from the State's default.
2. **The shape rule:** everything that wires the flow is a literal in flow data. A value may pick a route by arriving
   as a declared case, fill an arg, or name an instance in a family with a ceiling. It never picks an object of
   authority, and never computes a share of money.
3. A route fits when shapes fit structurally, with a field map and a meaning word per field on JSON Schema `format`.
   Each program publishes one JSON declaration per version, with `examples`, `needs`, meters and per-case marks.
4. The whole line is checked before any step starts, and each check says what it proved, assumed and left to the run.
   Round 10: a need's line also says which tier holds it (`claim`, `lease`, `host-sends`), since only the host can
   keep a program in another language inside its grant.
5. Text is the source of truth (or flow data, when an agent hands it over). Completion, live checks and a read-only
   graph read one result stamped with the text version it came from.
6. Every failure, cap and wait ends in a reserved, routable answer, and every run ends `done`, `stopped` or `stalled`.
   Round 10: `down` means the name ended, read from the facts stream after the restart policy decides, never one life.
7. A run hard-pins its flow data and soft-pins each declaration; only a logged `migrate` changes a live run's data.
8. A run's authority is minted once at start and only narrows. Learnability is still unmeasured: the tryout pilot
   ($0.20 to $0.56) and red-team handful ($0.80) wait on a key and a person. Every round since 4 spent $0.00 on models.

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): the line is new ground, its parts are not. [flow-types.md](flow-types.md):
  structural fit, field map, opposite evolution rules. [effect-workflow.md](effect-workflow.md): runner on `@kalfa/program`.
- [flow-gates.md](flow-gates.md): the round, count gate, late answers dropped, multi-merge bug. The
  [composition test](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md):
  S5 got 26 of 28; Haiku and Sonnet wrote correct lines from 29 lines.
- [flow-delivery.md](flow-delivery.md): cursor plus doorbell, input key. [flow-patterns.md](flow-patterns.md): 43
  patterns, three checker tiers, `stalled`. [flow-usability.md](flow-usability.md): time first contact; "and" is hard.
- [flow-shells.md](flow-shells.md): the waist is published JSON. [flow-agents.md](flow-agents.md): graph as data pinned
  by hash, caps as answers. [flow-security.md](flow-security.md): no ambient authority; text never selects a route.
- [flow-tryout.md](flow-tryout.md): one sheet works. [flow-hitl.md](flow-hitl.md): a person is a program with a reply
  door. [flow-ecosystem.md](flow-ecosystem.md): `uses` table, lock, a break is a new name.
- [flow-choreography.md](flow-choreography.md): one coordinator. [flow-cwl.md](flow-cwl.md): copy CWL's declaration
  layer, a language version. [flow-ledgercursor.md](flow-ledgercursor.md): cursor delivery on today's Ledger.
- [flow-tryout2.md](flow-tryout2.md): 22 of 42 lines leave an answer unrouted. [flow-meaningcarrier.md](flow-meaningcarrier.md):
  keep `format`. [flow-parsing.md](flow-parsing.md): resilient hand-written parser, one expected set.
- [flow-tryout3.md](flow-tryout3.md): harness in scratch, $0.00. [flow-enduser.md](flow-enduser.md): sample data, closed
  failure lists, honest end line. [flow-algebra.md](flow-algebra.md): three bounds, one shape rule, no recursion.
- [flow-redteam.md](flow-redteam.md): five-layer taint trial. [flow-caprouting.md](flow-caprouting.md): one permission
  word on one object; grant at start. [flow-branchfail.md](flow-branchfail.md): a failed member never kills siblings.
- [flow-familycutoff.md](flow-familycutoff.md): family widths from gates. [flow-interactive.md](flow-interactive.md):
  text is the truth, one stamped `Analysis`, a hole `_`. [flow-budgets.md](flow-budgets.md): three cap answers, money
  move-only. [flow-versioning.md](flow-versioning.md): hard pin on flow data, soft pin per declaration.
- [flow-programlife.md](flow-programlife.md) (new): `down` is per life (per pid); the flow decides per name from the
  facts stream, after `owed` or `ended`; a rerun's other body is `IdReused`, first write wins, silently. About 330 lines.
- [flow-outputkinds.md](flow-outputkinds.md) (new): a required `answer` or `progress` mark per case, refused unmarked at
  publish, read as `answer` when missing; State-default inference only as a hint (5 of 9 in the compose test). 220 lines.
- [flow-hostgrant.md](flow-hostgrant.md) (new): a scoped token alone does not bind; the host closes the child's world
  and keeps one door; three tiers `claim`, `lease`, `host-sends`; GitHub's finest mint is repository times category.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design. (r10) marks new support.

1. **Answers are a closed, declared set, and every case has a route.** Twelve fields; (r10) Kubernetes deprecated
   `phase` because "adding new enum values breaks backward compatibility". Files: prior-art, delivery, agents, shells,
   security, hitl, choreography, tryouts, algebra, enduser, branchfail, versioning L5, outputkinds L11.
2. **Two writers into one input after a split are a defect; a join needs a combining rule.** Nine fields. Files: gates,
   patterns, usability, agents, tryout, choreography, hitl, cwl, tryout3, algebra, enduser, branchfail, interactive P5.
3. **Every answer and result names what it was computed for; a stale one is dropped and says why.** Reedline, LSP
   `ContentModified`, (r10) Kubernetes `observedGeneration`, CloudEvents `sequence`. Files: gates, patterns, delivery,
   compose, agents, hitl, choreography, cwl, algebra, branchfail, familycutoff, interactive, versioning P4, budgets,
   outputkinds P1, programlife P8 (stamp by pid).
4. **A guarantee comes from the grammar or the host, never from a claim the author writes (r10 strengthens most).**
   TLC, Murphi, the EVM, LiteLLM, and now WASI ("no ambient authorities"), Fuchsia ("a newly created process is
   empty"), Deno's broker and PEP 578 ("each past attempt has failed"). Files: familycutoff, caprouting, algebra,
   security, budgets L6, hostgrant L1, L2, L10, outputkinds L1 (an API with no unmarked form).
5. **A runtime signal is a doorbell; decide from the durable record (new, r10).** Kubernetes: "Edge-triggered behavior
   must be just an optimization". Erlang monitors fire per pid; Program's `down` is queued before its `exited` fact
   lands. Akka's durable-state feed skips updates. Files: delivery P1 (cursor plus doorbell), ledgercursor, programlife
   L1, L3, P2, outputkinds L4, L6, L7.
6. **Nothing computed at run time picks a step, a choice, a type, an object of authority or a money share.** Files:
   shells, agents, security, cwl, algebra, enduser, caprouting P3, budgets P4, hostgrant L1 (the host finds the grant
   by the channel a message arrived on, never by a field in it).
7. **A failure is an answer, never a quiet success or a kill.** BPMN, OTP, Choral, Temporal. Files: delivery, agents,
   choreography, enduser, redteam, branchfail, versioning L7, budgets L2, programlife P1 and P5 (a dropped second entry
   gets a trace line, not silence).
8. **No limit by default; a missing bound is refused or fails closed.** Temporal, Wasmtime fuel, Marlowe, (r10) Deno
   kills the child when its broker fails, and a flapping step never ends its name, so only a round deadline bounds it.
   Files: prior-art, patterns, agents, algebra, enduser, budgets L1, versioning P10, programlife L11 and P4.
9. **"Every value" is the safe default; "newest wins" is an opt-in that pays a price (new, r10).** Kafka's `delete`
   default, MQTT retain off by default, ROS 2 `volatile`, a level must carry the whole value. Files: delivery P2,
   outputkinds L2, L3, ledgercursor (compact only past every cursor), budgets (`spent` is a total).
10. **Every wait has an end, and the end is a named answer, never a silent yes.** Files: prior-art, patterns, gates,
    agents, hitl, choreography, cwl, enduser, redteam, budgets L9, programlife P4.
11. **A change reaches a running run only through an explicit, logged act at a boundary.** Restate, Step Functions,
    Kubernetes, Temporal. Files: versioning L2, L3, L10, interactive L4, agents P1.
12. **Every check says what it proved, what it assumed and what it left to the run.** Files: algebra P6, caprouting
    P5, familycutoff, branchfail, patterns, budgets P5, hostgrant P8 (a tier column: who holds the line).
13. **Authority and spendable things only narrow or split along a hand-over.** OAuth, Kubernetes, Fuchsia `offer`
    rights "must be a subset", Nomos, Move, AWS session policy as an intersection. Files: security, caprouting L6 and
    P4, budgets L3 and P4, versioning P7, hostgrant P3 (a lease is drawn from a grant entry).
14. **Errors stand alone, name the cause, carry the fix with its safety, and do not cascade.** Files: types,
    usability, shells, agents, security, tryout, ecosystem, cwl, tryout2, parsing, tryout3, interactive L10,
    outputkinds P3 (the unmarked-case error carries the guessed marks as a fix).
15. **Names compare by equality; the wirer renames; meaning words stop wrong binds.** types, compose, shells, security,
    ecosystem, cwl, meaningcarrier, caprouting.
16. **The declaration is the single source; tools, views and graph are derived.** shells, agents, hitl, ecosystem, cwl,
    meaningcarrier, parsing, enduser, caprouting, interactive, outputkinds L10 (AsyncAPI's silence).
17. **Pin the contract by digest, hash only what decides fit.** agents, security, types, ecosystem, cwl, caprouting,
    versioning, interactive. 18. **The input author declares what makes two messages the same.** effect-workflow,
    delivery, agents, hitl, ledgercursor, enduser, versioning, programlife L6 (the Ledger's same-id rule).
19. **One normal form; order of parallel parts carries no meaning.** parsing, tryout3, ecosystem, algebra,
    familycutoff, versioning, interactive. 20. **Check the runner's own step function and reuse it.** patterns,
    effect-workflow, agents, choreography, ledgercursor, enduser, familycutoff, budgets, versioning, programlife P6.
21. **A route fires once per new answer, and no answer is lost.** delivery, patterns, prior-art, choreography,
    ledgercursor, enduser, versioning, outputkinds row 8, programlife L7 (an answer is written only after confirm).
22. **A caller checks a callee's published boundary only.** types, shells, algebra, caprouting, budgets. 23. **Only
    declared, mapped fields cross a route; never authority.** agents, security, types, tryouts, caprouting, hostgrant P6.
24. **One coordinator holds the run; steps stay flow-free.** choreography, security, agents, branchfail, versioning.
25. **Measure a guard by what it costs honest work; version the language.** redteam, usability, enduser, cwl,
    versioning, outputkinds P6 (count over-marking before building).

## Design changes proposed

Rows D1 to D91 come from rounds 1 to 9 (reasons in git history and the files); rows marked (r10) are new.

| # | Change | Supported by | Sure | Ruling or decision it touches |
| --- | --- | --- | --- | --- |
| D1 to D4 | Answers stream with one revision per child; writer-side edges; answer or progress per case; input key | delivery, ledgercursor, effect-workflow | 70 to 85% | Changes 0121, 3507; keeps 1765, 2126. Dec 1 to 4. |
| D5 to D8 | Rounds keyed by subject, count gate, families; `&` only splits; three checker tiers; one reserved list plus `broke` | gates, patterns, algebra, branchfail, familycutoff | 75 to 85% | Dec 5, 6, 9, 51. C48. |
| D9 to D15 | Diagnostics shape; first-contact trial; drop `{ spent }`; static names; one expected set; args by JSON type | usability, shells, parsing, hitl | 75 to 85% | Dec 7, 16, 17. |
| D16 to D18 | Hard pin on flow data hash; caps ending in `limit`; replay and fork as folds | agents, parsing, versioning, choreography | 70 to 85% | Dec 6, 8, 57. C48, C49. |
| D19 to D22 | `needs` and `reads`; text never selects a route; taint trial; a grant minted at start | security, redteam, caprouting | 60 to 85% | 0029, 0056, 0057, 0070. Dec 10 to 12, 49, 50. |
| D23 to D37 | Parse failure `error`; guard; unknown-field lists; join-overlap; agent sheet; `uses` table and lock; dictionary | agents, tryouts, gates, hitl, ecosystem, cwl, types | 55 to 85% | Dec 14, 18 to 24. |
| D38 to D53 | One coordinator; question page; meaning words; language version; conformance cases; gate payloads; "first of" | choreography, cwl, meaningcarrier, enduser, tryouts, branchfail | 50 to 85% | Dec 25, 28 to 34, 52. |
| D54 to D70 | Resilient parser; normal-form hash; validator and agent views; `examples`; templates; end line; no recursion; builders | parsing, usability, algebra, meaningcarrier, enduser, redteam | 55 to 85% | Dec 35 to 47. |
| D71 to D78 | Needs coverage; host profile; failed member is its answer; `broke`; no auto withdraw; family widths | caprouting, branchfail, familycutoff | 60 to 85% | Dec 49 to 55. |
| D79 to D82 | Soft pin per declaration; 28-row evolution table; answers stamped by life; `migrate` through the hub | versioning, ecosystem, types, agents | 70 to 80% | Dec 57, 64. C47, C50. |
| D83 to D87 | Three cap answers; count and time on a send; money move-only; derived sends bound; unfunded handler lint | budgets | 55 to 85% | Dec 58 to 60. C46, C48, C49. |
| D88 to D91 | One stamped `Analysis`; completion by fit; a hole `_`; read-only graph first | interactive, parsing, shells | 60 to 80% | Dec 61, 62. |
| D92 | (r10) Reserved `down` means the name ended (`ended`, or `exited` without `down`); a life's death with `owed` is a trace line; `taken_over` is not `down` | programlife P1, P3, branchfail P1 | 85% | Narrows Dec 51 ("a step's name ended"). Dec 65. |
| D93 | (r10) The flow's reading rule on any ring: read facts to head, wait past head until the newest pid is decided, read answers to head, then decide | programlife P2, delivery L11, ledgercursor | 85% | Corrects branchfail trace 1 (C52). |
| D94 | (r10) Public `Process.fate` and a wait helper shared with `send`, plus the probe as a law in `kalfa/program`; about 250 lines | programlife P6, P9 | 80% | Adds to 0065, removes nothing. Dec 66. |
| D95 | (r10) A round with no deadline gets hint `gate-no-deadline`: a flapping step never ends its name | programlife P4, L11, budgets P4 | 75% | Ties Dec 48, 63, topic `timers`. |
| D96 | (r10) Answers written only after confirm; first write wins; a dropped `IdReused` second entry leaves a trace line | programlife P5, L7, L8 | 80% | None. |
| D97 | (r10) Stamp each answer by pid, not by start id | programlife P8 | 60% | Conflicts versioning P4 (C53). Dec 68. |
| D98 | (r10) Every case of a union output carries `answer` or `progress`; refused unmarked at the author's door; read as `answer` with one warning at the reader's door; State-default inference only as a hint | outputkinds P1 to P3, delivery P2, compose finding 8 | 75% | Refines Dec 3 (C1). Dec 67. |
| D99 | (r10) Mark evolution rows: answer to progress holds if routed, progress to answer holds, a starting-case change fits, an old entry keeps its life's mark | outputkinds P4, versioning | 75% | Extends D80 (with C50's meter rows). |
| D100 | (r10) One checker rule for a route on a `progress` case, an error naming the declaration (merge `route-on-progress` and `progress-not-answer`) | outputkinds P5, delivery P5 | 65% | None. |
| D101 | (r10) Enforcement tiers `claim`, `lease`, `host-sends`, chosen by host and caller, printed per step with `asked` and `opened` | hostgrant P1, P8, caprouting P5 | 75% | Changes caprouting P5's last row. Dec 69. |
| D102 | (r10) A guarded need is served only at `host-sends`; a lease cannot be tied to one vouched message | hostgrant P2, security P4 | 75% | Dec 69. |
| D103 | (r10) Split Dec 50: grant minted at start; a lease drawn per (run, step, round) and revoked at step end or stop | hostgrant P3, P4 | 70% | Dec 50, 70. C54. |
| D104 | (r10) The closing recipe (empty env, no network but one door) as a host feature, with a conformance test that tries to cheat | hostgrant P5, P6 | 55% | AGENTS.md "standard tools first". New topic `closing`. |

## Contradictions and open questions

- **C1 to C9, C13, C23 (low stakes or settled).** Field map spelling and step separator: for the trial. Hash in short
  errors; replies per input; cost of hearing; same key other body; durability unit: settled by ledgercursor. C8 pin
  versus evolve: split by versioning (Dec 57). **C1 unmarked case default: settled by flow-outputkinds.md** (none at the
  author's door, `answer` at the reader's door). flow-delivery.md line 32 ("nothing is lost by forgetting a mark") and
  the compose `answers: [...]` list stay right only for readers; authors must now mark every case.
- **C10. The reserved list on page 1.** Seven words, plus `broke` (round 8), plus `over` (round 9). The trial must test
  the count. Round 10 adds no word: `down` keeps its name with a narrower meaning.
- **C11 to C38, one line each.** C11 a planner's flow is a start. C12 taint versus learnability. C14, C15 punning and
  args. C16 unrouted answer warning or error (Dec 14); outputkinds P2 makes an unmarked, unrouted case a warning only.
  C17 to C19 quieting, a person's cases, case lists by arg (Dec 21). C20 `format` settled. C21, C22, C24, C27
  overlapping rounds; "catalog"; key lasts one start; warnings only with no errors. C25 gate and race payloads. C26 `$`
  on a family key (Dec 29). C28 two meanings of `needs` (Dec 34). C29 "first of" (Dec 33, 52). C30, C31 syntax errors
  hide nothing; missing-token word. C32 validator view strict. C33 script recursion (Dec 43). C34 templates (Dec 40).
  C35 private names per call. C36 relax guard or rule. C37 author role taint (Dec 47). C38 switch off a stalling flow
  (Dec 48).
- **C39 to C45 (round 8).** C39 family widths: familycutoff over patterns. C40 a need's object a pattern or a whole
  value: **flow-hostgrant.md P7 settles toward whole values** (GitHub's mint cannot hold a pattern; narrower limits are
  the host's door or a standing branch rule), Dec 49. C41 two meanings of `hints`: pick one. C42 family over an answer's
  list versus needs from args. C43 reserved answer in a count gate: `broke` (Dec 51). C44 code prefix `fabsh/` versus
  `flow/` and `program/` in several files, round 10's included (Dec 56). C45 a fast gate's end can flip by arrival order.
- **C46 to C50 (round 9).** C46 money literal: integer plus a `format` word, spelling to the trial. C47 editing a live
  run: `migrate` in v1 or not (Dec 64). C48 one `limit` or three cap answers (Dec 58). C49 written or derived run cap,
  touching the owner's open "one cap per run" (Dec 60). C50 meters in the digest but not in the evolution table: add
  rows (a new meter holds, a dropped one fits); D99 adds the mark rows beside them.
- **C51. Who owns a share across lives: mostly settled by flow-programlife.md lesson 10.** Restarts never overlap (the
  next pid is minted only after the policy and the wait), so a money share per name is safe against restarts. A
  takeover is the one overlap: it keeps the pid and is fenced by the journal (`TakenOver`), not by the share. Open: the
  takeover laws were not read (new topic `takeover`).
- **C52. When the `owed` fact is there (new, corrected in place).** flow-branchfail.md trace 1 row 2 assumed the flow
  reads `owed` when it hears a life end. The registry queues `down` under its lock and appends `exited`, then `owed`,
  after it (checked in `registry.ts` this round). Row 2 now waits for the fact.
- **C53. Stamp an answer by start id or by pid (new).** flow-versioning.md P4 says "add the start id"; flow-programlife.md
  P8 says the start id is the same across restarts while a restart may load a newer digest, so stamp by pid. Research
  against research. Lean programlife, 60%, if a restart can load new code on a sleeping host (Dec 68).
- **C54. Check at use is a property of the design or of one tier (new).** flow-security.md (check at use, not at start)
  and flow-caprouting.md P4 rule 3 (a send outside the grant is denied) read as design-wide. flow-hostgrant.md P3, P4: they
  hold at `host-sends` only; at `lease` a revoked caller's token lives up to an hour unless the host tracks and revokes
  leases. Lean hostgrant, 80%: state the rule per tier.
- **C55. Effect programs and `needs` (new, an agreement made explicit).** flow-hostgrant.md reads the Program glossary as
  "a Tool is code the program's own process runs", so raw `fetch` in an Effect program bypasses `needs` like Python
  does. flow-caprouting.md's "proved" rows never claimed otherwise, but D71's "needs coverage" reads stronger than it is.
  D101's tier column fixes the wording.
- **C56. `broke` reports an ended name, not a failing step (new).** flow-programlife.md trace B: a step that dies once
  per message and passes on its rerun resets the policy count and never ends its name, so `broke` never fires and only
  the round's `timeout` ends it. flow-branchfail.md presents `broke` as how a failing member is reported. Both hold;
  the end line must show restart records (D95). Ties Dec 48 and 63.
- Open, not yet contradicted: `not_started` leaves the facts stream empty, so only the start's answer carries it
  (programlife P7); catch-up merges several lost steps into one `shown` entry, so a gate may see one move, not two
  (programlife L9, needs a test); a mark can be wrong and no rule catches it (outputkinds row 5); whether authors mark
  every case `answer` to be safe (outputkinds P6, a $0.10 to $0.40 trial); a cold input that keeps only the newest
  (outputkinds Q4); GitHub's installation rate limit is shared, so a noisy program starves other runs (hostgrant);
  `git push` and GraphQL hide refs from a door that checks paths (hostgrant P6); retry one member or the round; who
  may write `answers/<name>`; D1's runner host waits on ticket 3345, and today's Cloudflare runner has no supervision,
  so per life and per name are the same there (programlife L12); no undo word; a `flaky -> c.check` route resends the
  same key, so CI never reruns; ghost text from a model (under 50%).

## Decisions for the owner

Each is a yes or no question with a lean. None is decided here; a settled ruling is never overruled by research.
Reasons are in the rows above, the files and git history.

Decisions 1 to 64, one clause each (question, then lean):

- 1 to 4. Parent hears every answer through a cursor over an answers stream: yes, 85%. Keep 1765 and 2126 with
  writer-side edges: yes, 70%. Declaration lists which cases are answers, no default: yes, 75% (round 10: read it as
  "marks every case", Dec 67). Input declares a key hashed with the start, `KeyConflict`: yes, 80%.
- 5 to 10. Refuse two routes into one input from one AND split: yes, 85%. Flow logic a pure function, memory in States:
  yes, 80%. Freeze no spelling before the trial: yes, 80%. Pin each run to its flow data hash: yes, 75% (Dec 57 refines).
  One reserved list no program may declare: yes, 80%. No field holds a line, flow data, program, case or process: 85%.
- 11 to 16. A script's `needs` inferred: yes, 70%. Hold taint until the red-team trial: yes, 75%. A shell line is one
  run: yes, 55%. Unrouted card answer a tier 2 error: yes, 70%. Keep the settled `args` line: yes, 75%. "No shortcuts"
  forbids `{ reason }`: yes, 80%.
- 17 to 26. A person's reply input refuses every route: 80%. Escalation inside the person step: 60%. A `timeout` never a
  yes: 75%. A dead round closes its asks: 75%. Literal case list as an arg: no for now, 60%. A break is a new full name:
  75%. Saved flows hold full names and digests: 85%. Dictionary the checker never reads, words on `format`: 80%, 75%.
  One coordinator, three run ends: 85%. "Catalog": 90%.
- 27. **Copy tryout3's harness (about 740 lines, in a scratch folder a reboot clears) onto the prototype branch, then
  run the pilot at $0.20 to $0.56?** Yes, 85%. Every agent-side decision waits on it. Needs a key and the copy.
- 28 to 38. `met` carries shared fields plus keyed `answers`: 75%. Family key with `$`: 50%. Declarations name a
  language version: 80%. `unstated-meaning` warns: 70%. One `visible` function: 75%. "First of" is first heard: 75%.
  Rename runtime requirements so `needs` keeps security's meaning: 60%. Resilient parser: 80%. Spans with an end and a
  flow-data path: 75%. Hash over a normal form: 70%. Publish only `format`: 75%.
- 39 to 48. `examples` with `example-misfit`: 80%. Templates embed only plain values: 70%. End line counts reserved
  answers: 70%. Cycle caps by deleting capped routes: 80%. No script recursion: 70%. Private names per call: 65%.
  Builders are combinators: 75%. Red-team $0 layers first: 85%. Origin by author role: 65%. A flow that stalls over and
  over switches itself off: 50%.
- 49 to 56. A need is one permission word on one object, filled whole, no patterns: yes, 75% (round 10 raises to 80%:
  hostgrant P7, a token cannot hold a pattern). A run's grant minted at start binds every send: yes, 80% (round 10:
  split it, Dec 70). Count gate end `broke`: 70% (narrowed by Dec 65). A reserved answer never wins a race: 75%. A host
  profile of permission words: 65%. No auto withdraw in v1: 60%. Family widths from gates: 80%. Confirm `fabsh/`: 70%.
- 57 to 64 (round 9). Two pins, hard on flow data and soft per declaration: yes, 75%. Three cap answers `limit`,
  `timeout`, `over`: yes, 60%. Money arg move-only, share owned by the name: yes, 70% (round 10: restarts never overlap,
  so the share is safe against restarts; takeover open). Checker derives the sends bound, a written `moves` only lowers
  it: yes, 65%, touches the owner's open "one cap per run". Text is the truth, read-only graph first: yes, 85%. A
  spelled hole `_`: trial arm only, 60%, **touches the settled "no shortcuts" ruling**. A held step waits only as long
  as `--hold`, default zero: yes, 55%. `migrate` in v1: no, 55%.

New this round:

65. **Does the reserved `down`, and so the gate end `broke`, mean "the step's name ended", read from the facts stream
    after the restart policy decides, never one life's death?** Yes, 85%. Why: a monitor fires per pid, before the
    policy is asked, and its message cannot say "restart owed" (checked in `registry.ts` and in the repo's monitor
    tests); a `noproc` reads the same for owed and ended names. Price: a round waits for the whole restart wait, and a
    flapping step never reports `broke` (C56). Narrows Dec 51, touches no settled ruling.
66. **Add a public fate read and a decision wait to `@kalfa/program`, shared with `send`, and pin the order as a law?**
    Yes, 80%. Why: the flow's host sleeps and cannot keep monitors (issue 3345), and `send` already has the loop. Cost:
    about 250 lines, 8 to 12 agent hours. Adds to decision 0065, removes nothing.
67. **Must every case of a union output carry `answer` or `progress`, refused unmarked at publish, read as `answer`
    with one warning when a hand-written declaration lacks it, and never inferred from the State's default?** Yes, 75%.
    Why: OpenTelemetry, tokio and Akka offer no unmarked form; Kafka, MQTT and ROS 2 make "every value" the default; the
    compose test's inference was right for 5 of 9 programs (checked in `results.md`), wrong for all 4 Python ones. JSON
    Schema says unknown keywords "SHOULD be treated as annotations" (checked), so the mark costs other validators
    nothing. Cost: about 220 lines, 5 to 7 agent hours. Refines Dec 3; answers the settled notes' open item "does the
    program mark them, or does the line decide?" with "the program". Run outputkinds P6's $0.10 to $0.40 trial first.
68. **Stamp each answer by pid rather than start id?** Yes, 60%. Why: a restart keeps the start id but may load newer
    code, and the pid is what matches a digest's life. Cost: one field in the writer, about 40 lines. Settles C53.
69. **Print an enforcement tier per step and need (`claim`, `lease`, `host-sends`), chosen by host and caller, and
    serve a guarded need only at `host-sends`?** Yes, 75%. Why: a GitHub token's finest grain is repository times
    category for an hour (checked: the mint body has only `repositories`, `repository_ids`, `permissions`), and
    `pull_requests: write` that lets a step comment also lets it approve (checked in GitHub's permission table). Cost:
    about 740 lines with tests, about 14 agent hours, 150 of them shared with caprouting P9.
70. **Split Dec 50: the grant is minted once at start and never grows, and a lease is drawn per step and round and
    revoked at step end?** Yes, 70%. Why: a run-long token outlives a revoked caller by up to an hour, which breaks
    check at use (C54). Price: a live-lease store and one revoke call per lease.

## Queue log

Rounds 1 to 4: done `delivery`, `patterns`, `usability`, `shells`, `agents`, `security`, `tryout`, `hitl`,
`ecosystem`, `choreography`; dropped `durable`, `plan9`. Round 5: done `cwl`, `ledgercursor`, `tryout2`; added
`tryout3`, `gatepayload`. Round 6: done `meaningcarrier`, `parsing`, `tryout3`; added `normalform`, `diagplace`. Round
7: done `enduser`, `algebra`, `redteam`; added `familycutoff`, `templates`, `recursion`, `autooff`. Round 8: done
`caprouting`, `branchfail`, `familycutoff`; added `programlife`, `hostgrant`. Round 9: done `interactive`, `budgets`,
`versioning`, six claims held, one cross-reference corrected; added `migratememory` (7), `editorlib` (6), `timers` (5).

Round 10 (2026-12-08):

- Done: `programlife`, `outputkinds`, `hostgrant`. Six claims checked against primary sources:
  - programlife: `outputs.ts` turns `IdReused` into `Effect.void`, and `checks.ts` `decide` answers `Resent` only for
    the same type and equal body, else `IdReused` (held). `registry.ts` fires monitors in `exited` under the lock and
    appends the `exited` fact after it in `tellEnd`, with `owed` or `ended` later in `decided` (held).
  - outputkinds: the compose `results.md` table (`start` right for 5 of 9; the misses are ci, budget, meter, alert,
    friend C's Python programs) and JSON Schema Core 4.3.1, "Unknown keywords SHOULD be treated as annotations" (held).
  - hostgrant: GitHub's OpenAPI mint body has exactly `repositories`, `repository_ids`, `permissions`, a one-hour life
    and up to 500 repositories, with 57 permission names (held). The permission table's counts did not hold: `contents:
    write` has 38 distinct write routes (30 needing no other permission), not 32, and creating a ref or a release is
    listed with an extra permission; `pull_requests: write` has 19 write routes on `pulls`, not 18. Merge and
    submit-a-review sit where the file said. Corrected in place; the conclusion stands.
  - One earlier file corrected: flow-branchfail.md trace 1 row 2 (C52).
- Added `takeover` (6): whether a takeover's older copy can append an output after the newer one, and what that does to
  first-write-wins, pid stamps and the money share (C51, Dec 68, D96).
- Added `closing` (6): whether a laptop and a CI box can close a Python or Go child's world, so `lease` and
  `host-sends` are honest tiers in v1 (D101, D104, Dec 69).
- Raised `timers` 5 to 6: programlife P4 shows a round deadline is the only bound on a flapping step, and a lease
  expires on GitHub's clock.
- Raised `autooff` 4 to 5: programlife trace B (a flapping step never ends its name) is the concrete case for Dec 48.
- Not added: the outputkinds marking trial (P6). It is a model run that waits on a key, like Dec 27 and 46.
