---
summary: The running index of the flow language research: what each file answers, the lessons several fields reach on their own, the design changes they propose, the contradictions between files, the yes or no decisions waiting for the owner, and the topic queue, kept up to date by each cross-check round.
---

# Flow language research: the running index

The flow language is `@kalfa/flow`: grammar, parser, checker, flow data, flow runner and TypeScript builders. Its shell
program is fabsh. The bar and the settled rulings are in the
[working notes on 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). Every spelling in
these files is a placeholder. Updated in cross-check round 2, 2026-12-08.

## Answer so far

1. A flow is routes on named answers over long-lived steps. Answers are a closed, declared set and a route block must
   cover them. Round 2 adds a second reason from security: a closed answer is the only safe door out of a step that
   read outside text, so the same rule blocks prompt injection (prior art, types, patterns, agents, security).
2. A route fits when the shapes fit structurally, with a field map on the route and a `format` word per field. Each
   program publishes its declaration as JSON; that JSON is the contract, outside any one host runtime (types, compose,
   shells). The `format` word also marks a sink that outside text may not reach (security).
3. The whole line is checked before any step starts. Program names, route targets and case names are literals; `$arg`
   is a value, never spliced into the line. Shells, agent frameworks and prompt-injection work reach this on their own.
4. The flow must hear every answer, not only the newest: a cursor into the child's output stream on the Ledger. This
   changes the letter of 0121 and needs a ruling (delivery, patterns; agents confirm the join half).
5. A repeat is guarded by a key the input declares; the runtime promises "effectively once" (effect-workflow, delivery,
   agents).
6. Joins need rounds keyed by the push; two routes into one input after an AND split are refused. Four agent frameworks
   ship the unkeyed join and its bug (gates, patterns, agents).
7. Every failure and every cap is a reserved, routable answer. The list is now seven: `down`, `timeout`, `error`,
   `limit`, `gap`, `stalled`, `denied` (C10).
8. The flow's logic is one pure function; that one function gives the checker's search, replay and fork (patterns,
   agents). A run carries its caller's rights, checked at each send, never its author's (security, 0029).
9. Learnability is a test: a timed first-contact trial for people and agents, now with a from-bash page and a security
   round as arms. Spellings stay open until then (usability, shells, security).

## Files

- [flow-line-prior-art.md](flow-line-prior-art.md): shells, regex, jq, process calculi, statecharts. Answer: the line is
  new ground, its parts are not; answers closed and routed, names not positions, loops capped.
- [flow-types.md](flow-types.md): typing routes across authors. Answer: structural fit from published declarations, an
  explicit field map, opposite evolution rules for inputs and outputs, blame at run time.
- [effect-workflow.md](effect-workflow.md): Effect's Workflow and Entity. Answer: keep the runner on `@kalfa/program`;
  an input declares a key; once per life is a keyed `started` message.
- [flow-gates.md](flow-gates.md): counts, fan-out, races, withdraw. Answer: one idea, the round; a count gate with `met`
  and `unmet`; late answers dropped; found the multi-merge bug.
- [Composition test README](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md):
  5 route rules, 28 ideas, 3 authors. Answer: S5 got 26 of 28; Haiku and Sonnet wrote correct lines from 29 lines.
- [flow-delivery.md](flow-delivery.md): delivery between long-lived processes. Answer: a cursor per child plus a doorbell,
  a declared input key, answer versus progress per case, a `gap` answer, "effectively once".
- [flow-patterns.md](flow-patterns.md): the 43 workflow patterns. Answer: 12 said today, 15 by gates, 13 refused, 3
  open; a three-tier checker; every cycle capped; a `stalled` end.
- [flow-usability.md](flow-usability.md): learnability. Answer: test first contact with a timer; "and" is the hard part;
  errors stand alone, use sheet words, flag hint safety.
- [flow-shells.md](flow-shells.md): modern shell design. Answer: the waist is exterior (published JSON); one declaration
  drives check, completion and hints; parse all before running; a habit-error table; no modes; `describe` and `explain`.
- [flow-agents.md](flow-agents.md): nine agent frameworks. Answer: refuse more than copy; copy graph as data pinned by
  hash, caps as named answers at three levels, a person as a typed step, replay as a fold; refuse model-picked routes,
  shared state with reducers, unkeyed joins and resume by position.
