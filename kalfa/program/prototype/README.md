# Prototype: three ways to write a program

Throwaway. This branch is never merged.

**The question:** how should a program be written with `@kalfa/program`? Today's `Program.make(...).pipe(Program.inputs(OneUnion, oneHandler), Program.outputs(schema, generator))` reads oddly. This folder writes one real program, `build`, three ways and runs each on today's runtime and memory journal. It asks two things along the way: how a handler does slow work the Effect way, and whether one input declaration can also feed a State, an output and a Tool.

Each variant is a thin layer over today's `Program`, so all three run for real.

## Run

From `kalfa/program`:

```sh
node prototype/run.ts a      # or b, or c
nice -n 15 ../../node_modules/.bin/tsc -p prototype
```

Each run sends the same 8 messages and prints build's outputs after each one. All three print the same table.

## What all three share

- `input.ts`: `Input.make(tag, fields)`. It is a schema, a `TaggedStruct`, so it also feeds a State, an output and a deferred Tool's answer. It starts bare. Its one extra is `Input.from("runtime")`, a marker of who may send it, which nothing enforces yet. `Started` is the first one.
- `shared.ts`: build's inputs, its four states, the fake coder, and the two ways to do slow work:
  - **Wait in the step:** `RunTests` is a Tool. The journal keeps its answer, and the inbox waits meanwhile.
  - **Hand it off:** `Write` is a deferred Tool. Its answer comes back later as build's `pushed` input. Its Effect needs `Program.Listed<Pushed>`, the same type today's timers use. A program that does not list `Pushed` gets an error type instead of a program.
- **Init is a message.** `started` is the first message, sent once by the runtime. Today's `Program.init` is not a step, so a Tool in it dies ("used outside a step"). A message is a step, so a hand-off works there.

## Variant A: declare the program, then give it its handlers (the owner's pick)

`variant-a-program.ts`, `variant-a-build.ts`. The way Effect writes a cluster `Entity`: `Program.make("build", { args, inputs, outputs })`, then `Build.toLayer(Effect.gen(...))`, which reads `Build.args` and returns `Build.of({ started, edited, pushed, fix })`.

- **Size:** 25 lines for build's program part.
- **Reads well:** the declaration stands alone. A route, fabsh's checks or a graph can type-check against `Build` without loading its handlers. Setup can read args and services in one place.
- **Awkward:** two names per program (`Build` and `build`). The setup Effect runs before every message (8 of 8 here), so it must only read.
- **The types catch:** a missing or extra handler (`of`), a hand-off whose answer is not listed (`toLayer` gives the error type).

## Variant B: one pipe, one combinator per input

`variant-b-pipe.ts`, `variant-b-build.ts`. Closest to today: `P.make("build", { args }).pipe(P.input(Started, h), P.input(Edited, h), ..., P.outputs({ status: Now, ... }))`.

- **Size:** 19 lines, the shortest.
- **Reads well:** each input sits next to its handler. No setup and no second name. `{ args }` is typed in every handler, inferred from the pipe.
- **Awkward:** no declaration apart from the handlers: to know what build takes, you build it. An input with no `P.input` is simply not read, so nothing says one was forgotten. Each handler that needs args takes `{ args }` again.
- **The types catch:** a hand-off whose answer is not listed (`P.outputs` gives the error type). Not a missing input, since nothing lists inputs apart from their handlers.

## Variant C: a class

`variant-c-class.ts`, `variant-c-build.ts`. The way Effect 4 writes a service class: `class Build extends Program.Class<Build>()("build", { args, inputs, outputs }, ({ ticket }) => ({ started, edited, pushed, fix })) {}`, then `Build.program` runs.

- **Size:** 23 lines.
- **Reads well:** one name, one declaration. The declaration (`Build.inputs`, `Build.outputs`) and the handlers are in one place. Handlers close over the args directly.
- **Awkward:** the work had to be a plain function of the args, not an Effect, and it had to be the class call's third argument. With `make` inside the options object, or with an Effect around the handlers, TypeScript lost the handlers' message types (`Property 'file' does not exist on type { _tag: string }`). So C has no setup Effect: no services in setup. Effect's own `Context.Service` class puts `make` in the options; we could not.
- **The types catch:** a missing handler, a hand-off whose answer is not listed (`Build.program` is the error type).

## What the trace caught, in every variant

- The same push arriving twice ran the tests twice (`test runs: a1f3, b7c2, b7c2`). A handler has to guard its own repeats, or the runtime has to drop them.
- The fix round works: `fix` sets status back to `writing`, so the next `pushed` enters `pushed` again.

