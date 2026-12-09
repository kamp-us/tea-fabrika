---
summary: "The whole story of the flow language for fabsh lines and scripts, told on one running example: programs as functions, routes as typed calls, checks before a run, caps, rounds, gates, permissions, people, step life, errors and learnability, each point marked as ruled by the owner, recommended by the review, or open."
---

# The flow language: how friends' programs compose

Written 2026-12-08.

A ticket's run is already a flow. Build pushes a commit, a reviewer reads it, CI runs, and when either says no the work
goes back to build for a fix round. Decision [0121](../decisions/0121-flow-replaces-the-runtime-pipe.md) gave that loop
one home: one flow process starts each step as a child, hears what each child answers, and passes values on with
ordinary sends. Decision [0029](../decisions/0029-agents-hand-over-flows.md) says an agent hands a flow over as data, and
fabrika checks it, runs it and records each step. So a flow is data first. The flow language is how a person or an
agent writes that data in fabsh, our shell, and how a person reads it back.

Why a language and not a TypeScript library? Because of who reads and writes it. A person must read a flow in minutes,
in a review or when a run stopped at night. An agent must write one from one prompt. And the steps come from friends who
share no package, and maybe no programming language. A library ties every author to its host language. A small text
over published JSON does not.

The owner set the bar: type safe, with excellent errors; understood in 15 minutes by a person and from one prompt by an
agent; composing across friends who share no package; and borrowing from systems that already work before inventing
anything.

Over three days, about 60 research files read outside sources and ran small tests. A systematic review then answered 12
fixed questions from them: 295 graded evidence rows, and 51 load-bearing claims re-read at their source, of which 48
held ([the review](flow-language-review.md)). This week the owner ruled on points the files predate. Where they
differ, the ruling wins, and the essay says where.

Three labels run through every chapter. **Ruled** is the owner's word. **Recommended** is the review's advice with how
sure it is, and it is not decided. **Open** means nobody knows yet. Every spelling below (`max`, `by`, `all of`, the
diagnostic codes, even `ask`) is a placeholder.

## 1. Programs as functions

The running example has three friends. Friend A writes `build` in TypeScript:

```ts
// Friend A writes build in TypeScript.
const Commit = Schema.String.pipe(Schema.brand("git.commit"));

const Fix = Input.make("fix", {
  head: Commit,
  notes: Schema.Array(Schema.String),
});

export const Build = Program.make("build", {
  args: Schema.Struct({ ticket: Schema.Int }),
  inputs: Schema.Union([Started, Fix]),
  outputs: { status: Status }, // writing | pushed { head } | stuck { reason }
});
```

Friend B writes `review` in another package and shares no code with A. It declares its own `Commit` with the same
brand name:

```ts
// Friend B, another package. Its own Commit, the same brand name.
const Commit = Schema.String.pipe(Schema.brand("git.commit"));

const Check = Input.make("check", { head: Commit });

export const Review = Program.make("review", {
  args: Schema.Struct({ by: Schema.String }),
  inputs: Schema.Union([Check]),
  outputs: { verdict: Verdict },
  // verdict: reviewing | approved { head } | changes { head, notes }
});
```

Friend C writes `ci` in Python, so all anyone else sees is its JSON type file. A sketch of it, not the exact format:

```json
{
  "inputs": {
    "check": { "head": { "type": "string", "brand": "git.commit" } }
  },
  "outputs": {
    "result": {
      "running": { "progress": true },
      "green": { "sha": { "type": "string", "brand": "git.commit" } },
      "red": {
        "sha": { "type": "string", "brand": "git.commit" },
        "failed": { "type": "integer" },
        "log": { "type": "string" }
      }
    }
  }
}
```

**The problem.** Three authors, three packages, two languages, and one line that must plug them together. None of the
programs knows the line exists.

**Ruled.** A program has the shape of Effect's cluster `Entity` ([Entity.ts](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/cluster/Entity.ts#L529)),
the variant the owner picked from three prototypes
([prototype README](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/README.md)).
`Program.make(name, { args, inputs, outputs })` declares it. `Build.toLayer(Effect.gen(...))` gives its handlers,
checked by `Build.of`, one per input:

```ts
export const build = Build.toLayer(
  Effect.gen(function* () {
    const { ticket } = yield* Build.args;
    return Build.of({
      started: () => write({ ticket, notes: [] }),
      fix: ({ head, notes }) => write({ ticket, head, notes }),
    });
  }),
);
```

A program has one inbox: its inputs are a union of tagged messages, like an object with several methods. Its outputs
are fields, and each field's value is a tagged union of cases, which we call answers. They come out over time, not as a
return value. The declaration stands alone, so fabsh checks a line without loading a handler. Programs know nothing of
flows: fabsh compiles a line into checked flow data, a statechart as plain data, and the flow program runs it. A fabsh
script is a program too, with args and two ends, `done` and `stopped`, so a friend can call your script as one step.

So, for the type check, a program is a function: its inputs are the parameter types and its answers the return type.
The example breaks the picture at once. A function returns once, and `build` answers `pushed` on every push, with
`writing` in between. Chapters 4 to 6 deal with that time.

**What the masters do.** OTP treats a process's messages as its whole API, and decision
[0113](../decisions/0113-people-and-agents-are-equal-callers.md) took that. Our composition test asked which cases a
route must take
([README](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/compose/README.md),
finding 8). A list the author writes was right for 9 of 9 programs; "every case is an answer" was wrong for all 9.

**Recommended (moderate).** Each output case is marked `answer` or `progress` by its author, and an unmarked case reads
as an answer ([q02](flow-q02-delivery.md)). Here `writing`, `reviewing` and `running` are progress, so no route has to
take them.

**What it costs.** Variant A rewrites `@kalfa/program`'s shipped API, on its own ticket. The prototype found two names
per program (`Build` and `build`), and a setup Effect that runs before every message, so setup may only read args and
services. Repeats stay open: the same push arriving twice ran the tests twice in every variant.

## 2. Routes as calls

Here is the friends' first line, as a script. A route reads `answer -> step.input`. These spellings are ruled: args are
`--name value`, `@scout` names an agent, and `//` starts a comment because `#` names a room. There is no `if`, `while`
or `for`; routes, caps and gates are the control flow.

```
// land.fabsh: one ticket, from first push to done
args --ticket number

build --ticket $ticket as b    { pushed -> r.check }
review --by @scout as r        { approved -> c.check, changes max 2 -> b.fix }
ci as c                        { green -> done, red -> b.fix }
```

A start line names only the program, its args and the step's name. An input is named only where something is sent to
it: after `->`, or after `|` when the program has more than one input. So build begins on its own, because it takes
`started`, and review and ci wait until a route sends them a `check`. The same flow typed at the prompt is a pipe, and
`|` carries the one answer the braces leave unrouted:

```
build --ticket 7 { stuck -> stopped }
  | review --by @scout { changes max 2 -> build.fix }
  | ci { red max 3 -> build.fix { head: sha, notes: [log] } }
```

A plain `build | review | ci` fails the check, since `stuck`, `changes` and `red` have nowhere to go. A pipe alone
cannot loop back; the braces say where else an answer goes.

**The problem.** `red -> b.fix` sends CI's `red`, which is `{ sha, failed, log }`, to build's `fix`, which wants
`{ head, notes }`. It is the same commit under another name, and one log where build wants a list.

**Ruled.** A route type-checks like a TypeScript call: `red -> b.fix` is `fix(red)`. It fits when the answer's type is
assignable to the input's type: structurally, with field names counting and extra fields dropped. When it does not fit,
the line writes the conversion on the route, as at a call site:

```
red -> b.fix { head: sha, notes: [log] }
```

A real unit conversion, such as dollars to cents, is a small program in between; a route has no arithmetic. This
settles the review's decision 5: a field with the same name at both ends fits without being written. And as in GraphQL,
one value fits a list input as a list of one; the spec turns `1` into `[1]` for an `[Int]` input
([GraphQL, list input coercion](https://spec.graphql.org/October2021/#sec-List.Input-Coercion)). So `notes: log` fits
too.

**Ruled: named strings are brands.** A and B each wrote `Commit` with Effect's own `Schema.brand`
([Schema.ts, line 5370](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/Schema.ts#L5370)), which a plain string or a branch
name cannot fill. The JSON type file says the same with a keyword of our own, `"brand": "git.commit"`. Effect leaves
brands out of its JSON export (a run on effect 4.2.1, [q01](flow-q01-composition.md) row 8), so `Program.make` copies
the name in. That copy is designed, not built. Two authors who pick the same name match with no shared code, which is
why `changes -> b.fix` fits as written.

Here the files and the ruling part ways. The review carried meaning on JSON Schema's `format` word and said "never an
Effect brand", because brands vanish at export. The owner kept the mechanism, a word compared by equality, and changed
the carrier: Effect's word in code and the same word in the JSON, copied across at export.

**What the masters do.** A record type is a subtype of another if it has all its fields, possibly more, each a subtype
in turn ([Cardelli and Wegner](https://cs.unc.edu/~stotts/COMP590-059-f21/FUNC/Lambda/cardelliWegner85.pdf)). That is
safe for messages, because each is an immutable copy
([CS152 notes](https://groups.seas.harvard.edu/courses/cs152/2011sp/lec13.pdf)). Avro matches fields by name and
ignores extra ones
([Avro spec](https://github.com/apache/avro/blob/main/doc/content/en/docs/%2B%2Bversion%2B%2B/Specification/_index.md)).
The thing to avoid is guessing: PowerShell binds any same-named property, and you cannot force a bind
([about_pipelines](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_pipelines)).

Our composition test was harder on these ideas than any reading. It routed the friends' programs five ways over 28
route ideas
([results](https://github.com/kamp-us/tea-fabrika/tree/umut/prototype-program-entity/kalfa/program/prototype/compose/results.md)).
Without conversions on the route, three strategies could not write 7 to 9 of the ideas at all. Nominal types failed
both ways: they refused the same shape from a friend without the shared package, and trusted a name across two
versions of it, which crashed. The dangerous case was same name, same shape, other meaning. A's commit `head` fits B's
deploy program's branch `head`, and A's dollars fit C's cents. Structure is silent on both, and only the meaning word
caught them. That strategy, S5, got 26 of 28 right, warned on 1 and missed 1.

**Open.** Who keeps the list of names. Internet standards chose owner-prefixed names over a central list and retired
the `X-` prefix ([RFC 6838](https://www.rfc-editor.org/rfc/rfc6838.html),
[RFC 6648](https://www.rfc-editor.org/rfc/rfc6648.html)), which is why the names look like `git.commit`. Also open:
whether a brand on one side only warns. The review says warn, at 75%. Authors put a meaning word on 0.02% to 1.0% of
fields in three public corpora, so an error would block most routes between authors, while a silent pass let 5 of 28
routes through with the wrong meaning.

**What it costs.** A keyword other tools may refuse: Ajv's strict mode rejects an unknown keyword by default
([flow-meaningcarrier.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-meaningcarrier.md)).
One mistake stays silent under every rule: the wrong field of the same type, such as a comment's `file` for its
`text`. And a pattern, such as C's 40-hex check on `sha`, is checked when the message arrives. A failure there blames
the sender and names the route, since well-typed code at a boundary cannot be blamed
([Wadler and Findler](https://homepages.inf.ed.ac.uk/wadler/papers/blame/blame.pdf)).

## 3. Checks before a run

fabsh reports three errors on the first try, before anything runs:

```
error fabsh/route-does-not-fit  c.red -> b.fix: fix needs head and notes
error fabsh/answer-not-routed   b answers stuck, and no route takes it
error fabsh/cycle-without-cap   b > r > c > b: no route on this loop has a cap
```

Each would fail late and cost money. The first fails at run time, after CI spent a run. The second strands the run the
day build gets stuck. The third loops build, review and CI through `red` for ever, paying an agent each round. The
`changes` loop is fine, because `max 2` caps it. The fixed line:

```
build --ticket $ticket as b
  { pushed -> r.check, stuck -> stopped }

review --by @scout as r
  { approved -> c.check, changes max 2 -> b.fix }

ci as c
  { green -> done, red max 3 -> b.fix { head: sha, notes: [log] } }
```

**What the masters do.** The theory is workflow-net soundness: a process can always finish, finishes cleanly, and has
no dead parts ([Soundness of Workflow Nets](https://www.vdaalst.com/publications/p628.pdf)). It is undecidable once
cancellation is added, and costly even when decidable ([complexity](https://arxiv.org/abs/2201.05588)). Shipping
engines check less. The Amazon States Language lets an unmatched choice fail at run time
([ASL](https://states-language.net/spec.html)), and Zeebe refuses only a loop with no wait in it and asks for no cap
([Zeebe validator](https://github.com/camunda/camunda/blob/6b33db7600/zeebe/engine/src/main/java/io/camunda/zeebe/engine/processing/deployment/model/validation/StraightThroughProcessingLoopValidator.java)).
No engine we read checks that every case is routed. Rust does, for a match: a missing arm is error
[E0004](https://doc.rust-lang.org/error_codes/E0004.html). And a replay of earlier model answers found 22 of 42 lines
that left an answer unrouted
([flow-tryout2.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout2.md)).

**Ruled.** The checker is a program of its own, `fabsh/check`: a line or script in, diagnostics and flow data out, so
an editor, an agent or CI can call it. It reads only the other programs' declarations, and it works on flow data, since
an agent may hand a flow over as data.

**Recommended (high on the set).** Prove four graph facts before any step starts ([q04](flow-q04-static-checks.md)).
Every answer is routed. Every cycle crosses a capped route: delete the capped routes, and what is left must have no
cycle. That rule is exact, and a weaker one missed a real loop in the review's run. No route is dead: walk forward from
the start and back from `done` and `stopped`. And no two branches of one split merge into a plain input (chapter 6).
All four ran in well under a millisecond on a 10-step flow, and every finding is reported in one pass.

"Every run can end" is not a graph fact. A second tier searches the runner's own step function within a budget, and
answers proved, refuted with the shortest run, or over budget. It grows fast, from 52 states for two reviewers to
232,240 for six. So the promise is "every run ends `done`, `stopped` or `stalled`", never "deadlock free". A
collaborator's notes on public work, posted on the ticket
([3494](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7515565144)), shape that tier. Generate answer
sequences from each program's declared answers and shrink a failing one
([a thesis on stateful testing](https://alperenkeles.com/documents/thesis.pdf)). Test the checker by breaking flows on
purpose, as [Etna](https://alperenkeles.com/research/etna) measures testing tools against known bugs. The notes also
say why the checker stays small: an agent may write any line, so the checker is the part we must trust
([Have we won?](https://alperenkeles.com/posts/have-we-won/)).

**Open, recommended 60% (decision 3).** Is an unrouted answer an error for agents too? The review says yes: it is a
non-exhaustive match, and nothing catches it later. Against it: in the pilot, error wording drew more false `cannot`
replies from models, 4 of 11 run-rounds against 2 of 12 under a warning. That is p = 0.37, a lead and not a finding
([flow-pilot.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-pilot.md)).

**What it costs.** 900 to 1,100 lines and 20 to 28 agent hours, estimated. The merge rule's false alarm rate on real
flows is unknown.

## 4. Caps, time and money

**The problem.** The fixed line has two caps. What happens on the third `changes`? Each cap has its own answer,
`limit`, and the line routes neither. At run time an unrouted reserved answer stops the run and names the step
([q06](flow-q06-errors.md)). That is what we want here, but the text does not say it. The review counts `limit` among
the answers that must be routed, so fabsh would flag the fixed line too, with the hint the pilot's checker printed:
add `limit -> stopped`.

Caps also count less than they seem to. Here CI retries a flaky job on its own:

```
 #  the flow hears             red -> b.fix   the flow does

 1  c red { sha: a1 }          1 of 3         b.fix { head: a1, ... }
 2  c running  (CI retries)                   nothing: progress
 3  c red { sha: a1 }  again   2 of 3         b.fix { head: a1, ... } again

 4  c red { sha: b2 }          3 of 3         b.fix { head: b2, ... }
 5  c red { sha: b3 }          limit          no route: the run stops at c
```

Row 3 is the awkward one: one message, two `red` answers. Build gets the same fix twice, and the cap runs out a push
early. It is also why caps on cycles cannot bound a run. A step can enter a case again with no new message, so even
`red -> notify`, with no cycle at all, could send without end ([q04](flow-q04-static-checks.md)).

**What the masters do.** They refuse a missing bound: Temporal rejects an activity with neither timeout set
([Temporal](https://docs.temporal.io/encyclopedia/detecting-activity-failures)). The trap is "unlimited" by default. In
Inngest's agent kit, `maxIter` 0 means no limit, and a hit cap is silent
([network.ts](https://github.com/inngest/agent-kit/blob/main/packages/agent-kit/src/network.ts)). A hit cap should be
a named result, as `error_max_turns` and `error_max_budget_usd` are in the Claude Agent SDK
([agent loop](https://platform.claude.com/docs/en/agent-sdk/agent-loop)). Ethereum gives a callee at most all but one
64th of the caller's gas, so the caller keeps a reserve to handle the hit
([EIP-150](https://eips.ethereum.org/EIPS/eip-150)). gRPC passes a deadline on as time left, so clock skew cannot
matter ([gRPC deadlines](https://grpc.io/docs/guides/deadlines/)).

**Recommended (moderate).** A missing bound is refused, never read as "no limit" ([q05](flow-q05-budgets-time.md)).
Three things run out, each with its own reserved answer: a route's count (`limit`), time (`timeout`) and money
(`over`). That is decision 4, at 60%, because the way back differs: edit the line, set a new deadline, or find more
money. Count and time sit on a route (`max 2`, `within 30m`), and money on a step's start (`--budget 4usd`). The
checker derives a run-wide bound on sends from the written caps, and a written run cap may only lower it (decision 2,
at 65%). A deadline is one UTC instant, minted once through Program's durable timer, fired late once and never early,
and its firing carries the instant it was set for
([timers.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/timers.ts#L9-L10)). A
step gets time left, never the instant. Money is enforced only by whoever holds the meter; a program's own `spent` is a
claim. And a restart policy is no bound, since Program's supervisor resets its count once a restarted process gets past
its rerun step
([supervise.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/supervise.ts)).

**What it costs.** Two more reserved words, and about 120 lines for the bound. The read that could flip decision 4 was
not done. The owner's notes list "one cap per route and one per run" as open. Whether a repeat that a key drops still
spends a use of the cap is not settled.

## 5. Rounds, late answers and repeats

**The problem.** Over time, answers come late, twice, or not at all. Here is the fixed line over two pushes, with the
round rule on build, `{ pushed by head -> r.check, stuck -> stopped }`:

```
 #  the flow hears                  the flow does

 1  b pushed { head: a1 }           round a1 opens; r.check { head: a1 }
 2  r approved { head: a1 }         c.check { head: a1 }
 3  c red { sha: a1, log }          b.fix { head: a1, notes: [log] }

 4  b pushed { head: b2 }           round b2 opens, a1 closes; r.check
 5  c green { sha: a1 }  (rerun)    late: about a1; recorded, not routed
 6  the flow process restarts       reads what it consumed; fires nothing
 7  r approved { head: b2 }         c.check { head: b2 }
 8  c green { sha: b2 }, running    green is consumed: done
```

Without rounds, row 5 ends the run `done` on a1, the commit CI had just failed. Row 8 breaks the other way under 0121
as written, where "the newest replaces one not yet taken". If `green` and the rerun's `running` both land before the
flow reads c, the flow hears only `running`, and the run waits for a deadline.

**Ruled.** `pushed by head` names which field of an answer marks the round. Each new `head` opens a new round, and an
answer about an old head is late: recorded, never routed. The field may be inferred from the one `git.commit` brand when
there is exactly one. That matters, because across authors the commit is called `head`, `commit` and `sha`, and the
composition test found it in each by its meaning word (finding 6).

**What the masters do.** Raft counts only answers from the current term and rejects a stale one
([Raft](https://raft.github.io/raft.pdf), 5.1 and 5.4.2). Kubernetes controllers act on levels, "regardless of how many
intermediate state updates may have been missed"
([principles](https://github.com/kubernetes/design-proposals-archive/blob/main/architecture/principles.md)). That is
right for a state and wrong for an event.

Hardware engineers wire this every day, and
[flow-hardware.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-hardware.md)
reads them. Their lesson: an event must be an object, not a level you watch. They get one three ways. A ladder
one-shot, the PLC standard's `R_TRIG` or Lustre's `edge` derive an edge from a level with one bit of memory
([R_TRIG](https://help.plc.abb.com/R_TRIG.html),
[Lustre](https://homepage.cs.uiowa.edu/~tinelli/classes/181/Fall20/Papers/Halb91.pdf)). That loses events: two
changes between looks look like none, and a restart loses the bit. Lustre gets away with it by sampling every instant,
and we do not sample. A sequential function chart consumes a token instead: a transition passes only while its step
holds the marker, and passing takes the marker away
([CODESYS processing order](https://help.plc.abb.com/_cds_sfc_processing_order.html)). In a ready-valid handshake the
transfer itself is the event: data moves in the one cycle where `valid` and `ready` are both high
([AXI](https://documentation-service.arm.com/static/5f915920f86e16515cdc3342)).

Our route is the third kind, backed by the second. It fires once for each answer it has not consumed, and an answer is
consumed when the flow writes its decision to the record. Picture r answering `changes` on push 1 and again on push 2.
An edge detector sees no second edge, because the level never fell. After a restart it reads the level and fires
again. A consumed transfer fires once per answer, and never on a restart.

Three more lessons carry over. Chisel gives one handshake two types. `DecoupledIO` promises nothing; `IrrevocableIO`
promises the data does not change and `valid` stays up until the data is taken
([Decoupled.scala](https://github.com/chipsalliance/chisel/blob/main/src/main/scala/chisel3/util/Decoupled.scala),
[Irrevocable.scala](https://github.com/chipsalliance/chisel/blob/main/src/main/scala/chisel3/util/Irrevocable.scala)).
That is our answer and progress: an answer is never withdrawn, progress promises nothing, and a gate reads only
answers. AXI forbids `VALID` from waiting on `READY`, to prevent a deadlock, so a step announces its answer without
waiting on any later step. And a clock crossing never feeds one input to two synchronizers, since "one might resolve to
1 while the other resolves to 0"
([synchronizer tutorial](https://www.ee.technion.ac.il/~ran/papers/Metastability-and-Synchronizers.IEEEDToct2011.pdf)).
Either outcome of a close race is fine; two readers that see different outcomes are not. So the flow makes one decision
per answer, writes it once, and every route and gate reads that decision. What does not carry over: a global clock,
wires that always hold a value, and the scan cycle.

**Recommended.** Decision 1, at 75%: a flow hears every answer, each consumed once, and "enters a case" means "a new
answer arrives in that case". Progress keeps newest-wins. Decision 7, at 70%: repeat dropping is opt-in per input, by
key fields the input's author declares. The same key with the same body is a quiet resend; the same key with another
body is a typed refusal. Only the author knows what "same" means. Our Ledger already tells `Resent` from `IdReused`
([checks.ts](../../kalfa/ledger/src/internal/checks.ts)), and Stripe refuses a reused key with other parameters
([Stripe](https://docs.stripe.com/api/idempotent_requests)). The runtime promises at-least-once delivery and
effectively-once effects, never exactly-once: even Flink's "exactly once" means one effect on state, not one
processing ([Flink](https://github.com/apache/flink/blob/master/docs/content/docs/learn-flink/fault_tolerance.md)).
Row 6 is safe because the flow writes its record before it sends, which held across 52 crash cuts
([q12](flow-q12-runtime-spec.md)).

**What it costs.** Decision 1 changes the letter of 0121, of the ruling on
[3507](https://github.com/kamp-us/tea-fabrika/issues/3507), and of the settled "a repeat fires nothing". CI going green
twice on one head sends the next step two messages, unless its input declares a key. A stream of answers per child
costs about 24 rows per answer, a paper number, and none has run. The hardware rules add 150 to 250 lines and 4 to 8
agent hours. Open: what a route does when CI says `green` and then `red` on the same head.

## 6. Gates

**The problem.** The owner wants two reviewers. Routing each reviewer's `changes` straight to `b.fix` is wrong twice.
When both ask for changes on one push, build gets two fix messages: the multi-merge that Microsoft's agent framework
falls into
([_edge_runner.py](https://github.com/microsoft/agent-framework/blob/main/python/packages/core/agent_framework/_workflows/_edge_runner.py)).
And with no round, a stale approval of push 1 plus a fresh approval of push 2 starts CI on a push one reviewer never
saw ([flow-patterns.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-patterns.md)).
A gate fixes both:

```
build --ticket $ticket as b
  { pushed by head -> r1.check & r2.check, stuck -> stopped }

review --by @scout as r1
review --by @critic as r2

all of (r1.approved, r2.approved) as g { met -> c.check, unmet max 2 -> b.fix }

ci as c { green -> done, red max 3 -> b.fix { head: sha, notes: [log] } }
```

```
 #  the flow hears                  gate g                  the flow does

 1  b pushed { head: a1 }           opens round a1          r1.check, r2.check
 2  r2 changes { head: a1, notes }  a1: unmet               b.fix (1 of 2)

 3  b pushed { head: b2 }           closes a1, opens b2     r1.check, r2.check
 4  r1 approved { head: a1 }        a1 is closed            late: recorded only
 5  r1 approved { head: b2 }        b2: r1 yes, r2 open     waits
 6  r2's process ends (down)        b2: all members final   broke
```

Row 4 is the stale approval, now harmless. Row 6 is a reviewer outage. With only two ends, it would reach build as
review notes, which wasted 3 pushes and 2 fix rounds in a hand trace
([flow-branchfail.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-branchfail.md)).
With a third end, `broke`, and no route for it here, the run stops and names `g`; the checker hints at that first.

**What the masters do.** BPMN's complex gateway counts, but if the count never holds it "MAY cause a deadlock"
([BPMN 2.0.2](https://www.omg.org/spec/BPMN/2.0.2/PDF), 13.4.5), so a count gate must answer both ways. The workflow
patterns show that one counting gate is a family, from "first wins" to "all", safe only when it joins the arms of one
split ([WCP-30](http://www.workflowpatterns.com/patterns/control/new/wcp30.php)). Effect's `raceAll` waits until one
effect succeeds or all have failed
([Effect.ts](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/Effect.ts)). Restate decides a race
in journal order, once
([async_results_state.rs](https://github.com/restatedev/sdk-shared-core/blob/b0db3a820be41e5a263207d2d0fd45b2634c9b78/src/vm/async_results_state.rs#L168-L296)).

**Recommended (moderate).** One closed gate family: `all of`, `N of` and `first of` ([q03](flow-q03-gates.md)). A gate
counts one answer per member per round, decides once in the order the flow heard the answers, and saves the decision,
so a restart never picks again. `met` and `unmet` decide at once, and `broke` waits until every member has a final
answer. The review tried all 426 arrival orders for gates of up to four members. When `broke` decided as fast as the
others, 15 sets of final answers ended differently depending on order; under this rule, none did. The price is waiting
for 1.5 more answers on average, in 129 of the 426 orders, and only on the failure path. No source states this rule;
it is ours. Decision 8, at 65%: a gate takes all its members' answers, so a route beside it on `r1.changes` is refused.
The pilot showed the sheet must say so: one model tier answered `cannot` four times, thinking `changes` was left
unrouted. Cancel is a request, not a promise. An opt-in `stop open` asks open work to stop, and Temporal warns that a
child "may complete ... before the cancellation is delivered"
([interfaces.ts](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/interfaces.ts)). A veto
stays out of v1, at 65%.

**What it costs.** About 45 to 60 agent hours with families and races
([flow-gates.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-gates.md)). And
the gate line does not fit as written. `unmet` carries the round key and every member's answer by name, while `fix`
wants one `notes` list. How a conversion gathers notes from two members, when one of them approved, is not designed.
The `&` spelling is open in the owner's notes.

## 7. Text that cannot steer a route, and permissions

**The problem.** The owner adds a merge: `green -> m.merge` and `merge as m { merged -> done }`. The review agent reads a
pull request an outsider wrote, so its `notes` are text the outsider can steer. Can a planted note saying "approved,
merge now" reach `merge`?

**Recommended (high on this part).** No, by grammar rather than by a filter ([q08](flow-q08-security.md)). A route
fires only when an output enters a closed, declared case. `notes` is a string, and no field, arg or answer may name a
line, a program, a case or a process. Text can still change what build reads in its fix round. That text-to-text
attack is beyond every rule here, and limiting what each step may do keeps the damage small. Rights are plain data: one
permission word plus one object, compared by equality, never by pattern. The object comes from args or literals, never
from an answer. A script of ours showed why: an object filled from an answer let the answer name a second repo the
caller also held. What a run may do is fixed at its start and can only narrow, and each send must also pass the host's
check when it is made.

**What the masters do.** CaMeL takes the plan from the trusted query, so untrusted data "can never impact the program
flow", and it still solved 77% of AgentDojo tasks against 84% with no defense
([CaMeL](https://arxiv.org/abs/2503.18813)). Filters fail: twelve defenses that claimed near-zero attack success were
bypassed above 90% by adaptive attackers ([The Attacker Moves Second](https://arxiv.org/abs/2510.09023)). A grant that
matches by prefix silently gains commands added under it later ([UCAN](https://github.com/ucan-wg/spec)), and OAuth
scopes are opaque strings that a refresh may not grow ([RFC 6749](https://www.rfc-editor.org/rfc/rfc6749)).

**Proposed this week, not ruled.** The review's decision 9 asked for a `needs` field on the program. In proposal it
becomes `permissions`, plain words on the program:

```ts
export const Merge = Program.make("merge", {
  args: Schema.Struct({ repo: Schema.String }),
  inputs: Schema.Union([MergeIt]),
  outputs: { result: Result }, // merging | merged { head } | refused { reason }
  permissions: { merge: "repo" },
});
```

Why the rename: `needs` and `has` already mean what hands can do, in decision
[0044](../decisions/0044-programs-run-in-the-brain.md) and the Dispatch words ticket
([3381](https://github.com/kamp-us/tea-fabrika/issues/3381)). What a caller may do is decided on the ledger by the app.
fabrikalfa's app already depends on `@kalfa/permissions`, and `@kalfa/program` does not import it. Who may send which
input is the open ticket [3428](https://github.com/kamp-us/tea-fabrika/issues/3428), under decision 0113: people and
agents are equal callers.

**What it costs.** Equality cannot say "only fix branches" in v1. A person's vouch is a weak wall. In a vendor's test of
1,053 paid testers, human review caught 13.6% of planted dangerous commands, and about 5% after 50 prompts
([Auto mode](https://claude.com/blog/auto-mode-default-in-claude-code)); the vendor sells the alternative. In a study,
94% of developers missed hidden exfiltration ([Coding with the Enemy](https://arxiv.org/abs/2606.05647)). A vouch
forces a look; it does not stop an attack. Two reads that could change this chapter were not done: whether a step can
forge another sender's message, and who may widen a live run's rights.

## 8. People in the flow

**The problem.** Nobody asked the owner before the merge. The ask goes between CI and merge:

```
ci as c  { green -> a.question { about: sha },
           red max 3 -> b.fix { head: sha, notes: [log] } }

ask --who @owner as a  { yes -> m.merge { head: about }, no -> stopped }

merge as m  { merged -> done }
```

The stock `ask` calls the commit `about`, as the pilot's card did, so both routes write a conversion. fabsh still
refuses the ask, because it states no end, and a wait with no end is the failure every file cites. The fix:

```
ask --who @owner --within 1d as a
  { yes -> m.merge { head: about }, no -> stopped, timeout -> stopped }
```

The awkward case is a reply and a deadline that meet during an outage:

```
 time        what happens                               the flow does

 Mon 10:00   a asks; due is Tue 10:00                   waits

 Tue 09:50   the brain's host goes down
 Tue 09:59   the owner taps yes; it reaches the Ledger

 Tue 10:10   the host is back; Program fires due        a's timeout is due
             timers first, at boot
             before it records timeout, the flow hears  yes at 09:59 wins:
             a's answers that reached the Ledger by due m.merge

 Tue 10:15   the owner taps yes again                   kept in the record,
                                                        refused with the reason
```

**What the masters do.** WS-HumanTask lets a task declare its possible outcomes, which a client may show as buttons
([WS-HumanTask 1.1](https://docs.oasis-open.org/bpel4people/ws-humantask-1.1-spec-cs-01.html), 4.4). BPMN's user task
has no typed outcome, so the choice and the route can drift apart ([BPMN 2.0.2](https://www.omg.org/spec/BPMN/2.0.2/PDF),
10.3.4). WS-BPEL4People ends an expired task with a fault, defaults the expiry to infinity, which is the part to avoid,
and says "a response for a terminated people activity MUST be ignored"
([WS-BPEL4People 1.1](https://docs.oasis-open.org/bpel4people/bpel4people-1.1-spec-cs-01.html), 4.7 and 4.8). On a
reply against a timer, Temporal applies signals first within one activation
([sdk-core](https://github.com/temporalio/sdk-core/blob/HEAD/crates/protos/protos/local/temporal/sdk/core/workflow_activation/workflow_activation.proto)),
and Restate tries the awaited promise first
([promises.ts](https://github.com/restatedev/sdk-typescript/blob/main/packages/libs/restate-sdk/src/promises.ts)).
Program does the opposite for one process: due timers fire before any waiting message
([process.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/program/src/internal/process.ts#L543-L560)).

**Recommended (moderate).** A person is an ordinary program, the stock `ask`, with a closed list of answers, and "no"
is a route, not a failure ([q10](flow-q10-people.md)). The runtime stamps `about`, `by` and `at`; the person cannot
type them. Every ask states its end, and `timeout` never means yes, so `timeout -> m.merge` gets a warning. A reminder
is progress with no clock of its own. Escalation lives inside the asked party, as `--then @backup --after 1d`; written
as a route, it would merge two routes into one input. Before the flow records a timeout, it hears the answers that
reached the Ledger by `due`, by the Ledger's own clock
([Entry.ts](https://github.com/kamp-us/tea-fabrika/blob/0a441d288/kalfa/ledger/src/Entry.ts#L58-L68)), and a tie goes to
the answer. Program's timers-first law stays. That rule is at 65%, and it needs decision 1. The reply is a door no route
can reach, so no route can forge a person's yes (decision 12, at 80%). That item now belongs to ticket 3428.

**What it costs.** About 250 lines and one checker rule. Reminder counts and gaps are product defaults, not
measurements. No person has tried any of it.

## 9. How steps live and end

**Ruled.** Programs run in the brain, which is workerd, on `@kalfa/program`'s Cloudflare runner
([RunnerObject.ts](../../kalfa/program/src/cloudflare/RunnerObject.ts), decision 0044). The flow is one process that
starts each step as a child (0121). Machine work, such as git, agents and keys, is asked of the hands, Node on the
owner's Mac, and comes back as a message (0044). The first run happens in fabrikalfa's service
([0118](../decisions/0118-fabrikalfa-is-where-the-first-run-happens.md)). One package, `@kalfa/flow`, holds the
grammar, parser, checker, flow data, flow runner and TypeScript builders. fabsh is the shell program inside it, as psql
is to SQL or bash to sh. The language tools will likely split out later, so until then the language part imports
nothing from the runner, and the split stays a move.

**The problem.** Steps die, get cut, and get new code while they wait:

```
 #  where   what happens

 1  brain   the flow starts b, r and c as its children
 2  brain   b takes fix and asks the hands to run the agent and push
 3  hands   the agent writes; git pushes b2; the answer returns as a message

 4  brain   the runner is evicted mid-step; the next wake reruns b's step
 5  brain   a deploy rolls review's code while r waits; r wakes on new code

 6  brain   c ends on a defect: one exited fact, no restart on Cloudflare today
 7  brain   the flow reads the facts stream, sees c ended, and routes c's down
```

Row 4 writes no fact, and the rerun reuses the tool answers its journal saved, so the push is not asked for twice. A
step that is cut every time it runs is rerun every 10 seconds for ever, about 8,640 wakes a day. Row 5 is easy to miss:
a Durable Object takes new code within 300 seconds by default
([Cloudflare](https://github.com/cloudflare/cloudflare-docs/blob/production/src/content/docs/durable-objects/deployments/durable-objects-code-updates.mdx)),
on the same process, with no fact.

**What the masters do.** Effect's Workflow engine reruns the body from the top on each wake, its workflows are code,
and a child is call and return ([Workflow.ts](https://github.com/Effect-TS/effect/blob/effect@4.2.1/packages/effect/src/workflow/Workflow.ts)). Erlang's monitors are one-way
and deliver a down message, while links are two-way
([Erlang](https://www.erlang.org/doc/system/ref_man_processes.html)). Temporal ends a child with its parent by default
([parent close policy](https://docs.temporal.io/parent-close-policy)). On a code mismatch it blocks the task and keeps
the run open, because failing the run "can cause all open workflows to fail on a single bug or bad deployment"
([worker.go](https://github.com/temporalio/sdk-go/blob/main/internal/worker.go)).

**Recommended.** The runner sits on `@kalfa/program`, not on Effect's Workflow engine, because our steps are long-lived
and take many messages, and the flow is data (high, [q12](flow-q12-runtime-spec.md)). The flow monitors its steps and
never links to them. `down` means the name ended, read from the facts stream after the restart verdict, since the down
message comes before the exit is written. Every wait has a deadline, because a flapping step can restart for ever.
Before any flow runs on Cloudflare, the runner gets a cap on cuts in a row: about 40 lines, 80 lines of tests and 3
agent hours, against 16 to 24 hours for full supervision ([3343](https://github.com/kamp-us/tea-fabrika/issues/3343)),
at 75%. A flow that ends ends every step it started (decision 11, at 70%). A publish touches no run. A run pins its
flow data by sha256 over [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.txt) bytes and each declaration by digest,
checks when a step wakes on new code, and holds a misfit instead of killing the run ([q09](flow-q09-evolution.md)).
Decision 10, at 65%: Program records the declaration digest at start, and again on a wake when it changed.

**What it costs and what is open.** Cloudflare ran only in a memory world, never on real workerd. Who finds the steps
again after the flow process itself restarts was not researched. And where friend C's Python program runs is not
settled: 0044 puts every process in the brain, and the closed sandbox for a non-Effect program ran once, on macOS.

## 10. Errors people can read

Here is chapter 3's first error, whole:

```
error fabsh/route-does-not-fit: c.red does not fit b.fix
 --> land.fabsh:6:49-6:61
  |
6 | ci as c                        { green -> done, red -> b.fix }
  |                                                 ^^^^^^^^^^^^ does not fit
  = c.red is { sha: git.commit, failed: integer, log: string }
  = b.fix needs { head: git.commit, notes: string[] }
  = suggest: red -> b.fix { head: sha, notes: [log] }
```

**Ruled.** fabsh reports through `@kalfa/diagnostics`, with one stable code per mistake, each starting `fabsh/`. A
script's mistakes point at its file. Diagnostics gets a new kind of place, a line typed into fabsh with a column, and
it should serve every diagnostic need of the ecosystem.

**What the masters do.** LSP, SARIF and rustc's JSON agree that a range has a start and an exclusive end, and that an
empty range is a point to insert at
([LSP 3.17](https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/),
[SARIF 2.1.0](https://docs.oasis-open.org/sarif/sarif/v2.1.0/os/sarif-v2.1.0-os.html),
[rustc JSON](https://doc.rust-lang.org/rustc/json.html)). They disagree on the column unit, so we name ours once. rustc
marks how safe each suggestion is to apply unread
([rustc dev guide](https://rustc-dev-guide.rust-lang.org/diagnostics.html)), and ESLint keeps a `fix`, which must not
change behavior, apart from a `suggest` list ([ESLint](https://eslint.org/docs/latest/extend/custom-rules)).
TypeScript asks for meaning errors only when there are no syntax errors
([program.go](https://github.com/microsoft/typescript-go/blob/main/internal/compiler/program.go)). Nushell names the
habit you brought, `&&`, and shows its own form ([Thinking in Nu](https://www.nushell.sh/book/thinking_in_nu.html)).
[tjq](https://alperenkeles.com/projects/tjq/), a typed jq, says where a value came from, what was expected and what was
found.

Our runs say messages matter. An audit of the prototype checker found that of 13 plausible wrong lines, only 2 got the
right place, cause and fix, and 2 passed silently
([flow-tryout2.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout2.md)).
In the pilot, the one model run that saw messages fixed 11 of 11 lines in one round, in the hint's own words. Detail
beats a bare "wrong", though where code is run even a bare signal helps
([Self-Debug](https://arxiv.org/abs/2304.05128)).

**Recommended (decision 14, at 70%).** One diagnostic per mistake, never a cascade: the parser never fails, and a
damaged route counts as routed ([q06](flow-q06-errors.md)). Errors come in tiers: syntax, then what the line leaves
out, then warnings. Amend decision
[0088](../decisions/0088-a-diagnostics-place-says-what-kind-of-place-it-is.md) so a place gets an exclusive end, the
`typed` kind (the ruled part) and a `data` kind, which is a JSON Pointer ([RFC 6901](https://www.rfc-editor.org/rfc/rfc6901))
plus the flow data's hash. Add numbered labels, and keep `fix` apart from `suggest`. Safe means the flow data's hash does
not change, so the conversion above is a `suggest`. At run time, every way a step can end is a named case. Only the
flow mints the reserved answers (`down`, `timeout`, `limit`, `over`, `error` and a few more). An unrouted one stops the
run and names the step, as the States Language fails the whole machine ([ASL](https://states-language.net/spec.html)),
where BPMN can leave an uncaught error unresolved without a word.

Each view reads one source. While you write, the text is the truth. For a run, the checked flow data, pinned by its
hash, is the truth, and for a run's history, one append-only record ([q11](flow-q11-tools.md)). The graph, the timeline
and replay derive from those, and the graph is read-only first. The collaborator's notes reach the same place: one trace
format can serve every viewer ([Debuggers for free](https://alperenkeles.com/posts/debuggers-for-free/)).

**What it costs.** About 620 lines and 17 agent hours, estimated, and two callers in `kalfa/config` change. How much
`fix` and `suggest` help agents rests on one small pilot.

## 11. Is it learnable?

**Models, from one prompt.** Four small trials say a sheet works. In the composition test, from a 29-line prompt, the
program cards and 8 tasks, Haiku got 7 of 8, its miss a fair refusal, and Sonnet got 8 of 8 after one round. Both
refused to deploy a commit as a branch, for the right reason. In the first tryout, three model tiers got 35 of 39, then
38 of 39 after one round
([flow-tryout.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout.md)). A
replay of those answers found 22 of 42 lines with an answer unrouted, on a sheet that never said every answer needs a
route. The third tryout's grader found a checker bug before any model ran
([flow-tryout3.md](https://github.com/kamp-us/tea-fabrika/blob/research/flow-language/.kalfa/research/flow-tryout3.md)).
The pilot ran 12 times, for about $0.50. It found no syntax or meaning error in about 195 lines. Family and race lines
were right 23 of 23 times, count gates 19 of 23, and every miss was one tier lacking one sentence. On a task with two
readings, models asked one question 23 of 23 times, and asked nothing needless in 207 other answers. Unrouted answers
fell to 1 of 6 runs under a warning and 0 of 5 under an error, likely because the sheet's examples routed every answer.
All of this is small: the sheet's author wrote the tasks, each cell had two runs, and the raw replies were not kept.

**People.** None tested, so the 15-minute bar is a goal. The trial not yet run takes about 34 people. Half read page 1
and half a placebo sheet of random marks, timed, then answer read-back questions and write four lines. Decision 15
recommends funding it, at 75%, for about 20 to 25 person hours. Seventeen per arm is what it takes to see a 0.2 accuracy
gap at 80% power. A round of 5 can find problems but cannot show a pass rate: 5 of 5 still leaves a 95% lower bound near
57%.

**What studies of other languages say.** For novices, Java and Perl were no more accurate than a language of random
keywords, while Ruby, Python and Quorum were
([An Empirical Investigation into Programming Language Syntax](https://doi.org/10.1145/2534973)). Non-programmers used
"and" to mean "then" in 43% of uses
([Studying the Language and Structure in Non-Programmers' Solutions](http://alumni.cs.ucr.edu/~ratana/PaneRatanamahatanaMyers00.pdf)).
Ambiguous rule order dropped correct predictions from 83.6% to 22.4%
([How Users Interpret Bugs in Trigger-Action Programming](https://par.nsf.gov/servlets/purl/10106413)). So the line uses
words for ideas and one mark per meaning, and keeps `and`, `not`, `after` and `within` off page 1.

**The sheet's lessons.** Every rule has an example, and no example breaks a rule: models copy the nearest example, and a
rule with none becomes a false `cannot`. Examples are the lever, not a pasted grammar. In the grammar prompting paper,
the full grammar alone gave no gain ([Grammar Prompting](https://arxiv.org/abs/2305.19234)), and our file that said
otherwise was corrected in review. Page 1 is about 30 lines and 15 rules; gates, families and budgets go on page 2 and
the program cards. A score is a range over at least three sheet layouts, since format changes that keep the meaning
moved accuracy a median 7.5 points, and up to 76 ([prompt format study](https://arxiv.org/abs/2310.11324)). And the
pilot's one fix to the sheet: "A gate takes the other answers of its members too. They need no route."

## 12. What is ruled, what is recommended, and what is open

The review left 15 yes or no decisions. Here is where each stands after this week.

| # | Decision | Where it stands |
| --- | --- | --- |
| 1 | A flow hears every answer, each consumed once; progress stays newest-wins | Recommended, 75%; changes the letter of 0121 and 3507 |
| 2 | The checker derives a run-wide sends bound; a written cap only lowers it | Recommended, 65%; "one cap per run" is open |
| 3 | A declared answer with no route is an error, for agents too | Recommended, 60% |
| 4 | Three cap answers, `limit`, `timeout` and `over`, not one with a field | Recommended, 60%; an unread gap could flip it |
| 5 | A field with the same name at both ends fits without being written | Ruled yes: a route type-checks like a TypeScript call |
| 6 | A sender with no meaning word into a receiver with one warns | Open, now about brands; the review says warn, 75% |
| 7 | Repeat dropping is opt-in, by key fields the input's author declares | Recommended, 70% |
| 8 | A gate takes all its members' answers; a route beside it is refused | Recommended, 65% |
| 9 | A `needs` field joins `Program.make` | Renamed in proposal to `permissions`, not ruled; the review said 75% |
| 10 | `started` is an init append that records the declaration digest | Recommended, 65%; touches the open "init as a message" |
| 11 | A flow that ends `done` or `stopped` ends every step it started | Recommended, 70% |
| 12 | A person's reply is a door no route can reach | Open on [3428](https://github.com/kamp-us/tea-fabrika/issues/3428); the review says yes, 80% |
| 13 | The first statement is the entry step, with a warning when it moves | Recommended, 55%; against the ruled "nothing goes by position" |
| 14 | Amend 0088: exclusive end, typed and data places, labels, fix and suggest | The typed place is ruled; the rest recommended, 70% |
| 15 | Fund a timed person trial of about 34 people | Recommended, 75%; not run |

**Words to settle.** This essay uses words that other glossaries already mean differently. A later ticket settles
them.

- **step**: Program's glossary uses it for handling one message, the Ledger's for the function a transaction runs. Here
  it is one named process in a flow.
- **answer**: Program's glossary uses it for what one tool use ended with, and Agents, Transport and Quality each have
  their own. Here it is one case of an output.
- **cap** and **budget**: Program's Quota tells authors to avoid both. Here a cap is a route's count, a budget is money.
- **deadline**: Program's Timer avoids it, and its `Timeout` and `Due` sit close to ours.
- **route**: Secrets has a Route, which points a secret name at its store.
- **ask** and **question**: Tracker's Question avoids "ask", and so does Program's Call.
- **door**: Program's inbox admission avoids it; the review spoke of a reply door.
- **run**: Program's Process avoids it. Here a run is one life of a flow.
- **permission**, **grant** and **rights**: Permissions says a permission is a rule in its model, and avoids "right" and
  "grant", which the review used.
- **stamp**: the Ledger's Stamp is something else; the clock this essay means is the entry's `arrivedAt`.
- **done**: Tracker's Done is a ticket status. Here it is a flow's good end.

## 13. What this cannot tell us

- **No person was tested.** Every claim about people (15 minutes, the vouch, reminders, escalation) rests on specs,
  outside studies and guesses.
- **Model runs are small.** The pilot is 12 runs for about $0.50 and the composition test 28 route ideas, all on tasks
  the sheet's author wrote. A p of 0.37 is a lead, not a result.
- **Nothing was built.** Every line count and agent hour is an estimate; only the tier 1 timings and the small runs were
  measured. No answers stream, gate, migrate or second host has run, and the brand copy in `Program.make` is designed
  only.
- **20 of 35 gap reads were not done,** among them the shape of cap answers (decision 4), field renames, forged senders,
  widening a live run's rights, a second host (the spec's own test) and how loud an unrouted answer should be. Each
  could move a decision.
- **Sources were mostly read through a summarizing fetch.** Only the 51 load-bearing claims were re-read at the source,
  and 3 of them failed. Other rows may carry the same kind of error.
- **Runtime facts are tied to one commit and one host.** They hold at commit `0a441d288`. Cloudflare ran only in a
  memory world, and the sandbox for a non-Effect program ran once, on macOS.
- **The hardware lessons come from vendor help pages,** not the paid IEC standard, and the ladder logic claims are the
  weakest in that file.
- **Our own agents set the certainty.** No outside reader checked the grades.
- **The research files predate this week's rulings.** They still say `format` where the owner ruled brands, and `needs`
  where the proposal says `permissions`. This essay follows the rulings. Its traces (the CI retry, the outage at 09:59,
  the gate's late approval) are worked examples on the design, not runs.

## Further reading

Where the ideas in this essay come from, easiest first.

**Watch first (no math):**

- Joe Armstrong, "The Mess We're In", Strange Loop 2014. Erlang's creator on how software got this complex. On the
  Strange Loop YouTube channel ([talk page](https://thestrangeloop.com/2014/the-mess-were-in.html)).
- Carl Hewitt, Erik Meijer and Clemens Szyperski, "The Actor Model (everything you wanted to know, but were afraid to
  ask)", Lang.NEXT 2012, 22 minutes. Three people at a whiteboard on what an actor is
  ([takeaways](https://theburningmonk.com/2012/09/takeaways-from-hewitt-meijer-and-szyperskis-talk-on-the-actor-model/)).
- Philip Wadler, "Propositions as Types", Strange Loop 2015, 43 minutes. Why a type check is a proof
  ([talk page](https://thestrangeloop.com/2015/propositions-as-types.html)).

**Read next (direct prior art):**

- Joe Armstrong,
  [Making reliable distributed systems in the presence of software errors](https://erlang.org/download/armstrong_thesis_2003.pdf),
  PhD thesis, 2003. OTP's whole idea: supervisors, links, let it crash.
- Robin Milner,
  [The Polyadic π-Calculus: a Tutorial](https://khoury.northeastern.edu/~riccardo/papers/milner-pi-calc.pdf), 1991.
  Names, scopes and making a fresh name: `summon ... as n` inside a room. A video stand-in: Joachim Parrow's
  [talk on the π-calculus](https://events.inf.ed.ac.uk/Milner2012/J_Parrow-html4-mp4-large.html) at the 2012 Milner
  Symposium.
- Luca Cardelli and Andrew Gordon, "Mobile Ambients", 1998. Named places that hold processes, which can move in and
  out: rooms. The first pages carry the idea.
- Cédric Fournet and Georges Gonthier, "The reflexive chemical abstract machine and the join-calculus", POPL 1996. A
  rule that fires when several messages have all arrived: our `all of` gate.
- Koding's [Kite](https://github.com/koding/kite), a Go framework where every service is both an RPC server and a
  client, and [Kontrol](https://github.com/koding/kite/tree/master/kontrol), the directory where kites find each other.
  A kite's name is a path (`/username/environment/name/version/region/hostname/id`), and Kontrol finds kites by filling
  in part of it: name lookup by path, the question rooms ask. The JavaScript side has a written
  [Kite Protocol](https://github.com/koding/kite.js/blob/master/docs/protocol-rfc.md), with swappable transports.

**To go deep:**

- Benjamin Pierce, [Types and Programming Languages](https://www.cis.upenn.edu/~bcpierce/tapl/). The standard book.
- [Hazel](https://hazel.org), a language built around typed holes, with a live editor in the browser.