- [flow-security.md](flow-security.md): capabilities and prompt injection. Answer: no ambient authority; `needs` and
  `reads` in declarations; text never selects a route; two-point taint with a person's passkey proof as the only
  endorsement; the runner is the wall, the checker a seat belt.

## Lessons several fields agree on

Ranked by how many fields reach them on their own, then by how much they change the design.

1. **Answers are a closed, declared set, and every case has a route.** Prior art (occam, GStreamer), compose (finding
   8), agent frameworks (MAF's required `Default`, CrewAI `Literal`, Claude SDK result subtypes, A2A task states),
   shells (es "rich" return values; exit codes as the failure), security (dual LLM: only a fixed category set leaves a
   quarantined model; information-flow capacity). Files: prior-art, delivery, agents L8, shells L3, security L4. Now the
   strongest result: five fields, two different reasons (correctness and safety).
2. **Fix the plan before running; nothing computed at run time picks a step.** Shells (Nushell parse-then-run, no
   `eval`; xonsh's mode guess as the failure), agents (LangGraph cannot check reachability because of run-time `Send`;
   model-picked routes refused), security (CaMeL fixes control flow before reading untrusted data; GitHub's "pass as a
   value" fix). Files: shells L4, P4; agents L2, L8; security L3, P3. New this round, three fields.
3. **A route fires once per new answer, and no answer is lost.** Stream processing, control systems, audio dataflow,
   workflow theory, prior art. Agents add LangGraph's append reducer and MAF's per-source lists. Files: delivery,
   patterns P8, prior-art L3, agents (where it touches).
4. **Every answer names its subject (the push); a decision uses answers about one subject.** Raft terms, code review,
   the generalised AND-join, the bounded search, and now four agent frameworks that lack it (MAF fan-in trace). Files:
   gates, patterns, delivery, compose finding 6, agents L6. Security adds: a person's proof covers one message, so one
   push (0073).
5. **Every cap is a named answer a route can take.** Regex engines, Step Functions, soundness theory, agent SDKs
   (Claude's `error_max_turns`, DSPy `Refine`); none caps per route. Files: prior-art L5, patterns P2, gates, agents L3.
6. **Nothing fails silently; one error rule, no mode switch.** Shells (`set -e` rules, Oils' two promises, Murex's two
   switches), prior art (jq, Kubernetes `410 Gone`), agents (Inngest's silent cap, cap as exception). Files: prior-art
   L6, delivery P4.7, patterns P4, shells L3 and P6, agents L3.
7. **The input author declares what makes two messages the same.** Effect `primaryKey`, Stripe, Restate, Temporal,
   LangGraph "at-least-once". Files: effect-workflow, delivery P3, agents L7, agents P3 (asks keyed).
8. **Two writers into one slot after a split are a defect.** BPMN lint, Woflan, notation research, the gates trace,
   LangGraph's `INVALID_CONCURRENT_GRAPH_UPDATE`. Files: gates, patterns L2, usability, agents L6, agents P5.
9. **Meaning words on fields stop wrong binds, and also stop tainted text.** Compose S5 (`git.commit` never where
   `git.branch` goes), PowerShell's ByPropertyName as the failure, Trusted Types and Perl taint as sinks. Files: types,
   compose, shells L7, security L7 and P4. Cost noted by security: a missing `format` is now also a missing guard.
10. **The declaration is the single source for check, completion, hints and agent prompts.** Nushell externs,
    PowerShell `ValidateSet`, A2A skill `description`, OpenAI `handoff_description`. Files: shells L2, agents P8,
    compose. Each case and arg gets a one-line description.
11. **Only declared, mapped fields cross a route.** Claude SDK subagent isolation, OpenAI's history leak as the failure,
    capability "pass handles, not names". Files: agents L11, security L1, types.
12. **Errors stand alone, name both ends, carry hint safety.** rustc, Elm, Nushell's coded habit errors, fish's law of
    discoverability, MAF's validator kinds. Files: types, usability P5, shells L5, agents P5, security P6.
13. **Check the runner's own step function, not a copy; reuse it for replay.** AWS TLA+ experience; LangGraph replay
    re-runs steps and costs money. Files: patterns L7, effect-workflow, agents L7 and P4.

## Design changes proposed

| # | Change | Supported by | How sure | Settled ruling it touches |
| --- | --- | --- | --- | --- |
| D1 | A parent hears a child through a cursor; newest wins only for the wake | delivery P1, patterns P8, prior-art L3 | 80% | Conflicts with the letter of 0121 and 3507. For the owner (decision 1). |
| D2 | A route fires once per `(route, revision)`, not on `Stream.changes` | delivery L6 | 75% | Conflicts with the records rule from 1765 and 2126. Decision 2. |
| D3 | Each output case is marked answer or progress | delivery P2, compose 8, prior-art L1, security L4 | 70% | Answers an open item. |
| D4 | An input declares its key; same key, other body is refused | effect-workflow, delivery P3, agents P3 | 80% | None. |
| D5 | Rounds keyed by subject; count gate `N of (...)`; family steps read through a gate | gates, patterns, agents L6 | 80% | Extends the open gates item. |
| D6 | `&` only splits; every join is a gate; `merge-after-split` is an error | patterns, gates, agents L6 and P5 | 80% | Narrows the BPMN gateway tryout. Decision 5. |
| D7 | Three checker tiers; tier 2 searches the runner's step function | patterns P1, P5 | 75% (65% budget) | Needs the pure-function leaning ruled. Decision 6. |
| D8 | Reserved answers: one list of seven, programs may not declare them | delivery, patterns, security P3.4, agents P2 and P6 | 80% | Answers the open item on runtime messages (sender class). Decision 9. |
| D9 | `@kalfa/diagnostics` gains trace, numbered labels, hint safety in words | patterns P7, usability P5, shells L5, security P6 | 75% | Fits "serves every need". |
| D10 | First-contact trial before spellings freeze; arms add a from-bash page and a security round | usability P1, shells P7, security | 80% | None. |
| D11 | Drop the `{ spent }` shorthand | usability P4, agents P2 | 85% | Agrees with "no shortcuts". |
| D12 | A person is a program: typed ask, closed replies, keyed asks, a required timeout case; operator answers are logged and need the step's permission | agents P3, patterns P9, security P4 | 65% | Fits "`@name` is a person". Topic `hitl`. |
| D13 | Static names: program, target and case are literals; reserved words cannot be program names; a habit-error table | shells P1, P4, L8; security P3.2 | 85% | Fits "`$ticket` reads an arg". |
| D14 | Completion is `complete(declarations, text, cursor)`, from the parser's expected-token set; `describe` and `explain` share the error printer | shells P2, P3 | 75% (cost 50%) | None. |
| D15 | Args read by declared JSON type; no guess from spelling | shells P5, L6 | 80% | Fits `--name value`. Conflicts with agents' `5usd` (C9). |
| D16 | A run pins the hash of its flow data; changed declarations re-checked by evolution rules | agents P1, security P1 (`needs-grew`), types | 70% | None; settles C8. Decision 8. |
| D17 | Caps at three levels (route `max`, a step's turns as its own arg, a run's money as an arg with a money `format`), all ending in `limit { which, count }`; a money cap reads "at least" | agents P2, patterns P2 | 85% levels, 55% money | Fits caps as routed answers. Topic `budgets`. |
| D18 | Replay and fork are folds of the flow function over recorded answers; no step runs | agents P4 | 70% | Depends on decision 6. |
| D19 | Declarations gain `needs` (inferred from Tools) and `reads` (`none` or `outside`); a new need is breaking | security P1, P2 | 75% | Extends the variant A ticket. Decision 11 for scripts. |
| D20 | Untrusted text never selects a route: no field holds a line, flow data, program, case or process reference | security P3 | 85% | Touches 0029 hand-over (C11). Decision 10. |
| D21 | Two-point taint with a path rule; guarded needs behind taint need a person's passkey proof step; correlated quorum warning | security P4 | 60% | Interacts with the 15-minute bar. Decision 12. |
| D22 | A run carries its caller's grant, narrowed downward, checked at each send; `denied` is a reserved answer | security P2, P6 | 85% | Fits 0029, 0056, 0057, 0070. |
| D23 | A model step's parse failure ends in `error { kind: invalid }` after tries inside the program | agents P6 | 65% | None. |
| D24 | A guard is `&` plus withdraw, not a new word | agents P7 | 60%, untraced | Needs a trace against gates. |

## Contradictions and open questions

- **C1. Default for an unmarked case.** delivery: unmarked is an answer. Compose finding 8 and the settled notes: that
  default was wrong for 9 of 9 programs. Leaning: no default, the declaration lists its answers. Shells and security
  agree with listing. Topic `outputkinds`.
- **C2. Field map spelling.** flow-types: `b.fix(notes: ...)`; compose, usability, agents, security: braces. Usability
  flags a second meaning of `{`. Open, for the tryout.
- **C3. Step separator.** `|` (sketch, owner's line), `;` (compose prompt), one step per line (usability). Shells adds:
  Murex keeps `|` and `->` equal in meaning, so a separator choice must never change meaning. Open, for the tryout.
- **C4. Hash in the short error.** types prints it; usability cuts it; agents P1 adds a graph hash. Keep hashes in the
  long form only.
- **C5. Declared replies per input.** patterns P6 opt-in; types avoids behavior types. Open, low stakes.
- **C6. Cost of hearing every answer.** patterns: a queue per step. delivery: the output stream is the log, the cursor
  is one number. Agents: LangGraph and MAF keep a list per source in memory, cheap but wrong without a key. Leans to
  delivery. Topic `ledgercursor`.
- **C7. Same key, other body.** Refuse (delivery, Ledger, Stripe). Agreed across files; noted so it is not reopened.
- **C8. Pin versus evolve (new).** agents P1: any change in the graph hash refuses a resume. flow-types: compatible
  changes (a new optional output field, a new input case) are safe by the evolution rules. security P1: a new need is
  breaking (`needs-grew`). Leaning: pin the hash of the flow data only; when a declaration changes, re-check it by
  flow-types' rules and stop only on a breaking change. Topic `versioning`.
- **C9. Money literal (new).** agents P2 writes `--budget 5usd`. shells P5: an arg is read only by its declared JSON
  type, never guessed from spelling, and the settled notes want one syntax with no shortcuts. Leaning: `--budget 5`
  with `format` saying the unit.
- **C10. The reserved list (new).** shells names `error`, `timeout`, `down`; security's reserved-case rule names
  `error`, `timeout`, `limit`, `denied`; delivery adds `gap`, patterns `stalled`. None is wrong; none is whole. One
  list of seven, owned by `@kalfa/flow`. Open: is seven too many for page 1 (usability)? Likely only `limit` and
  `error` appear on page 1.
- **C11. A planner step whose answer is a flow (new).** security P3.3 refuses any field that holds flow data on a
  route. The settled notes and 0029 let an agent hand a flow over as data. They fit if a hand-over is a start by the
  agent as subject, outside any route, with the agent's narrower grant. Not a conflict with a ruling, but the owner
  should say so (decision 10).
- **C12. Taint versus learnability (new).** security's path rule taints a whole flow after one outside read, so many
  honest flows need a vouch step. usability's bar is 15 minutes, and page 1 has no security words. security itself
  rates the rule 60%. Topic `redteam` measures it.
- **C13. Durability unit (new).** agents L12: a cursor per child (delivery) or a checkpoint per super-step (LangGraph,
  MAF). Settled that the runner sits on `@kalfa/program`; the unit is open. Topic `ledgercursor`.
- Open, not yet contradicted: first contact with an already running child; whether a key needs the start id after a
  restart; whether family instances are interchangeable for the search; recursion and a critical section (3 open
  patterns); lines or data for agents (usability L12; 0029 stays); names across lines in the shell (shells Q1); field
  aliases on the receiver (shells Q2, lean no); a shared word list for `needs` across authors (security, open); a
  two-stage deadline `late` then `timeout` (agents P9, 40%); the cost of a Permissions check per send (security).

## Decisions for the owner

Each is a yes or no question. None is decided here; a settled ruling is never overruled by research.

1. **Amend 0121 (and 3507) so a parent hears a child's answers through a cursor, newest wins only for the wake?** Yes,
   about 80%. Three files and five fields say a missed answer is the bug; the Ledger already has the stream. About 200
   lines.
2. **Replace "a route fires when its field enters a case" with "a route fires once per answer revision"?** Yes, about
   75%. A rerun's second `green` is a real new answer that `Stream.changes` drops. Changes a rule from 1765 and 2126.
3. **Must a declaration list which output cases are answers, with no default?** Yes, about 70% (up from 65%: shells and
   security add reasons). Listing was right 9 of 9. One field, inferred for Effect programs.
4. **Does an input declare a key, and is the same key with another body refused?** Yes, about 80%. About 60 lines.
5. **Refuse two routes into one input from branches of one AND split, so joins happen only in a gate?** Yes, about 80%
   (agents found the bug shipped in four frameworks). About 50 lines. Narrows the BPMN gateway tryout.
6. **Rule the flow's logic a pure function with memory in States?** Yes, about 80% (up from 75%). It now buys three
   things: the checker's search, replay and fork with no step called (agents P4). Tier 2 about 350 lines; replay about
   200.
7. **Freeze no spelling of `|`, `&` or the field map until the first-contact trial runs once?** Yes, about 80%. Add two
   arms: with and without a from-bash page, and a security round. About 10 to 14 agent hours plus volunteers.
8. **Pin each run to the hash of its flow data, and on a changed declaration re-check by the evolution rules, stopping
   only on a breaking change?** Yes, about 70%. Why: a hard pin stops every long run on any harmless publish; no pin
   resumes under a changed graph (LangGraph's index bug). About 100 lines. Settles C8.
9. **One reserved answer list of seven (`down`, `timeout`, `error`, `limit`, `gap`, `stalled`, `denied`) that no program
   may declare, with runtime messages sent by a sender class programs cannot use?** Yes, about 80%. Why: a step cannot
   forge another's `down`, and it answers the open item on runtime messages. About 40 lines.
10. **No field on a route or arg may hold a line, flow data, a program, a case or a process reference, so an agent's
    hand-over (0029) is a start with the agent as subject, never a route's answer?** Yes, about 80%. Why: it is the one
    rule that makes "text never becomes a route" hold by construction. Cost: a planner step cannot feed a flow
    straight into a runner; it hands over instead. Touches how 0029 is used; ask.
11. **Does a script's declaration carry `needs` inferred from its steps, with no `needs` line on page 1?** Yes, about
    65%. Why: the settled rule says a script's declaration comes from its args line and route ends; inferring keeps
    that, and a pinned hash already stops a silent widening (`needs-grew`). Against: security prefers a declared line
    (Shill), so the checker can say "uses not in needs". About 160 lines either way.
12. **Hold the taint path rule and the vouch step until a red-team trial measures false alarms and attack success?**
    Yes, about 75% on holding; 60% on the rule itself. Why: the direction is sound but the rule may make ordinary flows
    noisy. Cost: about 10 to 14 agent hours, under $30 of model runs (estimate). Topic `redteam`.
13. **In the shell, is a line one run, so `as` names do not live across lines?** Yes, about 55%. Why: names that live
    across lines bring back xonsh's "meaning depends on history". Cost: an earlier run is reached by its run id. A
    session's feel is at stake, so this is a taste call.

## Queue log

Round 1 (2026-12-08):

- Done: `delivery`, `patterns`, `usability`. Added `ledgercursor` (8), `outputkinds` (7), `symmetry` (6). Raised
  `tryout` to 9, `hitl` to 8. Lowered `budgets` to 6, `hardware` to 5.

Round 2 (2026-12-08):

- Done: `shells`, `agents`, `security`. Cross-check verified six claims against primary sources (Oils exterior-first,
  Nushell `shell_andand`, MAF fan-in buffer, LangGraph interrupt matching and `response_schema`, CaMeL 77% and 84%,
  The Attacker Moves Second, 0073's one-message proof). All held. Added one limit to flow-agents (a JSON Schema
  `response_schema` is not validated by LangGraph). Replaced a person's handle in flow-security's examples.
- Added `versioning` (7): resuming long-lived flows when programs publish new versions. Settles C8, decision 8.
- Added `redteam` (7): a small prompt-injection and false-alarm trial on flows. Decides D21 and decision 12, settles C12.
- Added `caprouting` (7): capability routing between independently authored components (Fuchsia, WASI, UCAN). Decides
  the shape of `needs` across authors and decision 11.
- Raised `hitl` 8 to 9: agents P3, security's vouch step and patterns' operator override all wait on it.
- Raised `budgets` 6 to 7: agents found no system with a per-route cap or a typed money cap; D17's money half is new
  ground.
- Raised `parsing` 6 to 7: shells' completion (D14) rests on the parser's expected-token set after an error.
- Raised `interactive` 6 to 7: decision 13 needs it.
- Lowered `durable` 7 to 5: agents L12 shows the field points at Temporal, Restate, DBOS and Dapr, and the runner on
  `@kalfa/program` is settled; only the memory unit remains, which `ledgercursor` covers.
- Kept the rest.
