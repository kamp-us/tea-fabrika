# join: every small kernel patch in one kernel

**They compose. The four kernel patches join with no text conflict, in any order, and give the same file. The joined
kernel is 55 lines added and 10 removed in one file, on top of the 5 lines of the view's argument that the lab's
kernel already has. No test fails because of two patches together. Every test that changes its answer changes it
under one patch alone. One of those is new: `w-time` alone breaks the kernel's own test T1, and its worker never ran
that suite. One is a clash between two workers: `w-doors` breaks the kill test of `w-sender`.**

## The numbers

| Patch                              | Where                                              | Lines (added, removed) |
| ---------------------------------- | -------------------------------------------------- | ---------------------- |
| A view with an argument, section 8 | in `lab/candidates/joined/kalfa/Process.ts` today  | 5, 3 (not counted)     |
| `w-doors`, the rule                | `w-doors/kernel.patch`                             | 9, 4                   |
| `w-doors`, a replay by a person    | `w-doors/replay.patch`                             | 22, 0                  |
| `w-contract`, `outdated`           | `w-contract/outdated.patch`                        | 7, 2                   |
| `w-time`, the step's clock         | the 7 edits of `w-time/cure.mjs`                   | 17, 4                  |
| `w-sender`                         | `w-sender/kalfa.ts`, 60 lines of wiring, no kernel | 0, 0                   |
| **All, in `kernel/Process.ts`**    | `joined.patch`                                     | **55, 10**             |

The sum of the parts is the whole: 9 + 22 + 7 + 17 = 55 and 4 + 0 + 2 + 4 = 10. No line had to be written to make
two patches fit. `Process.ts` goes from 649 to 694 lines. The brief counts `w-doors` as 13 lines and `w-time` as 21:
those count changed lines, and the brief's `w-doors` leaves the replay out. I put the replay in, since
`w-doors/kernel/` holds it and its tests need it.

Runs, each in a full copy of the lab with the joined kernel in place of `candidates/joined/kalfa` and of
`w-doors/kernel` (`join.sh`):

| Suite                                                               | Lab's kernel     | Joined kernel    |
| ------------------------------------------------------------------- | ---------------- | ---------------- |
| The kernel's own, `candidates/joined`                               | 155 pass, 2 skip | 152 pass, 3 fail |
| `w-doors`, `w-contract`, `w-time`, `w-sender`, `w-replace`, cand. 2 | 103 pass, 1 skip | 93 pass, 11 fail |
| This folder's `join.test.ts`                                        | 3 pass           | (same file)      |

`npx tsc --noEmit -p findings/v1` is clean with the joined kernel in it. That is news for `w-time`: its cure was
written to a folder that was not type checked.

## Which old test changes its answer, and why

Each line was run again on a kernel with that one patch alone, and failed there too.

| Test                                                                     | Patch        | Why                                                                                                                                                                                                |
| ------------------------------------------------------------------------ | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kernel `breaks/record.test.ts`, C2                                       | `w-doors`    | Known (`w-doors/REPORT.md`). It waits for the process to stop after `onSuccess` dies. Under the rule the process goes on.                                                                          |
| kernel `breaks/component.test.ts`, M1 and M2                             | `w-doors`    | Known. The test deletes the dead message by hand. Under the rule the message has a record already.                                                                                                 |
| kernel `breaks/component.test.ts`, T1                                    | `w-time`     | **New.** After the reopen the timer beats once and the look does not look. The saved time is now right, so nothing is late. See below.                                                             |
| `w-sender/test/kill.test.ts`                                             | `w-doors`    | **New.** The test stands for a kill with a step that waits for ever. That is a step that dies. Under the rule it is one refused record, so the reopen does not run it again.                       |
| `w-doors`, 3 tests named "before"                                        | `w-doors`    | Not real. They pin the lab's kernel, and my run swaps that kernel too.                                                                                                                             |
| `w-contract/guard.test.ts`, 4 tests, and `w-replace/contract.test.ts`, 3 | `w-contract` | Known for `w-replace` (`w-contract/patched.sh` says so). Their snapshots pin a defect where the patch gives the refusal `outdated`. The 4 in `guard.test.ts` are the same change, not said before. |

So: 3 kernel tests of 155 change (2 known, 1 new), and 1 test of another worker changes (new). The other 10 are
tests that pin the old answer on purpose.

**The rest of `findings/v1`, 1,096 tests.** I ran all of it on both kernels. 15 more tests change, in folders of
workers who never saw these patches. Each was run again on the three one-patch kernels:

| Patch        | Tests | Which                                                                                                                                                                                   | Why                                                                                                                                |
| ------------ | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `w-doors`    | 13    | `test/recover.test.ts` 2, `test/shelf.test.ts` 2, `test/state.test.ts` 4, `w-attack/attack2.test.ts` 2, `w-attack/mend.test.ts` 1, `w-races/races2.test.ts` 1, `w-rpc/client.test.ts` 1 | By their names, most pin "a death stops the process" and "the mended code then runs the waiting message". I did not read each one. |
| `w-contract` | 2     | `w-attack/attack.test.ts` M2, `w-candidate3/test/attack.test.ts` M2                                                                                                                     | The same contract change as in `w-replace`: a defect becomes the refusal `outdated`.                                               |
| `w-time`     | 0     |                                                                                                                                                                                         |                                                                                                                                    |

