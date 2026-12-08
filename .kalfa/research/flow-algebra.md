---
summary: What arrows, selective and free applicative functors, monoidal categories with wiring diagrams, and Petri nets tell the flow language about which constructs (routes, & splits, count gates, families over a run-time list, capped cycles, scripts calling scripts) can be checked before a flow runs and which need run-time checks, and the one rule that keeps the language in the checkable part.
---

# The algebra of composition for the flow language

Question: our flow is data that must be checked before it runs. Which of our constructs keep it checkable, which need a
check at run time, and what one rule keeps the language on the checkable side? The bar is the one set on
[issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431): type safe, excellent errors,
learnable in 15 minutes by a person and from one prompt by an agent. **Every spelling below is a placeholder.** The
shapes are the proposal. Today is 2026-12-08.

## The answer in short

**The fields agree on one line, and it fits what we already ruled.** A value may choose among things written down in
advance. A value may not create new structure. The functional-programming papers call the three levels applicative
(effects fixed whatever the values), selective (a value picks among declared effects) and monad (a value creates new
effects). A monad cannot be inspected without running it. The first two can. Our language sits at the selective level,
plus three bounded additions: a family whose width has a ceiling, a cycle whose repeats have a cap, and a script whose
calls form no cycle.

**The rule (placeholder name: the shape rule).** Everything that decides how the flow is wired is a literal in the
flow data: programs, inputs, cases, routes, gates, ends, caps. A value may do exactly three things: pick a route by
arriving as one of a step's declared cases, fill an arg, or name an instance inside a declared family under a declared
ceiling. A value never names a program, input, case, route, gate or cap, and never makes a count with no ceiling.
That is the whole rule. The settled "names are literals, `$arg` is a value, no expression in a route" already gives
most of it. The new parts are three small checks (below) and one decision about the TypeScript builders.

