---
summary: What IEC 61131-3 sequential function charts and function blocks, ladder logic, Bluespec rules, Chisel and AXI ready-valid handshakes, and clock domain crossing teach about routes, gates, edges versus levels, joins and races for the flow language, which lessons map onto long-lived processes, which do not, and whether "a route fires when an answer enters a case" is the same lesson as ladder logic and Lustre.
---

# Gates from hardware and control engineering

Question: electrical and control engineers wire typed signals, handshakes, joins and races every day. What did they
learn that our routes and gates should take, what maps onto long-lived Effect processes, and is "a route fires when an
answer enters a case" the same lesson ladder logic and Lustre teach? The bar is the one set on
[issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431). **Every spelling below is a
placeholder.** The shapes are the proposal. Today is 2026-12-08. I build on
[flow-gates.md](flow-gates.md), [flow-delivery.md](flow-delivery.md), [flow-patterns.md](flow-patterns.md) and
[flow-algebra.md](flow-algebra.md) and do not repeat them.

## The answer in short

**The field tells us one thing three ways: an event must be an object, not a level you watch.** A level is a value that
stays true. An event is a thing that happened once. Hardware needs both and has three ways to get an event:

1. **Derive an edge from a level, with one bit of memory.** Ladder logic's one-shot, the PLC standard's `R_TRIG`, and
   Lustre's `edge` all do this. It is cheap and it loses events: two changes between two looks look like none.
2. **Consume a token.** A sequential function chart moves a marker from step to step. A transition fires because the
   step before it holds the marker, and firing takes the marker away. A Bluespec rule has a level guard and fires
   again every cycle it stays true, so the rule body must make its own guard false. Once-only comes from consuming the
   enabling thing, never from watching for a change.
3. **Make the transfer itself the event.** In ready-valid and AXI, a transfer happens in the one cycle where `valid`
   and `ready` are both high. There is no edge to detect. The data is handed over, once, with both sides agreeing.