None needs two patches. This is the real cost of `w-doors`: 16 tests in 10 files change their answer
under it (13 here, the kill test, C2 and M1), and several earlier findings are stated through them. The rule turns each
"stopped until mended, then it runs" into "refused, and a person replays it".

**T1, with the saved times printed.** The test sets the clock a year ahead once, kills, reopens with a right clock,
and expects one beat and one look at once. Both come from a guard in `lib/Every.ts`: a saved time more than one
period ahead means the clock was set back, so act now. I printed the look's saved time on both kernels:

| Kernel         | The look's saved time before the kill | After the reopen, clock at 0 |
| -------------- | ------------------------------------- | ---------------------------- |
| the lab's      | 31,536,060,000 (a year and a minute)  | the guard fires, a look now  |
| `w-time` alone | 60,000 (one minute, right)            | it waits its minute, no look |

On the lab's kernel the look's step reads the clock when it runs, after the jump, and saves a time a year ahead.
With `w-time` the step reads the time its answer came, before the jump. The saved time is right, so the guard has
nothing to mend. The test is wrong for the new rule and the kernel is not: `w-time` removes the damage the test was
written to recover from, in this one race. A step whose message comes after the jump still saves a bad time, and
the beat shows that the guard still works then.

**The kill test.** Here two workers' ideas meet. `w-sender` proves "a killed step runs again and sees the same
sender" with `Effect.never` in a step. A real kill (the process gone) keeps nothing, with or without the rule, so
the claim likely still holds. But the test cannot show it on a kernel with the rule. It needs a real kill, or
`replay(place)` after the reopen.

## The pair nobody had run: a replayed step and its clock

`join.test.ts`, on the joined kernel. A step dies (refused, `died:`), the copy is killed, 60 ms pass, the code is
mended, the folder is opened again, a person replays the place. The replayed step reads the time the message first
came, not the time of the replay. The view with an argument then reads what the step wrote.

```ts
expect(await p.how("stamp", {}, "dead")).toBe("refused: died"); // w-doors
// kill, wait 60 ms, mend, open again
const again = await p.run(p.p.replay(place)); // w-doors
expect(again.reply).toBeLessThanOrEqual(after); // w-time: the time of the first arrival
expect(await p.run(p.p.view("plus", 5))).toBe(again.reply + 5); // section 8
```

This works with no line of glue because `replay` hands the old message to the same function that sets the step's
time. It is also a choice nobody made: a replay a week later writes week-old times into state. That may be right
(the same answer as the first run would have given) or wrong (a rate limit, a deadline). It needs a decision.

Control: on both kernels a plain step reads a time between the send and its answer, and the same id gives the same
answer again. Repetition: the dead id asked again gives the same refusal, and the same replay again gives the same
record and runs nothing.

## Guesses of mine that were wrong

- I expected text conflicts between `w-doors` and `w-time` in the function that runs one step. There are none. The
  four patches touch different lines, and any order gives the same bytes (checked in two orders).
- I expected 155 of 155, because each worker kept the suite green alone. Two of them had not: `w-doors` said so,
  and `w-time` had not run it.
- I expected the view's argument to be a patch to apply. It is in the lab's kernel already.
- I expected the changed tests to be in the kernel's suite and the patch folders. 16 are elsewhere.
- I was right that no test goes red only for two patches together.

## How sure

Sure that the patches join and of the line counts: `build.sh` builds the kernel from the workers' own patch files,
and `joined.patch` is the result. Sure of which patch moves which test: each was run on a one-patch kernel. Fairly
sure of the reason for the kill test, from reading it. Sure of the reason for T1 since the print of the saved times.

## What this cannot tell us

- `w-sender` was run as wiring over the joined kernel. The kernel form, `send(input, payload, { id, from })`, is
  not built, so the fifth patch is not in the kernel and its lines are not in the 55.
- `w-time` keeps the step's time in one variable of the module. Two processes in one host share it. I read that a
  step sets it just before it runs and did not find a wait in between, but I ran no test with two processes.
- `w-time` stamps inputs and answers only. A start, a retry and a replay's own message carry no time. A replayed
  step gets the old message's time; a start step reads the host's clock.
- I did not run `outdated` together with `died:` on one record: a replayed step whose saved reply no longer reads.
- Of the 13 tests that `w-doors` moves outside its folder I read only the names. Some may fail for a reason that is
  not the stop, such as the four in `test/state.test.ts`, which count saves.
- My run of all of `findings/v1` on the lab's own kernel had 8 failures in `late/`, the same 8 on the joined kernel.
  They are not from these patches and not from load: `npx vitest run findings/v1/late` alone gives the same 8, with no
  file of mine in it. I did not look into them.
- The tests that changed were not mended, so I cannot say the joined kernel passes them once they state the new
  rule.
- All runs were on one machine, once or twice each. T1 failed 4 of 4.

## How to run

From `lab/`: `sh findings/v1/x/join/build.sh` builds `kernel/` and `joined.patch`.
`sh findings/v1/x/join/join.sh out.json candidates/joined` runs the kernel's suite on it, and
`KERNEL=<folder> sh findings/v1/x/join/join.sh out.json <paths>` runs one patch alone.
`npx vitest run findings/v1/x/join --maxWorkers=2` runs this folder's test.