## What this cannot tell us

- How each reads at 10 inputs, or in fabsh, which is a program too.
- Anything about restart: the run uses the memory journal and never stops a process.
- `Input.from` is a marker only. Nothing checks the sender.

## fabsh as a program, in variant A

`fabsh/`. Run from `kalfa/program`: `node prototype/fabsh/run.ts`.

**The question:** can fabsh, itself a program written in variant A, check a typed line against other programs'
declarations, without loading their handlers, and start a flow from it?

**The answer so far: yes.** `fabsh/declarations.ts` declares review, ci and ask with `Program.make` and no handlers at
all; build is the one from variant A. fabsh reads only `Declaration.schemas` (args schema, inputs by tag, each output
field's schema) and `Declaration.main`.

**Files:**
- `parse.ts`: text to a tree, a column range on every word. Pure.
- `check.ts`: a tree and the declarations to flow data, or to problems. Pure.
- `fabsh.ts`: the program. Inputs: `started`, `line { text, from }`, `Process.Down`. Outputs: `history` and `flows`. Its
  setup reads the `Programs` service; its handlers only call `parse` and `check` and write two states. On a good line
  it records the flow data (a fake start: no flow program runs).

**The grammar, most explicit form only:**

```
line      = statement (";" statement)*
statement = chain | joins
chain     = step ("|" step)*
step      = program ("." input)? ("--" arg value)* ("as" name)? ("{" route ("," route)* "}")?
route     = case ("max" N)? "->" target ("&" target)*
joins     = "{" step "." case ("&" step "." case)* ("max" N)? "->" target ("&" target)* , ... "}"
target    = "done" | "stopped" | step "." input
```

**The rule for `|`:** each program declares a main answer, `main: "verdict.approved"` (a placeholder name). `a | b.input`
routes a's main answer to b's named input. `|` into a step with no input named is an error. A program with no main
answer cannot stand left of `|`.

**Other rules the prototype picked:**
- The first step on the line is started, not messaged, so it names no input: `build --ticket 7`, not `build.start`.
  The runtime sends it `started`.
- A step with no `as` is named after its program.
- A step not reached by `|` (after `;`) is started the first time a route reaches it.
- A join sends its first answer's value on, so every target must fit that one.
- Progress or answer: a case is progress when it is the case the output field starts in (`writing`, `reviewing`,
  `running`, `waiting`). Every other case of a watched field is an answer, and an answer with no route is a warning.

**What is checked:** an unknown program, an unknown input, an unknown arg, an arg value of the wrong kind (decoded with
the args schema), a name used twice, an answer the step never gives, a target step or input that does not exist, a
value that does not fit the input it lands on (width: the answer must have every field the input needs, of the same
kind; more is fine), `max` that is not a whole number of at least 1, an answer no route takes (a warning). Each problem
names its columns, what was expected and what was found, with both ends of the route.

**What is not checked:** who may send what (`Input.from` is not enforced), whether a flow can end (a cycle with no way
out), an AND join over steps that can never both answer, a fan-out over a list or a "2 of 3" join, and anything about
running the flow. No flow program runs here.

**What surprised me:**
- **The line as first written did not check.** `ci { red -> b.fix }` failed: red gave `{ head, failed }` and fix needs
  `{ head, notes }`. `| ask.question` failed too: green gave `{ head }` and the question needed `{ text }`. The flow
  has no way to map one answer's fields onto another input's, so the declarations were changed to line up (red has
  notes, the question carries the head). Mapping fields on a route is an open design question, as the survey said.
- **"Progress or answer" is wrong for build.** `testing` is progress, but the rule calls it an answer, so every line
  with build warns "no route takes b.testing". A program should mark its progress cases; the start case is not enough.
- **A name used twice made a second, confusing error** (`|` resolved into the first step with that name). The checker
  now skips a step whose name was taken.
- **Variant A made the checker easy:** `schemas` plus `main` is everything it reads, and a declaration with no handlers
  is a real value. The one awkward part: reading a field's cases needs the State's schema to be a `TaggedUnion`, and an
  input's tag is read from the schema's AST, so both lean on Effect's schema internals (`.cases`, `.fields`, `.ast`).

## The composition test: three friends, no shared package

`compose/`. The two open questions above (mapping fields on a route, and which cases are answers) tested across
authors who share no code: friend A and friend B write TypeScript, friend C writes Python and publishes JSON only.
Five ways to check a route, 28 route ideas, ground truth found by sending small values, and two agents writing lines
from a 29-line rules text. Read [`compose/README.md`](./compose/README.md); the full matrix is in
[`compose/results.md`](./compose/results.md).

## Restart and timers on a variant A program

`run-supervise.ts`. Run from `kalfa/program`: `node prototype/run-supervise.ts`.

**The question:** do `Program.supervise` and the Process timers still work on a program written as variant A?

**The answer: yes, both, with no change to either.** `toLayer` gives a real shipped `Program`, so it pipes straight into
`Program.supervise({ restart: Schedule.recurs(2) })`, and a handler can call `Process.startTimer` and `Process.cancelTimer`.
Two small variant A programs run on today's runtime, the memory journal and the memory Supervisor records, on the real
clock: `ship` (inputs `edited`, `pushed`; it calls the `RunTests` Tool) and `nudge` (inputs `wait`, `forget`,
`Process.Timeout`). A fault plan makes chosen step bodies die on their first N runs, after they did their work.

**What held:**
- **1a, one defect.** `pushed a1f3` dies once, after `RunTests` answered and after its state writes. One `restart #1`;
  `pushed` runs again first, then `edited b.ts` is handled. `spent` ends at 0.34, so the dead run's write was not kept.
  The tests ran once: the second run read the Tool's answer from the journal.
- **1c, the Schedule runs out.** `pushed a1f3` dies 3 times in a row: `restart #1`, `restart #2`, then `stop after 2
  restarts`. The stream fails with the third defect (`Crash: pushed a1f3 (ticket 7) died on run 3`), and `edited b.ts` is
  never handled. The tests still ran once across all three lives.
- **2a, timers.** `started` sets one timer, `wait` sets one per label, `forget b` cancels b. The timeouts arrive later as
  `timeout` messages, in point order: `hello ada` at about 64 ms, `a` at about 104 ms, `d` at about 139 ms. b never
  fires. `forget zzz`, a label with no timer, does nothing.
- **2b, a timer in a step that dies.** `wait d` starts its timer, then dies. The run again gets the same ref
  (`5f596586` both times), and d fires once.

**What surprised me:**
- **Three defects do not mean a stop.** In 1b, three steps each die once: three `restart #1` records, and the stream ends
  well. The Schedule counts again from zero once a restarted process gets past the step it ran again, so `recurs(2)`
  means "3 deaths of one step in a row", not "3 deaths". That is the shipped rule, and it holds for variant A too.
- **A timer still pending when the input ends is dropped.** `late` (2 s) never fires: the stream ends well at about
  360 ms. No error, no warning.

**Where variant A's shape is awkward:**
- **Setup can start a timer, and the types let it.** `toLayer` checks only the handlers' `Listed` needs and drops the
  setup Effect's (`variant-a-program.ts:52-56`). Setup runs inside each step (`variant-a-program.ts:89`, `:94`), so a
  `startTimer` in setup starts a new timer on every message. With `Process.Timeout` not listed, it compiles and then
  dies at run time: `program p3: a timer fired, and the program does not take Process.Timeout`. Fix: run the
  `Unlisted` check over `ReqOf<H> | S`, or type setup as `Effect<H, never, S>` with no `Listed` in `S`.
- **The timer's handler is named by the runtime, not the program.** Listing `Process.Timeout` in `inputs`
  (`run-supervise.ts:161`) is easy and `Schema.Union` takes it as is. But `of` then demands a handler called `timeout`,
  and every timer in the program shares it. A timeout carries only `ref` and `at`, no payload, so the program keeps a
  `label -> ref` state (`run-supervise.ts:146`) and searches it on each timeout (`run-supervise.ts:192`). That is the
  shipped timer API's shape, not variant A's, but variant A's one-handler-per-tag makes it visible.
- **`started` vs init.** `started` is a message the caller sends (it is the first item of the input stream here), and a
  supervised restart does not run it again because it is already confirmed. A timer in `started` works as a Tool use. But
  the shipped `Program.init` takes `startTimer` too (it mints the timer at the call and keeps it with init's writes), so
  for timers the claim "init is not a step, so a Tool dies" does not apply.
- **`Program.Listed` reads fine.** Leaving `Process.Timeout` out gives the `NotListed` error type, and `.pipe(supervise)`
  on it fails (`Property 'pipe' does not exist on type 'NotListed<Listed<...timeout...>>'`). Listing it with no `timeout`
  handler fails at `of`.

**What this cannot tell us:** restart with a real delay (every Schedule here waits 0 ms), restart on the ledger journal,
a process started under a name with `Process.layerMemory` (`send`, `monitor`), and a timer that is due while the
process is down for a restart.
