---
summary: Whether a small set of family widths proves all widths up to a ceiling safe for the checker's tier 2 search (an N of or all of gate over interchangeable instances), which symmetry reduction keeps that search small when instances are keyed by a run-time value, and whether a family needs a declared ceiling.
---

# Family widths and symmetry reduction in tier 2

Question: a family step runs one instance per key and feeds an `N of` or `all of` gate. Is there a small, proven set of
widths whose check covers every width up to the ceiling? Which symmetry reduction keeps tier 2's search small? Does a
family need a declared ceiling at all? Today is 2026-12-08. **Every spelling below is a placeholder.** The shapes are
the proposal. Built on [flow-algebra.md](flow-algebra.md), [flow-patterns.md](flow-patterns.md),
[flow-gates.md](flow-gates.md) and [flow-tryout3.md](flow-tryout3.md). Settled rulings are on
[issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7512990431).

## The answer in short

**No paper proves our list, and none covers our gate. A small throwaway model does, for the case that matters.** The
proven cutoff results are for guards that say "some other process is in state S" or "every other process is not in
state S", with a cutoff near the size of one process's state list
([Reducing Model Checking of the Many to the Few](https://www.cs.utexas.edu/ftp/techreports/tr00-03.pdf), later
tightened in [Tight Cutoffs for Guarded Protocols with Fairness](https://arxiv.org/abs/1505.03273)). A count gate
("at least N have approved") is neither. What the field gives us is a recipe and a warning: the recipe is a
monotonicity lemma plus a bounding lemma (add an instance, remove an instance, keep the behavior), and the warning is
that cutoffs can fail for properties about whole runs
([Parameterized model checking of rendezvous systems](https://pmc.ncbi.nlm.nih.gov/articles/PMC6560783/), theorem 4).
Our checks are reachability checks ("can it reach an end", "does a route ever fire"), which is the good side.

**The measured result (one toy model, 20 gate sets, widths 0 to 9).** Say a family is read only through gates, and
every gate threshold is a literal. Then every width from `max(N) + 1` up shows the flow exactly what that width shows,
where `max(N)` is the largest `N` among the `N of` gates (0 if there are none), plus 1 more if any gate is `all of`.
Cutoff = `max(N) + 1 (+ 1 if any all of)`. One gate `2 of`: cutoff 3. `all of`: 2. `1 of` plus `all of`: 3.
`2 of` plus `all of`: 4. Widths below the cutoff fall into classes: `0` (empty), `1..N-1` (answers `unmet` at once),
`N`, and `N+1` and up. Nothing else in a width is visible to the flow.

**Where that leaves algebra L10.** The guess `0, 1, N-1, N, N+1, max` is right as a list of class representatives,
and two picks are redundant: `1` and `N-1` are one class, and `max` is the same class as `N+1`. Keep `max` (and
`max+1`) as a test of the run-time ceiling, in the gate's own unit tests, not in tier 2. The minimal set for finding
bugs is `{0, N+1}`, because every behavior at any width from 1 up is also a behavior at `N+1` (checked for `N` 1 to 3).
The cheap complete set is `{0, N-1 (or 1), N, N+1}`.

**One conflict with an earlier file.** flow-patterns.md says to search families "at 1, 2 and 3 keys plus `empty` and
`limit`". That is right for `N <= 2` and `all of`. For `3 of` it misses every run where one reviewer is still
pending after the gate decided, because that needs width 4. Replace the fixed list with the formula above.

**Symmetry reduction.** Keys are interchangeable, so the full symmetric group acts on one family and the canonical form
of a state is its sorted list of instance states. That costs `O(n log n)` per state and no graph-isomorphism search
([Symmetry and Model Checking](https://people.irisa.fr/Nicolas.Markey/PDF/Papers/fmsd9%281-2%29-ES.pdf), and the
survey [Symmetry in Temporal Logic Model Checking](https://www.doc.ic.ac.uk/~afd/papers/2006/ACMSurvey.pdf), section
4.5). It turns `l^n` states into about `n^l`. In my model, one family of seven reviewers goes from 84,062 states to 544.
Merging the answer cases the gate does not count into one "failed" state cuts it again (57 states to 15 at width 8).
Cutoff widths plus sorting plus merging: three families of `2 of` at width 8 go from about 10 trillion round states to
343. The symmetry is safe here because our tier 2 asks reachability questions. It is unsafe for fairness and liveness
(TLC's own docs say so, section "Per source area").

**Does a family need a declared ceiling?** For the checker, no: with literal thresholds the cutoff is a function of
the gates, not of the ceiling. For the run, yes: some ceiling must exist so the gate can answer `limit`, and
flow-gates.md already gives the host one. So `max` stays optional, lowers the host ceiling, and the checker clips its
widths to it. A ceiling is required by the checker only when a threshold is not a literal (`$n`, a percent). Then check
every width from 0 to the ceiling, which the quotient makes cheap.

**What it costs.** About 260 lines with tests and 6 to 9 agent hours: sort and merge in tier 2 (about 40 lines), the
width formula (about 25), a tier 1 rule that keeps keys interchangeable (about 50), a differential test of the runner's
gate against a plain counter at every width up to 7 (about 70), and a property test that the cutoff formula holds on
the real step function (about 80). No new package.

**How sure.**

- 95% that the formula holds in my toy model (exhaustive over instance states, 20 gate sets).
- 75% that it holds on the real runner, because it rests on the shape rule: a family is read only through a gate, and the
  payload has one type at every width.
- 90% that sorting is sound for tier 2's reachability checks.
- 85% that the checker needs no ceiling when thresholds are literals.
- 70% that D7's 250,000-state budget can stay as it is, counted after reduction.

---

## Ranked lessons

1. **steal: the proof recipe is "add one, remove one".** Every cutoff proof in the guarded-protocol line has a
   monotonicity lemma (a behavior at `n` is a behavior at `n+1`) and a bounding lemma (a behavior at `n >= c` is a
   behavior at `c`) ([Tight Cutoffs](https://arxiv.org/abs/1505.03273), section 5, "Proof Structure"). The first is
   proved by an extra process that stays idle, or that copies another process. Our gate breaks the idle version:
   an idle extra instance raises the failure count that `unmet` needs, so the copy version is the one to use. In my
   model every width from 1 up is a subset of the behavior at `N+1`, which is the monotonicity lemma for our gate.
   Changes: tier 2 may check one large width instead of every width. Source for the recipe, not for our numbers.
2. **steal: the cutoff depends on the gates, not on the answer list.** The first cutoffs scale with the number of local
   states of one process ([Reducing Model Checking of the Many to the Few](https://www.cs.utexas.edu/ftp/techreports/tr00-03.pdf),
   introduction: "the cutoff is proportional to the sizes of the template processes"). A later paper shows the cutoff
   can scale with the number of distinct guards instead, because, in its words, "the communication between processes
   should be more important for the cutoff than their internal state space"
   ([Analyzing Guarded Protocols](https://arxiv.org/abs/1707.01369), introduction and theorem 1). That matches what I
   measured: my cutoff moves only with the thresholds that gates read, and a reviewer with six answer cases is no harder
   than one with two. Changes: the width list is computed from the gates that read the family.
3. **steal: counters instead of identities is an exact quotient when only counts are read.** Keep, per local state, the
   number of processes in it, and cut each counter at a constant
   ([Liveness with (0,1,infinity)-Counter Abstraction](https://cs.nyu.edu/home/people/in_memoriam/pnueli/PXZ02.htm):
   counters "saturated at 2"; the survey [Replication and abstraction: symmetry in automated formal
   verification](https://www.mdpi.com/2073-8994/2/2/799), section 6: "the counters are cut off at some value c").
   For a literal `N` the cut value is `N`, so the model has `O(N^2)` gate states for any width. It is the
   same object as the sorted list, written as a histogram. Changes: tier 2 may store a family as three counters
   (pending, counted, failed) and never as per-key records. Sorted lists are the simpler first step.
4. **steal: make keys a scalarset by construction.** A scalarset is an unordered finite type that the language only lets
   you compare for equality, copy, and use as an index of one array of the same type, with loops whose result does not
   depend on order ([survey](https://www.doc.ic.ac.uk/~afd/papers/2006/ACMSurvey.pdf), the scalarset part, pages 14
   and 15; original paper [Better verification through symmetry](https://doi.org/10.1007/BF00625968), not read).
   The tool then needs no symmetry proof: the checker of the language rejects what would break it. Our keys qualify if
   the language never orders them, slices them, names one literally beside the list, or lets two routes feed the same
   family in one round (proposal 3). Changes: a short rule list and one tier 1 error.
5. **steal: full symmetry makes the state a sorted list, and that is the cheap case.** "For the full symmetry group, and
   in the absence of shared variables, we can lexicographically sort a state vector" in `O(n log n)`; under arbitrary
   symmetry, finding equal states "is as hard as the graph isomorphism problem"
   ([Replication and abstraction](https://www.mdpi.com/2073-8994/2/2/799), section 4.2, read through a summarizing
   fetch). The first symmetry paper gives the size win: "`l^n` states" become "on the order of `n^l`", and with full
   symmetry at most `|L|` conjuncts (one per local state) need checking
   ([Symmetry and Model Checking](https://people.irisa.fr/Nicolas.Markey/PDF/Papers/fmsd9%281-2%29-ES.pdf), introduction
   and section on representatives). Changes: keep every family in full symmetry; each literal key or second family on
   the same keys shrinks the group and costs real search.
6. **avoid: symmetry together with fairness or liveness.** TLC's docs say "Symmetry sets should not be used when
   checking liveness properties. Doing so can make TLC fail to find errors, or to report nonexistent errors"
   ([model values and symmetry](https://course.khoury.northeastern.edu/cs3650/parent/tla+/toolbox/plugins/org.lamport.tla.toolbox.doc_1.5.4.201710061831/html/model/model-values.html),
   summarizing fetch). The survey says fairness "is generally incompatible with basic symmetry reduction methods"
   because progress of one process cannot be tracked in the quotient (section 4.6.2). Murphi dropped its liveness
   checker because it "conflicted with important optimizations, particularly symmetry reduction"
   ([Murphi](https://en.wikipedia.org/wiki/Mur%CF%86), history section, secondary). Changes: tier 2 stays a reachability
   search ("can every state reach an end") where the quotient is exact. If "every step answers eventually" is ever
   added, turn the sort off for that check.
7. **avoid: declaring symmetry by hand.** TLC "does not check if a set you declare to be a symmetry set really is one"
   and then "can fail to find an error that it otherwise would find" (same page). Our version: derive the symmetry from
   the grammar and have tier 1 refuse flows that break it. The author never writes a symmetry declaration.
8. **steal: the decidable model is "one control process plus many identical users", which is our gate.** The classic
   result covers exactly a unique control process and any number of identical user processes
   ([Reasoning about Systems with Many Processes](https://people.irisa.fr/Nicolas.Markey/PDF/Papers/jacm39%283%29-GS.pdf),
   abstract and section 3). It builds a vector addition system and runs double exponential in the process sizes, and
   with fairness it is "as hard as the reachability problem for vector addition systems". Without a control process
   (identical users only) it is polynomial, and the proof rests on one observation: two runs of `n` and `n'` users
   can be run side by side as `n + n'` users (lemma 4.4 and its proof). Changes: a gate is the control process, so we
   are in the harder model, which is a reason to keep tier 2 to reachability and to cap widths by the cutoff.
9. **avoid: promising cutoffs for properties about whole runs.** Pairwise rendezvous systems "do not always have a
   cutoff for 1-index LTL\X formulas": one process's run can need `n` partners to alternate `n` times
   ([Parameterized model checking of rendezvous systems](https://pmc.ncbi.nlm.nih.gov/articles/PMC6560783/),
   theorem 4). Fair-run cutoffs are also larger than unfair ones
   ([Tight Cutoffs](https://arxiv.org/abs/1505.03273), table in section 5). Changes: say in the docs that the cutoff
   covers reachability, hazards and stalls, and nothing about the order or count of events along one run.
10. **steal: threshold guards are monotone, and bounds that do not depend on `n` exist for them.** For guards "at least
    t messages", "once true it remains true", and any run can be shortened to a length that depends on the number of
    rules and guards and not on the number of processes ([A Short Counterexample Property](https://arxiv.org/abs/1608.05327),
    section 2.2 and theorems 6.3 and 6.4: representative schedules of length at most `6 * |R|`). This is the nearest
    published cousin of our count gate, and it is for parametric thresholds like `n - t`, which we do not have yet.
    It says a cutoff for non-literal thresholds is plausible. Changes: for a percent or `$n` threshold, do not assume
    the formula; check every width up to the ceiling (proposal 4).
11. **open: skip the width entirely with a coverability search.** For systems that are monotone in a well quasi-order,
    "coverability for such systems was shown decidable in 1996", with a backward search that needs no bound on the
    number of instances ([Well Behaved Transition Systems](https://arxiv.org/abs/1608.02636), introduction; the 1996
    and 2000 papers it cites, not read). Our `unmet` test ("N can no longer be reached") is a test that more pending
    instances can switch off, so the system is not plainly monotone. With a literal `N` the count is bounded, which
    likely repairs it. I did not work this out. It is the path to "no width at all" if the cutoff ever fails us.
12. **steal: print the widths that were checked.** None of the cutoff papers do this, but every one of them states the
    cutoff as part of the result, and TLC users are told the model size. A check that passed at widths `0, 1, 2, 3`
    must say so, with the assumption it rests on (gates only, literal thresholds). Over-budget and assumption failures
    are loud, never a silent pass (algebra lesson 7).

---

## Per source area

### Parameterized verification cutoffs
Two papers give the proven numbers. The first states the framework: a cutoff `c` is good if a property holds for all
sizes exactly when it holds for every size up to `c`, for systems whose guards are "some process is in state S" or
"all others are not" ([Reducing Model Checking of the Many to the Few](https://www.cs.utexas.edu/ftp/techreports/tr00-03.pdf),
section 1). For one class of processes the cutoff is `|U| + 1`, with `|U|` the number of local states (cutoff theorem
in section 4.1; the introduction writes `+ 2`, so I would not quote the constant without the published version, which
I could not read). The second paper tightens these to `|B| + k + 1` for the disjunctive case and `k + 1` for the
conjunctive case, with `k` the number of processes a property names, and proves the table tight
([Tight Cutoffs](https://arxiv.org/abs/1505.03273), section 5). A third shows how to scale with the number of guards
([Analyzing Guarded Protocols](https://arxiv.org/abs/1707.01369), theorem 1: `|G| + k + 1`).

What this means for us: `k` is the number of instances a property names. Our properties name none (no route ever
reads one instance), so `k` is 0 or 1 and the only thing left is how many instances a gate can tell apart, which is
`N`. That is why the count gate cutoff in my model comes out near `N` and not near the answer count. The gap: these
theorems cover "exists" and "all" guards, not "at least N", so I cannot cite them for the number itself.

### German and Sistla
The paper that started this line. Its first model is a control process plus any number of identical users, and its
algorithm turns that into a vector addition system
([Reasoning about Systems with Many Processes](https://people.irisa.fr/Nicolas.Markey/PDF/Papers/jacm39%283%29-GS.pdf),
abstract; the PDF is a third-party copy, official record
[10.1145/146637.146681](https://doi.org/10.1145/146637.146681)). It gives no cutoffs. A later paper notes this and
says the authors' specs "can talk about one process only"
([Tight Cutoffs](https://arxiv.org/abs/1505.03273), related work). I read the abstract, the introduction and the
section on identical processes, not the proofs of the control-process model.

### Symmetry reduction (Emerson, Sistla, Clarke and others)
The group-theory frame: a quotient by a group `G` inside the automorphisms of the system and of the formula keeps the
truth of branching-time formulas, and `G` is the full symmetric group when processes are identical
([Symmetry and Model Checking](https://people.irisa.fr/Nicolas.Markey/PDF/Papers/fmsd9%281-2%29-ES.pdf), introduction).
That condition is the one we must meet: our properties ("a route fires", "an end is reachable") are the same for every
renaming of keys, so the quotient is exact. Computing the full automorphism group is as hard as graph isomorphism, but
we never compute it, because one family is a full symmetric group by construction. The survey
([Symmetry in Temporal Logic Model Checking](https://www.doc.ic.ac.uk/~afd/papers/2006/ACMSurvey.pdf), section 4.5)
adds: for the full group, the least member of an orbit is found by sorting. Counterexamples: expand only the stored
concrete state of each class, so a path back to the start is always a real path with real keys.

### Murphi scalarsets
A scalarset is a subrange of integers with restricted operations, listed in the survey (pages 14 and 15): arrays
indexed by exactly that type, terms that are only variable references, comparison only with `=`, assignment only
within the type, for-loops whose result does not depend on order. These make "every permutation an automorphism"
a theorem (theorem 4 there). A scalarset never used as an array or loop index is a data scalarset and the program is
data independent; then the quotients for any two sizes above some bound are isomorphic (theorem 5, quoted there from
the 1996 paper, which I could not open). The theorem says such a bound exists and gives no number. The survey also says
the scalarset method is "not a push-button reduction technique" (the modeler must mark it), which is our reason to
derive it from the grammar. The original [Better verification through symmetry](https://doi.org/10.1007/BF00625968) is
paywalled for me; I have its abstract through a search summary only.

### TLC and the SYMMETRY option
TLC lets a model declare a set of model values as symmetric, "reduces the number of reachable states ... by up to 3!,
or 6" for a set of three, does not check that the set really is symmetric, and warns against liveness checks
([Model Values and Symmetry](https://course.khoury.northeastern.edu/cs3650/parent/tla+/toolbox/plugins/org.lamport.tla.toolbox.doc_1.5.4.201710061831/html/model/model-values.html),
summarizing fetch). A mailing-list thread has the language's designer saying that with a symmetric spec and property a
reported error is probably real, but "TLC may fail to report an error even though the property does not hold"
([Symmetry and Liveness](https://groups.google.com/g/tlaplus/c/BfGh3OA2zyM), summarizing fetch). Another thread shows
a cost: one user found over 99.5 percent of the time went into building permuted states, and the best result came from
a single symmetry set of size 3 ([The effect of symmetry sets on TLC performance](https://groups.google.com/g/tlaplus/c/LlUYtAG8OyE),
summarizing fetch). Lesson for us: TLC pays factorial time because it permutes. We sort, which is `n log n`, so the
cost warning does not transfer, and the soundness warning (liveness) does.

### Well-structured transition systems
Coverability ("can a state at least this big be reached") is decidable for every system that is monotone in a well
quasi-order, by a backward search ([Well Behaved Transition Systems](https://arxiv.org/abs/1608.02636), introduction;
the 1996 and 2000 papers it cites were not read). A family of unbounded width could be checked with no width at all.
Our `unmet` guard is not upward closed, and the backward search is a second tier 2 to build. Worth a prototype only
if the cutoff formula fails on the real step function.

### Counter abstraction and threshold automata
The nearest relatives of the count gate, covered by lessons 3 and 10. Both work with parametric thresholds. Ours are
literal, which is the easy case. A reachability paper on threshold automata
([CONCUR 2018](https://drops.dagstuhl.de/entities/document/10.4230/LIPIcs.CONCUR.2018.19/metadata/bibtex)) is known to me
only through a search summary.

---

## What I measured (a throwaway model, not kept)

The scripts were about 300 lines of Python in a scratch folder, in the same spirit as the one flow-patterns.md used.
Redoing it is a small job from this description. The numbers differ from flow-patterns.md's (232,240 states for six
reviewers) because the model differs, so only ratios and growth are comparable.

**Model.** A round has `w` instances. Each is pending (`P`), approved (`A`), changes (`C`) or failed (`X`), and answers
once per round. The gate decides once: `met` when approvals reach `need`; `unmet` when `w` minus failures falls below
`need`; `empty` at width 0. `need` is `N`, or `w` for `all of`. A decided round drops late answers, so late answers
change no state. The flow: build, then a round, then `met` goes to CI (green is done, red is a fix) and `unmet` is a
fix, with at most 2 fix rounds, then `stopped`. "Stuck" means a state that cannot reach an end.

**What the flow can see (my definition of a signature).** The gate's decision, the order of decisions when several
gates read one family, and whether any instance was still pending when the last gate decided. Nothing else leaves a
round, because a family is read only through gates and the payload is a record keyed by key whose type does not depend
on width ([flow-gates.md](flow-gates.md), "A family's answers are only ever read through a gate"). This definition is
the weakest link: it is only as true as that rule.

**Cutoff, exhaustive over all instance states, widths 0 to 9.**

| gates reading the family | smallest width whose signature equals the one at width 9 |
| --- | --- |
| `1 of` | 2 |
| `2 of` | 3 |
| `3 of` | 4 |
| `4 of` | 5 |
| `all of` | 2 |
| `1 of`, `all of` | 3 |
| `2 of`, `all of` | 4 |
| `3 of`, `all of` | 5 |
| `4 of`, `all of` | 6 |
| `1 of`, `2 of` | 3 |
| `2 of`, `3 of` | 4 |
| `3 of`, `2 of`, `1 of` | 4 |
| `all of`, `all of` | 2 |
| `2 of`, `all of`, `all of` | 4 |
| `1 of`, `all of`, `2 of` | 4 |

Every row equals `max(N) + 1` plus 1 when an `all of` gate is present. Two gates over one family do not add: the cutoff
is set by the largest, because the same instances serve both.

**Classes of widths with equal signatures.** For `2 of`: `{0}`, `{1}`, `{2}`, `{3..7}`. For `3 of`: `{0}`, `{1, 2}`,
`{3}`, `{4..8}`. For `1..N-1` the gate answers `unmet` without any answer arriving. For `N` the gate can fail with
a straggler but cannot approve with one. For `N+1` and up both can. Every width from 1 up is a subset of the behavior
at `N+1` (checked for `N` 1 to 3). Majority (`floor(w/2)+1`), "all but one" and two thirds each gave classes
`{0}`, `{1}`, `{2}`, `{3..10}` under this coarse signature, so a non-literal threshold looks small too, but I do not
trust a signature that coarse for thresholds that move with the width.

**Whole-flow state counts (one gate, sorted means full symmetry), widths 1 to 7.**

| late answers | gate | reduction | w=1 | w=2 | w=3 | w=4 | w=5 | w=6 | w=7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| dropped | `all of` | none | 22 | 46 | 106 | 250 | 586 | 1,354 | 3,082 |
| dropped | `all of` | sorted | 22 | 31 | 40 | 49 | 58 | 67 | 76 |
| dropped | `2 of` | none | | 46 | 175 | 691 | 2,668 | 10,024 | 36,805 |
| dropped | `2 of` | sorted | | 31 | 55 | 88 | 130 | 181 | 241 |
| kept | `all of` | none | 26 | 62 | 154 | 378 | 906 | 2,122 | 4,874 |
| kept | `all of` | sorted | 26 | 39 | 52 | 65 | 78 | 91 | 104 |
| kept | `2 of` | none | | 62 | 268 | 1,149 | 4,863 | 20,332 | 84,062 |
| kept | `2 of` | sorted | | 39 | 82 | 149 | 245 | 375 | 544 |

"Kept" means the search also tracks answers that arrive after the decision and are then dropped, the way a model that
does not clear its memory would. Growth without reduction is about 2.2 to 4.3 times per added reviewer, and with sorting
it is polynomial. The same defect (the `unmet` route goes nowhere) was found by both searches at every width, with
different counts of stuck states (24 versus 12 at width 2), so report existence and one shortest trace, never a count
of defective states.

**A width chosen fresh each round** (an owners list that can have any length). With sorting, all widths 0 to 8 cost 997
states for `2 of` and 379 for `all of`. The cutoff widths `{0, 1, 2, 3}` and `{0, 1, 2}` cost 82 and 46, and showed
the same three decisions (`empty`, `met`, `unmet`).

**Round states per family** (the round only, not the fix cycle), for `2 of` with four local states: width 8 explicit
21,754, sorted 57, and with the cases the gate does not count merged into one failed state, 15. At the cutoff width 3
and sorted: 7. Independent families multiply: one is 7, two are 49, three are 343 at the cutoff, against 21,754, about
4.7 times 10^8 and about 1.0 times 10^13 at width 8 without reduction.

**What these numbers do not show.** A real step function, timers, withdraw, payloads, nested families, or any person
and model run. Nothing here spent money.

---

## Proposals for our language

Placeholders: every spelling, code and message. Each says where it agrees with or conflicts with an earlier file.

**P1. Tier 2 checks a family at the class representatives its gates need.** For the gates reading family `r`, let
`m = max(N)` over its `N of` gates (0 if none) and `a = 1` if any gate is `all of`, else 0. Check widths
`{0, 1, m, m+1+a}` (as a set, clipped to `1..ceiling`), plus the `limit` answer at width `ceiling + 1` (no instances
run). Widths `1..m-1` fall in the class of width 1; width `m+1+a` stands for every larger width. About 25 lines.
**Conflicts with flow-patterns.md proposal 5** ("1, 2 and 3 keys plus `empty` and `limit`"), which misses the late
answer after `met` for `N >= 3`. **Agrees with flow-algebra.md L10** on the representatives and **narrows it**: `max`
is a test of the runner's ceiling, not of the flow. **Agrees with flow-gates.md**: `empty` and `limit` are routed
answers, and "fewer instances than N answers `unmet` at once" is the class `1..N-1`.

**P2. Tier 2 stores a family as a sorted list of instance states, merged by what the gate counts.** Merge every answer
case the gate does not read into one "failed" state (so a reviewer with six cases has three local states: pending,
counted, failed). Sort after every move. Keep the concrete state of the first visit to a class and expand only that, so
a shortest trace shows real keys. About 40 lines in the search, reusing the runner's own step function as
flow-patterns.md already says. Agrees with flow-patterns.md lesson 8 ("treat family instances as interchangeable");
this is that, made exact. An alternative spelling for later is three counters (lesson 3). Cross-check note: if the
gate gains flow-branchfail.md's third end `broke`, it reads a vote against apart from a reserved answer, so the merge
keeps four local states (pending, counted, against, failed), not three. A rerun of the single-gate model with that
four-state gate, in the cross-check round, gave the same cutoffs (`N + 1` for `1 of` to `4 of`, 2 for `all of`), with
every width from 1 up a subset of the cutoff width.

**P3. Tier 1 keeps keys interchangeable.** One new error family, `flow/family-asymmetric` (placeholder), for any flow
that lets a key be told apart from another: (a) a literal key beside a list on the same family
(`r[alice]` and `r[found.owners]`); (b) two different routes into one family in the same round (a key in both lists
would be asked twice, so identity shows); (c) a family read outside a gate (already `flow/family-needs-a-gate` in
flow-gates.md); (d) any grammar that orders, slices, or does arithmetic on a key (the grammar should have none; add a
corpus line that tries). The fix hint for (a) is "give that reviewer its own step". About 50 lines. New; no earlier
file states the symmetry rule. It is the scalarset discipline (lesson 4).

**P4. Ceiling: the host's by default, the checker needs none for literal thresholds.** `max` stays optional. When a
threshold is `$n` or a percent, the checker needs the ceiling and checks every width `0..ceiling`; with the quotient
that is cheap (three local states give `C(w+2, 2)` states, 153 at width 16). Where `N` is above the ceiling, `met`
can never fire: report it as a tier 1 warning (`flow/gate-never-met`, placeholder) and not as a search result.
**Relaxes flow-algebra.md trace 8** ("needs a declared range, or the family's ceiling stands in"): for a literal `N`
no range is needed, because width past `N+1` adds nothing visible. A literal `N` with a width from an arg still needs
the run-time ceiling. **Agrees with flow-gates.md** ("`max 10` lowers the host's ceiling", "more keys than the ceiling
make the gate answer `limit`"), and with trace cases 1 and 2 of flow-algebra.md: an empty list is width 0, a repeated
key is one send (width is the count of distinct keys), and an over-ceiling list answers `limit`.

**P5. D7: keep the budget, count it after reduction, change the size bound.** Keep 250,000 states or 3 seconds
(flow-patterns.md proposal 5), counted in classes, not concrete states. Replace flow-algebra.md P6's "times the family
ceiling" with "times the number of widths checked (at most 4 per family) times the per-family class count"; for `N of`
with three local states the class count for a round is below `C(c+2, 2) + 1` at cutoff `c`. The printed bound stays
the first line of every tier 2 report, with the widths. **Conflicts mildly with flow-algebra.md P6** (which scales with
the ceiling) and **with flow-patterns.md's six-reviewer 232,240** (which becomes a few hundred states at most in my model). Confidence 70%: the
budget could be lower, but I measured no real flow.

**P6. A summary line says what was checked and what it assumed.** For example: "r checked at widths 0, 1, 3 and 4;
holds for every width up to 10 if r is read only through gates with literal thresholds." If an assumption fails, tier 1
fires instead and tier 2 does not claim coverage. About 15 lines. Agrees with algebra lesson 7 (three verdicts, over
budget is never a pass).

**P7. Test the gate once, at its boundaries, not per flow.** The runner's gate gets a differential test against a plain
counter at every width `0..7` and every `N`, exhaustive over instance states (`4^7` is 16,384), plus the ceiling's
`max` and `max + 1`. This is where L10's `N-1, N, max` belong. About 70 lines. A second property test runs the cutoff
formula against the real step function on generated gate sets (width up to 9, as in the table): "behavior at any width
from 1 up is a subset of the behavior at the cutoff". About 80 lines. This test is what turns 75% into 90%.

**P8. Tier 2 stays a reachability search.** No fairness assumption and no per-run counting property in v1. Say it in the
tier 2 docs (lesson 9). If fairness is added later (for example "every step eventually answers"), run that check
without the sort, or find a symmetry-and-fairness method first (the survey's section 4.6.2 lists some). Agrees with
flow-patterns.md ("a finished run looks like a deadlock ... say which states are ends") and with algebra lesson 7.

---

## An example that tries to break the idea

Real shape: `2 of` over reviewers `a`, `b`, `c` (width 3), a fix cap of 2, owners list changing between rounds.

1. Round 1, push 1: list `[a, b, c]`, width 3, `N = 2`. `b` and `c` ask for changes first. Failures are 2 and `3 - 2 = 1 < 2`,
   so the gate answers `unmet` with `a` still pending. `a`'s later `approved` names push 1 and is dropped. A straggler
   after `unmet` is already possible at width 2. A straggler after `met` needs width 3, which is why 3 is the cutoff.
2. Fix round, push 2: the list is now `[a, d]`, width 2, so `N = 2` is `all of` in effect. `a` keeps its memory (same
   process). `c` was dropped from the list but its old answer, if it comes, names push 1 and is dropped. `d` is new.
3. Push 3 (the second and last fix): the list is `[a, b, c]` again. Now `b` has two answers in flight, one for push 1
   and one for push 3. A process answers its inbox in order, so the old one comes first and is dropped. The model lets
   any order, which is a safe over-approximation.
4. Where it could break: if the flow's memory kept `b`'s push 1 answer into push 3 (a "previous answers" field on
   `met`), then key identity would cross rounds and the quotient would lose it. flow-gates.md says the gate keeps "each
   listed step's newest answer" per round, so it does not. The rule belongs in P3: no per-key memory crosses a round
   that the flow can read.
5. A restart in the middle of round 1: the gate's memory is in the flow's state, which is serialized and sorted back
   into the same class, so nothing changes. Agrees with algebra trace 6.

This example fails the idea in exactly one place, step 4, and a rule closes it. It does not touch the cutoff.

---

## What this cannot tell us

- **Whether the formula holds on the real runner.** The model is mine, has no timers, payloads, withdraw or nesting, and
  uses a signature I defined. The 75% above is a guess about how closely the shape rule is kept. P7's property test is
  the real answer.
- **Nested families and gates over gates.** A family of gates keyed by file (the code owners example in flow-gates.md)
  is a product of symmetric groups. I expect a cutoff per level, multiplied, and measured none of it.
- **Non-literal thresholds.** The majority, all-but-one and two-thirds runs used a coarse signature and widths to 10.
  They look small. I have no proof, and the threshold automata papers show proofs for such thresholds are hard.
- **Coverability without a width.** Lesson 11 is a pointer, not a worked case.
- **Fairness with symmetry.** I read two sentences from the survey and the TLC warnings. The papers on symmetry
  reduction under fairness, which exist, I did not read.
- **Cost on a real flow.** Tier 2's size on 20 real flows is still unmeasured, as flow-patterns.md says.
- **Whether authors will accept P3.** A literal key beside a list is natural to write. The hint (give it its own step)
  is untested on a person or a model.

## Sources I could not read, or read only in part

- **Better verification through symmetry** (Murphi scalarsets): paywalled. Reached through the survey's description of it
  (section 3 there) and a search summary of its abstract.
- **Reducing Model Checking of the Many to the Few:** I read the 2000 technical report (introduction, the disjunctive
  and conjunctive cutoff statements, related work), not the published conference version. The introduction writes the
  cutoff as `|U| + 2` and the theorem as `|U| + 1`, so take constants from the later papers.
- **Tight Cutoffs for Guarded Protocols with Fairness:** read the introduction, the existing theorems, the table and the
  proof structure. The proofs of the new lemmas were skimmed.
- **Analyzing Guarded Protocols:** abstract, introduction and theorem 1 only.
- **Reasoning about Systems with Many Processes:** abstract, introduction and section 4 up to lemma 4.4. The third-party
  PDF has scan errors in its text. Sections 3 (the vector addition system proof) and 5 on were not read.
- **Symmetry and Model Checking:** introduction, the paragraph on the full group, and the mutual exclusion example. The
  theorems were not checked.
- **Symmetry in Temporal Logic Model Checking** (the ACM survey): read sections 4.5 and 4.6 and the scalarset part of the
  detection section in full, not the rest.
- **Replication and abstraction: symmetry in automated formal verification:** read through a summarizing fetch in two
  parts (the first 100,000 characters and a later chunk that began partway through section 6). Quoted sentences may differ
  in small words.
- **TLC's model values page and the two mailing-list threads:** summarizing fetch only. The threads are truncated.
- **Murphi's Wikipedia page:** secondary; summarizing fetch.
- **A Short Counterexample Property:** read the model section and theorems 6.3 and 6.4. The proofs and the
  experiments were not read. **Reachability in parameterized systems: all flavors of threshold automata:** a search
  summary only.
- **Parameterized model checking of rendezvous systems:** abstract, introduction and theorems 4 and 5. Its theorems on
  decidable cases and complexity were not read.
- **Well Behaved Transition Systems:** introduction and definitions. The backward-search papers it cites for the 1996
  result were not opened.
- **Liveness with (0,1,infinity)-Counter Abstraction:** abstract on the author's page only.
- **Wolper's data independence paper (the root of theorem 5):** not read; reached through the survey.
- **Not run:** no model checker (TLC, Murphi, a net tool), no flow, no model call. Nothing cost money. The only
  execution was my small model.
