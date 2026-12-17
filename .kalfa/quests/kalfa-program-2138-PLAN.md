Plancheck-Version: 3

# Plan: @kalfa/program, exit reasons, monitors and the down message (ticket 2138)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2138. Its parent is the settled protocol,
https://github.com/kamp-us/tea-fabrika/issues/1765, with the owner's answers from
https://github.com/kamp-us/tea-fabrika/issues/1900, and decision 1811 (processes follow OTP). The branch stacks on
2136's branch `umut/t2136-process-registry` (https://github.com/kamp-us/tea-fabrika/pull/3274, in the merge queue). It
lands as one pull request, after 3274.

Two pieces moved here from 2136 and are acceptance criteria of this ticket
(https://github.com/kamp-us/tea-fabrika/issues/2138#issuecomment-7418755670 is the move, from the call on
https://github.com/kamp-us/tea-fabrika/issues/2136): (1) a process ends with an exit reason, `normal`, `shutdown`,
`killed`, `defect` or `taken_over`, and a defect's reason names the error's class, never its message; (2) when a
supervised pid dies on a defect, its reason `defect` is written at the death, before the restart wait, so a kill
during the wait still leaves the defect on record. 2136's calls stand: a typed init failure is `not_started`, not an
exit; a kill during the restart wait ends the name, with no new pid and no restart record; a parent is known by its
process name.

```ts
import { Process, Program } from "@kalfa/program";
// The whole idea, as a sketch. Read against Effect 4.1.3 as installed; nothing was run.
import { Effect, Schema } from "effect";

const Watch = Schema.TaggedStruct("watch", { name: Process.Name });

const lander = Program.make("lander").pipe(
  // The watcher lists `Process.Down` among its inputs, as any other message.
  Program.inputs(Schema.Union([Watch, Process.Down]), function* (message) {
    if (message._tag === "watch") {
      const ref = yield* Process.monitor(message.name);
      //    ^? Effect<Process.Ref, never, Process>: a tool, so a step run again gets the same ref and no second monitor
      return;
    }
    // message: { _tag: "down", ref, process, pid, reason: normal | shutdown | killed | defect { class } }
    //       or { _tag: "down", ref, process, reason: noproc }
  }),
);
```

## Doubts, at the top

The owner is away. Each is a lane call the lead can take or flip in the build brief.

1. **A monitor is held by the watcher's process name, across the watcher's restarts (75%).** OTP drops a monitor when
   the watcher dies. Here a step that runs again gets its saved ref back (the ticket: "finds the same monitor, not a
   second one"), so if the monitor died with the watcher's pid, the rerun would hold a ref whose down message never comes. 2136
   ruled the same for parents (known by name). The monitor belongs to one start of the watcher's name: it lives across
   that start's restarts, and is dropped when the name ends, so a new process under a reused name gets no old down message.
2. **The tag is `"down"`, lowercase (the lead's answer; the plan leaned `"DOWN"` at 60%).** It matches every other tag in
   this package (`started`, `restart`, `shown`). The type name stays `Process.Down`. Today's version
   (`next/packages/libfabrika/src/processes/Process.ts`, `Down`) tags it `"DOWN"`, OTP's spelling; this package does not
   follow it. 2139's `Process.Exit` and 2141's `Process.Timeout` should match the lowercase spelling.
3. **`monitor` takes a `Process.Name`, not a bare string (75%).** The ticket writes `Process.monitor("land")`; read as
   `Process.monitor(Process.Name.make("land"))`, matching `startChild`, `terminateChild` and `whereis`. The type
   criterion (`Effect<Ref, never, Process>`) holds either way. The other way takes a string and answers `noproc` for a
   string that is no name, which also needs `Down.process` to be a plain string.
4. **A watcher that does not list `Process.Down` dies at the `monitor` call (70%).** Today such a down message would fail the
   watcher's codec at arrival and kill it later with a confusing defect. Failing at the call names the mistake where it
   is made. A type check is not possible without changing the ticket's `Effect<Ref, never, Process>` (a marker service
   `inputs` would remove). A raw run call (no name in the table) dies at the call the same way: nobody can read its
   down message.
5. **`demonitor` of a ref another watcher holds is a defect; a ref that fired or never existed does nothing (65%).**
   OTP: "It is an error if `MonitorRef` refers to a monitoring started by another process", and "If the monitoring is
   already turned off, nothing happens" (erlang.html, `demonitor/1`). A down message already in the mailbox stays there, as in
   OTP without `flush`; there is no `flush`.
6. **The down message is two cases under one tag: with a pid and an exit reason, or with `noproc` and no pid (70%).** There is no
   pid when the name had no live process, so a pid field there would be a made-up value. The other way is one struct
   with an optional pid, where "pid absent, reason `defect`" is representable.
7. **One `Process.Ref` schema for monitors now and timers later (70%).** OTP has one reference type, and 2141's
   `Timeout` carries "the timer's ref". It lives in `internal/schemas.ts`; 2141 reuses it.
8. **The app's scope closing ends each child `killed` (65%).** The layer's scope interrupts every child fiber. OTP's
   supervisor would send `shutdown` first; nothing here asks gently on scope close, and an interrupt is `killed` by the
   mapping. No law pins this case, since watchers end in the same close.

## What changes, in one paragraph

Each life's end gets an exit reason, from one pure function over how its run ended and whether a `terminateChild`
asked it to stop. The registry keeps it on the name's life (`restarting` and `ended` gain `reason`), writes it at the
pid's death (for a supervised pid, in the `restarting` hook, before the policy's wait), and fans it out once to every
monitor bound to that pid. A new `Process.monitor(name)` binds a monitor to the name's live pid and answers a ref; when
that pid ends, the watcher's mailbox gets one down message with ref, process name, pid and reason, after everything the pid
put there, since both go through the same queue in order. A name with no live pid answers a ref and queues
`down { reason: noproc }` at once. `Process.demonitor(ref)` removes a monitor that has not fired. Both are tools inside
a step, as 2136's calls are, so a step run again gets its first answer and adds nothing. The watched process is never
told.

## How others do it

- **Erlang/OTP** (decision 1811). Read for this plan at https://www.erlang.org/doc/apps/erts/erlang.html:
  `monitor(process, Item)` takes a pid or a registered name; a triggered monitor sends
  `{'DOWN', MonitorRef, Type, Object, Info}`, where `Object` is `{RegisteredName, Node}` when monitored by name;
  `Info` is `noproc` when the "process or port did not exist at the time of monitor creation"; several calls make "as
  many independent monitoring instances". `demonitor/1`: "If the monitoring is already turned off, nothing happens";
  after it returns, no down message for that ref is put in the queue later, but one "can have been placed in the caller
  message queue before the call"; it is an error on another process's monitor; `flush` removes one queued down message. Signal
  order between one pair of processes is kept, so a down message comes after every message the dead process sent the watcher
  (the reference manual's Processes chapter, https://www.erlang.org/doc/system/ref_man_processes.html, read from
  memory, not re-read). Exit reasons `normal`, `shutdown`, `killed` (after `exit(Pid, kill)` or a shutdown time that
  ran out) and any other term for a crash, from the same pages, read from memory. This plan takes those answers. It
  differs where a ruling says: monitors live by the watcher's name (doubt 1), a takeover keeps the pid so no monitor
  sees it (1811), and there is no `flush`.
- **Our base, today's version.** `next/packages/libfabrika/src/processes/Process.ts` has `NoProc`, "a monitor result,
  never an exit reason", and `Down = TaggedStruct("DOWN", { ref, process, name?, reason: Union([ExitReason, NoProc]),
  to })`; `ExitReason.ts` keeps `normal`, `shutdown`, `kill` and `crashed { phase, error? }`, class only, never a
  message. This plan takes the `NoProc` split, but tags the message `"down"` (doubt 2), and the glossary's names (`killed`, `defect`).
- **Effect 4.1.3** (installed). `Queue` keeps order, so one mailbox per process gives OTP's pair order for free.
  `Schema.TaggedUnion` builds the exit reason. Effect's own `Fiber.await` and `Deferred` are the in-process answer to
  "tell me when it ends", but they bind to one fiber, not a pid that outlives a restart's fiber split, and carry no
  ref; the registry's fan-out is the place that knows a pid's end.
- **Elm.** No processes and no monitors: a parent sees a child end because it steps the child by hand. Nothing to
  follow.

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and `kalfa/program` for
  `monitor`, `noproc`, `exit reason`, `DOWN|Down message`, `demonitor`. Read: decision 1811 (taken_over is seen only
  in the Supervisor's records; a takeover keeps the pid so no monitor sees it; nothing in the core checks who may
  monitor), `kalfa/program/GLOSSARY.md` (Exit reason, Monitor, Pid, noproc), `.kalfa/glossary/GLOSSARY-MAP.md`
  (Agents' **Down** is a different word, below), `.kalfa/patterns/durable-objects-sleep.md` (monitors stay separate
  from the sleep view).
- Plans: 2136 (its hand-off to 2138: the mapping, the `restarting` hook), 2128 (the mapping lean: input ends
  `normal`, interrupt `killed`, defect `defect`). Sibling specs: 2137 (send), 2139 (links: `Process.Exit`, `noproc`),
  2141 (timers: `Timeout { ref, at }`), 2142 (takeover), 2144 (`exited` fact: pid and exit reason).

## The shape

### Public, on `Process` (sketch; schemas live in `internal/schemas.ts`, as 2136's do)

```ts
/** Why a pid ended. A defect names the error's class, never its message. */
export const ExitReason = Schema.TaggedUnion({
  normal: {},          // the run ended well, nobody asked: no reachable case in one memory place today
  shutdown: {},        // the run ended well after terminateChild (later: 2139's exit(pid, shutdown)) asked
  killed: {},          // the fiber was interrupted: the shutdown time ran out, or the scope closed
  defect: { class: Schema.String },   // the same shape as Supervisor.Defect, which now re-exports this case
  taken_over: {},      // 2142's; seen only in the Supervisor's records (1811)
});

