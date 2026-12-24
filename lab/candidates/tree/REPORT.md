# Is the process model kernel or library?

Branch `claude/lab-k-tree`, 24 December. Folder `lab/candidates/tree/`. Done.

## Verdict

**Library.** Names, lives, monitors, links, signals, supervisors with a restart limit, and ordered starts all run here as
939 code lines on top of a small step kernel. They use only its public surface. The host was cut at every storage call,
and nothing that anybody sees changed. The kernel grew by 55 lines, from 523 to 578. On one host, those lines buy one
exact law and some safety of use: a version with no kernel help for ending a process also held at every cut, but for
work that runs beside the handlers. The addition that no library can replace is the check of the place in the store, and
that is about two hosts, not about processes. I am about 90% sure for one host at a time. I am about 60% sure for a tree
shared by several hosts at once, which I did not build.

| Group | Guarantees | Effect gives it | A library keeps it | A library, given a kernel fact | Not reached |
| --- | ---: | ---: | ---: | ---: | ---: |
| 5a Processes, names, pids | 36 | 2 | 21 | 2 | 11 |
| 5b Links, monitors, exit signals | 25 | 0 | 20 | 1 | 4 |
| 5c Supervisors and restart | 13 | 0 | 8 | 2 | 3 |
| **All** | 74 | 2 | 49 | 5 | 18 |
| Of these, the audit's 63 with no upstream match | 63 | 1 | 46 | 5 | 11 |

Each row is in [`GUARANTEES.md`](./GUARANTEES.md) with its test. The marks are my judgment, made strictly: what holds "by the
code" with no test is counted as not reached. Some kept ones differ from today, and the last column there says how.

## The findings that matter most

1. **Most of the process model follows from one fact the step already has: what a step emits is kept with it.** Today
   `startChild` acts in the middle of a step, so the product must remember the answer in case the step is cut. Here a
   request is an event. The child starts after the step is kept, so the window between "it runs" and "its parent knows"
   does not exist. A step that fails asks for nothing. Test: `start, monitor and send in one step`.
2. **The table of processes is an ordinary program.** One life's end is one step of it: every monitor fires, every link
   lands, the name is freed (`lib/Table.ts`, `exited`).
3. **The hole in today's product closes by itself.** A stop of the host is not an end, so the same life goes on, and a
   monitor made before a hard stop still fires, once. Test: `the hole in today's product`.
4. **A `Schedule` can be the whole restart policy and still survive a restart.** Upstream keeps its count in memory. The
   library saves the times of the defects and steps the schedule through them again (`lib/Supervisor.ts`, `next`). So
   Effect owns the policy and Kalfa owns a list of times.
5. **The product hardly uses the wide part.** By text search of the 204 files outside `kalfa/program` that import it,
   tests left out, none calls `link`, `unlink`, `monitor` or `demonitor`. They use start, ordered start, stop, find,
   finish, supervise and timers. All of these but timers are libraries here.

## What the libraries need from the kernel

**What the step kernel already had, and everything leans on:**

- a step's writes and events are one record, all or nothing
- a message with an id seen before is not handled again, and gets the first answer
- a process's events can be read again from the first, in order
- a program's declaration is a value, so a host can see which inputs it lists
- background work gets the process's own `Scope`

**What I added.** Each has a test on the old kernel that shows the failure (`test/kernel.test.ts`).

| | Fact | Interface | Could a library make it? |
| --- | --- | --- | --- |
| 1 | A step can be the last one | `Step.last`, and the error `Process.Ended` | Nearly. Asking the table to end the process holds at every cut (`test/without-last.test.ts`). What it cannot stop is a step by work beside the handlers, in the moment before the host acts. `BREAKS` in that file shows it |
| 2 | A line lands only at the place its writer expects, and opening a process writes one | `append(process, at, line)`, which can fail with `TakenOver` | No. Without it, two copies both count 1. The store has to check it. It matters only when two hosts can run at once |
| 3 | What a process saved can be read while nobody runs it | `Process.saved(program, { id })` | Nearly. A library could run the program with handlers that do nothing. With fact 2 that would take the process from its owner |
| 4 | A handler may emit events of a library merged into its program | types only, no new name | No, short of a cast. Before this, a library could bring inputs but no words for the handlers |

If I could keep only one, it is 2. Fact 4 has nothing to do with processes: any library with words of its own needs it.

## What Effect gives

Effect gives almost none of these guarantees whole, and nearly all of the parts:

| Part | Used for |
| --- | --- |
| `Scope` | All that a life runs ends with it, before its end is told |
| `Effect.raceFirst` and interruption | A kill ends a blocked step. The append cannot be interrupted, so the step is whole or absent |
| `FiberMap` | One fiber for each process on record |
| `Schedule.toStep` | The restart policy |
| `Layer`, `Context` | A child gets its own program's services and never its parent's |
| `Queue`, `Deferred`, `Latch`, `Schema` | Boxes, answers, waking, messages |

What it does not give is any of this across a restart. I read upstream's cluster entity only through the audit: it has no
start and no end, so there is nothing to monitor (`lab/upstream/kalfa-today/EFFECT-GIVES.md`).

