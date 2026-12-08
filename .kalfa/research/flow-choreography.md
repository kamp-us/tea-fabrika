---
summary: What choreographic programming (global programs, endpoint projection, deadlock freedom by construction, knowledge of choice) tells the flow language, and whether the flow program is one central coordinator or should be projected per step.
---

# Choreographic programming for the flow language

Question: a flow line is one global description of how several programs talk. That is what a choreography is. What can
our checker borrow from choreographic programming and multiparty session types, and is our flow program a choreography
run by one coordinator, or should the line be projected onto each step? The bar is the one set on
[issue 3494](https://github.com/kamp-us/tea-fabrika/issues/3494): type safe, excellent errors, learnable in 15 minutes
by a person and from one prompt by an agent. **Every spelling below is a placeholder.** The shapes are the proposal.

This builds on [flow-types.md](flow-types.md) section 6 (session types), [flow-patterns.md](flow-patterns.md) (three
checker tiers), [flow-gates.md](flow-gates.md) (rounds, `stop open`) and [flow-delivery.md](flow-delivery.md) (cursor,
keys). It does not repeat them. D and decision numbers (D6, D26, decision 8) are from
[flow-language-index.md](flow-language-index.md).

**Method.** I downloaded and read the papers as full text (not through a summarizing fetch), except where a section
below says "fetch extract". Quotes are exact. Where a claim is my own reasoning, it says so. I ran no code: the traces
below are by hand.

---

## The answer

**Keep one coordinator per run. Do not project code onto steps. Do use projection as a pure function that the checker,
the error printer and a run-time monitor share.** Then borrow four cheap checks from the theory, and promise less than
the theory does.

1. **Our flow program is a choreography run by a central interpreter.** The literature allows this: HasChor's
   choreographies are "directly runnable using `runChoreo` as well as being projectable"
   ([HasChor](https://arxiv.org/abs/2303.00924)). Projecting code onto a step needs the step to carry flow code. Our
   steps are independent programs that know nothing of flows (settled), so per-step projection is not possible. It would
   also lose three things the hub gives: exact stall detection, one place for rights checks, and replay as a fold.
2. **Do not promise "deadlock free by construction".** The proofs assume foreign code terminates, messages are not lost,
   and communication never blocks forever. Choral's authors say these "usually do not hold" in the real world and call
   for "timeout and supervision" ([Choral](https://arxiv.org/abs/2005.09520)). We can make the assumptions true at the
   hub instead: every ask ends in an answer or a reserved answer, every cycle is capped, delivery is reliable and
   ordered. Then promise one sentence: every run ends in `done`, `stopped` or `stalled`, never silence.
3. **Four checks to take, in tier order.** (a) Linearity, the theory's name for "no two writers into one input", which
   also catches a loop that re-enters a split while the old round is still open. (b) A gate that waits on a member that
   a route withdraws or never starts (the "waiting for an answer that will never come" error). (c) Bystanders: a step
   with work in flight that the chosen branch ignores gets a hint, not an error. (d) Interface conformance, which is
   our tier 0, seen as projection.
4. **Knowledge of choice is mostly free for us.** A choice is always one step's closed answer, and the hub hears it. The
   only problem is a bystander with work in flight. Classic choreographies treat a missed notification as a deadlock;
   with keyed rounds ours is waste, not a stall, except at a gate.

**What it costs.** About 350 lines and 15 agent hours on top of what the earlier files already propose, much of it
sharing files with them: the shared `project` function (about 80 lines), the gate-waits-on-withdrawn rule (about 60), the
overlapping-rounds rule (about 40, part of the multi-merge work), the bystander hint (about 30), a run-ends property test
for the runner (about 100), and one glossary paragraph. These are guesses sized against flow-patterns.md's tier numbers,
not measurements.

**How sure.** About 85% on "one coordinator, projection only as a function". About 80% on "do not promise deadlock
freedom". About 70% on the bystander split (stall versus waste). About 65% that one unrolling of a capped cycle is enough
to find overlapping rounds (the theory proves it for its own types, not for ours; unchecked). About 30% on every
spelling.

---

## Ranked lessons

1. **steal: run the choreography with one coordinator; project only as a function.** A choreography is "one unified
   program" that is "compiled to individual programs that run on each node"
   ([HasChor](https://arxiv.org/abs/2303.00924)), but it also has a direct semantics, and HasChor suggests viewing that
   direct semantics "as a specification". Pirouette writes "a centralized functional program"
   ([Pirouette](https://arxiv.org/abs/2111.03484)). Choral lists the cost of the distributed route: a failure that
   crosses roles is a knowledge-of-choice problem, and "all models proposed so far" either "rely on specialised
   orchestration primitives in the target language (i.e., some form of middleware)" or "synthesise new communications for
   recovery" ([Choral](https://arxiv.org/abs/2005.09520), section 4.1).
   Our hub is that middleware. It also means a host in another language needs no choreography library, only a published
   declaration, while Haskell, Rust, TypeScript and Elixir each need their own library at every node
   ([Census-polymorphic CP](https://arxiv.org/abs/2412.02107), [Chorex](https://arxiv.org/abs/2511.15820)).
2. **avoid: promising deadlock freedom, and say what we do promise.** The classic theorem is conditional. Choral: the
   assumptions "are that foreign code ... always terminates, and that communication never blocks the sender or receiver
   indefinitely. In the real world, these assumptions usually do not hold"
   ([Choral](https://arxiv.org/abs/2005.09520), section 7). Pirouette assumes synchronous channels where "messages do
   not get lost in the air" ([Pirouette](https://arxiv.org/abs/2111.03484)). Classic multiparty session types had
   "flawed subject reduction proofs" in extensions that overlooked their own restrictions
   ([Less Is More](https://mrg.cs.ox.ac.uk/publications/less-is-more-multiparty-session-types-revisited/preprint.pdf)).
   Agrees with flow-types.md lesson 12.
3. **steal: make the theory's assumptions true at the hub.** In the global calculus, "every term but 0 has a
   corresponding semantic rule that can reduce it" ([Deadlock-freedom-by-design](https://www.fabriziomontesi.com/files/cm13.pdf)),
   because an interaction is one atomic move. For us an answer is another program's move, so the hub must turn "never
   answers" into a move: `timeout` and `down` (flow-types.md), caps on every cycle (flow-patterns.md), and a reliable,
   ordered, once-only stream (flow-delivery.md). Scribble's baseline is the same: "asynchronous but reliable and
   role-to-role ordered messaging" ([Scribble](https://mrg.cs.ox.ac.uk/publications/the-scribble-protocol-language/invited.pdf)).
   This is one more reason for D1 (hear every answer): "newest wins" breaks the assumption all the proofs use.
4. **steal: sort knowledge-of-choice failures into stall and waste.** Choral: knowledge of choice "is required only when
   necessary: if A makes a choice and another role ... performs the same actions ... in both branches, then no selection
   is necessary" ([Choral](https://arxiv.org/abs/2005.09520)). Pirouette says the same about a role that "behaves the
   same" ([Pirouette](https://arxiv.org/abs/2111.03484)). Chorex makes a missing `notify:` a compile-time error
   ([Chorex](https://arxiv.org/abs/2511.15820)). For us a step that idles behaves the same in every branch, so only
   steps with work in flight matter. A gate that waits on one of them is a stall (error). Otherwise its late answer is
   dropped by the round (waste, a hint). See proposals 3 and 4.
5. **steal: linearity, the name and the cheap decision for the multi-merge.** "A global type is linear iff its one-time
   unfolding is linear. The linearity of a global type is decidable." The paper's picture: two parallel `C -> D : s` give
   "an input conflict at D"
   ([Multiparty Asynchronous Session Types](https://www.doc.ic.ac.uk/~yoshida/multiparty/multiparty.pdf), section 3).
   [Deadlock-freedom-by-design](https://www.fabriziomontesi.com/files/cm13.pdf) adds that linearity "avoid[s] races
   between active threads". That is flow-gates.md's multi-merge. The same paper's looping example (a loop body that
   runs in parallel with itself) is our "loop back into a split while the old round is open". Agrees with D6 and D26;
   adds one rule (proposal 5).
6. **steal: a choice is a closed label chosen by its owner; keep "no `if`".** Choral requires selection values to be
   "enumerated types" (`@SelectionMethod`), Pirouette sends `L` or `R`, session types send labels
   ([Choral](https://arxiv.org/abs/2005.09520), [Pirouette](https://arxiv.org/abs/2111.03484),
   [multiparty session types](https://www.doc.ic.ac.uk/~yoshida/multiparty/multiparty.pdf)). A choreographic `if` on a
   role's local data creates the whole knowledge-of-choice problem. Our settled rule (a route fires on a step's closed
   answer, no data guards) removes it for the selector by construction. Supports lesson 1 of the index.
7. **steal: projection as one pure function used three ways.** Scribble's projection "preserves the dependencies" and,
   given well-formedness, "safely discard[s] all message actions not involving" the role
   ([Scribble](https://mrg.cs.ox.ac.uk/publications/the-scribble-protocol-language/invited.pdf)). Its monitors check
   both "messages dispatched by the endpoint ... and the messages inbound". `project(flow, step)` gives the local view:
   what the flow sends the step, what it expects back, and how many asks can be open. Uses: tier 0 conformance, the
   `explain` view for a step, and the run-time check at the hub. No generated code.
8. **steal: every run is a session, and every message carries its key.** Choreography calculi make a session "an instance
   of a protocol" with its own channels ([Deadlock-freedom-by-design](https://www.fabriziomontesi.com/files/cm13.pdf)).
   BPEL's correlation sets are parameters used "to define routing policies for delivering incoming messages to the correct
   running process within a server"
   ([Choreographic Programming, dissertation](https://www.fabriziomontesi.com/files/choreographic_programming.pdf),
   chapter 5). AIOCJ indexes each construct so "communications involving distinct conditionals cannot interact"
   ([Dynamic Choreographies](https://arxiv.org/abs/1611.09067)). Robust choreographies have senders and receivers "agree
   by construction on how each message should be identified" ([A Promising Future](https://arxiv.org/abs/1712.05465)).
   Choral warns that local code which shares one channel across instances makes choreographies "trivially timeout and
   fail" ([Choral](https://arxiv.org/abs/2005.09520)). Our long-lived steps serve many flows, so this is our normal case.
   Agrees with D4, D5 (round keys) and the input key.
9. **open: an optional per-input list of replies (a local type).** A local type says what a role may send and receive
   next ([multiparty session types](https://www.doc.ic.ac.uk/~yoshida/multiparty/multiparty.pdf)). Properties of a set
   of local types can be checked "without global ... types" by model checking
   ([Less Is More](https://mrg.cs.ox.ac.uk/publications/less-is-more-multiparty-session-types-revisited/preprint.pdf)).
   flow-patterns.md already proposes `replies` as opt-in. The choreography view adds a use: it is the only way to catch
   "a step waits for an input the flow never sends" (sense c below). Cost: more for an author to publish.
10. **open: a failure inside a region of several steps.** Choral refuses a try-catch across roles because "all roles need
    to obtain information about which handler to execute" ([Choral](https://arxiv.org/abs/2005.09520)). Chorex restarts a
    crashed actor from a checkpoint and sends an out-of-band message so the others unwind
    ([Chorex](https://arxiv.org/abs/2511.15820)). Our hub plays that role, but what `down` of one branch of `&` does to
    the others is not decided. flow-gates.md covers withdraw for a new round, not for a crash.
11. **open: split a line at author borders into scripts, and change a running flow only at a scope.** A script is a
    program, so a line that crosses three authors becomes nested coordinators, each hearing only its direct steps and the
    script's `done` and `stopped`. AIOCJ lets part of a choreography be replaced at run time only inside a declared
    "scope", with one coordinator ensuring "either none of the participants updates, or they all apply the same update",
    and proves deadlock and race freedom survive ([Dynamic Choreographies](https://arxiv.org/abs/1611.09067)). That is a
    precedent for decision 8 (changed declarations) and for an agent handing over flow data mid-run.
12. **avoid: a standard-sized choreography language and its vocabulary on page 1.** W3C's choreography language needed,
    "to describe just a 'hello world' protocol", participant types, role types, relationship types, channel types,
    information types, tokens, token locators, sequences and interactions, and "it took more than five years" to
    formalize ([Scribble history](https://mrg.cs.ox.ac.uk/publications/the-scribble-protocol-language/invited.pdf)).
    The W3C text itself says it "is not an 'executable business process description language'"
    ([WS-CDL 1.0](https://www.w3.org/TR/ws-cdl-10/), fetch extract). Words like projection, selection, merge and
    session stay in the checker and in this file. A person sees "answer", "route", "step", "round".

---

## Choreography calculi and Pirouette

- **What a choreography is.** One global program where "send and receive" are one construct, so "sends and receives
  match" by design ([Pirouette](https://arxiv.org/abs/2111.03484)). The first multiparty calculus has threads,
  sessions, selections and a projection; its theorem is that the global term always has a move
  ([Deadlock-freedom-by-design](https://www.fabriziomontesi.com/files/cm13.pdf)).
- **Projection is partial.** Pirouette's projection uses a merge operator that is "undefined" when two branches give a
  role different behavior without a selection ([Pirouette](https://arxiv.org/abs/2111.03484), section 5). HasChor notes
  that in such languages "endpoint projection is undefined if a choreography neglects to include these synchronization
  messages". So "is this line projectable" is a real check with a real error, which is what proposal 3 borrows.
- **What the global term hides.** The calculus has no failures and no slow steps. Its deadlock freedom is about the
  description, not about the programs that fill the roles. That is the gap our `timeout`, `down` and `stalled` close.
- **Dissertation.** Covers asynchrony, sessions, correlation sets and the Chor tool that compiles to Jolie
  ([Choreographic Programming](https://www.fabriziomontesi.com/files/choreographic_programming.pdf)). I read the front
  matter and the passages on selections, correlation sets and orchestration; not all 14,000 lines.

## Multiparty session types and Scribble

- **Top-down.** A global type is projected to a local type per role, and each program is checked against its local type.
  Guarantees: "communication safety, progress and session fidelity"
  ([multiparty session types](https://www.doc.ic.ac.uk/~yoshida/multiparty/multiparty.pdf)). Projection is defined only
  if, in a branching, "all projections should generate an identical local type (otherwise undefined)", and in a parallel composition "p should be
  contained in at most a single type, ensuring each type is single-threaded". That second rule is why a parallel split
  with a shared receiver is refused there. We cannot copy it whole: our gates are joins, which that calculus lacks.
- **Our checker already has the two halves.** Tier 0 (flow-types.md) checks each step's declaration against its
  projection: the input exists, the payload fits, every answer is routed. Tiers 1 and 2 (flow-patterns.md) check the
  global shape. That is the MPST split, with local types reduced to "a set of inputs and a set of answer cases".
- **Bottom-up.** [Less Is More](https://mrg.cs.ox.ac.uk/publications/less-is-more-multiparty-session-types-revisited/preprint.pdf)
  needs no global type: it checks "behavioural type-level properties" (deadlock freedom, liveness) of a set of local
  types, with a model checker. This fits three friends who share no line, and it is where `replies` would lead.
  I read the introduction and abstract only.
- **Scribble.** A protocol language with projection to each role and run-time monitors built from finite state
  machines; it "focus[es] on dynamic verification of endpoint behaviour"
  ([The Scribble Protocol Language](https://mrg.cs.ox.ac.uk/publications/the-scribble-protocol-language/invited.pdf)).
  Its authors list "fork-join conversation patterns" among further extensions, so a join is the part the theory handles least.
  I read this paper, not the language reference it points to.

## Libraries and languages: Choral, HasChor, Chorex

- **Choral** compiles a choreography to one Java library per role. Its knowledge of choice is a typed `select` of an
  enumerated value, checked by a static analysis through nested conditionals, and "propagated transitively"
  ([Choral](https://arxiv.org/abs/2005.09520), section 2.3). Failures are local exceptions; a receiver that times out gets a
  "TimeoutException at the receiver", and the library leaves such exceptions unchecked so the "local code is free to
  catch these exceptions and attempt recovery". Its
  section 7 is the honest list of assumptions (lesson 2) and a warning about local code that mixes instances.
- **HasChor** is a library: `cond` "broadcast[s] the result to all locations", which the authors call "heavy-handed"
  ([HasChor](https://arxiv.org/abs/2303.00924)). The later work fixes it with conclaves and enclaves: knowledge of
  choice "is propagated only among the enclave participants", checked by the host type system, with a TypeScript library
  ([Census-polymorphic CP](https://arxiv.org/abs/2412.02107), [Library-level CP](https://arxiv.org/abs/2311.11472)). The
  claim that library-level CP "enables integration of choreographic components into larger non-choreographic systems"
  is our hybrid: a choreographic flow over ordinary steps. I did not read the TypeScript code.
- **Chorex** (Elixir) is the closest to us: actors, a library, `notify:` to limit who learns a choice, and a restart
  from a checkpoint when an actor crashes ([Chorex](https://arxiv.org/abs/2511.15820)). It is one more point that a
  choreography over actors needs a monitor process (its "RuntimeMonitor") to survive crashes.

## Knowledge of choice, mapped to our line

| Choreography term | In our line |
| --- | --- |
| role | a step (`b`, `r1`, `c`), plus the hub |
| selection (`A[L] -> B`) | a step's answer case, a closed label |
| `if` at a role | a route block on an answer; no data guard exists |
| who must learn the choice (`notify:`, enclave) | the steps an `&` split opened and the gate that reads them |
| merge (same behavior in both branches) | an idle step: it does nothing in either branch |
| linearity | no two live writers into one input (D6, D26) |
| session | a run, with a round key (the push) and an input key |
| endpoint projection | `project(flow, step)`, a function, not code |
| timeout and recovery | reserved `timeout`, `down`, `limit`, `stalled`; at-least-once plus keys |

Three senses of "waits for an answer that will never come". They are different bugs and need different tools.

- **(a) The hub waits on a step.** The step is slow, crashed or a person. Tool: every ask carries a deadline, and the
  expiry is a reserved answer a route can take. Theory agrees: a receive times out at the receiver
  ([A Promising Future](https://arxiv.org/abs/1712.05465)).
- **(b) The hub waits at a gate for a member that cannot answer.** A route withdrew it, or the branch that starts it was
  not taken. This is the real knowledge-of-choice bug for us, and it is static. Tool: a tier 1 rule (proposal 4).
- **(c) A step waits for an input the flow never sends.** Only possible if a program has conversational state, for
  example `build` after `pushed` waits for `fix` or `merge`. Steps read an inbox, they do not block on one sender, so
  today this is not a deadlock, just a step that idles. It becomes visible only with `replies` (lesson 9). Open.

## Failures, timeouts, delivery

- The first choreographic theory of realistic failures splits send and receive, so each side picks "its own failure
  recovery strategy", and adds a static "robustness" check for "at-most-once and exactly-once" delivery; exactly-once
  holds only when omission failures are excluded
  ([A Promising Future](https://arxiv.org/abs/1712.05465), abstract and introduction). That is flow-delivery.md's "effectively once"
  seen from the theory side. It was implemented in Choral.
- Chorex's checkpoint and out-of-band unwind message are the same idea as our reserved runtime answers: a message that
  "does not correspond to any `~>` in the choreography" ([Chorex](https://arxiv.org/abs/2511.15820)). Agrees with D8
  (programs may not declare the reserved answers).

## Dynamic choreographies, WS-CDL, and the other meaning of the word

- **AIOCJ** gives each conditional and loop a coordinator and an index, and sends the branch to the other roles on
  "auxiliary communications"; updates replace a scope only when its coordinator applies them
  ([Dynamic Choreographies](https://arxiv.org/abs/1611.09067)). So a coordinator role per construct is normal, not a
  smell, in the compiled tradition too.
- **WS-CDL** is the W3C attempt: it "describes peer-to-peer collaborations of participants by defining, from a global
  viewpoint, their common and complementary observable behavior". The page I fetched is the Candidate Recommendation of
  9 November 2005 ([WS-CDL 1.0](https://www.w3.org/TR/ws-cdl-10/), fetch extract). Lesson 12 is its cost.
- **Careful with the word.** In microservice writing, "choreography" means services that react to each other's events
  with no coordinator, and "orchestration" means "an orchestrator ... tells the participants what local transactions to
  execute" ([Saga pattern](https://microservices.io/patterns/data/saga.html), fetch extract). In programming-language
  research, a choreography is a global program with a projection. Our flow program is the second kind of description
  run in the first kind of way: an orchestrator that interprets a choreography. Use "flow" in all our text.

---

## Hub or projection

| Question | One hub per run (leaning) | Project per step |
| --- | --- | --- |
| Do steps need flow code? | no, they stay flow-free (settled) | yes, each must carry generated code |
| Who learns a choice | the hub, always, by hearing the answer | selections sent to each affected step |
| Stall detection | exact: the hub knows every open ask | needs distributed detection |
| Failure of a step | the hub sees `down` and acts | every role must be told, which needs middleware (lesson 1) |
| Rights check at each send | one place (flow-security.md: the runner is the wall) | in every endpoint |
| Replay and fork as a fold | yes (flow-agents.md P4) | no single log |
| Single point of failure | yes, but the run state is on the Ledger and replays | no |
| Other host languages | publish a declaration only | a choreography library per language |
| Hot spot | one hub per run, not one per system | none |

**Verdict: hub.** The two rows that favor projection (no single point of failure, no hub load) are weak here: a hub is
one process per run, durable on the Ledger, and restartable by cursor (flow-delivery.md). The rows that favor the hub are
settled design or cheap to keep. About 85% sure. What would change my mind: a run that must cross a trust border where
one side will not let the other's hub see its data. The answer there is still not per-step projection but lesson 11:
cut the line into two scripts, each with its own hub, joined by a declaration.

---

## A trace that tries to break it

The line, in flow-gates.md's placeholder spelling, with the loop back and the multi-merge the earlier files found:

```
build --ticket 7 as b { pushed -> review.check as r1 & ci.check as c }
r1 { changes max 2 -> b.fix }
c  { red -> b.fix }
```

Run it, with answers arriving in the order a real CI and a real reviewer give them.

| Step | Event | Hub does | In flight afterward |
| --- | --- | --- | --- |
| 0 | `b` answers `pushed` (push 1) | asks `r1.check(1)` and `c.check(1)` | r1: {1}, c: {1} |
| 1 | `r1` answers `changes` (1) | routes to `b.fix` (1 of 2) | **c: {1}**, a bystander |
| 2 | `b` answers `pushed` (push 2) | asks `r1.check(2)`, `c.check(2)` | r1: {2}, **c: {1, 2}** |
| 3 | `c` answers `red` (1), late | with a round key: dropped. Without: routes `b.fix` for a push that is gone | |
| 4 | the hub restarts, replays from its cursor | `changes (1)` already routed, not fired again | same |
| 5 | `r1` and `c` both answer for push 2 | `changes -> b.fix` and `red -> b.fix` both fire | `b.fix` told twice for one push |

What each check says about this line.

- **Linearity (lesson 5).** Step 5 is two writers into `b.fix` from parallel branches. Step 2 is the looping example:
  the cycle `b -> r1 -> b` passes the split but never the join, so `c` has two rounds open at once. One rule, found
  structurally (no search): "a cycle through a split must pass the split's gate, or withdraw, before it re-enters".
  This is a hand trace; I did not run a checker on it.
- **Bystander (lesson 4).** At step 1, `c` is a bystander. Its answer is dropped, so this is waste. The hint says: "ci
  keeps running push 1. Add `stop open`, or give `ci` a withdraw input" (flow-gates.md has both words).
- **Repeat (step 4).** The restart is the awkward case the theory ignores: the proofs have no restarts. Our cursor and
  "route once per answer revision" (D2) cover it. Choreography theory adds nothing here.

The fix, which the checker should lead to:

```
build --ticket 7 as b { pushed -> review.check as r1 & ci.check as c }
all of (r1, c) as g { met -> done, unmet -> b.fix max 2 }
```

Now try to break the fix with sense (b). Add `stop open` so the first reviewer to say `changes` withdraws `c`. The gate
`all of (r1, c)` then waits for `c`, which was told to drop its work and may never answer. flow-gates.md defines `unmet`
as "as soon as N can no longer be reached", so with an `unmet` route the gate ends the wait itself, and the checker
only needs to warn that this route will fire. With no `unmet` route, the gate waits until its deadline, which is an
error found before the run: "gate `g` waits on `c`, and a route withdraws `c` first". That is why proposal 4 has two
severities. I first wrote it as an error only; the trace showed `unmet` already covers the common case.

---

## Proposals for our language

Every code and word here is a placeholder. "Agrees" and "conflicts" name the earlier file.

**1. Say it: the flow program is a choreography interpreter, one per run.** One glossary paragraph in `@kalfa/flow`:
"A flow is a global description. The flow program runs it. Steps do not see it." No new code. *Agrees with* the settled
notes (programs know nothing of flows) and flow-agents.md P4 (flow as a pure function). *Conflicts with* nothing.

**2. `project(flowData, step)`, a pure function (placeholder).** Returns the step's local view:

```
b (build) in this flow, placeholder output of `explain b`
  gets:     start --ticket 7 | fix { notes } from r1.changes and c.red
  answers:  pushed -> r1.check, c.check | stuck -> (unrouted) | limit -> (unrouted)
  open asks: 1 at a time (round key: push)
  may race: none
```

Used by tier 0 conformance (flow-types.md), `explain` (index D14, flow-shells.md), and a hub-side check of each answer against
the declaration with blame on the sender (flow-types.md lesson 3, Scribble's monitor). About 80 lines plus tests. Nothing
is generated or shipped to a step. *Agrees with* flow-types.md and flow-shells.md; adds the shared function.

**3. Bystander hint, `flow/bystander-keeps-working` (placeholder).** When a route block is taken and a step started by the
same split has work in flight that no route consumes, say so, once per flow. Severity: hint (waste, since late answers
are dropped). The fix text names `stop open` and the step's withdraw input. About 30 lines. *Extends* flow-gates.md,
which has `stop open` and `flow/stop-needs-withdraw-input` but no check that finds where to use it. Open: a bystander with
a side effect (a `deploy`) is not waste. The checker cannot see that without the `needs` words from flow-security.md.

**4. Gate waits on a member that cannot answer, `flow/gate-waits-on-withdrawn` (placeholder).** Tier 1 dominance check:
every member of a gate must be started on every path that reaches the gate, and no route may withdraw a member that
the gate needs. Severity: warning when the gate has an `unmet` route (it ends on its own), error when it has none.
About 60 lines. *Extends* flow-patterns.md tier 1 (`flow/gate-without-split`). *Agrees with* flow-gates.md's `unmet`
rule.

**5. Overlapping rounds, `flow/overlapping-rounds` (placeholder).** A cycle that passes through an `&` split without
passing that split's gate or withdraw is refused. Decide it on the graph with each capped cycle unrolled once, as the
session-type paper does for linearity. About 40 lines. *Agrees with* D6 and D26 (it is the same family). *Conflicts
mildly with* flow-patterns.md, which puts "an inbox over its bound" and "two messages in one round" in tier 2 (search).
My claim: the common shape is found in tier 1 for free, and tier 2 keeps the rest. Unchecked: the proof is for their
global types, and our cycles are arbitrary graphs.

**6. Run-ends property test for the runner (not a checker rule).** For every flow that passes the checker and every
sequence of answers drawn from each step's declared cases plus the reserved ones, the run reaches `done`, `stopped` or
`stalled` within a bound computed from the caps. One test file, about 100 lines, using the search that flow-patterns.md
tier 2 already needs. This turns lesson 3 into a test instead of a claim. *Agrees with* flow-patterns.md proposals 4 and 5.

**7. Opt-in `replies` per input (placeholder), only if tier 2 needs it.** Keep flow-patterns.md's loose default. If it is
added, give it two jobs: shrink the search, and enable "step waits for an input the flow never sends" (sense c).
*Conflicts mildly with* flow-types.md ("Multiparty session types would need every author to declare a behavior"). It stays
opt-in, so the 15-minute bar is untouched. About 50 lines.

**8. A rule for changing a flow mid-run: only at a quiescent point.** From the scope idea (lesson 11): a flow replaced by
an agent's hand-over applies at a moment with no open asks, or never. *Agrees with* index decision 8 (pin the hash) and
flow-security.md D20 (a hand-over is a start, not a route's answer). Open: what "quiescent" means for a flow with a
person's ask pending.

**What not to build.** A projection that emits code per step. A broadcast of every choice to every step (HasChor's
`cond`). A promise of deadlock freedom. A parallel operator with its own join rules; the gate already is one.

---

## What this cannot tell us

- **Learnability.** None of the papers I read tests whether people or agents can learn a choreographic language. The
  15-minute bar needs the trial in flow-usability.md and flow-tryout.md. I would only say that the hard words (projection,
  selection, merge, session) should stay off page 1.
- **Real flows.** The theory proves things about small calculi. How often a real line hits overlapping rounds or a
  stalled gate is unmeasured; flow-patterns.md's first-test plan (20 real flows) is the way to find out.
- **People and agents as steps.** The proofs assume a participant eventually acts. A person or a model may not, so the
  liveness in lesson 3 always rests on deadlines, not on the theory.
- **Money, time, security.** Choreography says nothing about budgets or tainted text (flow-agents.md, flow-security.md).
- **Variable fan-out.** Census polymorphism ([Census-polymorphic CP](https://arxiv.org/abs/2412.02107)) is the
  choreography answer to "a flow over a list of reviewers", which flow-gates.md calls a family. I read only its abstract
  and introduction, so I cannot say whether its type rules would help our family gate.
- **Whether one unrolling is enough** for our cycles (proposal 5), and whether the stall versus waste split holds when a
  bystander has a side effect (proposal 3). Both want a prototype.

## Sources I could not read, or read only partly

- **Introduction to Choreographies** (the 2023 book, cited by Choral and others): not read. I used the 2013 dissertation
  and the papers instead. No link verified.
- **Fetch extracts (a small model summarized the page):** [WS-CDL 1.0](https://www.w3.org/TR/ws-cdl-10/) (first 100,000
  characters only), [the saga pattern page](https://microservices.io/patterns/data/saga.html). The status line and quotes
  from WS-CDL are as the extract gave them.
- **Read as full text, but only the parts named:** the [dissertation](https://www.fabriziomontesi.com/files/choreographic_programming.pdf)
  (selections, correlation sets, orchestration), [Choral](https://arxiv.org/abs/2005.09520) (sections 2, 4 and 7),
  [Pirouette](https://arxiv.org/abs/2111.03484) (introduction, selections, merge, projection; not the Coq proofs),
  [Deadlock-freedom-by-design](https://www.fabriziomontesi.com/files/cm13.pdf) (introduction, semantics, linearity,
  projection), [Dynamic Choreographies](https://arxiv.org/abs/1611.09067) (abstract, coordinator and index passages),
  [Less Is More](https://mrg.cs.ox.ac.uk/publications/less-is-more-multiparty-session-types-revisited/preprint.pdf)
  (abstract, introduction), [A Promising Future](https://arxiv.org/abs/1712.05465) (abstract and robustness summary),
  [Chorex](https://arxiv.org/abs/2511.15820) (knowledge of choice, restarts), the two library-level papers
  ([one](https://arxiv.org/abs/2311.11472), [two](https://arxiv.org/abs/2412.02107): abstracts, introductions, enclaves,
  conclaves).
- **Not opened at all:** the Scribble language reference; the original knowledge-of-choice and merging papers (cited by
  the ones above); typestate work for Java cited by Choral; the fault-tolerant and timed session type papers; BPMN's
  choreography diagrams; the ChoreoTS and Chorex source code; Chor and AIOCJ as running tools.
