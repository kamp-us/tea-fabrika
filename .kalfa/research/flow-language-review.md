---
summary: "Systematic review of the flow language research: twelve fixed questions, 295 graded evidence rows, 51 claims checked at source (48 held); the answer is a small, closed, data-first language whose every ending is a named answer, with moderate certainty overall and 15 yes or no decisions left for the owner."
---

# The flow language: a systematic review

Written 2026-12-08. It answers twelve questions fixed up front, from the files of one night's research. Every spelling
below (`max`, `within`, `first of`, `stop open` and the rest) is a placeholder. Files of ours are linked by name; they
sit next to this one or on the research branch. [flow-language-index.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-language-index.md) stays as the per-file list.

## Answer first

`@kalfa/flow` should be a small, closed language over plain data. A line names steps and routes one step's named
answer to another step's input. The checker reads only the published JSON declarations, checks routes by structural
fit plus an explicit field map, and proves four graph facts before any step starts: every answer is routed, every cycle
crosses a capped route, no route is dead, and no AND split merges into a plain input. Every way a step can end is a
named answer, including the reserved ones the flow mints (`limit`, `timeout`, `down`, `error` and a few more), and an
unrouted one stops the run loudly. Every bound is written or derived, never defaulted to "forever". Deadlines are one
instant minted once. Joins, counts and races are one closed gate family that decides once, in the order the flow heard
the answers. Untrusted text can never pick a route, because routes fire only on closed, declared cases. Rights are
plain data compared by equality. The runner sits on `@kalfa/program`, not on Effect's Workflow engine.

How sure: **moderate** on all twelve answers. Each core rests on two or more agreeing A to C sources checked at the
source, but each answer also leans on parts backed only by docs, by our own small runs, or by nothing yet run. No person
has been tested, so the 15-minute bar is a goal, not a result.

## Method

**Twelve questions, fixed first.** The night's research left the design with open decisions and contradictions, listed
in the index. We turned them into twelve questions before looking at any evidence again, so the review covers the whole
design rather than whatever topic looked interesting next. They cover composition, delivery, gates, static checks,
budgets and time, errors, learnability, security, versions and names, people as steps, tools, and the runtime and spec.

