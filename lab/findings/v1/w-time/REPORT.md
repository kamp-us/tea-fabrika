# w-time: where time comes from in a program, and what a timer is

## The answer

**Time.** Give a handler upstream's `Clock`, and make it the time its message came in, saved with the message. Own
nothing else. Today a step has no time: `Step.Whole.at` is the place of the message in the record, a whole number
(`lab/candidates/joined/kalfa/Step.ts:34`), and a handler reads whatever clock the host holds, at the moment it
happens to run. The cure is 7 edits, 21 lines, in one kernel file (`cure.mjs`). With it `Clock.currentTimeMillis`, and
so `DateTime.now` and every library that asks the fiber for its clock, give the same time on every run of the same
message. Sure of the mechanism: 17 of 17 tests pass on both kernels and one test tells them apart. It does not reach a library that took
the clock when it was built: see experiment 5, by test.

**A timer.** A timer is outside work whose payload holds the due time, read from `Clock` in the step that set it, with
`mode: "concurrent"`. That is about 12 lines an author writes today, or one small library (the kernel's
`lab/candidates/joined/lib/Every.ts` already does it for work that comes round). It fires on time over a kill, at once
and once when late, and 100 run side by side. Two things are missing and should be owned by the kernel, not by each
author: **a way for a handler to drop a request** (`Command.ts` exports `make` and `request` only; the host can drop one
with `Process.abandon`, and that works by test: the sleep is cut and a reopen does not start it again), and **a default
that is not a queue for timers**. So a drop is not new machinery: it is `abandon` reached from inside a step, by the
request's own name. Upstream's `DurableClock` is the same idea (a due time saved, a wake delivered when it
comes) and cannot be used as is: it needs the workflow engine and its cluster storage. Sure of the three rows marked
"ran" below, by test. The row for (c) is read from source only.

## The three timers over the moves

"Release this reservation in 30 minutes." A clock held by the test, which lasts over a kill and a reopen
(`Timers.ts`, `manual`). No real sleep is longer than 150 ms.

| Move                              | (a) `run` sleeps 30 minutes                    | (b) due time in the request, `run` sleeps until then                                                                                                           | (c) upstream's `DurableClock`                                                                                        |
| --------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Kill at minute 10, reopen         | fires at minute **40**. Ran                    | fires at minute **30**, once. Ran                                                                                                                              | minute 30: the engine saves `deliverAt` (`ClusterWorkflowEngine.js:297`). Read only                                  |
| Down from minute 10 to 45         | fires at minute **75**. Ran                    | fires **at once, once**, also over one more reopen. Ran                                                                                                        | at once: a message past its `deliverAt` is delivered. Read only                                                      |
| 100 at once                       | side by side with `mode: "concurrent"`         | **100 sleep side by side** with `concurrent`. Ran                                                                                                              | one saved message each, no fiber each. Read only                                                                     |
| No mode named (the queue)         | one at a time: number 100 fires after 50 hours | a 5 minute timer set after a 30 minute one fires at minute **30**. Ran                                                                                         | no queue                                                                                                             |
| Drop it (the reservation shipped) | cannot                                         | **cannot.** It sleeps on, its work starts again at each reopen, its answer is a step on record that the handler must ignore. The host can, with `abandon`. Ran | the engine clears a clock when its workflow ends (`ClusterWorkflowEngine.js:206`, `:518`). No call to drop one clock |
| Who sleeps                        | one fiber for each timer                       | one fiber for each timer                                                                                                                                       | the storage. Under a threshold it is an `Activity` that sleeps, which is (a) (`DurableClock.js:65`)                  |

So (a), which both authors wrote, is wrong by the length of every stop. (b) is right and costs one field. (c) is (b)
with the sleeping moved from a fiber to the store, plus a drop tied to the life of the whole workflow.

## Experiment 1: reading the time in a handler

- **Today** (`time.test.ts`, block 1). A handler reads the host's clock. The same message id again gives the first
  reply, at a later time and after a reopen, and the handler does not run again (the count stays 1). So a repeat of a
  kept step never disagrees with the record. Control: a handler that reads no clock behaves the same.
- **The record holds no time.** A step that read `1700000000123` leaves that number in the record once, in the reply,
  because the handler put it there. A handler that reads the time and does not save it leaves no trace of when.
- **The smallest disagreement.** The time a handler reads is the time it runs, not the time its message came. The test
  moves the clock 4 seconds inside the handler: the reply is 9000, the message came at 5000. A message taken in before
  a kill and handled after the reopen reads the later time, and a step that died part way and runs again reads another
  time than its first try did. Nothing on record says which.
- **The cure** (`cure.mjs`, 7 places, 21 lines, a copy made by script, the kernel file is not touched). The time is read
  once when a message is taken in (an input, and the answer of outside work) and saved in its body. The step gets it as
  `Clock`. The same test on the copy: 5000. All other tests pass unchanged on the copy.
- `TestClock` did not fit: it lives inside one runtime, so a reopen starts it at zero. A 35 line clock held by the test
  took its place.

## Experiment 3: undo and time (argued, with the tests of 2 and of `w-author-c2`)