## Cost beside today

| | Today | Here |
| --- | ---: | ---: |
| Process code (groups 5a, 5b, 5c), lines | 5,111 | 939 |
| Added to the kernel, lines | not separable | 55 |
| Public names to learn, my count, timers left out | about 38 | about 31 |

**It is smaller partly because it does less.** It has one host at a time, no places, no permissions on calls, no approval
of a held job, no spans, no Cloudflare runner, no size limit on a state, and no records on the Ledger for others to
read. The audit also calls about 2,400 of today's 5,111 lines machinery, most of it one rule written again for each store. Here
a store is two functions, so that repeat is gone. I cannot split the saving between the two causes. **The names to learn barely
drop:** the model is wide for its user in either form.

What runs cost here (`real/size.ts`, in memory): a start writes three lines and takes 2 to 3 ms. The table's file grows
with the square of the number of processes, 162 KB for 100 and 1.9 MB for 400, because the list of keys is one whole
value. A new host opens a 400-process table in half a second.

## Where it differs from today, on purpose or not

- **A step cannot read the answer of a start.** It hears `Life.Ready` or `Monitor.Down` as a later message. This is the
  price of finding 1, and code that today reads `started` in the same step must be split in two. The ordered start is an
  example (`lib/Flow.ts`).
- **A monitor or link on a child that is still starting takes hold.** Today it answers `noproc`.
- **A name whose child was given up keeps its messages** until it is revived or its supervisor ends. Today a send fails.
- **An accepted message is not safe without its sender when the app sends it.** The kernel has no inbox. Between
  processes it is safe, because the sender's journal holds it.
- **A supervisor that gives up ends for good.** Today is the same. In OTP the level above can start it fresh.

## How it was tested

- **Cuts.** Ten scenarios, cut at every append, both before the line lands and after it lands with the answer lost.
  What every process holds, said and heard must equal the run with no cut (`test/cut.test.ts`, `test/desk.test.ts`).
- **Models.** 120 drawn link graphs with 360 cuts, and 100 drawn runs of starts, stops and monitors with 200 cuts, each
  against a plain model (`test/graph.test.ts`, `test/table.test.ts`).
- **Real processes.** Node processes on real files, killed with `SIGKILL` at drawn moments, and two hosts on one folder
  at once (`real/real.test.ts`).
- **The shared suite** still passes on the changed kernel (`test/conformance.test.ts`).
- **Sabotage.** `mutants.mjs` breaks one line at a time in 25 places, and the tests notice all 25. The first round missed
  five, so five claims had no test behind them. Those tests were written after that.

## What went wrong on the way

- **The simulation hid a real gap.** My test host waited between moves, so a monitor always found its child running. The
  first real run did not wait, and the monitor missed. The table now binds what the caller could not see yet.
- **My first sabotage run said "all noticed" and meant nothing:** its output could not be read, and it counted that as
  a failure. It now has a control, with nothing broken, that must pass.
- **`FiberMap.run` starts a fiber before the map has it,** unless `startImmediately` is `false`. With `onlyIfMissing`, a
  nested call then starts a second one. The place check refused the second copy's writes until I found it.
- **An input with no fields accepts any message,** so `Monitor.monitor(P, "empty", name)` compiles. It is pinned in a test.

## The strongest case against this

The kernel is small because the host moved into a library. `lib/Tree.ts` is 328 lines of the most careful code here:
the order of carrying, reporting and forgetting matters, and four of the sabotages are in that order. Whoever calls this
"not kernel" still has to own it, and one mistake there breaks every program. I think "library" is still right. It
uses only public functions, it can be swapped or left out, and a program such as Notes runs without it. But it is a
library that Kalfa must own and test as if it were kernel. The table is also one queue for the whole host, and I did not
measure it under load.

## What this cannot tell us

- **Several hosts sharing one tree.** A second host takes over. Today's product answers from two places on one ledger
  (G5a.21). That needs a table that several hosts write to, and it may need more from the store.
- **Permissions on calls, held jobs, approvals and spans** (18 not reached, listed in `GUARANTEES.md`). Refusing a step
  from inside a request may well be a kernel matter. I did not try it.
- **Long life.** Nothing is ever compacted. A new host reads every journal from the first line, and message ids are kept
  for ever.
- **A bug in work beside the handlers** ends nobody and is told to nobody. Only a defect in a message's step, or in the
  setup, ends a life.
- **Undo inside a tree.** Undoing a step that started a child does not take the child back. Not tested.
- **Timers** (`Process.startTimer`), which the product uses, belong to another group and were left out.
- **Changing saved data.** A change to the table's own saved shape would touch every process at once.
- **Whether others can write this.** Nobody but me has written a program against it.
- **The product was read, not run.** Its line counts and guarantees are the audit's. My count of what the product calls
  is a text search, so a call through another variable name could be missed. I could not run `pnpm kalfa records search`,
  since the workspace is not installed here. I read decisions 0007, 1811 and 3460 directly. Nor did I run
  `pnpm lint` or `pnpm lint-prose`.
- **The kernel under it** is one study's. I did not port this to the newer candidate on `claude/lab-k-record`.