/** A monitor's answer when the name had no live process. Never an exit reason. */
export const NoProc = Schema.TaggedStruct("noproc", {});

/** One monitor's id, also 2141's timer ref. A random UUID, minted per monitor, with a Ledger entry id's shape. */
export const Ref = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(Schema.brand("@kalfa/program/Ref"));

/** What a down message can carry: every exit reason but taken_over, which keeps the pid and so reaches no monitor. */
const Ended = Schema.Union([normal, shutdown, killed, defect]);   // the ExitReason cases, picked

export const Down = Schema.Union([
  Schema.TaggedStruct("down", { ref: Ref, process: Name, pid: Pid, reason: Ended }),
  Schema.TaggedStruct("down", { ref: Ref, process: Name, reason: NoProc }),
]);

// On the service, beside 2136's three:
readonly monitor: (name: Name, options: { readonly id: string; readonly caller: Caller }) => Effect.Effect<Ref>;
readonly demonitor: (ref: Ref, options: { readonly caller: Caller }) => Effect.Effect<void>;
// `caller` is required: the app has no mailbox, so it cannot be a watcher. demonitor takes no id: a repeat does nothing.

// In a step, tools the core declares once:
static readonly monitor: (name: Name) => Effect.Effect<Ref, never, Process>;
static readonly demonitor: (ref: Ref) => Effect.Effect<void, never, Process>;
static readonly Down, Ref, ExitReason, NoProc;
```

### Inside the package

```ts
// internal/exit.ts: one pure function, the only place an exit reason is made.
export const classifyExit = (exit: Exit.Exit<unknown, unknown>, asked: boolean): ExitReason =>
  // success: asked ? shutdown : normal
  // a Die anywhere: defect { class: classOf(first die) }        (a die beside an interrupt is still a defect)
  // a Fail with no Die: defect { class: classOf(first fail) }   (no reachable case after ready: the mailbox never fails)
  // interrupts only: killed