Tonight's rule is right as long as a timer cannot be dropped: `w-author-c2/test/inventory.test.ts` shows the undo of a
`reserve` is `Blocked`, and the drop test here shows why it must be, since the timer would still answer about a hold
that no longer is. **For** allowing it: if a request can be dropped, the undo of a step that only set a timer is whole
(take the state back, drop the request), and a reservation set by mistake can be undone. **Against:** outside work that
has begun to do something in the world (a payment) cannot be taken back by dropping it. So the rule should ask the
command, not the step: a command declared as safe to drop (a timer) lets the undo through and is dropped, any other
blocks it as today. Not built.

## Experiment 4: a window, 3 in a minute

`lab/candidates/joined/lib/RateLimit.ts` as it is, in the handler (`time.test.ts`, block 4, on both kernels).

- Holds over a kill and a reopen inside the window, and opens when the minute is over.
- The same message again is not counted twice. A message that was refused stays refused when sent again after the
  window is long over: the record answers, not the clock. That is right for a replay and may surprise a caller who
  tries again with the same id.
- Counterexample: a host clock that goes back by more than the window opens it early (4th use is let through). The cure
  does not mend this: the saved time is still the host's clock at arrival.

## Experiment 5: an upstream library that reads the clock (ran)

Upstream's `Persistence` with a time to live of one minute, through `Persistence.layerKvs`, over the kernel's state by
the adapter `lab/findings/v1/state/Kv.ts` (`time.test.ts`, block 5, on both kernels). It was named as not tried.

- **It works.** A value is kept inside the minute, over a kill and a reopen too, and is gone after the minute. Its
  writes are in the step's record like any state.
- **Counterexample: the cure does not reach it.** `layerKvs` takes the clock once, when its layer is built
  (`Persistence.js:762`, `const clock = yield* Clock.Clock`), and asks that clock at each `get`. The layer is built at
  construction, so it holds the host's clock for good. A message that came inside the minute and whose handler ran two
  minutes later reads "gone" on both kernels. By the step's saved time it should read "yes".

Upstream reads the clock in two ways. A library that asks at the moment of use (`Effect.clockWith`,
`Clock.currentTimeMillis`: `RateLimiter.js:602`, the lab's `RateLimit.ts`) gets the step's time. A library that takes
the clock once and keeps it (`Persistence`) does not. So "libraries that read the clock just work" is true for the first
kind only. A cure for the second kind that was not tried: give construction a `Clock` whose answer is the time of the
step that is running, and the host's clock outside a step. That is one object owned by the kernel in place of the fixed
clock for each step.

## The Inventory page's timer, rewritten

```ts
const timer =
  yield *
  Command.make("expire", {
    payload: { id: Schema.Int, due: Schema.Finite },
    success: Schema.Struct({}),
    mode: "concurrent", // each hold has its own time
    run: ({ due }) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) =>
        Effect.as(now >= due ? Effect.void : Effect.sleep(due - now), {}),
      ),
    // A handler has no way to drop a request, so a hold that shipped or was released by now is left alone.
    onSuccess: (_, { id }) =>
      Effect.flatMap(settle(id, "expired", false), (hold) =>
        hold === undefined ? Effect.void : Inventory.emit("expired", { id }),
      ),
  });
// in `reserve`: the due time is read in the step and saved with the request
const now = yield * Clock.currentTimeMillis;
yield * Command.request(timer, { id: hold.id, due: now + 30 * 60_000 });
```

With a drop in the kernel, `ship` and `release` would drop the request and `onSuccess` would lose its check.

## Counts

- Owned lines of the cure: 21 written over 7, in `Process.ts` alone. A fixed clock is 9 of them.
- The timer (b): 12 lines of an author's page. The test clock: 35 lines, test code.
- `npx vitest run findings/v1/w-time/`: 17 of 17 on today's kernel.
- `node findings/v1/w-time/cure.mjs && W_TIME_CURE=1 npx vitest run --config findings/v1/w-time/cure.vitest.config.ts findings/v1/w-time/`:
  17 of 17 on the copy with the cure.
- `npx vitest run findings/v1/test/candidate2.test.ts findings/v1/w-author-c2/`: 26 of 26. `npx tsc --noEmit -p
  findings/v1`: clean.

## What this cannot tell us

- No real kill in the middle of a step ran. The test moves the clock inside the handler to stand for it.
- (c) was not built on the kernel. It is read from `lab/findings/v1/node_modules/effect/dist/` (the same 4.2.2).
- Experiment 5 ran one library. `RateLimiter` and `PersistedCache` were not run.
- The cure stamps inputs and answers. The kernel's own `start`, `retry` and `abandon` messages are not stamped, so a
  step of those reads the host's clock. A read (a view) has no step and reads the host's clock too.
- The saved time is one host's wall clock. Two hosts with clocks apart, or a clock set back, give steps whose times go
  backward. A rule such as "never before the last step's time" was not tried.
- A fiber for each timer was tried at 100, not at 100,000. One sleeper for the next due time, as upstream's storage
  does, was not built.
- Sleeps under a minute in the test clock use the real timer, so short timers were not tested on the held clock.
- `Schedule` and `DateTime` were not run in a handler. They read the same `Clock`, so I expect the cure to cover them.
- The session had 27 minutes. Every number above comes from one run on one machine.
