Plancheck-Version: 3

# Plan: @kalfa/program, process names, pids, children and the registry (ticket 2136)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2136. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 0065 (processes follow OTP). The branch stacks on 2133's
unmerged branch `umut/t2133-quick-tool` (a quick Tool) with main merged in, so 2135's `Program.supervise` and
`Supervisor` (https://github.com/kamp-us/tea-fabrika/pull/3253) are here too. It lands as one pull request, after 2133.

```ts
import { Journal, Process, Program, State } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 and tea 0.31.0 as installed; nothing was run.
import { Effect, Layer, Schema, Stream } from "effect";

const Spawn = Schema.TaggedStruct("spawn", { n: Schema.Int });

const boss = Program.make("boss").pipe(
  Program.inputs(Spawn, ({ n }) =>
    Effect.gen(function* () {
      // Inside a step each call is a tool the core declared once: its answer is kept, so a step run again gets it back.
      const answer = yield* Process.startChild({
        name: Process.Name.make(`tracker:${n}`),
        program: tracker,
      });
      //    ^? Process.StartAnswer: started { pid } | already_started { pid } | already_present | not_started { reason }
      const where = yield* Process.whereis(Process.Name.make(`tracker:${n}`));
      //    ^? Option<{ pid, place, program }>
    }),
  ),
);

// Outside a program, the plain service takes an id from the caller.
const app = Effect.gen(function* () {
  const process = yield* Process;
  yield* process.startChild(
    { name: Process.Name.make("boss"), program: boss },
    { id: "start-boss" },
  );
}).pipe(Effect.provide(Layer.mergeAll(Process.layerMemory(), Journal.layerMemory)));
```

## Doubts, at the top

These are the calls under 80%. The owner is away, so each is a lane call the lead can take or flip in the build brief.

1. **Exit reasons move to 2138, not this pull request (65%).** The ticket is about two of 2135's size: about 600
   product lines without exit reasons (see "Size"). Exit reasons have no reader until a monitor's `Down` message
   (2138, https://github.com/kamp-us/tea-fabrika/issues/2138) or a link (2139) carries one; in memory no fact is lost by
   waiting, since memory keeps nothing past the app's life. So the acceptance line "A process ends with an exit reason
   ... A defect's reason names the error's class" and the record half of finding 2 move to 2138, where the reason is
   first read. What stays here is the life of a name (`starting`, `live`, `restarting`, `ended`), which `whereis`,
   `already_present` and 2137's "restart owed" need. The other way: keep them here and add about 120 product lines and
   one more law group (ExitReason schema, the mapping, the dead pid's record). The lead can flip it; the plan names
   each moved piece in "What later tickets need".
2. **`Process.layerMemory` is a function, `layerMemory(options?: { place?: Place })`, its place `memory` when left out
   (60%).** The ticket says "the place is a value the app's Layer supplies" and also puts `layerMemory` "beside
   `Journal.layerMemory`", which is a plain value. A function lets the app name its place, as the ticket asks, and a law
   swap it. The other way is a plain value with the fixed place `memory`, which no law can swap.
3. **A parent is known by its process name, not its pid (70%).** A step that runs again after its process restarted
   must "find the same child" (ticket), so a child must outlive its parent's restart, and the new pid of the same
   parent must be able to end it. The registry keeps both: the parent's name, which `terminateChild` checks, and the
   parent's pid at the start, which 2144's `started` fact asks for. A child is not ended when its parent ends; ending
   together is a link, 2139's.
4. **A typed init failure is a start that did not happen, not an exit (75%).** Finding 1 below.
5. **A kill during a restart wait ends the name, with no new pid and no Supervisor record (70%).** Finding 2 below.
6. **The plain service's calls take `{ id, caller? }` (65%).** Outside a program there is no process to be the parent,
   so the caller is the app (no parent). The core's own tool fills `caller` with the step's process. Code outside
   could name another process as its caller; that only reaches `NotChild`, which guards against mistakes, not attacks.
   Who may start or end anything is the app's guard (decision 0065), as in OTP, where whoever holds a supervisor's ref
   may call `terminate_child` on it. The other way is a symbol-keyed method only this package names, which every
   stand-in `Process` then has to build.

## The three findings on this ticket

**1. A typed init failure (https://github.com/kamp-us/tea-fabrika/issues/2136#issuecomment-7414083214).** Call, 75%:
`startChild` answers only once the child is ready, as OTP's `start_child` answers only after the child's `init`
returns (https://www.erlang.org/doc/apps/stdlib/supervisor.html, `start_child/2`: `{ok, Child}` or
`{error, startchild_err()}`, read from memory, not re-read). A child whose init fails never gets a pid anyone sees, so
no exit reason is needed: the glossary's **Init** already says "If it fails, the process does not start", and an exit
reason is "why a process ended". `startChild` answers `not_started` with the reason, `{ _tag: "error", class }` for a
typed init error and `{ _tag: "defect", class }` for an init that died, never the message. The name is free again
after it. A supervised child whose init dies is restarted by its policy while the start waits; `startChild` answers
`started` at the first ready life, or `not_started` with the defect when the policy runs out. A raw run, with no
`Process`, keeps 2127's rule: the typed error fails the stream. Folding the typed failure into `defect` is rejected:
the glossary's **Restart** restarts on a defect, and supervise does not restart a typed error, so a `defect` that is
never restarted would be a contradiction. A new sixth exit reason is rejected: no pid ended. This adds a fourth answer
beside the three the ticket lists; OTP has the same fourth, `{error, Reason}`.

**2. A kill during the Supervisor's restart wait (https://github.com/kamp-us/tea-fabrika/issues/2136#issuecomment-7417680703).**
Call, 70%: the defect is not lost, it belongs to the pid that died, and is written when that pid dies, before the
wait: the registry moves the name to `restarting` at once (this pull request), and 2138 writes that pid's exit reason
`defect` at the same moment (doubt 1). A kill during the wait then ends the name: no new pid, the name goes to `ended`,
and no restart is owed any more, so 2137's send fails `NoProcess`. The Supervisor writes no `restart` record for a
restart that never happened: its records say what the policy did (glossary, **Supervisor**), and a kill is not the
policy. So the answer to "`killed` alone or also the pending defect" is both, on two things: the dead pid's reason is
`defect`, and the name's end is the kill. The other way, recording the restart before the wait with `Schedule.toStep`
and an explicit sleep, writes a restart record for a life that never began.

**3. The process name reaches the journal's `open` (https://github.com/kamp-us/tea-fabrika/issues/2136#issuecomment-7418053094).**
`JournalLedger` exists on neither this branch nor main (`git grep JournalLedger` finds nothing on either). It is
planned on `umut/t2140-journal-ledger` (plan only, commit `c542d2b80`), which makes `Journal.open` take a name:
`open: (name: string) => Effect.Effect<Opened, never, Scope.Scope>`. Call, 85%: this pull request makes the same change
to `Journal.open`, with the same signature, and passes the process name. There are two call sites, not one:
`internal/process.ts` (`runProcess`, line 124) and `internal/supervise.ts` (`runSupervised`, line 93); 2140's plan
names only the first. A child passes its process name; a raw run call, which has no process name, passes its program
name, as 2140's interim rule does. `Journal.layerMemory` takes the name and ignores it. Whichever of 2136 and 2140
lands second rebases onto an `open` that already takes the name, and `JournalLedger` then keys `journal/<process name>`
with no change of its own.

## What changes, in one paragraph

A process now has a name and, for each life, a pid. A new `Process` service in the core gives `startChild`,
`terminateChild` and `whereis`. Inside a step each is a tool the core declares once, so its answer is kept on the
journal and a step that runs again gets it back; outside a program the plain service takes an id, and a repeat with the
same id gets the first answer. `Process.layerMemory` runs every child in one place: it keeps the registry (each process
name with its pid, place, program name and parent), forks each child's run in the layer's scope with the caller's
services, feeds it from a mailbox only this package writes to (2137's send is its first public writer), and answers a
start once the child is ready. A supervised child's every life gets a new pid; between lives its name answers
`already_present`, and `whereis` answers none. `terminateChild` ends the child's mailbox and waits for it, up to its
shutdown time, then interrupts it. `Journal.open` takes the process name. The Supervisor's records gain the process
name and the pid. Nothing in the core checks who may start: a guard pipes onto the call.

## How others do it

- **Erlang/OTP** (decision 0065 takes its words). `supervisor:start_child/2` answers `{ok, Child}`, or
  `{error, already_present}` when the child spec is there but its process is not running, or
  `{error, {already_started, Child}}`, or `{error, Reason}` when `init` failed. `terminate_child/2` answers `ok` or
  `{error, not_found}`; it sends `shutdown`, waits the child spec's `shutdown` time (5000 ms by default for a worker),
  then `kill`s. `erlang:whereis/1` answers a pid or `undefined`. A registered name is one pid at a time, and
  `gen_server:start` with a taken name answers `{error, {already_started, Pid}}`. (From
  https://www.erlang.org/doc/apps/stdlib/supervisor.html and https://www.erlang.org/doc/apps/erts/erlang.html,
  read from memory, not re-read for this plan.) This plan takes those answers and that order. It differs in two places,
  each from a ruling: a parent is known by name across its restarts (doubt 3), and the three answers that OTP puts in
  `{error, ...}` are answers here, as the ticket says.
- **Our base, today's version.** `next/packages/libfabrika/src/processes/Process.ts` (frozen) is the same idea on the
  ledger: `ProcessName` is `[a-z0-9][a-z0-9._:-]*` with no `/` (line 107), a `ProcessTable` folds `registered`,
  `started`, `exited` and `restarted`, and an owner may act only on names it registered. Its `ExitReason.ts` keeps
  `normal`, `shutdown`, `kill` and `crashed` with the error class, never a message. This plan takes the name's part
  pattern from there (the ticket: "each part in today's pattern") and the owner rule's spirit for `NotChild`.
- **Effect 4.1.3** (installed). `FiberMap` (`effect/FiberMap`) keeps keyed fibers in a scope and interrupts them all
  when it closes; `run(map, key, effect, { onlyIfMissing: true })` will not replace a live key. It fits the layer's
  forked children. Effect's cluster `Entity` registers an entity type in a layer and addresses it by type and id, as
  Akka Sharding and Orleans do; this plan keeps OTP's shape, where the caller hands the program, since one place needs
  no lookup.
- **Elm.** No processes; a parent steps its children by hand. Nothing to follow for a registry.

## Searched first

- `rg -il "startChild|whereis|terminateChild"`, `"exit reason|taken_over|noproc"`, `"registry"`, `"process name"`,
  `"pid"`, `"already_present|NotChild"` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`,
  `.kalfa/runbooks` and `kalfa/program/GLOSSARY.md`. Read: decisions 0065, 0066, 0007, 0009; the Program glossary;
  `GLOSSARY-MAP.md` (Program's registry is Agents' list).
- Earlier plans' hand-offs to 2136: 2127 (typed init failure), 2128 (the exit mapping lean: input ends `normal`,
  interrupt `killed`, defect `defect`), 2133 (put the process name in the tool key), 2135 (the typed-init lean, process
  name and pid on the Supervisor's records), 2140 (`open(name)`).
- Sibling specs that read this ticket's shape: 2137 (send, "restart owed"), 2138 (monitors), 2139 (links, `exit`),
  2142 (takeover keeps the pid), 2144 (`started` and `exited` facts with parent pid and place).

## The shape

### Public: `kalfa/program/src/Process.ts`

```ts
// Sketch. Schemas are Effect Schema; every union's tag is `_tag`.

/** One part of a process name, today's pattern. No length cap, as today's has none. */
const Part = "[a-z0-9][a-z0-9._:-]*";
export const Name = Schema.String.check(
  Schema.isPattern(new RegExp(`^${Part}(?:/${Part})*$`, "u")),
).pipe(Schema.brand("@kalfa/program/ProcessName"));
// takes: tracker:1, ada/scout, ada/scout/helper. refuses: "", "a//b", "/a", "a/", "A", ".a", "a b", "é".

/** One life's id: a random UUID, minted per life. It has a Ledger entry id's shape, so 2144 builds fact ids from it. */
export const Pid = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/Pid"),
);

/** Where a process runs. The app's Layer names it; no program reads its own. */
export const Place = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/Place"),
);

/** What `whereis` answers when the name has a live process. */
export const Where = Schema.Struct({ pid: Pid, place: Place, program: Schema.String });

/** Why a start did not happen: the init's typed error or a defect, each named by its class, never its message. */
export const NotStarted = Schema.Union([
  Schema.TaggedStruct("error", { class: Schema.String }),
  Schema.TaggedStruct("defect", { class: Schema.String }),
]);

export const StartAnswer = Schema.Union([
  Schema.TaggedStruct("started", { pid: Pid }),
  Schema.TaggedStruct("already_started", { pid: Pid }), // the name has a live process
  Schema.TaggedStruct("already_present", {}), // the name is held, with no live pid: starting, or a restart owed
  Schema.TaggedStruct("not_started", { reason: NotStarted }),
]);

export class NotChild extends Schema.TaggedError<NotChild>()("NotChild", { name: Name }) {}

/** What a start takes. `args` only when the program declares them; `shutdown` is how long `terminateChild` waits. */
export interface ChildSpec<P> {
  readonly name: Name;
  readonly program: P; // a Program or a Supervised program
  readonly args?: ArgsOf<P>; // required when the program declares args, typed by them
  readonly shutdown?: Duration.Input; // default 5 seconds, OTP's worker default
}

/** Who calls the plain service: a process, or the app when left out. */
interface Caller {
  readonly name: string;
  readonly pid: Pid;
}

export class Process extends Context.Service<
  Process,
  {
    readonly startChild: <P>(
      child: ChildSpec<P>,
      options: { readonly id: string; readonly caller?: Caller },
    ) => Effect.Effect<StartAnswer, never, RequirementsOf<P> | Journal>;
    readonly terminateChild: (
      name: Name,
      options: { readonly id: string; readonly caller?: Caller },
    ) => Effect.Effect<void, NotChild>;
    readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>>;
  }
>()("@kalfa/program/Process") {
  static readonly Name = Name;
  static readonly Pid = Pid;
  static readonly Place = Place;
  static readonly StartAnswer = StartAnswer;
  static readonly NotChild = NotChild;
  static readonly Where = Where;

  /** One place in memory: the registry, the children's fibers in the layer's scope, their mailboxes. */
  static readonly layerMemory: (options?: { readonly place?: Place }) => Layer.Layer<Process>;

  /** Inside a step: tools the core declares once. Used outside a step, each dies as a tool does. */
  static readonly startChild: <P>(
    child: ChildSpec<P>,
  ) => Effect.Effect<StartAnswer, never, Process | RequirementsOf<P> | Journal>;
  static readonly terminateChild: (name: Name) => Effect.Effect<void, NotChild, Process>;
  static readonly whereis: (name: Name) => Effect.Effect<Option.Option<Where>, never, Process>;
}
// RequirementsOf<P>: the program's R without states, plus `Supervisor` and the policy's needs for a Supervised one.
```

`whereis` outside a step takes no id: it only reads. Its in-step form is still a tool, so a step that runs again reads
the same answer it read the first time (the ticket's "same answer" line).

### Inside the package

```ts
// internal/self.ts (sketch): the process a step belongs to, in the step's context beside `Program.Step` and the tool uses.
interface Self {
  readonly name: string;
  readonly pid: Pid;
} // a raw run: its program name; a child: its process name

// internal/process.ts: runLife takes what a life is told, and says when it is ready.
interface LifeHooks {
  readonly self: Self; // a new pid each life
  readonly ready: Effect.Effect<void>; // after boot's `live.idle()`, before the first message
}
// runProcess(parts, options, input, hooks?) and runSupervised(..., hooks?) mint a pid per life; with no hooks
// (a raw run call) the name is the program's and `ready` does nothing.
// runSupervised tells the registry `restarting(pid)` when a life dies and a restart is owed, before the policy's wait.

// internal/registry.ts (sketch): the memory place.
type Life =
  | { readonly _tag: "starting" } // forked, not ready: answers already_present
  | { readonly _tag: "live"; readonly pid: Pid }
  | { readonly _tag: "restarting"; readonly last: Pid } // a restart is owed: answers already_present
  | { readonly _tag: "ended" }; // whereis none; a start takes the name again
interface Entry {
  readonly program: string;
  readonly parent: { readonly name: string; readonly pid: Pid } | undefined; // undefined: the app started it
  readonly life: Life;
  readonly mailbox: Queue.Queue<unknown>; // the child's input; 2137's send writes here
}
// The table: Map<Name, Entry>, changed under one Semaphore, so a check and its start are one move.
// Answers by (caller name or "app", id): the first answer of each id, so a repeat starts nothing.

// internal/calls.ts (sketch): the in-step forms, on 2133's `use(declared, params)`.
// One declaration per call: name `program.startChild`, parameters { name: Name, program: String },
// success StartAnswer, error Never. The use's key is the plain service's id; Self is the caller.
// `execute` closes over the spec, so the program value is not saved; its name is, for whoever reads the journal.
```

- **Args are not saved with the call (80%).** The tool's saved parameters are `{ name, program }`; a program's args
  have no schema in `Parts` today, and 2144 rules that "args stay in the journal". A use's saved parameters are only
  ever written, never read back, so nothing needs them.
- **A child's run is its own trace, linked to the call (70%).** The child is forked with the caller's services but
  outside the caller's span: its `program.run` span is a root with a link to the `program.startChild` span, as
  2135's `program.restart` links to the life before. The step-only keys (the buffer, `Program.Step`, the tool uses,
  `Self`) are dropped from what the child inherits; its own run provides its own.
- **One span per call (85%).** The in-step tool's span is the call's span; the service, reached from the tool, adds
  none, so each call makes exactly one `program.<call>` span either way. Attributes: `kalfa.program.process` (the
  target name), `kalfa.program.caller` (when a process called), `kalfa.program.pid` (the answer's pid, when there is
  one).
- **`terminateChild` (75%).** Not the caller's child (no entry, or another parent's name): `NotChild`. The caller's
  child already `ended`: succeeds, nothing to do. Otherwise it ends the mailbox, the gentle stop of 2128 ("ending the
  input stream"), so the step in flight finishes; if the child has not ended within its `shutdown`, it interrupts the
  fiber. It answers once the child has ended, and the name is `ended`.
- **`already_present` (75%).** The name is held but has no live pid: a start still waiting for its child to be ready,
  or a supervised child between lives. It is the same in both, since in both nothing can be sent a message yet.
- **Process calls run in a step only, as tools do (80%).** 2133 made a tool in an init die (`tool <name> was used
  outside a step`), and this follows it. 2137's spec has a send in `init`; that is a hand-off below.
- **Supervisor records (85%).** `Restart` and `Stop` gain `process` (the process name, or the program name for a raw
  run) and `pid` (the life that died), as 2135's plan promised.

## One value traced

1. The app runs `process.startChild({ name: "boss", program: boss }, { id: "start-boss" })` on
   `Process.layerMemory({ place: "tab-1" })`. No answer under `("app", "start-boss")`; the name is free. The registry
   writes `boss` as `starting` with no parent and forks `boss`'s run in the layer's scope, with the app's services.
2. `boss`'s life mints pid `B1`, opens the journal under `boss`, boots, and calls `ready`: `boss` is `live B1`. The
   start answers `started { pid: B1 }`, kept under `("app", "start-boss")`.
3. A message `spawn { n: 1 }` reaches `boss` (in a test, through the internal mailbox). Its step calls
   `Process.startChild({ name: "tracker:1", program: tracker })`. Use 1, key `tool-1:<delivery>`. No saved answer.
   `execute` calls the service with `id: key`, `caller: { name: "boss", pid: B1 }`.
4. The registry writes `tracker:1` as `starting`, parent `boss` at `B1`, program `tracker`, and forks it. Its life
   mints `T1`, opens the journal under `tracker:1`, runs its init, and is ready: `live T1`. The service answers
   `started { pid: T1 }`, kept under `("boss", key)`; the tool keeps the same answer on `boss`'s journal. One
   `program.startChild` span.
5. The step then dies. `boss` is supervised: its name goes to `restarting B1`; a `whereis("boss")` now is none, and a
   start of `boss` answers `already_present`. After the wait, life 2 mints `B2`, runs the step again: use 1 finds its
   saved answer, `started { pid: T1 }`, and `execute` does not run. `tracker:1` is still `live T1`; nothing new started.
6. A later step of `boss` (pid `B2`) calls `Process.terminateChild("tracker:1")`. Its parent's name is `boss`, the
   caller's name: allowed. The mailbox ends, `tracker:1` finishes and ends, and the name is `ended`.
   `whereis("tracker:1")` is none.

## Generators

- **(a) good names:** 1 to 4 parts, each drawn from today's part pattern (a first letter or digit, then up to 12 of
  `a-z0-9._:-`), joined by `/`; always with `tracker:1`, `ada/scout` and `ada/scout/helper`.
- **(b) bad names:** each a string, so it passes the type check and reaches the pattern: the empty string; an empty
  part (`a//b`); a leading or a trailing `/`; a part that starts with `.`, `-`, `:` or `_`; a capital letter; a space;
  a non-ASCII letter; a `/` alone.
- **(c) call runs:** 1 to 30 calls drawn over a pool of 3 names and 3 callers (the app and two parent processes
  `p:1`, `p:2`), each a `startChild`, a `terminateChild` or a `whereis`, each with an id drawn from a pool of 4 so
  repeats happen, run in order against a plain model of the table (`Life` and parent per name, answer per caller and
  id). Includes a start of a name another caller holds, a terminate by a caller that is not the parent, and a start of
  an ended name.
- **(d) cut points:** where a parent's step dies around its `startChild`: before the use, after `execute` answered
  but before the tool kept the answer, after it was kept.
- **(e) child kinds:** a plain program; a supervised one whose init dies `k` times (0 to 2) before it works; one whose
  step dies on its `j`th message under a policy of `r` restarts (the policy runs out when `j` deaths exceed `r`); an
  init that fails typed; an init that dies with no policy; a step that blocks past the shutdown time.
- **(f) places:** two drawn `Place` values, for two layers in one test.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                 | Kind           | Inputs                        | Plant (product code made wrong, and what turns red)                                                                                                                       | File                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| N1, the process name schema takes every (a) name and the three ticket names, and refuses every (b) name                                                                                                                                                                                                                                                                                             | test           | (a), (b)                      | allow an empty part (`*` for the first character): (b) `a//b` red; drop the `^` or `$`: (b) leading or trailing `/` red                                                   | kalfa/program/src/Process.test.ts                                          |
| R1, the table follows the model: for every (c) run, each answer, `started`, `already_started`, `already_present`, `NotChild` or `whereis`'s answer, equals the model's, and the program name beside each live name is the one it was started with                                                                                                                                                   | test, 100 runs | (c)                           | answer `started` without looking for a live name: red; key the table by program name: red; a terminated name stays held, so its next start answers `already_present`: red | kalfa/program/src/Process.test.ts                                          |
| R2, `terminateChild` on a name the caller did not start fails `NotChild` and leaves the child as it was; by its parent it succeeds                                                                                                                                                                                                                                                                  | test           | (c)                           | skip the parent check: red; check the parent by pid: red on R6                                                                                                            | kalfa/program/src/Process.test.ts                                          |
| R3, a repeat id is the first answer: with the plain service, a second call with the same caller and id answers the first answer and starts nothing (the started count stays); a new id gets `already_started`                                                                                                                                                                                       | test           | (c)                           | ignore the id: red; key answers by id alone, so two callers' equal ids meet: red                                                                                          | kalfa/program/src/Process.test.ts                                          |
| R4, a restart is a new pid under the same name: for every (e) supervised child whose step dies, each ready life's pid differs from every earlier one, the name never changes, `whereis` is none and a start is `already_present` while a restart is owed                                                                                                                                            | test, 50 runs  | (e)                           | reuse the first pid for every life: red; leave the name `live` during the wait: red                                                                                       | kalfa/program/src/Process.test.ts                                          |
| R5, a step run again after a stop gets the same answer and starts nothing new: for every (d) cut, the parent's rerun step reads `started { pid }` equal to the first, and the child has started once                                                                                                                                                                                                | test, 50 runs  | (d)                           | the tool takes a fresh id each run: red at "after `execute`"; drop the service's answers by id: red at the same cut; never keep the tool's answer: red at "after kept"    | kalfa/program/src/Process.test.ts                                          |
| R6, a child outlives its parent's restart, and the parent's new pid may end it                                                                                                                                                                                                                                                                                                                      | test           | (d)                           | end a parent's children when its life dies: red; check `NotChild` against the pid: red                                                                                    | kalfa/program/src/Process.test.ts                                          |
| R7, a start answers once the child is ready: for every (e) kind, a plain or eventually healthy child answers `started` with the pid of the first ready life; a typed init failure answers `not_started { error { class } }`; an init that dies with no policy, or past its policy, answers `not_started { defect { class } }`; no message text in either; after `not_started` the name starts again | test, 50 runs  | (e)                           | answer `started` at the fork: red; put the error's message in `class`: red; leave the name held after `not_started`: red                                                  | kalfa/program/src/Process.test.ts                                          |
| R8, `terminateChild` stops gently, then hard: a child mid-step finishes the step (its write is kept) and ends; one whose step blocks is interrupted once its shutdown time passes on the `TestClock`, and not before; the call answers only after the child ended                                                                                                                                   | test           | (e)                           | interrupt at once: red, the write is lost; never interrupt: red, the call never answers within the test's clock; answer before the end: red                               | kalfa/program/src/Process.test.ts                                          |
| R9, a kill during a restart wait ends the name: the start's fiber, interrupted while the policy waits, leaves the name `ended`, no new pid, no `restart` record                                                                                                                                                                                                                                     | test           | (e)                           | write the `restart` record before the wait: red; leave the name `restarting`: red                                                                                         | kalfa/program/src/Process.test.ts                                          |
| R10, two processes of one program side by side: `tracker:1` and `tracker:2` each keep their own states, and `whereis` gives each its own pid with the program name `tracker`                                                                                                                                                                                                                        | test           | (a)                           | open the journal under the program name for a child: red, the states mix                                                                                                  | kalfa/program/src/Process.test.ts                                          |
| R11, the place comes from the layer: for two (f) places, `whereis` answers each layer's own place; no export lets a step read its own place                                                                                                                                                                                                                                                         | test and type  | (f)                           | write `memory` in place of the option: red                                                                                                                                | kalfa/program/src/Process.test.ts, kalfa/program/src/Process.types.test.ts |
| R12, a guard pipes on: a stand-in guard on `Process.startChild` and on the plain `startChild` refuses with its own error, nothing starts, and `whereis` is none; its error type shows on the call                                                                                                                                                                                                   | test and type  | none, one guard               | start the child when the call is built rather than run: red                                                                                                               | kalfa/program/src/Process.test.ts, kalfa/program/src/Process.types.test.ts |
| R13, the journal is opened under the process name: a recording journal sees `open("tracker:1")` for a child, `open("<program>")` for a raw run, and one open across a supervised child's restarts                                                                                                                                                                                                   | test           | (a)                           | pass `parts.name` for a child: red; open again on each restart: red                                                                                                       | kalfa/program/src/Process.test.ts                                          |
| R14, types: `startChild` takes `args` only and exactly when the program declares them, typed by them; a `Supervised` program fits; the call needs `Process`, `Journal` and the child's needs; `terminateChild` fails only `NotChild`; outside a step the plain service needs an `id`                                                                                                                | type           | none: types                   | widen `args` to `unknown`: red; drop `Journal` from the requirements: red                                                                                                 | kalfa/program/src/Process.types.test.ts                                    |
| S3, spans: each call, in a step or not, makes exactly one span named `program.startChild`, `program.terminateChild` or `program.whereis`, with the target name; a child's `program.run` span is a root linked to its `program.startChild` span                                                                                                                                                      | test           | (c)                           | span in both the tool and the service: red, two spans; run the child under the caller's span: red                                                                         | kalfa/program/src/Spans.test.ts                                            |
| V1, the Supervisor's records carry the process name and the pid of the life that died                                                                                                                                                                                                                                                                                                               | test           | (e)                           | leave `pid` out: red                                                                                                                                                      | kalfa/program/src/Supervise.test.ts                                        |
| P4, the root entry exports `Process` with `layerMemory`, and a program that starts a child needs only `@kalfa/program` with `Journal.layerMemory` and `Process.layerMemory`                                                                                                                                                                                                                         | test           | none: the package's own files | move `layerMemory` to `./memory`: red                                                                                                                                     | kalfa/program/src/Package.test.ts                                          |
| Every law of 2126 to 2135 and 2133, unchanged in meaning: `open` now takes a name, and the suite's `places` opens under names of its own                                                                                                                                                                                                                                                            | test           | as before                     | as before                                                                                                                                                                 | kalfa/program/src/*.test.ts                                                |

R1's model is the plain `Map<Name, Entry>` the shape shows, written again in the test support, with no Effect in it.

No host-only law: everything runs on the memory journal and Effect's `TestClock`. The core imports no other package of
this repository, which P2 in `Package.test.ts` already holds, so "nothing in the core checks who may start" needs no new
lint rule.

## Acceptance criteria and their laws

| Criterion                                                                                                                                       | Laws                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `startChild` answers `started`, `already_started` or `already_present`; `terminateChild` on a process the caller did not start fails `NotChild` | R1, R2                                                                    |
| A restart under the same process name is a new pid; the process name stays                                                                      | R4                                                                        |
| `whereis` answers the live pid and place for a process name, or none                                                                            | R1, R4, R11                                                               |
| `Process.layerMemory` is exported from the core, and a program that starts a child in one place needs no other entry point                      | P4                                                                        |
| The process name schema takes `tracker:1`, `ada/scout` and `ada/scout/helper`, and refuses an empty part and a leading or trailing `/`          | N1                                                                        |
| Two processes of one program run side by side as `tracker:1` and `tracker:2`; the registry keeps the program name beside each                   | R10, R1                                                                   |
| A process ends with an exit reason (`normal`, `shutdown`, `killed`, `defect`, `taken_over`); a defect's reason names the class                  | moved to 2138 (doubt 1); the class rule holds for `not_started` here (R7) |
| Inside a step, a call that runs again after a stop gets the same answer and starts nothing new                                                  | R5, R6                                                                    |
| Outside a program, the plain service takes an id from the caller                                                                                | R3, R14                                                                   |
| The place is a value the app's Layer supplies; no program reads it                                                                              | R11                                                                       |
| Nothing in the core checks who may start: a stand-in guard on `startChild` refuses                                                              | R12                                                                       |
| Each call makes a span named `program.<call>`                                                                                                   | S3                                                                        |
| Comment: a typed init failure                                                                                                                   | R7                                                                        |
| Comment: a kill during the restart wait                                                                                                         | R9                                                                        |
| Comment: the process name reaches `Journal.open`                                                                                                | R13                                                                       |

## What later tickets need from this

- **2138 (monitors), if the lead takes doubt 1:** the `ExitReason` schema of the glossary (`normal`, `shutdown`,
  `killed`, `defect { class }`, `taken_over`), and the mapping 2128's plan leaned: the mailbox ended by nobody is
  `normal`; ended by `terminateChild` (or 2139's `exit(pid, shutdown)`) is `shutdown`; any other interrupt, or the
  shutdown time running out, is `killed`; a defect is `defect` with the class, written when the pid dies, before any
  restart wait. The registry's `Life` changes already happen at each of those points, so the reason is a field on the
  `restarting` and `ended` cases. A typed init failure needs none (finding 1).
- **2137 (send):** the mailbox is in each `Entry`; "restart owed" is `Life` = `restarting`, and "ended on purpose or
  ran out" is `ended`. Tool keys are unique per process only (2133's doubt 2); a send whose key becomes an inbox entry
  id must put the process name in, and 2137 is the first call that needs it, so it is left there (75%). 2137's spec has
  a send in `init`; tools die in an init today, so 2137 either gives init a key (its run is once per process, so a
  fixed `init` key works) or drops that line.
- **2139 (links):** a child is not ended with its parent (doubt 3); ending together is a link.
- **2140 (the journal on the ledger):** `open` takes the name already; both call sites pass the process name.
- **2142 (takeover):** keeps the pid; the registry's `live` pid is the one to keep.
- **2144 (facts on the ledger):** each `Entry` holds what `started` needs (pid, name, program, parent pid, place).
  Pids and places have the Ledger entry id's shape, so `child("started", pid)` is a valid id.

## Files

| File                                                                                        | Change     | Product lines expected | What                                                                                                                               |
| ------------------------------------------------------------------------------------------- | ---------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/program/src/Process.ts                                                                | build, new | 170                    | the schemas, `NotChild`, `ChildSpec`, the service, the in-step forms, `layerMemory`                                                |
| kalfa/program/src/internal/registry.ts                                                      | build, new | 210                    | the memory place: the table, answers by id, the fork, the mailbox, the start's wait, terminate                                     |
| kalfa/program/src/internal/calls.ts                                                         | build, new | 60                     | the three tool declarations on 2133's `use`                                                                                        |
| kalfa/program/src/internal/self.ts                                                          | build, new | 20                     | `Self` in a step's context                                                                                                         |
| kalfa/program/src/internal/process.ts                                                       | build      | 45                     | `LifeHooks`, a pid per life, `ready`, `open(name)`, `Self` in the step's context, span attributes                                  |
| kalfa/program/src/internal/supervise.ts                                                     | build      | 45                     | hooks per life, `restarting` before the wait, `open(name)`, `process` and `pid` on records, `classOf` becomes a shared `nameClass` |
| kalfa/program/src/internal/step.ts                                                          | build      | 10                     | `Self` in `stepContext`                                                                                                            |
| kalfa/program/src/Program.ts                                                                | build      | 15                     | a supervised program's parts and policy are kept, so a start can run it                                                            |
| kalfa/program/src/Journal.ts                                                                | build      | 8                      | `open(name)`, docs                                                                                                                 |
| kalfa/program/src/Supervisor.ts                                                             | build      | 10                     | `process` and `pid` on `Restart` and `Stop`                                                                                        |
| kalfa/program/src/index.ts                                                                  | build      | 8                      | export `Process`                                                                                                                   |
| kalfa/program/src/laws/journal.ts, laws/support.ts, Recording.test-support.ts, Tool.test.ts | laws       | 15                     | `open` takes a name                                                                                                                |
| kalfa/program/src/Process.test.ts, Process.test-support.ts, Process.types.test.ts           | laws, new  | none                   | N1, R1 to R14                                                                                                                      |
| kalfa/program/src/Spans.test.ts, Supervise.test.ts, Package.test.ts                         | laws       | none                   | S3, V1, P4                                                                                                                         |
| kalfa/program/README.md                                                                     | docs       | none                   | a "Processes" section: names, pids, start, terminate, whereis, the guard                                                           |
| kalfa/program/GLOSSARY.md                                                                   | docs       | none                   | the words below                                                                                                                    |
| .changeset/kalfa-program-processes.md                                                       | docs       | none                   | one line                                                                                                                           |

About 615 product lines.

## Existing tools

`FiberMap` from Effect for the children's fibers in the layer's scope; `Queue` for each mailbox; `Semaphore` for the
table; `Deferred` for the start's wait; 2133's `use` for the in-step forms; `mint`'s random UUID for pids; Effect's
`TestClock` for the shutdown time. Nothing new from npm.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Child spec**: What a start takes: the process name, the program, its args when it has them, and its shutdown time.
  _Avoid_: Options, config, start params.
- **Shutdown time**: How long ending a child waits for it to finish before it is killed. Five seconds unless its child
  spec says. _Avoid_: Grace period, timeout, deadline.
- **Restart owed**: A supervised process between lives: its last life ended on a defect and its restart policy has
  not run out. Its name has no live pid. _Avoid_: Pending restart, backoff.
- **Child**, amended: "A process another process started, or the app. Its parent is known by process name, so a
  parent that restarts still owns it." _Avoid_ unchanged.

## Settings

The shutdown time: per child spec, 5 seconds when left out (OTP's worker default). The place: per layer, `memory` when
left out. No other number is fixed here.

## What fact is lost if not recorded now

Nothing in memory outlives the app, so no fact is lost by waiting. The data shape is still set now: each `Entry` holds
the parent's pid at the start, which no later read can rebuild once the parent restarts, so 2144 can write it.

## Size

About 615 product lines; 2135's pull request was about 320. With exit reasons it would be about 735; doubt 1 moves
them out. The slices, each landing whole on the branch as one commit:

1. Names and pids: `Name`, `Pid`, `Place`; `Journal.open(name)` at both call sites; `Self` and a pid per life;
   `process` and `pid` on the Supervisor's records (N1, R13, V1, and every older law green).
2. The registry and the plain service: `layerMemory`, the table, answers by id, the fork, the start's wait,
   `already_present`, `whereis`, `terminateChild` with the shutdown time (R1 to R4, R7 to R12, P4).
3. The in-step forms and spans: the three tools, one span per call, the child's root span (R5, R6, R14, S3).

## What this cannot tell us

- Nothing was run or type-checked. `Schema.Option`'s JSON form was probed (`{"_tag":"Some","value":...}` and
  `{"_tag":"None"}`); the rest is read from the installed Effect 4.1.3 and the branch's code.
- OTP's answers are from memory of its docs, not re-read for this plan.
- Whether forking a child with the caller's services, minus the step-only keys, types cleanly in Effect 4's
  `Context`. If not, the start captures the services it needs by type, which the public type already names.
- How a child's outputs are read. A child's stream is drained in this pull request; no ticket asks to show them yet.
- Two places. Everything here is one place; `whereis` across places is 2144.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. The six doubts at the
top are lane calls for the lead's build brief.

1. Exit reasons to 2138? Lean yes, 65%.
2. `layerMemory` a function with place option? Lean yes, 60%.
3. Parent known by name, children outlive parent? Lean yes, 70%.
4. Typed init failure = `not_started`, no exit reason? Lean yes, 75%.
5. Kill in restart wait: name ends, no restart record? Lean yes, 70%.
6. Plain service takes `{ id, caller? }`? Lean yes, 65%.

## Findings

1. **2140's plan names one `open` call site; there are two.** `internal/process.ts` line 124 (`runProcess`) and
   `internal/supervise.ts` line 93 (`runSupervised`) each call `journal.open`. The plan on `umut/t2140-journal-ledger`
   ("What later tickets need from this", 2136) names only `runProcess`. This pull request changes both.
2. **"Place" means two things in this package.** The glossary's **Place** is where a process runs, such as a browser
   tab. But `Journal.ts` calls an opened log "One process's place in a journal" (the `Opened` doc), and the glossary's
   **Restart** says a process starts again "on its own place", meaning that log. Now that `Place` is a value in code,
   the journal's sense needs its own word. Proof: `kalfa/program/GLOSSARY.md` (**Place**, **Restart**),
   `kalfa/program/src/Journal.ts` (`Opened`), `kalfa/program/README.md` ("Recovery").
3. **On a ledger journal, a new process under an ended process's name would get the old states back.** 1900 rules that
   "a new process started under a name an ended process held reads none of the old one's messages", but
   `journal/<process name>` (2140, decision 0009) keeps the states of every life under that name, and 2140's plan,
   step 8 of its trace, recovers them on the next open. The two rules meet when a name is reused after a deliberate
   end. Proof: https://github.com/kamp-us/tea-fabrika/issues/1900 (last comment), 2140's plan on its branch, and
   `Journal.layerMemory`, which hides it by giving every open a fresh place.
4. **The send-in-init line of 2137 meets 2133's rule.** 2137's spec has "a send made in `init` ... fails `NoProcess`",
   but 2133 made every tool die in an init, and `Process.send` is ruled a tool. Proof:
   https://github.com/kamp-us/tea-fabrika/issues/2137 and `kalfa/program/src/internal/tool.ts` (`use`).