// internal/registry.ts, changed:
type Life =
  | { _tag: "starting" }
  | { _tag: "live"; pid: Pid }
  | { _tag: "restarting"; last: Pid; reason: Defect }      // written at the death, before the wait
  | { _tag: "ended"; last: Pid; reason: ExitReason };     // after restarting, the defect stays: a kill in the wait has no pid
interface Entry { ...; asked: boolean }                     // set by terminate before Queue.end
// exited(entry, pid, reason): the one fan-out at a pid's end, under the lock. It sets the life and fires the monitors.
//   2139 adds its links here; 2144 appends its `exited` fact here.
// settle: fires `exited` only when the life is `live`; a `restarting` life's pid already ended.
// start of a reused name also forgets its watch answers (beside starts/ends), and the old entry's monitors go with it.
// exitOf(name): the last ended pid and its reason, for laws, 2137 and 2144.

// internal/monitors.ts, new:
class Monitors {
  // byRef: Map<Ref, { ref, target: Name, pid, watcher: Entry }>, byPid: Map<Pid, Array<Ref>> in creation order
  add(...), remove(ref, watcher), fire(pid, process, reason), dropWatcher(entry)
}
// fire: one down message per monitor of that pid, offered to each watcher's mailbox as a delivery with id `down:<ref>`, in
//   creation order, then the monitors are gone. An ended watcher's mailbox refuses the offer; nothing else happens.