**Which constructs stay checkable.** Table in [the next section](#construct-by-construct). Short version:

- Static, no caveat: a route on a named answer, an `&` split, a script call whose call graph has no cycle.
- Static only with a bound the checker can read: a cycle (needs a cap on a cut of its routes), a family (needs a
  ceiling), a count gate and a race (structure is static, behavior needs the finite search flow-patterns.md proposes).
- Never static, so refused: an arg or answer that names a program or case, a route with a value test, an uncapped
  cycle, a script that calls itself.
- Always run time: whether a value fits its field, whether a family's keys are valid names and under the ceiling,
  whether a program answers at all, whether a declaration still matches its digest.

**Three new checks and one decision.** (1) `flow/uncapped-cycle`: delete every capped route, and the rest of the graph
must have no cycle. This is stricter and clearer than "some route in the cycle has a cap". (2) `flow/script-cycle`: the
call graph of scripts has no cycle. (3) A state-count bound printed by tier 2 before it searches, with a three-way
verdict (proved, refuted with a trace, over budget). Decision: the TypeScript builders are combinators that return flow
data, never a generator (`Effect.gen`-style) that decides what to build from values.

**What it costs.** About 400 to 450 lines with tests, 10 to 14 agent hours, on top of flow-patterns.md's 900 to 1,100
lines. Checks (1) and (2) are about 100 lines together. The bound is about 60. Property tests for "fit is transitive"
and "normal form is idempotent" are about 120. A two-overlapping-runs check for scripts is about 80. A grammar corpus
that proves no expression slot sits at a structural position is about 40. These sizes are my estimates against the
earlier files' sizes. Nothing was built or run.

**How sure.** 85% that the rule is the right line (four fields reach it alone: selective functors, free applicatives,
dataflow scheduling and workflow-net soundness). 80% on check (1) in its delete-capped-routes form. 70% on check (2).
60% on the overlapping-runs check being needed (it rests on one paper about workflow nets, and our scripts keep private
state per call, which may make it moot). 55% on the family cutoff set `0, 1, N-1, N, N+1, max` (my reasoning, no source).

---

## Ranked lessons

1. **steal: values pick among declared things; they never make new things.** Applicative code "keeps the structure of a
   computation fixed, just sequencing the effects"; a conditional written with it "performs the effects of all three
   computations" ([Applicative programming with effects](https://www.staff.city.ac.uk/~ross/papers/Applicative.pdf),
   section 5, a preprint). A monad lets the value of one step "influence the choice of another" and so cannot be
   analyzed without running. The selective functor sits between: its one method `select` takes an `Either` and may skip
   the second effect, so "you must apply the function ... but you may skip" it
   ([README](https://github.com/snowleopard/selective/blob/main/README.md)). The arrow version of the same line: an
   arrow may not be applied when "yielded by another arrow", and the class that allows it, `ArrowApply`, "is equivalent
   to Monad" ([The arrow calculus](https://homepages.inf.ed.ac.uk/wadler/papers/arrows-jfp/arrows-jfp.pdf), sections 3 and 5;
   [Control.Arrow](https://hackage.haskell.org/package/base/docs/Control-Arrow.html)). Changes: the shape rule above, in
   one sentence on page 1 of the sheet. It restates the settled "no expression in a route" as a law with a reason.
2. **steal: because every answer set is closed, branching can be analyzed by taking the union of all branches.** The
   selective library says that for static analysis "you do not want to skip any effects" and ships `Over` (take every
   branch) and `Under` (take none) as the two analyses
   ([Control/Selective.hs](https://github.com/snowleopard/selective/blob/main/src/Control/Selective.hs)). Its `bindS`
   is "a restricted version of monadic bind" that works only when the type is `Bounded` and `Enum`: a bind over a
   finite set is analyzable, because you can list every case. A route block is exactly that. Changes: tier 1 may treat
   every case of every answer as possible, with no value knowledge. This is the algebraic reason for the settled
   "every case has a route" (flow-line-prior-art.md lesson on closed answers).
3. **steal: a cycle is a trace, an uncapped trace is "exists n >= 0", and that is where analysis dies.** The feedback
   operator `loop` is a trace in the sense of traced monoidal categories ([A New Notation for
   Arrows](https://www.staff.city.ac.uk/~ross/papers/notation.pdf), section 5.1), and, in section 6.1, "a circuit built with loop must
   include a delay somewhere". In relations the trace is defined by "there exists n >= 0" steps around the loop
   ([A survey of graphical languages for monoidal categories](https://arxiv.org/abs/0908.3347), example 5.21). A cap
   turns "exists n >= 0" into "exists n <= cap", a finite union, so the unrolled net is finite. In dataflow, free
   data-dependent routing plus unbounded queues is Turing-equivalent: "determining whether a BDF graph can be scheduled
   with bounded memory is undecidable (equivalent to the halting problem)", and the workaround is to "impose an upper
   bound to the number of tokens that may appear on each arc" and treat a breach as a problem
   ([Scheduling Dynamic Dataflow Graphs with Bounded Memory Using the Token Flow Model, ICASSP
   paper](https://ptolemy.berkeley.edu/publications/papers/93/tokenFlowICASSP93/tokenFlowICASSP93.pdf)). Changes:
   check (1). Each async send is already our delay, so the only missing piece is the bound.
4. **steal: copying and dropping data are free; merging two wires needs a combining rule.** In the resource view of
   wiring diagrams, information can be copied ("copy axiom") and discarded, so an `&` split and a late-answer drop need
   no extra machinery ([Seven Sketches in Compositionality](https://arxiv.org/abs/1803.05316), section 2.2.3). Two wires
   into one is a different icon: in signal flow graphs it "takes the two input signals and adds them" (section 5.3.2),
   and in general it is the product of a monoid object, commutative when the swap leaves it unchanged (definition 5.65).
   That is the clean statement of the multi-merge bug in flow-gates.md: after an `&` split both branches are live, so a
   plain merge has no combining rule. A gate is the combining rule. The `met` payload must be a **commutative** monoid
   (order of arrival must not matter), so a record keyed by member qualifies and a list does not. Changes: agrees with
   index decision 5 and D51; adds a reason to keep `answers` keyed.
5. **steal: flow data is the free structure; keep builders non-monadic.** A free applicative is "left adjoint to a
   suitable forgetful functor", so every interpretation (count, check, run, draw) factors through the one data term, and
   "it is impossible to examine the structure of a monadic computation without executing it" (so a free monad does not
   give that). The price is stated plainly: "the expressivity of the corresponding embedded language is severely
   reduced", with every target "known in advance" ([Free Applicative
   Functors](https://arxiv.org/abs/1403.0749), sections 1 and 3). A circuit description can be "simulated or
   symbolically executed" from one source ([A New Notation for Arrows](https://www.staff.city.ac.uk/~ross/papers/notation.pdf),
   section 6.2). Changes: **avoid** a flow builder written as a generator (`yield*` a step, then `if` on its result): the
   structure would depend on values and the checker could not see it. Combinators that return flow data are the
   supported path. Program handlers may stay `Effect.gen`: monadic inside the box, static between boxes. The same paper
   shows the layering we want: monadic code may read the result of analyzing the applicative part.
6. **avoid: cancellation as a state change in the checked net; steal: late-drop as a guard.** In workflow nets,
   "soundness is undecidable for WF-nets with reset arcs" (theorem 6.1), and the rule of thumb is that for models with
   "priorities, cancellation, etc. no form of soundness is decidable" ([Soundness of Workflow
   Nets](https://www.vdaalst.com/publications/p628.pdf), sections 6.3 and 7). flow-gates.md already made late answers
   dropped by round key, which needs no reset: a stale answer meets a guard and is consumed. The paper's own reading of
   theorem 6.1 (checked in cross-check round 7) is that "cancellation combined with unbounded places" breaks soundness,
   so our caps, which bound places, are a second reason the tier 1 net stays decidable. Changes: keep `stop open`
   as a message to a program (an effect outside the control structure) and keep correctness on the guard. Then tier 1
   stays in the class without reset arcs. This is my reading; I have not modeled it in a net tool.
7. **steal: an over-approximation proves "never"; it cannot prove "always".** The same paper says the coverability
   graph "can be seen as an over-approximation of the true behavior" and that ignoring reset arcs gives "a kind of
   upper bound" (section 7.1). An upper bound proves safety claims (never two sends for one push, never two tokens in
   one input). It cannot prove "every run can still finish", because removing a cancel path can invent stuck states.
   So tier 1 (union of branches) should own the "never" errors and tier 2 (finite search, which flow-patterns.md
   already proposes) should own the "can always end" claim. Changes: tier 2 returns three verdicts, not two: proved,
   refuted with the shortest trace, or over budget. "Over budget" is a warning that names the bound, never a silent pass.
8. **steal: a script is a box with a boundary, and calls nest by plugging.** Wiring diagrams nest as an operad: a box
   with ports is filled with smaller boxes, "the operad allows us to hide the inner implementation details if we
   choose, or use the composition formula to show the whole picture", and regrouping parts is safe because "the
   associative law of operads assures us that this will not change the result" ([The operad of wiring diagrams](https://arxiv.org/abs/1305.0297), section
   2.2). For our language: a caller checks against the callee's published boundary (args in, ends out) and never opens
   its body, and inlining a call gives the same flow as nesting it. Open Petri nets say the same for behavior: a net with
   input and output places composes by gluing, and its reachability relation is computed part by part and glued
   ([Open Petri nets](https://arxiv.org/abs/1808.05415), abstract and section 1). Changes: this is the algebra under the
   settled "a script is a program with a declaration". Check (2) keeps nesting finite.
9. **avoid (a trap): a sound script can break its caller when it runs twice at once.** For workflow nets, "it is
   unfortunately in general not true that soundness ... is preserved by substitution": a net sound from one token may
   fail from two, so refinement needs k-soundness for every k, or a new notion built for substitution ([On Generating
   *-Sound Nets with Substitution](https://arxiv.org/abs/1208.2654), introduction). Our scripts avoid it only because
   each call is its own process with private steps. Changes: write that scoping down as a rule (names inside a script
   are private to one call; only args, inputs and ends cross), and have tier 2 run a callee at two overlapping starts
   when a family or a cycle can start it twice. If a route could reach a step by name across two calls, the rule is
   broken. I did not read the theorems, only the statement of the problem.
10. **open: a family is a bounded traverse; test it at a few widths.** `traverse` threads one applicative computation
    through a container, so the shape depends only on the container's shape
    ([Applicative programming with effects](https://www.staff.city.ac.uk/~ross/papers/Applicative.pdf), section 3).
    With a ceiling it is a finite choice among widths `0..max`, which is `bindS` over a bounded set. Instances are
    interchangeable because the monoidal structure is symmetric (wires may be swapped,
    [coherence theorem 3.12](https://arxiv.org/abs/0908.3347)), which is why keys not positions is right. Changes: check
    a family at widths `0, 1, N-1, N, N+1, max` for an `N of` gate (my guess at the cutoffs; no source proves that
    small widths cover the large). Open: a proof or a paper on cutoffs for symmetric replicated processes. See [What
    this cannot tell us](#what-this-cannot-tell-us).
11. **steal: our tokens have identity, so count by who, not how many.** Petri nets come in two readings: in the
    "collective token philosophy" tokens in a place are just a number, in the "individual token philosophy" each token
    have "their own individual identity" ([Categories of Nets](https://arxiv.org/abs/2101.04238), introduction). Arc
    weights are the collective reading. An answer keyed by push and by reviewer is an individual token. Changes: a count
    gate counts distinct members inside one round; flow-gates.md already says to avoid arc weights as a vote count,
    and this is the reason in one line.
12. **steal: one normal form is a theorem, not a taste.** For symmetric monoidal categories, an equation holds "up to
    isomorphism of diagrams" if and only if it follows from the axioms ([survey](https://arxiv.org/abs/0908.3347),
    theorem 3.12). So the order of parallel pieces carries no meaning, and two flows that differ only in the order of
    routes or sends are the same flow. Changes: supports D59 and the tryout3 grader. One limit: the theorem is about
    diagrams with unlabeled nodes, while our step names pin nodes, so a sorted-by-name form is a normal form and
    "equal up to renaming steps" is a different, harder question we do not need.

---

## Construct by construct

Each row says where the construct lives in the algebra, what the checker can know before the run, and what must wait.

| Construct | Algebra | Before the run | Only at run time | Rule |
| --- | --- | --- | --- | --- |
| Route on a named answer | sum eliminator (`select`, `branch`, `\|\|\|`); `bindS` over a closed set | all targets, all cases routed, field fit | which case arrives; that the value fits its schema | cases are literals; every case routed |
| `&` split | applicative product; `&&&`; monoidal `⊗`; copy | every target started | nothing | only splits, never joins |
| Join after a split | merge = monoid | only via a gate | round key matches | no plain join (lesson 4) |
| `all of (a, b)` gate, fixed members | product with memory per round | members, answers, `unmet` routed | late answers dropped | members are literals |
| `N of (a, b, c)` gate, fixed members | finite choice among subsets; a conflict, not a `select` | structure; `N <= members` | which N, in what order | search decides behavior (tier 2) |
| `first of` race | conflict (deferred choice) | structure | which wins | losers' answers dropped; cancel is a message |
| Family over a run-time list | `traverse` plus bounded bind | one instance program, ceiling, gate-only reads | list length, key validity, duplicates | ceiling required; read only through a gate |
| Cycle with a cap | trace with fuel | every cycle crosses a capped route | the counter | check (1) |
| Script calls script | operad plugging | boundary types, acyclic call graph | args values | check (2); private state per call |
| `$arg` | first-order arg, fixed at start | its declared type | its value | fills arg values and family key lists only |
| Answer with a value test | needs `ArrowApply` or an expression | nothing | everything | refused; move the test into a program that answers with a closed case |
| Flow data from an agent | a free term | the same checker, at hand-over | the same | no computed node kinds in its JSON Schema |

Why I read the count gate and the race as outside `select`: `select` decides after its first argument's effect has
happened and then chooses what to skip. "Whichever of three answers comes first" has no first argument. That is a
conflict between enabled steps in a Petri net, which is the pattern flow-line-prior-art.md section 7.4 and
flow-gates.md already describe. This is my reading; the selective paper's own text on concurrency was not available to
me (see the end).

### A trace on the awkward cases

A design is not shown by its happy path. The cases below are the ones that could break the rule.

1. **Family with no owners.** The list is empty. Shape at width 0 is a valid shape, and the gate answers `empty`.
   Holds; this is why the checker tests width 0.
2. **Family list with a duplicate key, or more keys than the ceiling.** The count is a run-time fact. The ceiling is
   static, so the checker knows the worst case and the gate's `limit` route. Holds.
3. **Capped fix loop with a second way back.** `b.fix` is capped at 2, but `ci.check { red -> b.fix2 }` goes to a
   different input of `b` with no cap, and `b.fix2` pushes again. The cycle `b -> r -> b` through the second route
   has no capped route in it, yet a check that asks "does the SCC contain some capped route" passes. Delete-capped-routes
   finds it: the remaining graph still has a cycle. **This case breaks the weaker check and shapes check (1).**
4. **A global run cap exists already (`moves: 20`).** So decidability is never in doubt: every run is finite. This
   weakens the "undecidable" argument for per-cycle caps. What per-cycle caps still buy is a **small** search (3
   cases at depth 20 is about 3.5 billion paths, 3 cases at depth 2 per cycle is tiny) and a route the author can
   write for the cap being hit. Honest reading of lesson 3: the dataflow result says why an unbounded loop is a
   hazard in principle; our run cap already removes the hazard; the per-cycle cap is about cost and meaning.
5. **A script called twice at once.** A parent script starts `land-ticket` for tickets 7 and 9 through a family. If
   each call owns private steps, two tokens never meet and lesson 9's trap does not fire. If the callee names a shared
   step (`ci.check` of the whole repo) and two calls route to it, they share a place and the trap is live. This is why
   private names per call is a rule, not a habit.
6. **The same answer arrives twice, or the flow restarts.** The algebra has nothing to say: a repeat is a delivery
   fact. The static model sees one answer event, and the counters count uses. Holds only because the flow's memory is
   in its States (settled), so a restart cannot fire a route twice.
7. **A reviewer's notes are long and the author wants "big notes go to a person".** A value test in a route. Refused.
   The way through: a `triage` program answers `big` or `small`, and the line routes on those. The test moved into a
   box, where it is opaque but its output is closed. This is the selective pattern: the condition is itself an effect
   that returns an `Either`.
8. **An arg chooses the number of reviewers.** `--reviewers $n` fixes the count at start, not at check time. The
   checker treats `n` as ranging over its declared bounds and checks the endpoints. It needs a declared range, or the
   family's ceiling stands in. Holds with a range; without one, it would be an uncapped width.

---

## Per source area

### Arrows
Arrows keep "a static component independent of the input" ([A New
Notation for Arrows](https://www.staff.city.ac.uk/~ross/papers/notation.pdf), introduction). `ArrowChoice` adds
branching over sums, `ArrowLoop` adds feedback, `ArrowApply` adds higher-order application and makes the arrow as
strong as a monad ([Control.Arrow](https://hackage.haskell.org/package/base/docs/Control-Arrow.html)). The map to us:
`>>>` is a route, `&&&` is `&`, `|||` is a route block, `loop` is a fix round (with the delay a send gives), and
`ArrowApply` is the thing we refuse. flow-line-prior-art.md section 8.1 reaches the same map; the new part here is the
exact statement of the restriction (an arrow yielded by another arrow cannot be applied) and the reading of
the fix round as a trace, which makes "needs a delay and a bound" a property of the algebra, not a style rule.
The original arrows paper could not be read (see the end).

### Selective and free applicative functors
Selective functors are the right home for a language whose branches are closed and declared. Two mismatches. First,
`whileS` is defined by recursion on itself (`whileS act = whenS act (whileS act)`); our cycles are named graph edges,
which is the better shape for a checker because the graph is finite data. I did not run an analyzer over `whileS`.
Second, `select` is skew-associative (the source's own table says effects associate left but "we can't skip the effect
y and execute the effect z" when right-associated), a reminder that nested decisions keep order. Free applicatives give
the layering: a static part can be analyzed, and a dynamic part may read that analysis.

### Monoidal categories and string diagrams
Wiring diagrams are string diagrams. Copy and discard are free for information; a merge is a monoid; a loop is a trace.
Coherence says what is equal. The practical result is a short list of laws a property test can hold: parallel order
does not matter, nesting is associative, a gate's merge is commutative and associative, and "fit" is transitive.

### Operads of wiring diagrams
An operad is the algebra of "plug a diagram into a hole of another". Associativity gives separate compilation. The same
paper treats recursion as a "non-empty fixed point" of a plugged-in relation (section 5.2), which is not given by the
operad structure and which no checker gets for free.

### Petri nets as monoidal categories
A net presents a free symmetric monoidal category: places generate objects, transitions generate morphisms, a marking
is an object, a firing sequence is a morphism, and reachability asks whether a morphism exists
([Open Petri nets](https://arxiv.org/abs/1808.05415), section 1). That is the same algebra as the string diagrams, so
the workflow-net results in flow-patterns.md apply to our flows as the one object seen from two sides. The monoidal
view adds composition (lesson 8) and the individual-token reading (lesson 11).

### Dataflow scheduling (not in the brief, added)
Synchronous dataflow fixes how many tokens each node uses, so "scheduling ... can be done at compile time (statically)"
([Static Scheduling of Synchronous Data Flow
Programs](https://ptolemy.berkeley.edu/publications/papers/87/staticscheduling/staticscheduling.pdf)). The dynamic
version with routing on values is Turing-equivalent (lesson 3). These two papers draw the same line our rule draws:
amounts and shapes fixed in advance, versus values steering structure.

---

## Proposals for our language

Every spelling is a placeholder. Each proposal says where it agrees with or conflicts with an earlier file.

**P1. State the shape rule on page 1, in plain words.** Placeholder wording: "Every step, route and end is written
out. A value can fill an arg or name one instance in a family. A value never picks a step." Cost: one paragraph in
the sheet. Agrees with the settled rulings (names are literals, no expression in a route) and with flow-shells.md's
"static names, reserved words". No conflict.

**P2. Enforce the rule by what the grammar can say, then check the rest.** Three layers. (a) The grammar has no
expression slot at a structural position; `$name` appears only where an arg value or a family key list goes. A text
corpus of "tries to put a value where a name goes" (a few dozen lines) pins that. (b) The JSON Schema of flow data has
no node kind that computes a program, input or case. (c) The checker holds what a schema cannot: cycles, call graphs,
bounds. This is "make invalid states unrepresentable" first, a check second. Agrees with flow-parsing.md (thin front end,
checker on flow data) and flow-shells.md (the waist is published JSON).

**P3. `flow/uncapped-cycle`: delete every capped route; the rest must be acyclic.** Tier 1, about 40 lines (one depth
first search). The error names one route that closes the cycle and offers the fix, "cap it or route its end":

```
error flow/uncapped-cycle: ci.red -> b.fix2 closes a loop that nothing caps: b.pushed -> ci.check -> b.fix2 -> b.pushed
hint: add `max 2` to this route, and route its `limit` answer
```

Agrees with flow-patterns.md lesson 3 (`flow/cycle-has-no-cap`) and sharpens it: that file says every cycle must carry
a cap; this makes "carry" exact (a cut of capped routes), so one capped route cannot hide an uncapped sibling cycle.
The run-level `moves` cap stays as the last guard, as flow-agents.md D17 has it.

**P4. `flow/script-cycle`: the call graph of scripts must have no cycle.** Tier 1, about 60 lines including loading
published declarations by name and digest. **Conflicts, mildly, with flow-patterns.md,** which leaves recursion
"allowed only with a depth cap". My lean is to refuse until a flow needs it: a depth cap gives a flow whose net
grows with the branching factor to the depth (exponential), recursion is a fixed point the algebra does not give
(operad paper, section 5.2), and no standard the pattern initiative evaluated supports it (flow-patterns.md says so).
Reopen with a real example. Door left open: a depth cap works exactly like a route cap, so adding it later is a small
change that does not need a new idea.

**P5. Write the private-names rule.** Steps named inside a script exist for one call only. Across a script boundary
only args, inputs and declared ends pass. Tier 2 checks a callee at one start and at two overlapping starts when a
family or a cycle can start it twice (lesson 9). About 80 lines. New; no earlier file states the scoping rule or the
overlap check. flow-choreography.md's "one coordinator per run" is the neighbor: it gives a call its own coordinator.

**P6. Tier 2 prints its own size first, and has three verdicts.** Before searching, compute a crude upper bound
`B = product over steps of (cases + 1) x product over capped routes of (cap + 1) x product over gates of 2^members`,
times the family ceiling where one applies. Print it, compare it with the budget, and return `proved`, `refuted` (with
the shortest trace), or `over-budget` (a warning that names `B`). The formula is untested; the true reachable count is
far smaller (flow-patterns.md measured 52 to 174 states on the running example and 232,240 for six reviewers). Agrees
with flow-patterns.md's three tiers and its budget; adds the "over budget is a verdict, not a pass".

**P7. A gate's merge is a commutative monoid, so `met` carries a keyed record.** Fits index D51 (shared fields plus
`answers`) and tryout3's measured choice. No change; the algebra says why a keyed record works and a list does not.

**P8. Builders are combinators, not generators.** The TypeScript builders return flow data. A generator-style flow
(`yield*` a step, `if` on its result) is not offered. Programs keep `Build.toLayer(Effect.gen(...))`. This is a
decision for the owner (lean yes, 75%). It touches no settled ruling; it does shape how effect-workflow.md's
"keep the runner on `@kalfa/program`" reads for authors, since a generator written by a friend can be a monad in
disguise. Cost: a rule in the builders' README and one type-level test that no builder takes a function from a step's
answer to a step.

**P9. Property tests for the laws.** (a) fit is reflexive and transitive over the S5 rules (a checks against b and b
against c implies a against c); (b) normal form is idempotent and order-independent for routes and sends; (c) inlining a
script call and nesting it give the same flow data after normal form; (d) a gate's merge does not depend on arrival
order. About 120 lines. Agrees with flow-types.md (check at the seams) and D59.

**P10. Leave a closed enum arg as a door, not a feature.** Index decision 21 says a literal case list set by an arg is
"no for now". The algebra agrees on cost and adds a safe door: an arg with a **declared finite domain** is a `bindS`
over a bounded set, so the checker could take the union of its branches. The cost is multiplication of the checked
branches by the size of the domain. Keep "no for now"; note that the door is closed for cost and not for principle.
Does not overrule the lean.

---

## What this cannot tell us

- **Whether small widths cover large ones.** The family cutoff set in lesson 10 is my own reasoning. I know of no source
  that proves it for our gates, and I did not try to find a paper on cutoffs for replicated symmetric processes.
- **Whether the "private state per call" rule fully avoids the substitution trap.** The paper states the problem for
  workflow nets. Our steps are processes, not tokens, and external things (one repository, one ticket) are shared by
  every call but invisible to the net. The check covers the net, not the world.
- **Whether ignoring cancellation gives a useful tier 1 on real flows.** Lesson 7 is a reading of the over-approximation
  text; I built no net and ran no tool.
- **Any measurement.** Nothing was built or run except downloading papers and extracting their text. The line counts,
  the `B` bound and the percentages are estimates. A property test and a tier 2 prototype would turn most of them into
  numbers.
- **How learnable the rule is.** The one-sentence form in P1 is untested on a person or a model. flow-tryout3.md's
  harness is the place to test it.
- **How a race or count gate is best analyzed.** I place them outside `select` by reading; the paper that would
  confirm it was not available (below). A Petri net conflict is the model, and tier 2's search is the tool.
- **Colored Petri nets with round keys.** A round key is a color. I did not read a primary source on how colored nets
  keep unbounded color sets finite, so the "current versus stale" abstraction behind the late-drop guard is my idea.

## Sources not read, or read only in part

- **Selective Applicative Functors (the paper, [doi](https://doi.org/10.1145/3341694)): not read.** The author's PDF
  link returned a "page not found", the publisher returned 403, and the university eprint page had an expired
  certificate. Read instead: the library's README and source (`Control/Selective.hs` on its main branch) and the
  earlier blog post by the same author ([Selective applicative
  functors](https://blogs.ncl.ac.uk/andreymokhov/selective/)), which says the paper supersedes it. The abstract came
  only through a web search summary. Claims about the paper's examples, its laws' proofs and its case studies are not
  made here.
- **Generalising Monads to Arrows: not read.** The PDF downloaded but its fonts do not extract (the text is garbage),
  and a summarizing fetch of it also failed. Its claims were reached through the Control.Arrow documentation, the
  arrow calculus paper and the notation paper, all read.
- **Idioms are oblivious, arrows are meticulous, monads are promiscuous: not read.** Only its mention in the arrow
  calculus paper's references.
- **Build Systems a la Carte: not read** (the fetch returned a web page, not the paper). The selective blog post's
  use of tasks and dependencies was read.
- **Petri nets are monoids: not read.** Reached through Open Petri nets and Categories of Nets. The DOI from search is
  [10.1016/0890-5401(90)90013-8](https://doi.org/10.1016/0890-5401(90)90013-8), not opened.
- **Traced monoidal categories (the original paper): not read.** Reached through the notation paper (section 5.1) and
  the survey (sections 5.1 to 5.7).
- **Applicative programming with effects:** the file I read is a preprint ("Under consideration for publication"), and
  may differ from the published version.
- **Seven Sketches in Compositionality:** read sections 2.2.2, 2.2.3, 5.3.2, 5.4.2, the start of 4.4 and the start of
  6.5.1. The other 90 percent of the 17,000 extracted lines I skimmed by heading only. The book never mentions Petri
  nets (searched).
- **The operad of wiring diagrams:** read the introduction, the operad definition, the associativity remark and the
  start of section 5.2. This is a version 1 preprint. I did not check whether its diagrams allow feedback; the typed
  section and the proofs were skimmed only.
- **Open Petri nets, Categories of Nets, the survey of graphical languages:** abstracts, introductions and the cited
  theorem statements. Proofs not read.
- **Soundness of Workflow Nets:** sections 6.3, 6.11, 7 and 7.1 (already used by flow-patterns.md).
- **On Generating *-Sound Nets with Substitution:** introduction and section structure. Theorems not checked.
- **Static Scheduling of Synchronous Data Flow Programs; the ICASSP token flow paper:** the abstract and introduction
  of the first; the full four pages of the second. The long thesis behind the second was not read. The claim that
  switch, select and a few integer actors make dataflow Turing-equivalent was seen only in a search summary and is not
  used.
- **Not run:** no Haskell, no analyzer, no net tool, no model. Nothing was verified by execution.
