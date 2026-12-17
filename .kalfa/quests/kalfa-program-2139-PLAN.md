Plancheck-Version: 3

# Plan: @kalfa/program, links and exit signals (ticket 2139)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2139. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 1811 (processes follow OTP). The branch
`umut/t2139-links` stacks on 2136's `umut/t2136-process-registry` (https://github.com/kamp-us/tea-fabrika/pull/3274,
in the merge queue). Lanes 2137 (send), 2138 (monitors), 2141 (timers) and 2144 (facts) touch the same package.

```ts
import { Process, Program } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 as installed and the branch's code; nothing was run.
import { Effect, Schema } from "effect";

const Watch = Schema.TaggedStruct("watch", { name: Process.Name });

// Listing Process.Exit among the inputs is the trap. There is no trap flag.
const boss = Program.make("boss").pipe(
  Program.inputs(Schema.Union([Watch, Process.Exit]), function* (message) {
    if (message._tag === "watch") {
      const answer = yield* Process.link(message.name);
      //    ^? Process.LinkAnswer: linked { pid } | noproc
      return;
    }
    // message: { _tag: "exit", pid?: Pid, reason: ExitReason }: a linked pid ended, and boss lives on.
  }),
);

// Anyone, inside a step or from the app, can send an exit signal to a pid.
//   yield* Process.exit(pid, "shutdown")  // asks: a trapping target reads an Exit, any other ends with `shutdown`
//   yield* Process.exit(pid, "kill")      // stops at once, cannot be trapped, ends with `killed`
```

## Doubts, at the top

The owner is away. Each is a lane call the lead can take or flip in the build brief.

