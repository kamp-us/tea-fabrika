# join2: the message id on the joined kernel, and the pairs that nobody had run

**The message id joins the kernel with no conflict: 16 lines added and 8 removed, types included. A refused
step and its replay see the same message id and the same time, at two different places, so a thing made by a replay
has the id that the first try would have given it. Against `join/kernel`, one test of the lab changes its answer: the
test of `ids/` that asks for the id, red before and green now.**

**The claim of `join/` holds for the tests that exist and not for the kernel. One rule holds on the kernel with
`w-doors` alone and on the one with `w-time` alone, and breaks with both: the times that steps save never go back. For
the same cause a replay is judged by the budget of then and not of now. And one fault is in `join/`'s kernel with no pair needed: the step's time is a value of the
module, so with two processes in one host 23 of 6,000 plain steps read the time of the other process's message. The
message id would have had the same fault. Here both belong to the process, and the count is 0.**

## The numbers

| Part                                             | Lines added, removed against `join/kernel`          |
| ------------------------------------------------ | --------------------------------------------------- |
| `Process.ts`: the message, its id and its time   | 7, 4 (one of the 4 is the module value of `w-time`) |
| `Step.ts`: the service `CurrentMessage`          | 5, 2                                                |
| `Program.ts`, `Command.ts`: a handler may ask it | 4, 2 (types alone)                                  |
| **All** (`message.patch`)                        | **16, 8**                                           |

| Suite, on both kernels                                    | `join/kernel`            | this kernel              |
| --------------------------------------------------------- | ------------------------ | ------------------------ |
| The kernel's own, `candidates/joined`                     | 152 pass, 3 fail, 2 skip | 152 pass, 3 fail, 2 skip |
| `findings/v1/w-*`                                         | 547 pass, 18 fail        | 547 pass, 18 fail        |
| `findings/v1/x/*` but this folder                         | 470 pass, 6 fail         | 471 pass, 5 fail         |
| The study, `late`, `test`, `edits`, `author` and the rest | 1,411 pass, 39 fail      | 1,410 pass, 40 fail      |

| Two processes in one host, wrong times read | `join/kernel` | this kernel |
| ------------------------------------------- | ------------- | ----------- |
| 100 steps, a payload whose read yields      | 99            | 0           |
| 6,000 steps, a plain text payload           | 23            | 0           |

Both rows were the same in the two runs whose numbers I printed. `race.test.ts` prints them.

## Which tests of the lab change their answer

Against `join/kernel`, one: `ids/kernel.test.ts` asks for the message id, fails there and passes here. It needs the
patch, so that is what it should do.

One more differed in the first run and is noise: `v1/test/cost.test.ts` compares how long saves take (a ratio of 3.5
where it allows 2) and failed here while other suites shared the machine. Run again twice on each kernel, the two
kernels side by side and little else running, it passed 4 of 4. That is the 40 against 39 in the table.

`join/` ran the kernel's suite and six folders. I ran the rest of the lab too. 32 more tests differ from the lab's
kernel. I ran those files again on four kernels, the lab's and one for each patch alone. All 32 pass on the lab's
and with `w-time` alone, and each fails under one patch alone:

| Tests                                                                                          | Patch        | Why                                                                          |
| ---------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------- |
| `w-attack/attack2` (2), `w-attack/mend`, `w-races/races2`, `w-rpc/client`, `x/outside-service` | `w-doors`    | They pin "a step that dies stops the process". It is one refused message now |
| `edits/test/controls` (4), and its copy in `x/undo-rename` (4)                                 | `w-doors`    | The same: a save killed by an injected defect runs again at the open         |
| `author` (2), `v1/test/recover` (2), `v1/test/shelf` (2), `v1/test/state` (4)                  | `w-doors`    | The same: they expect `STOPPED`, or count what a dead save did               |
| `w-attack/attack` and `w-candidate3/test/attack`, M2 in both                                   | `w-contract` | They pin the defect for a reply that no longer reads. It is `outdated` now   |
| `study/shape` (6)                                                                              | `w-contract` | The same: they expect `SchemaError`                                          |

So the claim "no test fails because of two patches together" stands for every test of the lab that reaches this kernel.
The other failures are not this kernel's. 8 in `late/` fail on the lab's kernel too. The
rest, in `authority`, `construction` and `reading`, do not import this kernel: they lack a package that their own
setup installs, which I did not run (19 files did not load at all, on both, and are not in the counts), and one timed
out on both.

## What each attack showed

| Attack                                            | Message id                  | Place     | Time                | Verdict                                   |
| ------------------------------------------------- | --------------------------- | --------- | ------------------- | ----------------------------------------- |
| Refused, then replayed after a reopen             | same                        | 1, then 2 | same                | good                                      |
| The replay dies too, and is replayed              | same                        | 1, 2, 3   | same                | good, and it makes one thing              |
| Replayed in a preview and in the original         | same                        | 2 and 3   | same                | good: the place would not serve as an id  |
| Killed in the middle of the step, then opened     | same                        | same      | same                | good, with a real kill (the disk is gone) |
| Killed in the middle of a replay, then opened     | same                        | same      | same                | good, and it runs with no person asking   |
| A dead message of an input that has a new name    | same                        | new       | same                | good                                      |
| A dead answer from outside, mended by `replay`    | same                        | new       | same                | good                                      |
| The same dead answer, mended by `retry`           | **another, each time**      | new       | **the host's, now** | two mends, two results                    |
| The answer steps of a preview and of the original | **the same for two things** | same      |                     | an id made from it clashes                |
| The old id sent again after a good replay         |                             |           |                     | **`refused: died` for good**              |