**Our route is kind 3, backed by kind 2. It is not kind 1.** Each answer already has an identity (a ledger revision and
a round key). A route fires once per answer it has not yet consumed. So the lesson is the same family as ladder logic
and Lustre ("an event needs memory of its own, a bare level cannot say again"), but the mechanism differs, and our
sentence should say so. "Fires when an answer enters a case" is a fine reading only if "enters" means "a new answer
arrives, whose case is X". It is a bug if it means "the step's current case changes to X". A trace is in
[Edge, token or transfer](#edge-token-or-transfer).

**What to take.**

- Define a route's firing as a transfer of one answer, consumed once. Do not define it over the step's current case.
- Give the answer cases the two promises Chisel gives its two handshake types: `answer` is irrevocable (never
  withdrawn, body never changes), `progress` makes no promise. Gates read only answers.
- A producer never waits for a consumer before it announces (AXI). Waiting lives in the inbox.
- Decide a race or a join once, in one place, in record order. Hardware's lesson from clock crossings is that either
  outcome of a close race is legal, and two readers seeing different outcomes is not.
- Tie a step's work to the round that started it, and make "keeps running after the round closes" a loud, stated choice
  (the stored versus non-stored action qualifiers). This one conflicts mildly with flow-gates.md and is open.

**What does not map.** A global clock, wires that always have a value, setup and hold times, metastability, and the
scan cycle with its snapshot of all inputs. We have none of these; we have a record with a total order.

**What it costs.** Mostly rules inside what is already planned: about 150 to 250 lines with tests and 4 to 8 agent
hours (my estimate, nothing was built), on top of the 45 to 60 hours in flow-gates.md.

**How sure.** About 85% that routes fire on a consumed transfer and not on a level change. About 75% on the answer and
progress marks as irrevocable and decoupled. About 70% on "a producer never waits on a consumer". About 45% on flipping
the default for open work. The spellings, about 25%.

---

## Ranked lessons

1. **steal: a route consumes one answer, once. Never fire on "the current case became X".** A level-edge detector sees
   one edge when `changes` stays `changes` across two pushes. A transfer sees two answers. PLC `R_TRIG` is
   `Q := CLK AND NOT M; M := CLK` ([R_TRIG](https://help.plc.abb.com/R_TRIG.html)): it compares this call with the last
   call, so anything that happens between calls is invisible. The SFC rule is the safe one: a transition passes only
   "if a step is active in the current cycle and the subsequent transition yields TRUE", and the next step is activated
   ([processing order](https://help.plc.abb.com/_cds_sfc_processing_order.html)); passing takes the marker off the
   old step. Bluespec's reference semantics is "Pick any one enabled rule, and perform its action", and a rule that is
   always enabled still runs "at least once during a clock cycle"
   ([BSV reference guide](https://github.com/B-Lang-org/bsc/blob/main/doc/BSV_ref_guide/BSV_lang.tex), dynamic
   semantics). Changes: the spec defines firing as consumption of an answer by revision. Agrees with flow-delivery.md
   lesson 6.
2. **steal: `valid` never depends on `ready`.** AXI: "the VALID signal of one AXI component must not be dependent on
   the READY signal of the other component", while "the READY signal can wait for assertion of the VALID signal", to
   "prevent a deadlock situation" ([AMBA AXI Protocol, ARM IHI 0022B, section 3.3](https://documentation-service.arm.com/static/5f915920f86e16515cdc3342)).
   The worked deadlock there: a master that waits for `AWREADY` before driving `WVALID`, while the slave waits for
   `WVALID` before `AWREADY`. Changes: a step announces an answer without waiting on any downstream step; the inbox
   absorbs. A checker rule: no declared wait may point from an answer to a later step's acceptance.
3. **steal: two promises on the same handshake, as two types.** Chisel's `DecoupledIO` places "No requirements" on the
   signaling of ready or valid; `IrrevocableIO` "promises to not change the value of 'bits' after a cycle where 'valid'
   is high and 'ready' is low" and "once 'valid' is raised it will never be lowered until after 'ready' has also been
   raised" ([Decoupled.scala](https://github.com/chipsalliance/chisel/blob/main/src/main/scala/chisel3/util/Decoupled.scala),
   [Irrevocable.scala](https://github.com/chipsalliance/chisel/blob/main/src/main/scala/chisel3/util/Irrevocable.scala)).
   The library allows the safe cast (irrevocable to decoupled, on the produced side) and errors on the unsafe one.
   That is exactly our `answer` versus `progress` mark. Changes: a gate or a count may only read an `answer` case; a
   plain route may read both. Agrees with flow-outputkinds.md.
4. **steal: a join holds each branch's finished state until all are in.** A simultaneous branch, drawn with a double
   line, activates the first step of every branch, and the step after the join "is activated when all the last steps in
   the branch lines are active and the transition after the double line returns TRUE"
   ([processing order](https://help.plc.abb.com/_cds_sfc_processing_order.html),
   [parallel branches](https://help.plc.abb.com/_cds_sfc_element_branch_parallel.html)). A branch that is done waits on
   its last step. That is our gate's per-round memory. Rockwell's manual says the same in a search snippet I could not
   open (see the end).
5. **steal: structure is enforced by the drawing.** A parallel branch must "begin and end with steps"; an alternative
   branch must "begin and end with transitions"; you can convert one to the other, but you cannot join a parallel split
   with an alternative join ([parallel](https://help.plc.abb.com/_cds_sfc_element_branch_parallel.html),
   [alternative](https://help.plc.abb.com/_cds_sfc_element_branch_alternative.html)). Same intent as "structured"
   in flow-patterns.md and `&` only splits in flow-gates.md.
6. **steal: control crosses a boundary as one unit, never bit by bit, and one input is never read by two independent
   readers.** "Attempts to synchronize the data bit by bit usually lead to catastrophic results"; "Another forbidden
   practice is to synchronize the same asynchronous input by two different parallel synchronizers; one might resolve
   to 1 while the other resolves to 0, leading to an inconsistent state" ([Metastability and Synchronizers: A Tutorial](https://www.ee.technion.ac.il/~ran/papers/Metastability-and-Synchronizers.IEEEDToct2011.pdf),
   pages 28 to 29). Changes: one decision per answer, written once to the record; every route and gate that reads that
   answer reads the decision, not its own copy of the race.
7. **steal: a close race may go either way, but only one way.** The two-flip-flop synchronizer output "goes high either
   one or two cycles later than the input" (same tutorial). Both are legal; an inconsistent view is not. Our record
   order is the single synchronizer. A late answer on the round boundary is counted or dropped, and every reader agrees
   which. Agrees with the order-comes-from-the-record lesson in the index.
8. **steal: say who wins when two writers meet, and refuse silence.** Bluespec: when two rules conflict "the compiler
   will arbitrarily choose which rule to prioritize, but must also issue a warning", and the fix is a predicate change
   or an explicit urgency annotation ([BSV reference guide](https://github.com/B-Lang-org/bsc/blob/main/doc/BSV_ref_guide/BSV_lang.tex),
   rule choice). The IEC bistable blocks split into `SR` (set wins) and `RS` (reset wins) for the same reason
   ([SR](https://help.plc.abb.com/Libraries/AB290/CODESYS%20-%20Application/Common/Standard.library_Library/Bistable-Function-Blocks/SR.html)).
   CODESYS selection branches take "the first branch line where CODESYS finds a transition which yields TRUE", by
   drawing order ([processing order](https://help.plc.abb.com/_cds_sfc_processing_order.html)); that is priority by
   position, which our names-not-positions rule refuses. Our answer is a sum type, so one answer has one case, and
   two routes into one input is a checker error (flow-gates.md bug). Hardware agrees with refusing, and shows what
   warning-only costs: a schedule "sensitive to otherwise irrelevant details".
9. **steal with care: work started by a step has a lifetime tied to that step.** Action qualifiers: `N` non-stored,
   active "as long as the step"; `S` stored, "continued even when the step has been deactivated until it gets a
   reset"; `L` time limited; `D` delayed; `P` pulse; and an action runs "one more time" when deactivated, so at least
   twice ([qualifiers](https://help.plc.abb.com/_cds_sfc_qualifiers_actions.html)). Default `N` means a step that
   stops being active stops its outputs. `S` needs an explicit `R` somewhere. Our proposal in flow-gates.md is the
   reverse default (work keeps going unless `stop open`). See [Work lifetime](#work-lifetime).
10. **open: should the inbox push back, and how far?** AXI lets a receiver hold `READY` low and says it may also keep
    it high by default, "can result in a more efficient design" ([IHI 0022B, 3.3](https://documentation-service.arm.com/static/5f915920f86e16515cdc3342)).
    The synchronizer tutorial says the two-clock FIFO "enables back pressure" and is simpler and safer than a custom
    handshake. Our inbox is that FIFO. The index says a missing bound is refused; whether a full inbox refuses, drops
    as a defect, or slows the sender is not decided in any earlier file I read.
11. **avoid: a hardware scan as the model of time.** A PLC reads all inputs, runs the program, writes all outputs, then
    repeats ([PLC tutorial](https://home.isr.uc.pt/~lino/AIR/Arquivo/PLC_Tutor/howworks.htm), a weak source). Two inputs
    that change in one scan are seen together. Our answers are seen one at a time in record order, which is Bluespec's
    reference semantics ("Pick any one enabled rule"). Bluespec's many-rules-per-clock mapping is an optimization that
    must be "consistent with the reference TRS semantics", which is what makes a one-at-a-time hub sound over
    concurrent steps.
12. **open: a veto in a count gate.** Hardware has no count gate to learn from; it has a latch that names its winner
    (lesson 8). Our record order removes the same-instant tie. What is left is a voter who changes their mind: newest
    answer per member in the round, and whether one `changes` can force `unmet`. flow-gates.md lesson 14 already
    marks this open; hardware adds only "name the winner in the spelling".

---

## Edge, token or transfer

One real shape, run over time. Build pushes, two reviewers answer, a fix round runs, build pushes again. Reviewer r1
says `changes` on push 1, then `changes` again on push 2. Then the flow restarts between the two answers of push 2.

| Step in time | Level plus edge (ladder one-shot, Lustre `edge`) | Token (SFC) | Transfer (ready-valid), our choice |
| --- | --- | --- | --- |
| p1: r1 answers `changes` | edge: `build.fix` fires | marker moves, fires | answer 41 consumed, fires |
| fix runs, build pushes p2, r1 not yet answered | level stays `changes` if r1's current case is not cleared | marker gone, nothing | nothing |
| p2: r1 answers `changes` again | no edge, level did not fall: **second fix never fires** | marker moves, fires | answer 57 consumed, fires |
| restart, hub re-reads r1's output | level is `changes`, no memory of the old bit: **fires again** (or never, if the bit was saved) | marker is in saved state, no refire | answer 57 is marked consumed in the record, no refire |

The first awkward row is the gap in the middle: a level-edge detector misses repeated answers of the same case. The
last row is the restart: the one bit of memory in `R_TRIG` is lost with the process. Lustre's `edge` is correct because
Lustre samples at every instant of a clock
([Halbwachs et al., 1991](https://homepage.cs.uiowa.edu/~tinelli/classes/181/Fall20/Papers/Halb91.pdf), as read in
flow-delivery.md). We do not sample. So "an answer entering a case" is the same lesson only when it means "a new
answer arrives with that case". The sentence for the spec: **a route fires once for each answer whose case it names,
and an answer is consumed when the hub appends the decision to the record.**

Where a level is right. A gate holds a level per round: "r1 approved" stays true until the round closes. The gate's own
output is an edge on that level: `met` is announced once, when the count first reaches N, and then the round is
decided. That is the SFC pattern: the join's condition is a level, and passing it consumes the markers. A third
`approved` that arrives after `met` hits a consumed round and is late (flow-gates.md rounds).

---

## Work lifetime

CODESYS ties an action to its step: a non-stored action ends when the step stops being active, and a stored action is
an explicit choice that needs an explicit reset. Mapped onto flow-gates.md:

- A round closing is a step becoming inactive. Reviews of push 1 are the `N` actions of the step that sent push 1.
- flow-gates.md says correctness needs no syntax (late answers are dropped) and saving the work is opt-in `stop open`.
  Control engineering says the opposite default: outputs are driven only while their step is active, and keeping one
  alive after deactivation is the marked case.
- The difference is money. A PLC output that stays on is a lamp. An agent that keeps running is dollars and a model
  that may still edit files. That is a real reason to keep the flow-gates.md default. It is also a reason to make the
  keep case a word the checker can see: every `keep` (stored) needs a route that ends it.
- The "one more time on deactivation" rule is worth taking whole: a withdrawn step gets one last message, a
  `withdrawn` input, so it can clean up. That is flow-gates.md's `shutdown` before `kill`, said in hardware terms.

I would not flip the default on this evidence alone (about 45% that `N` is the better default for us). I would add the
word and the pairing check, and let a tryout decide.

---

## Source areas

### 1. IEC 61131-3 sequential function charts and function blocks

What I read (vendor help, not the standard; see the end): CODESYS pages for processing order, parallel and alternative
branches, and qualifiers, and the standard library pages for `R_TRIG` and `SR`.

- **Steps, transitions, one marker.** An active step runs its actions. A transition passes when its step is active and
  its condition is true, and then "the subsequent step is activated". The initial step is activated in the first cycle
  ([processing order](https://help.plc.abb.com/_cds_sfc_processing_order.html)). Every chart has a starting marker.
  Ours has a start; the lesson is that a cycle with no marker is dead, and a flow-patterns.md tier-1 check can say so.
- **Simultaneous branches (double line).** AND split: when the transition before is true, "the first steps in all
  parallel branch lines are active" and they are "processed at the same time". AND join: the step after the join
  activates "when all the last steps in the branch lines are active and the transition after the double line returns
  TRUE" ([parallel](https://help.plc.abb.com/_cds_sfc_element_branch_parallel.html)). A finished branch idles at its
  last step.
- **Selection branches (single line).** OR: "processes the first transition of each alternative branch line from left
  to right" and opens the first that is true ([alternative](https://help.plc.abb.com/_cds_sfc_element_branch_alternative.html)).
  Priority comes from position. The same page says branch lines "begin and end with transitions", where parallel ones
  begin and end with steps.
- **How a step's actions run.** Each action has a qualifier. `N` runs while the step is active, `S` until reset, `L`
  for a limit, `D` after a delay, `P` as a pulse, with combinations `SD`, `DS`, `SL`. Actions run "at least two times",
  once on activation and once on deactivation. The processing order inside one cycle is fixed: reset flags, exit
  actions, entry actions, step actions, then transitions ([qualifiers](https://help.plc.abb.com/_cds_sfc_qualifiers_actions.html),
  [processing order](https://help.plc.abb.com/_cds_sfc_processing_order.html)). A warning there: the same action used
  at several levels of one chart "can lead to unpredictable results", so CODESYS reports an error. That is our
  "two writers into one input".
- **Function blocks and edges.** `R_TRIG` is two lines of code and a stored bit ([R_TRIG](https://help.plc.abb.com/R_TRIG.html)).
  `SR` is "a bistable set-dominant latch". Each function block instance keeps its own state between calls, which is our
  long-lived process in miniature: a typed interface (inputs, outputs, private state) called repeatedly.
- **What SFC does not have.** No N-of-M join, no race with a winner, no families over a run-time list, no late-answer
  rule. These are the gaps flow-gates.md fills, which is a fair sign they are real additions and not things hardware
  solved long ago.

### 2. Ladder logic

Ladder is the weakest-sourced area here (see the end). A ladder program is a list of rungs; each rung is contacts
(conditions) in series (AND) and in parallel (OR) driving a coil; the controller scans all inputs, solves the rungs,
and writes all outputs, then repeats ([PLC tutorial](https://home.isr.uc.pt/~lino/AIR/Arquivo/PLC_Tutor/howworks.htm)).

- **Levels everywhere.** A contact is a level. A rung is a boolean expression. Memory is a coil that feeds back as a
  contact, the seal-in latch. This is the opposite of ours: nothing happens, everything is.
- **Edges are a special instruction with a stored bit.** The IEC `R_TRIG` above is the standard form. A short pulse
  between two scans is lost, and a restart loses the bit. Both are why we do not use it.
- **What ladder teaches us anyway.** Levels are good for conditions that stay true (a gate's "r1 approved" in a round)
  and bad for things that happen (a push). Keep the two apart in the language: an answer is an event, a round's count
  is a level.

### 3. Bluespec guarded atomic rules

Read: the BSV language reference guide source.

- A rule has an explicit condition; each method it calls adds an implicit condition (its guard). "The rule is enabled
  when its explicit condition and all its implicit conditions are true." A rule fires when enabled and not interfering
  with another, so it "can be viewed as an atomic state transition", and "there cannot be any race conditions between
  this rule and other rules".
- The semantics is one sequential loop: "Pick any one enabled rule, and perform its action". Hardware runs many per
  clock, in a manner consistent with that loop.
- The guard folds upward. The author does not write "the FIFO is not full"; the callee's guard joins the caller's.
  Our route guard should do the same: case matches, round open, target input exists and the target program is up. The
  checker builds that guard; the author never writes it.
- Conflicts are never silent. The compiler "must also issue a warning" when it picks between two rules.
- A rule fires every cycle its guard stays true. Once-only is a design duty: the body must change state so the guard
  falls. That is lesson 1.

### 4. Chisel typed bundles and ready-valid

Read: the Chisel source for `ReadyValidIO`, `DecoupledIO` and `IrrevocableIO`, and the interfaces page (through a
summarizing fetch).

- A `Bundle` is a typed record whose fields have directions. `ready` is an input, `valid` and `bits` are outputs.
  `fire` is `ready && valid`. `Decoupled(T)` wraps any payload type in the handshake, and `Flipped(...)` gives the
  consumer's view of the same declaration ([ReadyValidIO.scala](https://github.com/chipsalliance/chisel/blob/main/src/main/scala/chisel3/util/ReadyValidIO.scala),
  [interfaces and connections](https://www.chisel-lang.org/docs/explanations/interfaces-and-connections)).
- Two things to copy. One: the protocol is a wrapper around the payload type, not part of it. Our `answer` or
  `progress` mark is the wrapper; the case's JSON Schema is the payload. Two: one declaration gives both ends, by
  flipping. A program's output declaration is the only place a case is declared; the route's far end is derived.
- The connection operators: `:=` is "mono-directional" with an explicit source and sink, `<>` is bidirectional and
  only for directioned elements. Our `->` is the first kind. The back channel (accepted, late) is not something the
  author wires; the hub records it.

### 5. AXI and the ready-valid rules

Read: chapter 3 of the AMBA AXI Protocol Specification, ARM IHI 0022B (an 18-page excerpt, chapters 1 to 3 and the
index).

- A transfer happens when both `VALID` and `READY` are high on a clock edge. The source "must remain asserted until
  the slave accepts" it (each of the five channels says it in its own words: for example write address, write data,
  write response).
- `VALID` must not depend on the other side's `READY`. `READY` may wait for `VALID`, or may be high by default.
- The example deadlock is a two-party wait cycle. Ours would be a gate waiting on `r2` while `r2` waits on something
  only the gate's decision can start. The cure is the same: the answer is sent without waiting.
- Relationships between channels are loose ("the write data can appear at an interface before the write address") but
  two are fixed: read data follows its address; a write response follows the last write transfer. That is our round
  rule: loose order across steps, one fixed link between an answer and the push that asked for it.

### 6. Clock domain crossing

Read: the Ginosar tutorial (text extracted with `pdftotext`; its two columns interleave, so I read the passages
twice). The Cummings paper could not be read.

- A synchronizer does not remove uncertainty. It turns it into a smaller one: the output arrives one cycle or two later,
  but it is a clean value ("Q2 is never metastable (except, maybe, once every MTBF years)").
- A control signal crosses by a round-trip handshake: "req is synchronized by the top synchronization circuits, the
  receiver sends ack, ack is synchronized by the sender, and only then is the sender allowed to change req again. This
  round trip handshake is the key to correct synchronization." The sender may not change `req` before the `ack` is back.
  Compare our round key: a producer may not reuse a round key's slot before the old round is closed.
- Data is never synchronized bit by bit. The control signal crosses, and the data is stable when the receiver reads it.
- Two parallel synchronizers on one input are forbidden. This is lesson 6.
- A two-clock FIFO is the usual answer, and it "enables back pressure".

---

## Proposals

Every spelling below is a placeholder.

**P1. Firing is consumption of an answer (about 85%).** Spec sentence: a route fires once for each answer whose case it
names; the answer is consumed when the hub appends the decision to the record. State in the spec that a route never
reads "the current case". Costs nothing in grammar. Agrees with flow-delivery.md (lessons 6 and 7), flow-cutstep.md,
and flow-gates.md rounds. Conflicts with nothing I read.

**P2. Marks as promises (about 75%).** `answer` is irrevocable: once appended, its body never changes and it is never
withdrawn; a correction is a new answer under the same round key, and the old one becomes late. `progress` promises
nothing: newest wins. Checker rule, placeholder code `flow/gate-reads-progress`: a gate member or a count may only name
an `answer` case. A route from `progress` to an input is allowed. This is Chisel's rule with the cast restricted to
the safe direction. Agrees with flow-outputkinds.md; adds one checker rule.

**P3. A producer never waits (about 70%).** Spec sentence: a step's answer does not depend on the acceptance of a later
step. The inbox holds. Checker rule, placeholder `flow/answer-waits-downstream`, over the wait graph that flow-patterns.md
tier 1 already builds: a cycle that holds a gate and has no start marker is dead. The AXI deadlock is the model case
for the error text.

**P4. The guard folds up (about 70%).** A route's effective guard is the case match, the round open, and the target
input accepting. The author writes none of the last two. A refusal at the hub (round closed, target gone) is the
existing `late` or defect, as flow-cutstep.md says.

**P5. One decision per answer (about 80%).** The record holds one decision for each answer: which routes fired, and
whether a gate counted it. Every reader of the record reads that decision. Concrete test, borrowed from the
synchronizer: run the same answer to a gate and to a plain route, crash between the two reads, and replay; the
two must agree. This extends flow-cutstep.md's crash cuts X0 to X5 with a fork between two readers.

**P6. Lifetime of started work (about 45%).** Placeholder word `keep` on a route to mean "this work outlives its round".
Default stays as flow-gates.md has it. Checker rule: every `keep` is reachable by a route that ends it. `withdrawn` is
one last message to the step, then a stop. Conflicts mildly with flow-gates.md lesson 8 ("a withdraw input, not a
kill") only if `keep` changes the default; as proposed it does not.

**P7. Veto spelled as a named winner (about 40%, open).** A gate that has a veto case says which case wins when the
count and the veto both hold. Placeholder: `veto changes` beside `2 of (...)`. Hardware only teaches that the winner
has a name (SR versus RS). Whether the veto belongs in the gate or in a second gate is flow-gates.md's open lesson 15.

---

## What this field cannot tell us

- **It has no count gate, no family and no quorum.** Hardware joins are all-of. N-of-M and fan-out over a run-time list
  come from workflow and consensus fields, not from here.
- **Its time is a clock.** Setup and hold times, metastability and MTBF have no analog in a record-ordered flow. I do
  not claim a link. The shape that carries over is "either outcome of a close race is fine, disagreement is not".
- **Wires always have a value.** An event-only world, with no value when nothing happened, is closer to asynchronous
  circuits and to Petri nets than to clocked logic. I did not read that literature here.
- **Our steps cost money and take minutes.** Hardware says nothing about stopping work that costs dollars, nor about
  an agent that ignores a stop.
- **Whether authors will read "consumed once".** No trial was run. The first-contact trial in flow-usability.md and
  flow-pilot.md is the place to test the spec sentence in P1.
- **Estimates.** The line and hour counts are mine, against earlier files' sizes. Nothing was built.

## Sources not read, or read only in part

- **The IEC 61131-3 standard itself.** It is paid and I did not open it. SFC, qualifier and branch facts come from
  CODESYS help pages (read in full as raw HTML through the ABB mirror), not the standard. Where a vendor differs from the
  standard I would not know. Selection-branch priority in particular: CODESYS uses left to right, and I did not check
  what the standard says.
- **GRAFCET (IEC 60848)**, the parent of SFC: not read.
- **Rockwell Logix 5000 SFC manual (1756-PM006) and the Studio 5000 instruction pages.** The server refused the fetch
  (403, or a login wall). I only saw a search snippet that says the controller tests the exit transition of a
  simultaneous branch after the last step of each branch has run at least once, and that selection order can be
  changed. I used this only as support for lesson 4 and did not quote it.
- **Ladder logic.** I did not reach a vendor's instruction reference (the OSR one-shot, rung order, the seal-in
  latch). Omron's guide and a trade magazine article returned 403. The only ladder source I read is a tutorial on the
  scan cycle. The ladder claims here are my own summary and are the weakest in the file. The `R_TRIG` page I read is
  a function block, not a ladder contact.
- **Bluespec papers** (Hoe and Arvind's work on term rewriting for hardware design): not read; I read the reference
  guide. I did not look for combinational-cycle rules, so I make no claim that Bluespec rejects feedback with no
  register.
- **Chisel's interfaces page** was read through a summarizing fetch, so its quotes are the fetch's. The Scala source files
  I read directly. I did not read how `<>` checks field names.
- **AXI.** I read an 18-page excerpt of ARM IHI 0022B (an old version, 2004). A forum search snippet says the same
  rule is in section A3.3.1 of IHI 0022E; I did not open that. AXI4-Stream, AXI ordering and IDs were not read.
- **Clock domain crossing.** The Cummings SNUG 2008 paper (the standard industry reference) could not be fetched; the
  host now serves an HTML page in place of the PDF. I read the Ginosar tutorial instead. Intel's Quartus metastability
  pages and Schneider's `R_TRIG` page reached me only as search snippets.
- **Lustre** was not re-read; I rely on flow-delivery.md and flow-line-prior-art.md, which read the Halbwachs paper
  (extracted text).