// internal/self.ts: Hooks.restarting(pid, reason: Defect). internal/supervise.ts computes the reason before the hook.
```

- **Binding (85%).** `monitor` looks up the name under the registry's lock: `live { pid }` binds to that pid; any other
  life (none, `starting`, `restarting`, `ended`) answers a ref and queues `down noproc` to the watcher at once, as
  the glossary says ("a name with no live process"). A watcher may monitor itself.
- **The watcher (doubt 1, 4).** The table entry under the caller's name. No entry, or an entry whose input schema
  refuses a sample down message of each case: the call dies with a message naming the program.
- **Answers by id (85%).** Monitor answers are kept by caller name and id with 2136's `Answers`, so the tool's key
  makes a rerun get the first ref and change nothing, a queued `noproc` included.
- **The down message's delivery id is `down:<ref>` (75%).** One ref fires once, so the id is unique per watcher; on the ledger
  later it can be the inbox entry id.
- **Spans (85%).** `program.monitor` and `program.demonitor`, one each, with 2136's `traced`: `kalfa.program.process`
  (monitor's target), `kalfa.program.caller`, `kalfa.program.ref`.
- **The Supervisor (85%).** Unchanged records. `Supervisor.Defect` becomes the `defect` case of `ExitReason`, one
  schema, moved to `internal/schemas.ts` (`Supervisor.ts` imports `schemas.ts` already, so the move avoids a cycle).

## One value traced

1. The app starts `land` (supervised, policy: one restart after 10 seconds) and `lander` (lists `Process.Down`), each
   through 2136's `startChild`. `land` is `live L1`; `lander` is `live W1`.
2. A message `watch { name: "land" }` reaches `lander`. Its step calls `Process.monitor("land")`: use 1, key
   `tool-1:<delivery>`. `execute` calls the service with `id: key`, `caller: { name: "lander", pid: W1 }`. Under the
   lock: `lander` is in the table and lists `Process.Down`; `land` is `live L1`. Ref `R1` is minted, bound to `L1`, watcher the
   `lander` entry. Answer `R1`, kept by `("lander", key)` and on `lander`'s journal. One `program.monitor` span.
3. `land`'s step puts message `m1` in `lander`'s mailbox (in a law, through the stand-in for 2137's send), then dies
   on `new Crash("secret text")`. In `runSupervised`'s `catchCause`, `defectClass` gives `Crash`; the hook
   `restarting(L1, defect { class: "Crash" })` runs, under the lock: `land` is `restarting { last: L1, reason }`, and
   `exited` fires `R1`: `lander`'s mailbox gets `down { ref: R1, process: "land", pid: L1, reason: defect { Crash } }`,
   behind `m1`. `R1` is gone. The policy's 10-second wait starts.
4. During the wait, the app terminates `land`. Its fiber is interrupted in the wait. `settle` sees `restarting`, so it
   fires nothing: `land` is `ended { last: L1, reason: defect { Crash } }`. No new pid, no `restart` record.
5. `lander` reads `m1`, then the down message. Nowhere in the down message or the record is `secret text`.
6. `lander`'s step for the down message dies, and `lander` restarts. The step runs again; it makes no new monitor call, so
   nothing changes. Had step 2's step died after `execute` answered, its rerun would read `R1` from the service's
   answers, and `land` would hold one monitor.

## Generators

- **(c) call runs**, 2136's, extended: each call also may be `monitor` or `demonitor` (a ref drawn from those
  answered so far, plus one never answered), and an end of a drawn name (`terminate`, or a step that dies). The model
  holds each name's life and each monitor (ref, pid, watcher), and the down messages each watcher should hold, in order.
- **(d) cut points**, 2136's, around a `monitor` use: before the use; after `execute` answered, before the tool kept
  it; after it was kept. Each for a target that is live and one with no live process.
- **(e) child kinds**, 2136's: plain; supervised whose step dies on message `j` under `r` restarts; a step that blocks
  past the shutdown time; a step mid-flight when `terminateChild` comes.
- **(g) exits** for the pure mapping: success; a Die of an `Error` subclass with a drawn class name and a drawn message
  holding a marker string; a Die of a string, a number, a plain object; a typed Fail; interrupts only; a Die beside
  an interrupt; a Fail beside a Die; each with `asked` true and false.
- **(h) names with no live process**: never started; ended by `terminateChild`; ended on a defect with no policy;
  `restarting` (in a policy's wait); `starting` (its init held at a gate); after `not_started`.
- **(i) watchers**: a plain program listing `Process.Down`; a supervised one listing it; one with inputs that do not list it
  (it passes the "in the table" check and reaches the schema check); a raw run call with `Process` provided (it fails
  the table check).
- **(j) sends**: 0 to 5 stand-in sends from the target to the watcher in the target's last step, then an end drawn
  from (e).
- **(k) refs for demonitor**: the caller's live ref; the caller's fired ref; a ref never answered; another watcher's
  live ref (it passes "the ref exists" and reaches the owner check).

## Laws

| Law                                                                                                                                                                                                                                                                                                                                 | Kind           | Inputs                        | Plant (product code made wrong, and what turns red)                                                                                  | File                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| X1, `classifyExit` follows the table above for every (g) exit, and its JSON never holds the marker                                                                                                                                                                                                                                  | test, 200 runs | (g)                           | put `String(error)` in `class`: red on the marker; map a Die beside an interrupt to `killed`: red; ignore `asked`: red               | kalfa/program/src/Exit.test.ts                                             |
| X2, each end kind gives its reason in the down message: a gentle terminate `shutdown`, one past its shutdown time `killed`, a defect with no policy `defect { class }`, each supervised death `defect { class }`                                                                                                                    | test, 50 runs  | (e)                           | forget to set `asked` in terminate: red, `normal`; map the run's success always to `normal`: red                                     | kalfa/program/src/Monitor.test.ts                                          |
| X3, a supervised pid's defect is written at the death: with a 10-second wait on the `TestClock`, the watcher holds its down message `defect` and `exitOf` says `restarting` with it before the clock moves; a terminate in the wait then leaves `ended { last, defect }`, no second down message, no new pid, no `restart` record   | test           | (e)                           | fire in `settle` instead of the hook: red, down message only after the kill and `killed`; overwrite the reason on the kill: red      | kalfa/program/src/Monitor.test.ts                                          |
| M1, a ref is bound to the pid: the down message's pid equals `whereis`'s pid at the monitor call; after a restart a new monitor binds to the new pid, and the old one fired once                                                                                                                                                    | test, 50 runs  | (e)                           | bind to the name, firing when the name ends: red, no down message at a supervised death                                              | kalfa/program/src/Monitor.test.ts                                          |
| M2, a down message comes after every message the pid sent the watcher: the watcher's messages are the (j) sends in order, then the down message                                                                                                                                                                                     | test, 50 runs  | (j), (e)                      | fire the down message when `terminateChild` is called, before the gentle stop lets the step finish: red                              | kalfa/program/src/Monitor.test.ts                                          |
| M3, a name with no live process answers a ref and queues `down noproc` with no pid, as the watcher's next message                                                                                                                                                                                                                   | test           | (h)                           | fail or die on no live pid: red; bind a `restarting` name to its next pid: red; queue nothing: red                                   | kalfa/program/src/Monitor.test.ts                                          |
| M4, `demonitor` stops the down message: before the end, no down message ever comes; a fired or unknown ref does nothing; another watcher's ref dies and that watcher still gets its down message                                                                                                                                    | test           | (k)                           | remove by ref without the owner check: red; fail on a fired ref: red                                                                 | kalfa/program/src/Monitor.test.ts                                          |
| M5, the watched process is not told: for every (c) run, each target's messages and states are the same with every monitor and demonitor taken out                                                                                                                                                                                   | test, 100 runs | (c)                           | queue a notice to the target on `monitor`: red                                                                                       | kalfa/program/src/Monitor.test.ts                                          |
| M6, a step that runs again finds the same monitor: for every (d) cut, the rerun reads the first ref, the registry holds one monitor, and one down message arrives                                                                                                                                                                   | test, 50 runs  | (d)                           | a fresh id each run: red, two monitors and two down messages; queue `noproc` before checking the kept answer: red, two down messages | kalfa/program/src/Monitor.test.ts                                          |
| M7, a monitor lives by the watcher's name: a supervised watcher that restarts after its monitor was kept still gets the down message; a new process under the watcher's reused name gets none                                                                                                                                       | test           | (i), (e)                      | hold by the watcher's pid: red on the restart; hold by the name string: red on the reuse                                             | kalfa/program/src/Monitor.test.ts                                          |
| M8, a watcher that cannot read a down message dies at the call: an (i) watcher that does not list `Process.Down`, and a raw run call, die in the step that called `monitor`, with a message naming the program, and no monitor is made                                                                                              | test           | (i)                           | skip the schema check: red, the watcher dies later at the down message's arrival                                                     | kalfa/program/src/Monitor.test.ts                                          |
| M9, the table follows the model: for every (c) run, each answer and each watcher's down messages, in order, equal the model's                                                                                                                                                                                                       | test, 100 runs | (c)                           | fire monitors in reverse creation order: red; keep a fired monitor: red, a second down message                                       | kalfa/program/src/Monitor.test.ts                                          |
| M10, a guard pipes on: a stand-in guard on `Process.monitor` refuses with its own error, no monitor is made, no down message comes; its error shows on the call's type                                                                                                                                                              | test and type  | none, one guard               | make the monitor when the call is built rather than run: red                                                                         | kalfa/program/src/Monitor.test.ts, kalfa/program/src/Monitor.types.test.ts |
| T1, types: `Process.monitor(name)` is `Effect<Ref, never, Process>`; `demonitor(ref)` is `Effect<void, never, Process>`; the plain `monitor` without `caller` does not compile; `Process.Down` in an inputs union types the step's message; a down message with `taken_over` does not compile; a `noproc` down message has no `pid` | type           | none: types                   | widen `Ended` to `ExitReason`: red; make `caller` optional: red                                                                      | kalfa/program/src/Monitor.types.test.ts                                    |
| S4, spans: each call, in a step or not, makes exactly one span `program.monitor` or `program.demonitor`, with the target, the caller and the ref                                                                                                                                                                                    | test           | (c)                           | span in both the tool and the service: red                                                                                           | kalfa/program/src/Spans.test.ts                                            |
| P5, the root entry gives `Process.Down`, `Process.Ref`, `Process.ExitReason` and `Process.NoProc`                                                                                                                                                                                                                                   | test           | none: the package's own files | leave `Down` off `Process`: red                                                                                                      | kalfa/program/src/Package.test.ts                                          |
| R9, 2136's kill-in-the-wait law, also reads `exitOf`: `ended` with the dead pid's defect                                                                                                                                                                                                                                            | test           | (e)                           | as X3                                                                                                                                | kalfa/program/src/Process.test.ts                                          |
| Every earlier law, unchanged in meaning; 2136's stand-in `Process` services spread the real one, so the two new methods come along                                                                                                                                                                                                  | test           | as before                     | as before                                                                                                                            | kalfa/program/src/*.test.ts                                                |

No host-only law: everything runs on the memory journal, the memory place and Effect's `TestClock`. The stand-in for
2137's send is 2136's `registryOf(...).mailbox(name)` writer, already in `Process.test-support.ts`; if 2137 lands
first, M2 uses the real send.

## Acceptance criteria and their laws

| Criterion                                                                                                          | Laws       |
| ------------------------------------------------------------------------------------------------------------------ | ---------- |
| `yield* Process.monitor("land")` is typed `Effect<Ref, never, Process>` and answers a ref bound to the pid         | T1, M1     |
| `Process.Down` arrives as a listed input, after every message the ended pid sent the watcher                       | M2, T1, M8 |
| A monitor on a name with no live process answers at once with `noproc`                                             | M3         |
| `demonitor` stops the message; a ref that already fired does nothing                                               | M4         |
| The watched process is not told                                                                                    | M5         |
| A step that runs again finds the same monitor, not a second one                                                    | M6, M7     |
| Moved from 2136: a process ends with an exit reason; a defect names the class, never the message                   | X1, X2     |
| Moved from 2136: a supervised pid's `defect` is written at the death, before the wait; a kill in the wait keeps it | X3, R9     |

## What sibling lanes need from this (merge points)

- **Shared files this pull request touches:** `kalfa/program/src/Process.ts` (two service methods, two tools, four
  statics), `internal/registry.ts` (`Life` reason fields, `asked`, `exited`, `monitor`, `demonitor`, `exitOf`; about
  60 lines, the rest in new files), `internal/schemas.ts` (`ExitReason`, `NoProc`, `Ref`, `Down`, `Defect`),
  `internal/self.ts` (`restarting` takes a reason), `internal/supervise.ts` (a few lines), `Supervisor.ts` (`Defect`
  re-exported), `index.ts` (a doc line), `GLOSSARY.md`, `README.md`, `Spans.test.ts`, `Package.test.ts`,
  `Process.test.ts`. New files: `internal/exit.ts`, `internal/monitors.ts`, the `Monitor*` and `Exit` test files.
- **2137 (send):** "restart owed" stays `Life = restarting`; `ended` now carries `last` and `reason`, so a send's
  `NoProcess` can say why. A send writes the same mailbox, which is what gives M2 its order.
- **2139 (links):** take `ExitReason`, `NoProc` and `classifyExit` from here, do not define them again; add links to
  `exited` beside `monitors.fire`; set `asked` for `exit(pid, shutdown)`; match the down message's tag's spelling for
  `Process.Exit` (doubt 2).
- **2141 (timers):** reuse `Process.Ref` (doubt 7) and the tag spelling for `Timeout`.
- **2142 (takeover):** a takeover keeps the pid, so it must not reach `exited`; `taken_over` goes only to the
  Supervisor's records (1811).
- **2144 (facts):** append `exited { pid, reason }` at `exited`, the one place a reason is made known.

## Files

| File                                                                              | Change     | Product lines expected | What                                                                                    |
| --------------------------------------------------------------------------------- | ---------- | ---------------------- | --------------------------------------------------------------------------------------- |
| kalfa/program/src/internal/schemas.ts                                             | build      | 45                     | `ExitReason`, `Defect` (moved), `NoProc`, `Ref`, `Down`                                 |
| kalfa/program/src/internal/exit.ts                                                | build, new | 30                     | `classifyExit`                                                                          |
| kalfa/program/src/internal/monitors.ts                                            | build, new | 85                     | the monitors: add, remove with the owner check, fire, drop a watcher                    |
| kalfa/program/src/internal/registry.ts                                            | build      | 65                     | `Life` reasons, `asked`, `exited`, `monitor`, `demonitor`, the watcher checks, `exitOf` |
| kalfa/program/src/internal/self.ts                                                | build      | 3                      | `restarting(pid, reason)`                                                               |
| kalfa/program/src/internal/supervise.ts                                           | build      | 5                      | the reason computed before the hook                                                     |
| kalfa/program/src/Process.ts                                                      | build      | 60                     | the service methods, two tools, statics, spans                                          |
| kalfa/program/src/Supervisor.ts                                                   | build      | 3                      | `Defect` from `schemas.ts`                                                              |
| kalfa/program/src/index.ts                                                        | build      | 2                      | the export's doc line                                                                   |
| kalfa/program/src/Exit.test.ts                                                    | laws, new  | none                   | X1                                                                                      |
| kalfa/program/src/Monitor.test.ts, Monitor.test-support.ts, Monitor.types.test.ts | laws, new  | none                   | X2, X3, M1 to M10, T1                                                                   |
| kalfa/program/src/Spans.test.ts, Package.test.ts, Process.test.ts                 | laws       | none                   | S4, P5, R9                                                                              |
| kalfa/program/README.md                                                           | docs       | none                   | "Monitors" under "Processes", and exit reasons in "How a process stops"                 |
| kalfa/program/GLOSSARY.md, .kalfa/glossary/GLOSSARY-MAP.md                        | docs       | none                   | the words below                                                                         |
| .changeset/kalfa-program-monitors.md                                              | docs       | none                   | one line                                                                                |

About 300 product lines.

## Existing tools

2136's `Answers`, `traced`, `registryOf` and mailbox `Queue`; 2133's `Tool.make`; `SecureRandom.uuidV4Unsafe` for
refs, as for pids; `Schema.TaggedUnion` for the exit reason; `Program.deliver`'s delivery shape for the down message's id;
Effect's `TestClock`. Nothing new from npm.

## New words

For `kalfa/program/GLOSSARY.md`:

- **Down message**: The message a watcher gets once when a pid it monitors ends, with the monitor's ref, the process name, the
  pid and the exit reason; or at once, with `noproc` and no pid, when the name had no live process. A program gets it
  by listing `Process.Down` among its inputs. _Avoid_: Down (Agents' word for an agent whose harness ended), exit
  notice, death message.
- **Ref**: The id a monitor answers with, carried by its down message, so a watcher can tell its monitors apart and stop one.
  _Avoid_: Monitor id, handle, token.
- **Monitor**, amended: add "It belongs to the watcher's process name, so it lasts across the watcher's restarts and
  ends when that name ends." _Avoid_ unchanged.
- **Exit reason**, amended: add "A takeover keeps the pid, so `taken_over` reaches no monitor."

For `.kalfa/glossary/GLOSSARY-MAP.md`, under the clashes: "**Down vs down message:** Down (Agents) is a summoned agent whose
harness ended; down message (Program) is the message a monitor sends."

## Settings

None. No number is fixed here.

## What fact is lost if not recorded now

Nothing in memory outlives the app. The shape is set now so 2144 loses nothing: the exit reason is made in one place,
`exited`, at the pid's death, and the record survives a kill in the restart wait.

## Size

About 300 product lines; 2135's pull request was about 320. Two slices, each landing whole on the branch as one
commit:

1. Exit reasons: `ExitReason`, `classifyExit`, `Life` reasons, `asked`, the `restarting` hook with its reason,
   `exited` with no monitors yet, `exitOf` (X1, R9, X3's record half, every older law green).
2. Monitors: `Ref`, `NoProc`, `Down`, `monitors.ts`, the service methods, the tools, spans, docs (X2, X3, M1 to M10,
   T1, S4, P5).

## What this cannot tell us

- Nothing was run or type-checked. `Schema.Union` of two structs under one tag, through `toCodecJson`, is read, not
  probed; if it trips, the two cases get one struct with an optional pid (doubt 6's other way).
- OTP's signal-order and exit-reason pages were read from memory; `monitor/2` and `demonitor` were read for this plan.
- `normal` has no reachable case in one memory place: only `terminateChild` ends a mailbox. X1 holds it on the pure
  function only.
- A raw run call whose program name equals a live child's name would be taken for that child as a watcher. 2136
  accepted the same for parents; nothing here guards it.
- Monitors across places are a later ticket.

## Open questions

None for the owner: nothing here is seen by a person, runs on the owner's Mac or spends money. The doubts at the top are
lane calls for the lead.

1. Monitor held by watcher's name? Lean yes, 75%.
2. Tag `"down"`, lowercase: the lead's answer.
3. `monitor` takes `Name`? Lean yes, 75%.
4. Watcher without `Process.Down` in inputs dies at call? Lean yes, 70%.
5. Other's ref on demonitor is a defect? Lean yes, 65%.
6. Down message two cases, no pid on noproc? Lean yes, 70%.
7. One `Ref` for monitors and timers? Lean yes, 70%.
8. Scope close is `killed`? Lean yes, 65%.

## Findings

1. **`restarting` is told before the policy decides.** `internal/supervise.ts` (`life`, `catchCause`) calls
   `hooks.restarting(pid)` and only then `restartAfter`, whose `step(cause)` may answer `onDone` (the policy ran out).
   Between the two the name reads `restarting`, so 2137's "restart owed" would keep a message for a restart that is
   not coming. The window is short in memory, but on the ledger it is a written fact. The exit reason is right either
   way, since the pid died on a defect in both.
2. **`classOf` breaks the naming rule.** `.agents/skills/plan/references/design.md` says "Never `<thing>Of`, such as
   `classOf`: say `classify`", and `kalfa/program/src/internal/schemas.ts` exports `classOf`. This plan names its new
   function `classifyExit` and leaves `classOf` as it is.