A view that fails with a declared failure passes it through on the joined kernel. From outside nothing is kept and
the process goes on. In a step the write before it is taken back, and the kept failure cannot be replayed, which is
right: the program said no, it did not break.

## The smallest counterexamples

1. **Time goes back (two patches).** `dead` dies at time 10. `later` runs at 160 and saves 160. A person replays
   `dead`: it saves 10 after 160. With `w-doors` alone the replay reads the clock of now. With `w-time` alone the
   dead message stops the process and runs first after the mend. Neither goes back (`pairs.test.ts`, 4 kernels).
2. **A budget says no with the time of then (two patches, run on `w-doors` alone and joined).** One spend for each 100 ms, by a saved time. `dead`
   dies, `later` spends, 150 ms pass, `dead` is replayed. `w-doors` alone: `true`. Joined: `false`, and a replay
   reads the same old time however late a person asks.
3. **The sender never learns that the replay worked.** `m1` is refused, a person replays it, the thing `in:m1/0`
   is there. `m1` sent again says `refused: died`, also after a reopen. A sender that believes it sends the text as
   `m2`, and the thing is there twice. An `it.fails` states the wish: the old id gives the replay's answer.
4. **`outdated` says "refused" of a step that was kept.** The kernel says of `StepRefused` that nothing of the step is
   kept. A reply that no longer reads is now a `StepRefused` too, and its write is there. A person cannot replay it
   ("nothing to replay"), and `replay` of a good replay gives the raw saved reply with no check at all.
5. **The id of an answer step is not unique across copies.** It is `answer:1.0`: the place of the asking step and a
   count. A preview and the original that each ask for one job both make `answer:1.0/0`, for tea and for coffee. The
   message ids of the two asks were random, so this is not the short-id trouble that `ids/` names.
6. **The same trouble is in the kernel as it is, with no patch.** The id given to outside work, meant for "do not do
   this twice", is made from the process, its birth and that same place. A copy keeps the birth. So a copy and the
   original ask for two different jobs under one id, and a service that keeps ids would do only one.

## The kernel test

`kernel.test.ts` pins "a view passes a declared failure through, as itself, and keeps nothing" on the kernel alone,
with no wiring, on three kernels: the lab's, `join/`'s and this one. It asks for one reason that is a failure and no
defect, the same class, no new row in the file, and that a bug in a view is still a defect. I turned the failure into
a defect in a throwaway copy, and the test went red there and stayed green on the other two.

```ts
expect(await view("plain")).toEqual(Exit.fail(new Missing({ id: 0 })));
expect(rows(dir, "")).toEqual(before);
```

The kernel's type for `view` still says that it cannot fail, so the test needs a cast. That type is the one line that
is missing if this is to be a promise.

## The smallest code

```ts
let message: { id; at; time } | undefined; // in the process, not in the module
message = { id: entry.id, at, time: entry.body.time }; // in recordFor
const { time, ...handled } = message!; // in runStep: `handled` is Step.CurrentMessage
```

A handler asks with `yield* Step.CurrentMessage` and no cast. A view that asks does not compile.

## What I would do

- Take the message id, held in the process. Move `w-time`'s value there too. Cost: the 16 lines. Sure.
- Decide what time a replay reads before `w-doors` and `w-time` ship together. I would give it the time of the
  replay, since a person asks for it now and every rule about time (a budget, a deadline) is about now. The cost: a
  replay no longer gives what the first run would have given. Fairly sure, not built.
- Give `retry` of a kept answer the id of that answer, so both mends name a thing alike. About one line, not built.
- Say in the guide that an answer step must not make a public id from its message id alone. A mend in the kernel
  is to save the asking message's id with the request. That grows without end for work that asks for itself again
  (a timer), so it needs a thought and not a line.

## Guesses of mine that were wrong

- I put the counterexample to "two patches together" in the shared module value. That is a fault of `w-time` alone,
  which shows as soon as a host runs two processes. The real pair is the time of a replay, which I had not guessed.
- I guessed 4 to 6 lines. It is 16, since I counted types and a named service, and `ids/` had 4 with neither.
- I did not guess the two faults of answer steps, nor the clash of outside ids.
- Right: same id and new place at a replay, all three the same after a kill, the view, and the old refusal for good.

## How sure

Sure of what each test shows: every line above but the "not built" ones is an assertion, on real files with a real
stop and reopen, and `npx tsc --noEmit -p findings/v1` is clean. Sure of the race: 0 against 23 and 99. The exact
23 depends on the machine. Less sure how often a real host would meet it, since the test sends 20 at once to each process.

## What this cannot tell us

- Whether other pairs break a rule nobody wrote down. I looked for rules about time, ids and refusals only.
- `w-sender` is still wiring here, so the sender of a replayed step was not looked at.
- The mended kernel was not run with three or more processes, nor with two owners of one record at the same moment.
- An input that new code no longer has: I read that its replay is one more refusal, and did not run it.
- What a person would expect of a replay. The choice about its time is mine to suggest and the owner's to make.
- The rival. All of this ran on the kernel and on candidate 2's side alone.
- The tests that `join/` lists as changed were not mended here either.

## How to run

From `lab/`: `sh findings/v1/x/join2/build.sh` builds `kernel/` and `message.patch` from `join/kernel`.
`npx vitest run findings/v1/x/join2 --maxWorkers=2` runs this folder.
`sh findings/v1/x/join2/suite.sh out.json <paths>` runs the lab's tests on this kernel, with
`KERNEL=findings/v1/x/join/kernel` on the joined one, and `compare.mjs` lists each test that differs.