**Sources.** About 45 research files written in one night (`flow-*.md` plus `effect-workflow.md`), the
[composition test](https://github.com/kamp-us/tea-fabrika/blob/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md),
our prototypes and tryouts, and 15 gap reads (`flow-gap-*.md`). The
[settled rulings](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431) were treated as fixed:
where an answer touches one, it is listed for the owner, never overruled. Evidence is a claim tied to one source, with
a grade. `flow-hardware.md` was read for its lessons; no new hardware read is proposed.

**Grades.**

- A: a formal result, a standard or spec text, or a proof.
- B: source code read, or a run (our prototypes and tryouts count, as small runs).
- C: a controlled empirical study (trials, measured user studies).
- D: official documentation of a system.
- E: a practitioner report, blog or talk.

**Certainty.** High when at least two independent A to C sources agree and the load-bearing claim was checked against
its source. Moderate when one A to C source, or several D sources, agree. Low when only D or E sources stand behind it,
or sources conflict.

**How claims were checked.** For each question, one agent mapped and graded the evidence already read and proposed gap
reads. The gap reads that mattered most were done. Then one agent per question re-read its three to five load-bearing
claims at the source (spec text, paper tables, code at commit `0a441d288`), wrote the answer and set its certainty.
Several of these agents ran small throwaway checks of their own: q03 enumerated 426 arrival orders, q04 timed the four
graph checks, q01 ran an Effect schema export.

**Counts.**

| Step | Count |
| --- | --- |
| Questions mapped | 12 of 12 |
| Evidence rows graded | 295 |
| Gap reads proposed | 35 |
| Gap reads done | 15 |
| Gap reads not done | 20 |
| Questions answered | 12 of 12 |
| Load-bearing claims checked | 51 |
| Claims that held | 48 |

The 20 gap reads not done: stepowner, bridgeprior, firstcontact, joinmenu, unroutedsev, tier2scale, deadletter,
personbar, senderauth, regrant, firstfetch, secondhost, capshape, fixforagents, behaviorpin, nudges, viewsa11y,
renamealias, chattyrate, gatelearn.

The three claims that failed, each now marked "corrected in review" in its file:

- A bare "wrong, fix it" does help a model where the code was run (Self-Debug). Fixed in
  [flow-tryout2.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout2.md).
- The grammar-prompting gain comes from the model writing a small grammar per answer, not from pasting the grammar.
  Fixed in [flow-usability.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-usability.md).
- Reedline does not drop a stale completion; it keeps it on screen. Fixed in
  [flow-interactive.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-interactive.md).

**The honest history.** The night's run was a rolling search. Each round took the next topic from a queue, and the
queue drifted toward narrow topics (editor libraries, hardware gates, one-off tryouts) while open design decisions
waited. The index grew to 320 lines over 15 rounds, long and uneven, with contradictions found but not settled. This
review re-mapped the same files against fixed questions, read only the gaps that blocked an answer, and settled most
contradictions with a source or a run.

## Answers

**q01. Composition across authors.** A route checks from the two published JSON declarations alone, by width and depth
fit. The line author bridges a rename with an explicit, total field map on the route; a real conversion needs an
adapter program. Meaning rides on a `format` word compared by equality; never nominal types, brands or name guessing.
Certainty: **moderate** (high on fit, map and JSON contract). [flow-q01-composition.md](flow-q01-composition.md)

**q02. Delivery.** A flow hears every answer of each child through a cursor; newest-wins stays only for progress. The
runtime promises at-least-once delivery and effectively-once effects, never exactly-once. The input's author declares
the key fields; same key with another body is a typed refusal; a key guards for one start of the target.
Certainty: **moderate**. [flow-q02-delivery.md](flow-q02-delivery.md)

**q03. Gates.** Rounds come first: a new round key closes the old round, and a late answer is recorded, never routed.
One closed gate family (all of, N of, first of) decides once. `met` and `unmet` decide at once; `broke` waits for every
member, which made the end independent of arrival order in all 426 orders tried. Cancel is an opt-in request.
Certainty: **moderate**. [flow-q03-gates.md](flow-q03-gates.md)

**q04. Static checks.** Tier 1 proves four graph facts from flow data in well under a millisecond: every answer
routed, every cycle crosses a capped route, no dead route, no multi-merge. "Every run can end" is a tier 2 bounded
search with three verdicts. Capped cycles alone do not bound a run, so a run-wide bound is still needed.
Certainty: **moderate** (tier 1 set high). [flow-q04-static-checks.md](flow-q04-static-checks.md)

**q05. Budgets and time.** Three things run out (a route's count, time, money), each ending in its own reserved answer.
No bound means refused. The checker only counts; the runner enforces time with Program's durable timer, one instant
minted once. Money is enforced only by whoever holds the meter. Certainty: **moderate**.
[flow-q05-budgets-time.md](flow-q05-budgets-time.md)

**q06. Errors.** One diagnostic per mistake through `@kalfa/diagnostics`, `fabsh/` codes, places with an exclusive end,
and a safe `fix` kept apart from `suggest`. At run time every ending is a named case, only the flow mints reserved
answers, an unrouted one stops the run, and blame lands on the writer. Certainty: **moderate** (range shape and stop
rule high). [flow-q06-errors.md](flow-q06-errors.md)

**q07. Learnability.** Words for ideas and one mark per meaning; a page 1 of about 30 lines and 15 rules, each with an
example. Messages give place, cause and a fix typed by safety. Measure models by flow data over at least 3 sheet
layouts; measure people with a placebo-controlled timed test. Certainty: **moderate** (low for the person half).
[flow-q07-learnability.md](flow-q07-learnability.md)

**q08. Security.** Untrusted text cannot pick a route, by grammar, since routes fire only on closed declared cases.
Rights are a permission word plus an object, compared by equality. The grant is minted once and only narrows; each send
must pass the grant and the host's check now. A person's vouch forces a look but does not stop an attack.
Certainty: **moderate**. [flow-q08-security.md](flow-q08-security.md)

**q09. Versions and names.** A publish touches no run. A run hard-pins its flow data by sha256 over RFC 8785 bytes, and
each step soft-pins its declaration digest. Hosts roll code under a waiting step, so the check fires on wake too. On a
mismatch, hold for a bounded time, never kill. Short names resolve through a `uses` table and a lock.
Certainty: **moderate** (low on hold length and discovery). [flow-q09-evolution.md](flow-q09-evolution.md)

**q10. People.** A person is an ordinary program, the stock `ask`, with a `reply` door no route can reach. Answers are a
closed list; "no" is a route, not a failure. Every ask states its end; past it, `timeout`, which never means yes.
Escalation lives inside the asked party. Certainty: **moderate**. [flow-q10-people.md](flow-q10-people.md)

**q11. Tools.** Three truths, one per moment: the text while authoring, the checked flow data for a run's definition,
the append-only record for its history. Everything else is derived: a never-failing parser, one stamped analysis
feeding every view, a read-only graph first. Replay is an audit tool, never part of boot.
Certainty: **moderate**. [flow-q11-tools.md](flow-q11-tools.md)

**q12. Runtime and spec.** The runner sits on `@kalfa/program`. Steps are long-lived processes the flow monitors and
never links to; `down` is read from the facts stream; every wait has a deadline. The spec has five parts (rules, ABNF,
JSON Schemas, a code registry, JSON cases), and a second independent host is the acceptance test.
Certainty: **moderate**. [flow-q12-runtime-spec.md](flow-q12-runtime-spec.md)

## Lessons three or more questions reach on their own

1. **Hear every answer, not only the newest.** Delivery (q02), gates (q03), deadlines (q05), people (q10) and the
   runtime (q12) each need it: per-round counting, the due rule and the drain rule all break if a `green` can be
   replaced by `running` before the flow reads it. `flow-hardware.md` reaches the same point from ready-valid
   handshakes. This is the open question after 3507 in the settled notes, and the strongest finding of the review.
2. **Every ending is a named answer, and an unrouted one is loud.** q04, q05, q06, q07 and q10 all land on closed,
   named endings (`limit`, `timeout`, `broke`, `error { kind }`) and refuse a silent drop. Step Functions does the
   same; BPMN's silent "unresolved" case is the one to avoid.
3. **No bound means refused, never "forever".** Caps on cycles (q04), deadlines and budgets (q05), person asks (q10)
   and every wait (q12) reject a missing bound. WS-BPEL4People's default of infinity is the failure all of them cite.
4. **Mint once, decide once, in record order, and save the decision.** Deadlines are one instant minted once (q05,
   q10, q12). Gates decide once and save it (q03). A reply that reached the Ledger by `due` beats a timeout heard late
   (q05, q10). The record is written before the sends (q11, q12).
5. **Plain data compared by equality, never guessing.** `format` words (q01), permission words (q08), full names and
   digests (q09), keyed JSON Pointers as one identity (q11), and sha256 over RFC 8785 bytes as the pin (q09, q11,
   q12). Patterns, prefixes, name guessing and nominal types are refused everywhere.
6. **Wait, monitor, never kill or link by default.** The flow monitors steps and never links (q03, q12), holds a
   mismatched step instead of killing the run (q09), and ends its own steps when it ends (q03, q12).
7. **The entry step still goes by position.** q07, q11 and q12 each found that "the first statement is the entry"
   clashes with the settled "nothing goes by position". None overruled it.
8. **People are the unmeasured half.** q07, q08 and q10 each rest the person side on specs and outside studies, with
   zero people tested here.

## The design these answers add up to

Costs are estimates from the files unless marked measured; nothing below was built.

| Item for `@kalfa/flow` | Certainty | Cost |
| --- | --- | --- |
| Checker reads only published JSON declarations; width and depth fit; explicit total field map on a route, written whole into flow data (q01) | high | part of the checker |
| `format` words compared by equality; missing word warns (q01) | moderate | small, inside the fit check |
| Answer and progress marks on output cases; unmarked counts as answer (q02, q06) | moderate | one field in the declaration |
| Per-child answer cursor in the flow's States, answers on their own stream, saved ring (q02) | moderate | about 24 rows per answer (paper number) |
| Author-declared keys; resend quiet, changed body a typed refusal; key scoped to one start (q02) | high on keys, moderate on scope | small; the Ledger already decides Resent and IdReused |
| Rounds keyed by the push; late answers recorded with a reason, never routed (q03) | high | inside the gate work |
| One gate family: all of, N of, first of; ends `met`, `unmet`, `broke`, with lazy `broke` (q03) | moderate | 45 to 60 agent hours with families and race (`flow-gates.md`) |
| Keyed fan-out family, fixed at the split, read only through a gate (q03) | moderate | inside the gate work |
| Tier 1 checks: routed, capped cycles, no dead route, no multi-merge (q04) | high | about 250 lines; measured 0.05 ms at 10 steps |
| Tier 2 bounded search with proved, refuted, over budget (q04) | moderate | about 350 lines; whole checker 900 to 1,100 lines, 20 to 28 agent hours |
| Derived run-wide sends bound (q05) | moderate | about 120 lines |
| Reserved answers `limit`, `timeout`, `over`, `down`, `error { kind }`, `gap`, `drift` (q05, q06) | moderate | part of the runner |
| Deadlines through Program's durable timer; drain answers by `due` before recording a timeout (q05, q10) | moderate | about 70 lines plus a cut test |
| Diagnostics: exclusive end, typed and data places, labels, `fix` against `suggest` (q06) | high on shape | about 620 lines, 17 agent hours (in `@kalfa/diagnostics`) |
| Page 1 sheet of about 30 lines and 15 rules, page 2 and cards for the rest (q07) | moderate | writing, plus the model trial harness that exists |
| `needs` as permission word plus object; grant minted once, only narrows; taint sink and path rules (q08) | moderate | not sized |
| Flow data pin by sha256 over RFC 8785; step soft pins; hold on mismatch, then `error { kind: incompatible }` (q09) | moderate | about 20 lines in Program for the digest; `migrate` about 670 lines, 20 to 28 agent hours |
| `uses` table, lock file, static catalog per publisher (q09) | moderate on names, low on discovery | not sized |
| Stock `ask` program with a `reply` door and `--then` / `--after` escalation (q10) | moderate | about 250 lines and one checker rule |
| Hand-written, never-failing parser; one stamped analysis; read-only graph (q11) | moderate | line editor core ran at 237 lines; full editor about 8 agent hours |
| Record-first run record, keyed sends, replay and fork as audit tools (q11, q12) | moderate | not sized |
| Route fires on a transfer of one new answer, consumed once (`flow-hardware.md`) | moderate | 150 to 250 lines, 4 to 8 agent hours |
| Cap on cuts in a row for the Cloudflare runner (q12) | moderate | about 40 lines plus 80 of tests, 3 agent hours |
| Spec: numbered rules, ABNF, JSON Schemas, code registry, JSON cases; host levels (q12) | moderate | not sized; a second host is the test |

## Decisions for the owner

Each is a yes or no question. Smaller calls stay in their answer files: receiver aliases, veto, a standard `withdraw`
input, origin by author role, the rights tiers, hold length, `migrate` in v1, escalation as `--then`, the spelled hole
`_`, and the Cloudflare cut cap.

1. **Should a flow hear every answer, each consumed once, instead of the newest only, with "enters a case" read as "a
   new answer arrives in that case"?** Recommend yes. Why: five answers and the hardware file need it, and newest-only
   loses CI `green` behind a rerun's `running`. Progress keeps newest-wins. Cost: an answers stream per child, and a
   repeat answer of the same case would fire again, which changes the letter of 0121, 3507 and the settled "a repeat
   fires nothing". How sure: 75%.
2. **Should every run carry a run-wide sends bound that the checker derives, with a written cap allowed only to lower
   it?** Recommend yes. Why: a step can emit answers on its own, so cycle caps alone do not bound a run (q04); a derived
   bound needs no new required word (q05). q04 asked for a required written cap (`moves 20`) at 75%; q05's derived form
   covers the same risk with less to learn. Cost: about 120 lines, and a person reads a printed bound. How sure: 65%.
3. **Is a declared answer with no route an error, for agents too, shipped with one sheet sentence and an exact fix in
   the hint?** Recommend yes. Why: 22 of 42 model lines missed one, and nothing catches it later. Against: a pilot lead
   of more false "cannot" replies under errors (4 of 11 against 2 of 12, p = 0.37). Cost: a fix mode in the checker.
   How sure: 60%.
4. **Should a hit cap be three reserved answers (`limit`, `timeout`, `over`) rather than one `limit` with a `which`
   field?** Recommend yes. Why: the way back differs (edit the line, set a new deadline, get more money), and every
   system read keeps them apart. Cost: two more reserved words. How sure: 60%; the unread `capshape` gap could flip it.
5. **Does a field with the same name at both ends fit without being written on the route?** Recommend yes. Why: the
   composition test wrote all 28 ideas this way, and the checker still writes the full map into flow data. Cost: it
   may read as a shortcut against the settled "no shortcuts for now". How sure: 65%.
6. **Does a sender with no `format` word into a receiver with one warn, rather than error or pass?** Recommend yes.
   Why: authors put a word on only 0.02% to 1.0% of fields, and a silent pass let 5 of 28 routes through with the
   wrong meaning. Cost: one more warning to read. How sure: 75%.
7. **Is repeat dropping opt-in per input, by key fields the input's author declares, with the same key and another
   body a typed refusal?** Recommend yes. Why: only the author knows what "same" means, and silent first-wins hid a
   changed body in the cutstep tryout. Cost: authors must remember the key. How sure: 70%.
8. **Does a gate take all of its members' answers, so a route beside it on a member's answer is refused?** Recommend
   yes. Why: it keeps the multi-merge rule simple and matches "an AND split joined by one join". Cost: the sheet reads
   the other way today (index C80). How sure: 65%.
9. **Should a `needs` field join the settled `Program.make` declaration?** Recommend yes. Why: without it the checker
   cannot infer a script's rights. Cost: one more field to learn. How sure: 75%.
10. **Should Program's `started` become an init append under a fixed id that records the code's declaration digest,
    with a new fact on a wake whose digest changed?** Recommend yes. Why: a host roll onto new code is otherwise
    invisible, and the init append already ran (scratch run I2). Cost: about 20 lines plus the wake fact, inside the
    settled Program rewrite; it touches an item on the settled open list. How sure: 65%.
11. **When a flow reaches `done` or `stopped`, does it end every step it started?** Recommend yes. Why: Temporal's
    default and structured scopes both end children with the parent, and leftover steps cost money and hold names.
    Cost: a step meant for reuse must start outside the flow. How sure: 70%.
12. **Is a person's `reply` a door no route can reach, with the asked person as a second kind of sender?** Recommend
    yes. Why: a route that could send `reply` could forge a person's yes. Cost: about 250 lines and one checker rule;
    it answers the open "are all inputs equal" for people only. How sure: 80%.
13. **Keep "the first statement is the entry step", with a warning when it differs from the pinned run's?** Recommend
    yes. Why: a spelled `start` costs a word, and the warning catches the silent case (13 of 13 pastes). Cost: it is
    the one thing that still goes by position, against the settled "nothing goes by position". How sure: 55%.
14. **Amend decision 0088 so `@kalfa/diagnostics` gets an exclusive end, typed and data place kinds, labels, and `fix`
    against `suggest`?** Recommend yes, ends and place kinds first. Why: three standards agree on the range shape, and
    the settled notes already ask for the typed place. Cost: about 620 lines and 17 agent hours. How sure: 70%.
15. **Fund a timed person trial (about 34 people, page 1 against a placebo sheet, with a `;` against `|` read-back
    item) before claiming the 15-minute bar?** Recommend yes. Why: the person half has zero data. Cost: about 20 to 25
    person hours. How sure: 75%.

## Limits

- **No person was tested.** Every claim about people (15 minutes, the vouch, reminders, escalation) rests on specs,
  outside studies and guesses. The bar is a goal.
- **Model runs are small.** The pilot is 12 runs (about $0.50), the composition test 28 route ideas, the tryouts a few
  dozen lines. A p of 0.37 is a lead, not a result.
- **Sources were mostly read through a summarizing fetch.** Only the 51 load-bearing claims were re-read at the source,
  and 3 of them failed. Other rows may carry the same kind of error.
- **20 of 35 gap reads were not done**, among them `capshape`, `renamealias`, `senderauth`, `regrant`, `secondhost` and
  `unroutedsev`, each of which could move a decision above.
- **Nothing was built.** Every line count and agent hour is an estimate; only the tier 1 timings and the small runs
  were measured. No cursor, gate, migrate or second host has run.
- **Runtime facts are tied to one commit** (`0a441d288`) and one host (Cloudflare); the closed world for non-Effect
  programs ran once on macOS and never on Linux.
- **Certainty is set by our own agents.** The grades and rules were applied by the same process that wrote the answers;
  no outside reader checked them.