1. **`Process.Exit.pid` is optional: absent when the app sent the signal (60%).** Erlang's trapped message is
   `{'EXIT', From, Reason}`, and every sender there is a process. Here the app sends signals too (decision 1811: "a
   program in another place is stopped with an exit signal"), and the app has no pid. The other ways: the plain
   `exit` needs a caller (the app could no longer stop anything), or a `from` union of `pid | app` (one more tag in
   every trapping step).
2. **`link` and `unlink` are plain calls, not saved tools; `exit` is a saved tool (70%).** A link belongs to a pid,
   and a step only runs again on a new pid (a restart, or a later app). A saved `linked { pid }` would then always be
   a lie: the new pid has no link. Linking is idempotent (Erlang: "Repeated calls to link() have no effect"), so
   running it again on the new pid makes the true link and gives a true answer. `exit` is outside work on another
   process, so it is saved, as 2136's calls and 2137's send are: a step run again sends nothing twice. The other way
   is to make all three tools, as 2136 did; then a link made in a step that died is silently gone after the restart.
3. **An untrapped signal ends the target at once, as a stop from outside, so a supervised target is not restarted
   (75%).** Erlang ends a non-trapping receiver at once with the signal's reason. The settled supervise rule says "a
   stop from outside never restarts anything" (`Program.supervise`'s doc, 2135), and 2136's "a kill during a restart
   wait ends the name" follows it. So a linked partner of a crashed process ends with `defect { class }` and its
   name ends; OTP would have its supervisor restart it. A program that wants to survive traps.
4. **`startChild` does not link the child to its parent (70%).** See "The reused name" below. This is the brief's
   question.
5. **The trap is decided by listing, checked on the schema's AST, never by "does the value fit" (75%).** The glossary
   says "a program traps exits by listing the exit message among its inputs". A check by `Schema.is` would let a
   program that has its own `exit`-tagged message trap by accident.

## The reused name (2136's call)

2136's call (https://github.com/kamp-us/tea-fabrika/issues/2136, last comment, 65%): a new parent under a reused name
still owns the old parent's children, "until links, 2139, exist".

**Call, 70%: links change it only for linked children, and `startChild` does not link by itself.**

- A link ties two pids, as in Erlang. When the old parent's last pid ends for any reason but `normal`, each linked
  child that does not trap ends too. Its name is then `ended`, so a new parent under the reused name finds nothing
  live there: `whereis` is none and its `startChild` under the child's name answers `started` with a new pid.
- In the registry today no process ends `normal` (Finding 1), so a linked child always ends with its parent's name.
- An unlinked child keeps 2136's rule: it outlives its parent, and a new parent under the name owns it.
- Why not link every child at start, as OTP's supervisor does (its children are started with `start_link`)? A link
  fires at each pid's death, a restart included. In OTP that is fine because a restarted parent runs `init` again and
  starts its children again. Here a restart is a continuation: only the step that died runs again, and 2136's law R6
  says that step "finds the same child". Auto-links would kill the child at every parent crash, and R6 would break.
  That is the written reason to differ from OTP. A parent that wants its children to end with it links each one,
  right after `startChild`, in the same step.
- The other way: when a parent's name ends for good (not a restart), end its children, as an OTP supervisor ends its
  children when it stops. It would close the reused-name case for unlinked children too, but it walks back 2136's
  "a child is not ended when its parent ends", and it is not this ticket. Left as a lead call (open question 4).

## How others do it

- **Erlang/OTP** (https://www.erlang.org/doc/system/ref_man_processes.html, read for this plan): "Links are
  bidirectional and there can only be one link between two processes." "If one of the participants of a link
  terminates, it will send an exit signal to the other participant." A signal with reason `normal` is dropped when
  the receiver does not trap. A non-trapping receiver "terminates" on any other reason, with that reason. A trapping
  receiver gets the message `{'EXIT', SenderID, Reason}`, "added to the end of the message queue". `exit(Pid, kill)`
  is not trappable, and the receiver ends `killed`; partners then see `killed`, which they can trap. A link to a
  missing process gives `noproc`. Signals from one sender to one receiver keep their order. A link belongs to a pid
  and is gone when the pid ends.
- **OTP supervisor** (https://www.erlang.org/doc/apps/stdlib/supervisor.html): its children are linked to it, and it
  traps exits. `terminate_child` is `exit(Child, shutdown)`, then `kill` after the shutdown time; the child ends
  `shutdown` or `killed`.
- **Effect**: a fiber forked with `Effect.forkChild` is interrupted when its parent ends, its structured end-together.
  That is a scope, not a link: it has no trap and no reason. This package keeps OTP's words (decision 1811).
- **Elm** has no processes; the Elm answer does not reach here.
- **Decision 1811**, the differences from OTP that bind this plan: no `trap_exit` flag, a trap is listing the exit
  message among the inputs; a takeover keeps the pid, so no link sees it; nothing in the core checks who may link or
  signal.

## Searched first

`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for `trap.?exit`, `exit
signal`, `exit reason`, `process.exit`, `link`, `monitor`, `noproc`, `taken_over`: hits in decision 1811 (read
whole), 0066 (agents; no rule on links), `GLOSSARY-MAP.md`, and `durable-objects-sleep.md` (unrelated). Also read:
decision 0007, `kalfa/program/GLOSSARY.md` (Exit reason, Exit signal, Link, Monitor, Child), the README's
"Processes", 2136's plan and PR body, 2136/2137/2138's issues and comments, and the exit reason shape agreed at
https://github.com/kamp-us/tea-fabrika/issues/2138#issuecomment-7421570022. 2137, 2138, 2141 and 2144 have no plan or
code pushed yet; nothing was copied from 2138's branch.

## The shape

### Schemas: `kalfa/program/src/internal/schemas.ts`, exposed on `Process`

`ExitReason` is the shape agreed with 2138, exactly. Whoever merges first adds it; the other merges main and uses it.

```ts
/** `noproc`: the answer for a name with no live process. One struct, so `link` and `monitor` answer the same tag. */
export const NoProc = Schema.TaggedStruct("noproc", {});

export const ExitReason = Schema.Union([
  Schema.TaggedStruct("normal", {}),
  Schema.TaggedStruct("shutdown", {}),
  Schema.TaggedStruct("killed", {}),
  Schema.TaggedStruct("defect", { class: Schema.String }),
  Schema.TaggedStruct("taken_over", {}),
  NoProc,
]);
export type ExitReason = typeof ExitReason.Type;

/** What `exit` sends: `shutdown` asks, `kill` stops at once. */
export const ExitSignal = Schema.Literals(["shutdown", "kill"]);
export type ExitSignal = typeof ExitSignal.Type;

/**
 * The exit message: what a trapping process reads. `pid` is the linked pid that ended, or the process that sent
 * `exit`; absent when the app sent it (doubt 1).
 */
export const Exit = Schema.TaggedStruct("exit", {
  pid: Schema.optionalKey(Pid),
  reason: ExitReason,
});
export type Exit = typeof Exit.Type;

export const LinkAnswer = Schema.Union([Schema.TaggedStruct("linked", { pid: Pid }), NoProc]);
export type LinkAnswer = typeof LinkAnswer.Type;
```

The tag is `exit`, lower case, as the package's `started`, `restart` and `stop` are. Tell 2138 to use `down` for
`Process.Down` the same way (for the lead to post).

### Public: `kalfa/program/src/Process.ts`

```ts
// added to the Process service (sketch)
/** Ties the caller's pid to the live pid of `name`, both ways. Answers `noproc` at once for a name with no live process. */
readonly link: (name: Name, caller: Caller) => Effect.Effect<LinkAnswer>;
/** Removes the tie between the caller's pid and `pid`, both ways. A tie that is not there is nothing. */
readonly unlink: (pid: Pid, caller: Caller) => Effect.Effect<void>;
/** Sends an exit signal to `pid`. Answers once it is sent, not once the target ended. A dead pid: nothing. */
readonly exit: (pid: Pid, signal: ExitSignal, options: CallOptions) => Effect.Effect<void>;

// statics
static readonly ExitReason = schemas.ExitReason;
static readonly ExitSignal = schemas.ExitSignal;
static readonly Exit = schemas.Exit;
static readonly LinkAnswer = schemas.LinkAnswer;

/** In a step: a plain call on the step's own pid, run again on each run (doubt 2). */
static readonly link: (name: Name) => Effect.Effect<LinkAnswer, never, Process>;
static readonly unlink: (pid: Pid) => Effect.Effect<void, never, Process>;
/** In a step: a tool, so a step run again sends nothing twice. */
static readonly exit: (pid: Pid, signal: ExitSignal) => Effect.Effect<void, never, Process>;
```

- `link` and `unlink` take a `Caller` and no id: nothing is kept, so there is no repeat to answer. The caller must
  be a process this layer runs; a caller it does not know (a raw run call) is a defect:
  `program.link: <name> is not a process this place runs`.
- In a step, `Process.link` reads the caller from the step's `Self`, as 2136's `callerOf` does. In an init it is a
  defect, as every process call is: an init runs once per log, so a link made there would be lost at the first
  restart anyway.
- `exit` takes `{ id, caller? }`, as `startChild` does, and keeps its first answer per caller and id (2136's
  `Answers`).
- Spans: `program.link`, `program.unlink`, `program.exit`, one per call, with `kalfa.program.process` (the target
  name, for `link`) or `kalfa.program.pid` (the target pid), and `kalfa.program.caller`. `exit` adds
  `kalfa.program.signal`.

### The rule: `kalfa/program/src/internal/signal.ts`, new, a domain function with no Effect in it

```ts
/** How one signal lands on a receiver: from a link (its partner ended) or from `exit`. */
type Arrival =
  | { readonly _tag: "link"; readonly reason: ExitReason }
  | { readonly _tag: "exit"; readonly signal: ExitSignal };

/** What the receiver does: nothing, read an Exit message, or end now with a reason. */
type Landing =
  | { readonly _tag: "ignore" }
  | { readonly _tag: "trap"; readonly reason: ExitReason }
  | { readonly _tag: "end"; readonly reason: ExitReason };

export const land = (arrival: Arrival, traps: boolean): Landing;
// exit kill            → end killed          (never trapped)
// exit shutdown        → traps ? trap shutdown : end shutdown
// link normal          → traps ? trap normal  : ignore
// link <other reason>  → traps ? trap reason  : end reason   (a partner's `killed` is trappable, as Erlang)

/** True when the input schema lists `Exit`: it is `Exit`, or a union with `Exit` among its members, at any depth. */
export const traps = (input: Schema.Top | undefined): boolean;
// By AST identity: Schema.Union keeps each member's `ast` by reference (SchemaAST.union, `members.map(getAST)`).
```

### Inside the registry: `kalfa/program/src/internal/registry.ts`

- **A pid table beside the name table.** `pids: Map<Pid, { entry: Entry; links: Set<Pid> }>`. A pid is in it from
  the moment its life begins (a new hook, `begin(pid)`, right after `mintPid`) until it ends. Not from `ready`: a
  restarted life runs its dead step again during boot, before `ready`, and that step may call `link`.
- **`entry.traps`**, set once at launch from `traps(parts.input)`.
- **`entry.stopping: ExitReason | undefined`**: why someone outside ended it. `terminateChild` sets `shutdown`, and
  `killed` when its shutdown time runs out; an `end` landing sets its reason (first one wins).
- **`exited(pid, reason)`**, one function under the lock, the only place a pid's end is told: drop the pid from
  `pids`, take its links, remove each back link, and for each partner still in `pids`, `land` the signal. It runs at
  two points: the `restarting` hook (a supervised life died on a defect, before the restart wait), and `settle` (the
  run ended) for the life's pid if it has not exited yet.
- **The end's reason at `settle`**: `stopping` if set; else a defect in the exit is `defect { class }` (`classOf`);
  else success is `normal`; else (an interrupt, such as the layer's scope closing) `killed`. This is the mapping
  2136's plan handed 2138 ("What later tickets need from this"). If 2138 merges first, take its function and drop
  this one.
- **Hooks change** (`internal/self.ts`): `begin: (pid) => Effect<void>` is new; `restarting` becomes
  `(pid, reason: ExitReason) => Effect<void>`, the reason `supervise.ts` already builds in `restartAfter`, moved up.
  2138 needs both; tell 2138 the shape (for the lead to post).
- **A landing**:
  - `trap`: `Queue.offer(entry.mailbox, { _tag: "exit", pid, reason })`. That queue is the child's only input, which
    2136 made "only this package writes to". The Exit is a plain value, so the run gives it a new delivery id,
    saves it in the journal at arrival, checks it against the input schema, and hands it to a step, as any message.
    A step that dies on it runs it again. Since every writer (2137's send, 2138's Down, this) offers to one FIFO
    queue, an Exit lands after every message offered before it. No new way into a process is added.
  - `end`: set `stopping`, then fork `Fiber.interrupt(entry.fiber)` in the layer's scope. Never await a target's end
    under the lock: `settle` takes the lock.
  - `ignore`: nothing.
- **`link(name, caller)`** under the lock: the caller's pid must be in `pids` (else the defect above). The target's
  `Life` must be `live` (as `whereis`), else answer `noproc`. Linking to oneself is nothing and answers `linked` with
  the own pid. Else add the pid to both sets (a set, so a second link is nothing).
- **`unlink(pid, caller)`**: remove both ways. An Exit already in the mailbox stays, as in Erlang.
- **`exit(pid, signal, options)`**: first answer by caller and id; a pid not in `pids` is nothing; else `land`.
- **A restart drops the links.** The dead pid leaves `pids` with its links at `exited`; the next life's pid starts
  with an empty set.
- `taken_over` is never made in memory; decision 1811 says no link sees a takeover.

## One value traced

`boss` traps and links `land`; `land` is supervised and not trapping; `tracker` is linked to `land` and does not trap.

1. `boss`'s step: `Process.link("land")`. The lock: `boss`'s pid `b1` is in `pids`; `land` is `live` with `l1`.
   `pids[b1].links = {l1}`, `pids[l1].links = {b1}`. Answer `linked { pid: l1 }`, span `program.link`.
2. `tracker` links `land` the same way: `pids[l1].links = {b1, t1}`.
3. `land`'s step dies with `class Boom`. `supervise.ts` builds `reason = defect { class: "Boom" }` and calls
   `restarting(l1, reason)`. The registry sets `Life` to `restarting`, then `exited(l1, reason)`: `l1` leaves
   `pids`; `b1` and `t1` lose their back link.
4. For `b1`: `land({ link, defect Boom }, traps: true)` is `trap`. Offer `{ _tag: "exit", pid: l1, reason: defect
   Boom }` to `boss`'s mailbox. `boss`'s next step reads it, saved in its journal first.
5. For `t1`: `land(..., traps: false)` is `end defect Boom`. `tracker.stopping = defect Boom`; its fiber is
   interrupted. Its `settle` runs `exited(t1, defect Boom)`; `t1` has no other links, so it stops there.
   `tracker`'s name is `ended`.
6. `land`'s policy waits, then life two begins with `l2`, an empty link set. `boss` is not linked to `l2`; if it
   wants to be, it links again when it next needs to.

## Generators

- **(g) link graphs**: 2 to 5 processes, each trapping or not, each plain or supervised; 0 to 8 link calls between
  them, made from either end, with repeats and self-links; then one first end: a step that dies, `exit(pid, kill)`,
  `exit(pid, shutdown)`, or `terminateChild` by the app. Every process is live (passes the `noproc` check), so the
  propagation rule is what decides.
- **(h) arrivals**: every `ExitReason` (the `defect` class from a small name set) as a `link` arrival, and both
  signals as an `exit` arrival, each with `traps` true and false.
- **(i) link targets**: a name never started, one `ended`, one `restarting` (a supervised child in a ten-minute
  wait), one `starting` (its init held at a gate), and one `live`. Each passes the name schema and reaches the life
  check.
- **(j) exit targets**: a pid that ended; the old pid of a name now live again under a new pid; a well-formed pid
  never minted; the live pid. The old pid passes the pid schema and names a real past life, so it reaches the check
  "is this pid in `pids`", not the name.
- **(k) callers of link**: a step of a live process; the step a restarted life runs again during boot, before
  `ready`; a step of a raw run call that no layer started.
- **(l) input schemas**: `Exit` alone; a union with `Exit`; a union of a union with `Exit`; a union with a copy of
  `Exit` built separately with the same fields; no inputs. The copy passes `Schema.is` and reaches the AST check.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                     | Kind                              | Inputs          | Plant (product code made wrong, and what turns red)                                                                                                                                                                   | File                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| K1, the landing rule: for every (h) arrival, `land` answers as the table in "The rule" says                                                                                                                                                                                                                                             | test, every case                  | (h)             | end a non-trapping receiver on `normal`: red; let `traps` catch `kill`: red; pass `kill` on as the reason (no `killed`): red; drop a trapped `normal`: red                                                            | kalfa/program/src/Links.test.ts                                            |
| K2, propagation follows the model: for every (g) graph, the names that ended, each one's reason, and the Exit messages each trapping process read (pid, reason, in order) equal a plain model's                                                                                                                                         | test, 50 runs                     | (g)             | signal only direct partners (no chain): red; end a partner with `shutdown` in place of the partner's reason: red; link one way only: red; fire links at the name's end in place of the pid's: red on supervised cases | kalfa/program/src/Links.test.ts                                            |
| K3, `noproc`: for every (i) target, `link` answers `noproc` at once for the first four and `linked { pid }` with `whereis`'s pid for the live one, and a `noproc` link ties nothing                                                                                                                                                     | test                              | (i)             | link to a `restarting` name's last pid: red; link a `starting` child: red                                                                                                                                             | kalfa/program/src/Links.test.ts                                            |
| K4, a signal to a dead pid does nothing: for every (j) target but the live one, `exit` with either signal leaves every live process as it was (same pid from `whereis`, no Exit read, no end)                                                                                                                                           | test                              | (j)             | look the target up by name: red on the old pid; act on a pid that left `pids`: red                                                                                                                                    | kalfa/program/src/Links.test.ts                                            |
| K5, `kill` ends a trapping process: a trapping target of `exit(pid, kill)` reads nothing and ends `killed`; its trapping partner reads `Exit { pid, killed }`                                                                                                                                                                           | test                              | none, one case  | land `kill` through `traps`: red                                                                                                                                                                                      | kalfa/program/src/Links.test.ts                                            |
| K6, a restart drops the links, and they fire before the wait: a trapping `boss` linked to a supervised `land` reads `Exit { l1, defect { class } }` while `land`'s ten-minute wait has not passed on the `TestClock`; after the restart, `land`'s next death sends `boss` nothing                                                       | test                              | none, one case  | fire at `settle` in place of `restarting`: red, no Exit before the wait; keep links on the entry across lives: red, a second Exit                                                                                     | kalfa/program/src/Links.test.ts                                            |
| K7, link is plain and true on a step run again: for every (k) caller, a live step and a step run again during a restart's boot both link (the partner's death reaches the new pid); a raw run's step dies with the defect message                                                                                                       | test                              | (k)             | put the pid in `pids` at `ready`: red on the boot caller; make `link` a saved tool: red, the new pid is not linked                                                                                                    | kalfa/program/src/Links.test.ts                                            |
| K8, a link is a set and `unlink` is both ways: two `link` calls give one Exit, not two; after `unlink` from either end, neither side's end reaches the other                                                                                                                                                                            | test                              | none, two cases | keep a list in place of a set: red; unlink one way: red                                                                                                                                                               | kalfa/program/src/Links.test.ts                                            |
| K9, `exit` sends nothing twice: a step that sends `exit(pid, shutdown)` to a trapping target, then dies and runs again, leaves the target with one Exit; the plain service with a repeat id sends once                                                                                                                                  | test                              | none, two cases | do not keep `exit`'s answer: red, two Exits                                                                                                                                                                           | kalfa/program/src/Links.test.ts                                            |
| K10, the trap is listing: for every (l) schema, a process traps (reads an Exit for a partner's defect and lives) exactly when `Exit` is listed; the Exit it reads was saved in its journal before its step ran                                                                                                                          | test                              | (l)             | decide by `Schema.is`: red on the copy; look only at the top-level union: red on the nested one                                                                                                                       | kalfa/program/src/Links.test.ts                                            |
| K11, the reused name: a parent that linked its child and is ended by the app takes the child with it (`shutdown`); a new parent under the reused name finds `whereis` none for the child and starts it again as `started`; an unlinked child still lives and is owned by the new parent (2136's R17 unchanged)                          | test                              | none, two cases | fire links only on a defect: red                                                                                                                                                                                      | kalfa/program/src/Links.test.ts                                            |
| K12, a guard pipes on: a stand-in guard on `link` and `exit` (plain and in a step) refuses with its own error; nothing is linked and no signal lands; its error type shows on the call                                                                                                                                                  | test and type                     | none, one guard | do the link when the call is built rather than run: red                                                                                                                                                               | kalfa/program/src/Links.test.ts, kalfa/program/src/Process.types.test.ts   |
| K13, types: `Process.link(name)` is `Effect<LinkAnswer, never, Process>`; `Process.exit` takes only `"shutdown"` or `"kill"`; a program that lists `Process.Exit` reads `Exit` typed in its step; there is no trap flag: `ChildSpec` has no `trap` key, `Program.inputs` takes two arguments, and no export of the package names `trap` | type, and a test over the exports | none: types     | add a `trap?: boolean` to `ChildSpec`: red; widen the signal to `string`: red                                                                                                                                         | kalfa/program/src/Process.types.test.ts, kalfa/program/src/Package.test.ts |
| S4, spans: each call, in a step or not, makes exactly one span `program.link`, `program.unlink` or `program.exit`, with its target and caller                                                                                                                                                                                           | test                              | (g)             | span in both the `exit` tool and the service: red, two spans                                                                                                                                                          | kalfa/program/src/Spans.test.ts                                            |
| Every law of 2126 to 2136, unchanged in meaning: the hooks gain `begin` and a reason on `restarting`                                                                                                                                                                                                                                    | test                              | as before       | as before                                                                                                                                                                                                             | kalfa/program/src/*.test.ts                                                |

No law here is host-only: everything runs in memory with no real process, signal, Electron or workerd. A "signal"
in this package is a fiber interrupt or a queue offer.

## Acceptance criteria and their laws

| Criterion                                                                                                                   | Laws                                                      |
| --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A linked process ends with its partner unless it lists `Process.Exit`, which carries the pid that ended and the exit reason | K2, K10, K6                                               |
| A `normal` exit ends no linked process                                                                                      | K1 (no registered process ends `normal` today, Finding 1) |
| `kill` ends a process even when it traps exits                                                                              | K1, K5                                                    |
| An exit signal to a dead pid does nothing; a link on a name with no live process answers at once with `noproc`              | K4, K3                                                    |
| There is no trap flag                                                                                                       | K13                                                       |
| Nothing in the core checks who may link or signal; a stand-in guard pipes on `link` and `exit`                              | K12                                                       |
| Brief: the reused name                                                                                                      | K11                                                       |

## What the other lanes need from this

- **2138 (monitors):** the `ExitReason` shape above; `exited(pid, reason)` as the one point a pid's end is told,
  where monitors fire too; the hooks `begin(pid)` and `restarting(pid, reason)`; `Exit`'s path into the mailbox,
  which `Down` takes the same way. If 2138 merges first with its own names for these, this branch renames to match.
- **2137 (send):** nothing new: an Exit goes in through the same mailbox, and a send by name is unchanged. A `noproc`
  link and a `NoProcess` send are two answers on purpose: one is an answer, the other a typed error, per their tickets.
- **2144 (facts):** an `exited` fact can be written from `exited(pid, reason)`; a link is per pid and in memory, so
  2144 records none.

## Files

| File                                                                    | Change     | Product lines expected | What                                                                                                  |
| ----------------------------------------------------------------------- | ---------- | ---------------------- | ----------------------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/schemas.ts                                   | build      | 35                     | `NoProc`, `ExitReason`, `ExitSignal`, `Exit`, `LinkAnswer`                                            |
| kalfa/program/src/internal/signal.ts                                    | build, new | 45                     | `land` and `traps`                                                                                    |
| kalfa/program/src/internal/registry.ts                                  | build      | 130                    | the pid table, `traps`, `stopping`, `exited`, `link`, `unlink`, `exit`, the reason at `settle`, hooks |
| kalfa/program/src/internal/self.ts                                      | build      | 8                      | `begin`; a reason on `restarting`; `rawHooks`                                                         |
| kalfa/program/src/internal/process.ts                                   | build      | 3                      | call `begin(pid)` after `mintPid`                                                                     |
| kalfa/program/src/internal/supervise.ts                                 | build      | 6                      | call `begin(pid)`; pass the defect reason to `restarting`                                             |
| kalfa/program/src/Process.ts                                            | build      | 90                     | the service's three calls, the four schemas, the in-step forms, the `exit` tool, spans                |
| kalfa/program/src/Links.test.ts, Links.test-support.ts                  | laws, new  | none                   | K1 to K12, the (g) model                                                                              |
| kalfa/program/src/Process.types.test.ts, Package.test.ts, Spans.test.ts | laws       | none                   | K12, K13, S4                                                                                          |
| kalfa/program/README.md                                                 | docs       | none                   | "Links and exit signals" under Processes                                                              |
| kalfa/program/GLOSSARY.md                                               | docs       | none                   | the words below                                                                                       |
| .changeset/kalfa-program-links.md                                       | docs       | none                   | one line                                                                                              |

About 315 product lines.

## Existing tools

2136's `Answers`, `callerOf`, `traced` and `Tool.make`; Effect's `Queue`, `Fiber.interrupt`, `Semaphore`, `TestClock`;
`SchemaAST.Union.types` for the listing check. Nothing new from npm.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Exit message**: What a process that traps exits reads when a linked pid ends or a signal reaches it,
  `Process.Exit`, with the pid it came from and the exit reason. _Avoid_: EXIT tuple, exit event, death notice.
- **Trap exits**, a verb: list the exit message among a program's inputs, so a link's end or a `shutdown` signal is a
  message, not the process's end. `kill` is never trapped. _Avoid_: trap flag, catch, handle exits.
- **Link**, amended: add "A link ties two pids: it is gone when either ends, so a restarted process has none."
- **Exit reason**, amended only if 2138 has not: `noproc` named as an answer, never a way a process ended.

## Settings

None. No number is fixed here: a signal has no timeout, and `terminateChild`'s shutdown time stays per child spec.

## What fact is lost if not recorded now

Nothing: links and signals live in memory with their pids. The data shape still matters now: each pid's end reason
is computed at one point, `exited`, which 2144 can write as a fact without changing this code.

## Size

About 315 product lines, near 2135's 320; laws about 4 agent hours, the build about 3. The slices, each landing
whole as one commit:

1. The shapes and the rule: the schemas, `land`, `traps` (K1, K10's listing half, K13's schema half).
2. The registry: the pid table, hooks, `exited`, the reason at `settle`, `link`, `unlink`, `exit` on the plain
   service (K2 to K9, K11).
3. The in-step forms, the guard, spans and docs (K7's step half, K12, K13, S4).

## What this cannot tell us

- Nothing was run or type-checked. The AST identity of union members is read from Effect 4.1.3's
  `SchemaAST.union`; an author who wraps `Process.Exit` in a transformation does not trap, by design.
- A layer's scope closing ends every process; each end fires its links into processes also closing. The plan says
  never to await under the lock, but no law covers the whole close.
- Erlang's rules are quoted from its processes manual, read for this plan; the supervisor page is from 2136's reading.
- Whether a supervised partner ended by a link should restart (doubt 3) is a product feel no law here can tell.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. These are lane calls
for the lead.

1. `Exit.pid` optional, absent when the app sent it? Lean yes, 60%.
2. `link`/`unlink` plain calls, `exit` a saved tool? Lean yes, 70%.
3. Untrapped signal ends target at once, no restart? Lean yes, 75%.
4. No auto-link in `startChild`; end children only through links? Lean yes, 70%.
5. Trap checked by schema AST listing, not `Schema.is`? Lean yes, 75%.

## Findings

1. **No process in the registry can end `normal`.** A child's input is its mailbox, which only `terminateChild`
   ends (`internal/registry.ts`, `terminate`, `Queue.end`), and that end is `shutdown` by OTP's rule. Programs have
   no stop call (README, "How a process stops"). So "a `normal` exit ends no linked process" is shown on the rule
   alone (K1). It becomes reachable when a process can end its own input or a finite inbox lands (2143).
2. **A link has no place to be made again after a restart.** A restart runs only the dead step again, never `init`,
   and a link is per pid, so a link made in an earlier confirmed step is gone. OTP has `init` for that. A program can
   link again in any step (it is idempotent), but nothing tells it a new life began. Proof: `internal/process.ts`
   (`runLife`: init runs once per log, `life.found()`), README "Recovery".
3. **`terminateChild` does not reach a trapping child as an Exit.** It ends the input (`internal/registry.ts`,
   `terminate`), where OTP's `terminate_child` sends `shutdown`, which a trapping child reads. With the gentle stop
   the child's step in flight finishes anyway, so nothing breaks; it is one more difference from OTP the README
   should name, left out of this diff.
