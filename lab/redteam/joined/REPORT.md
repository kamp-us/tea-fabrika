# Second opinion on the joined kernel

**Done.** Checked at `835830c` of `claude/lab-k-joined`, the final one. 24 failures, each a test in `breaks/` that passes while the failure is there.

## Verdict

**Yes, I would build Kalfa's programs on this kernel, and not yet put data on it that matters. About 70% sure.** The step is sound: I could not lose, double or halve one. The join is real, and it is simpler than its
parts. What fails is again around the step, where saved data and new code meet, and this time the **one queue** adds its own faults.

**Five things to close first,** in this order:

1. **A process is locked for life to its first arguments** (`A1`, `A2`). Construction may touch no service, so a setting comes in through `args`, and `args` may never change. A new price, or a release that adds one argument with a
   default, refuses every process there is. The refusal names no way out. This is the price of the rule "nothing too early", and the report does not say it.
2. **One bad message ends a process, and the ways out are shut** (`Q1`, `Q2`). The report says that such a message stops the process at every open. It does not say that the natural cure is refused: a tighter schema cannot open, because that
   message waits, and the text says to let the old code finish it, which dies of it. `abandon` waits in the same queue, behind the message that kills.
3. **An old copy can kill the new one** (`Q3`). An idle old copy finds out within a second that it was replaced. Until then it takes messages in and says that they are safe. One that the new code does not know stops the new copy, after its start was
   checked and accepted, and the new code does not open again until old code has handled it.
4. **`B5` is still there with much saved data** (`B5b`). With two real processes and 5,000 saved values, the new copy did not get in until the old one had finished. Each lost claim reads every saved value again.
5. **A host's permission does not see all outside work** (`S1`). A watcher may ask for a command, and no other watcher sees it. For a product where people grant rights to agents, this is a hole and not a detail.

**Against the others.** Better than construction alone: I accept 14 of my 25 old faults as truly gone, and most went by leaving a part out. Against `record`, it adds what the product promises (an accepted input that is safe without its sender, the older
copy ended, the product's own store) and pays with items 2 and 3, which a kernel without an inbox cannot have. I did not run tonight's new attacks on `record`, so I cannot say it would do better on the rest.

**What would change my mind:** if `args` cannot be opened up without letting services back into construction. Or if a way to skip a message turns out to need a second queue.
Or if the next attack finds five faults of this weight again.

## The table, row by row: do I accept "closed"?

My own 25 faults, from `lab/redteam/construction`.

| | It says | I say | Why |
| --- | --- | --- | --- |
| `B1`, `B4`, `B6` | closed | **accept** | Closed by the type and by refusal, and not by a patch |
| `B2` | closed | **half** | True for a plain state after a step that is kept. Not for a family's member (`D1`), and not when the first step fails (`D2`) |
| `B3` | closed | **accept** | The time is in the request, so there is nothing to read too early |
| `B5` | closed | **no** | Closed for my test's words, a slow construction. The same failure is back through the check (`B5b`) |
| `U1`, `U3`, `U4b`, `U8` | closed | **accept** | `cannotUndo` with a reason, and the next undo goes on, is better than my own mend |
| `U2` | half | **weaker** | A watcher can also write the program's own state this way, unseen by permission and by undo (`S2`) |
| `U5`, `F1`, `L3` | open | **agree** | Honest rows |
| `U6` | half | **weaker** | "Opened and did nothing" is not so for a release that has a timer: its request is saved at the open, and the old code is locked out (`D4`) |
| `U7` | closed | **accept** | Constructed once for each open |
| `U9` | closed | **no, for lists** | Closed for one value. On a list, undo takes back another note's change and says `undone` (`U9b`) |
| `U10` | closed | **half** | At the start, yes. While two copies live, no (`Q3`), and the advice can be impossible to follow (`Q1`) |
| `F2` | closed | **accept** in construction | The owner form lets it back in (`W4`) |
| `F3`, `L1`, `L2`, `O1`, `M1` | closed or holds | **accept** | `M1` is closed in the best way: there is no middleware |
| `M2` | does not apply | **accept** | |

I read the ports from `record` and `component` and ran them, and did not go through them case by case. They are other checkers' tests.

## Your questions

**"Construction can read nothing, wait for nothing and touch no service."** For what goes through the kernel, true, and it does end `B1` to `B6` as they were. Three things it does not mean:
- *It can act.* Anything that is over at once runs, in a look at a change that is then declined, and in a refused start (`A3`). The text of `look` says that nothing outside is asked "since construction cannot".
- *It can read a setting,* with Effect's `Config`, and it compiles (`A4`). That may be the best answer to `A1`, if it is allowed on purpose.
- *A handler can reach a host's service* with `Effect.serviceOption`, which asks for nothing in its type (`A5`). It needs a host that leaves the service in the context it starts the process with.

**The owner form.** It holds as far as its tests go, and it is thinner than what I proposed. `Owned.of(Notes)` in two files makes two owners, so a clash is not seen and the state of the other file is a defect at first use (`W2`), and the guard against a
late file does not see it (`W3`). A state of the wrong owner compiles, and because of the one queue, its first use ends the process at every open (`W1`). In construction that needs a handle carried out by hand. Two programs that share a state hold.
**This lowers my own number: I said 60% for the owner form over construction. On this kernel, where construction has lost its faults, I now say construction, about 65%.** What the owner form still has is a page closer to today's.

**One queue.** What blocks it: any defect, in a handler, in the step of an answer, in a timer's step or in a host's watcher. Then everything stands behind it: inputs, answers, timers, `retry` and `abandon`.

**`Step.after`.** A watcher that refuses holds well: a refused undo and a refused answer can both be tried again. Three gaps: work a watcher asks for (`S1`), writes with `Step.apply` (`S2`), and a step that ends in a typed failure, which no watcher
sees. So `RateLimit.steps` with 2 an hour let 7 wrong pins and the right one through (`S3`).

**`Process.look`.** It wrote nothing in any case I tried, and the strict check stays strict. A decline is free. What it cannot promise is that nothing changes after it (`Q3`).

**`State.rename` and the advice.** The rename is good, and reaches timers and limits. The advice is wrong in three cases:
- *Two libraries of one kind renamed at once* (`N1`): both refusals name the same new name.
- *Followed, it can cross them in silence* (`N2`): an author takes the first line, finds the second by what is left, and the note counter goes on from the user counter. A number is given twice.
- *Old code over newer data* (`N3`) is told to add a default or to write a migration, and not that newer code may have written the field. The migration it asks for drops the field.

**First values.** Yes, the old fault comes back, for what is only shown: a view says 1 for a year, and 100 after a release that changes the default (`D3`). The report says that views may differ. For what a step has read and kept, it does not come back.
I think the trade is right, since a value that no step ever read has decided nothing.

## Every counterexample

"Mended" means closed by [`mends/mends.patch`](./mends/mends.patch), about 24 lines in and 5 out. With it the author's tests still pass, 115 of 115, without the shared suite and the kills, which I did not run on it.

| | What it shows | Kind |
| --- | --- | --- |
| `A1` | A changed setting refuses the process for good | **On the join:** no service in construction, and arguments for life |
| `A2` | A new argument with a default refuses every process | Small. Mended: read the first arguments with today's schema |
| `A3` | Construction acts at once, in a look too | On the model. The text should say so |
| `A4` | `Config` can be read in construction | A choice to make, not a fault by itself |
| `A5` | `Effect.serviceOption` reaches a host's service from a handler | Small, not built: give a step a context without the host's |
| `Q1` | The cure for a bad message is refused because of it | **On the join.** A missing part: a way to set one message aside |
| `Q2` | `abandon` waits behind the answer that kills | **On the join.** The same missing part |
| `Q3` | The old copy's message kills the new copy | **On the join:** steps are fenced, and the inbox is not. A missing part |
| `S1` | A watcher's request passes permission unseen | Small. Mended by refusing such a request, which ends the step as a defect. A better one shows it to all |
| `S2` | A watcher writes the program's state with `Step.apply` | Small. Mended |
| `S3` | A typed failure is shown to no watcher | A missing part |
| `D1` | A family's first value is another at each read, twice in one step too | A choice that the option's text denies |
| `D2` | A first value told in a failure is not the one that is kept | On the model: a failed step keeps nothing |
| `D3` | A shown first value changes with a release | The price of `U6` |
| `D4` | A timer locks the old code out at the open | A missing part, or a line in the README |
| `N1`, `N2` | The advice names one new name for two libraries | Small. Mended: no guess when there are two |
| `N3` | Old code is told to migrate newer data | Small, not built: say it when the extra is a field |
| `W1` | A wrong owner ends the process | Small in types, as `emit` asks for its program. Not built here |
| `W2`, `W3` | Two calls of `of`, two owners | Not free. One owner for each program broke the author's 4 tests, which make two versions of one program |
| `W4` | A name that construction refuses shares a family member's value | Small. Mended |
| `B5b` | A busy old copy keeps the new one out, with much saved data | **Half mended:** 5,000 values open in 0.4 to 0.7 seconds. 20,000 still do not. The cure is to check only what is new |
| `U9b` | Undo, put back, takes back another note's change | A missing part: undo must see that steps passed without it, and let go of what is older |

## What I could not break

- **The step, with a cut after a write is kept and before anybody hears.** C1 to C7 at 5 seeds, and 12 deeper places at 2 seeds: 1,440 cuts, no seed failed. The disk is the author's with the cut moved, and the adapter is the author's own, so this is not an independent one.
- **The author's runs, repeated here:** the 115 tests that are not kills, all 7 properties of the shared suite, all 33 kill tests, and the real `SIGKILL`s with two real processes. All pass.
- A new copy beside a busy old one with 100 saved values: in at once.
- Refused undo and refused answers, two owners with one shared state, looks that write nothing.

## What this cannot tell us

- **How `record` stands against these 24.** I did not run them on it.
- **How often these happen.** `Q3` needs a message in a window of up to a second. `B5b` needs thousands of saved values and an old copy that never rests.
- **Whether an author would fall into `N2`.** I followed the advice by hand. No agent did.
- **Cloudflare, several machines, a year of use.** SQLite on one machine, one evening.
- **I am not neutral on the owner form or on my own 25 faults.** I wrote both.

## Run it

```sh
pnpm install --frozen-lockfile      # at the root
cd lab && npm install && node candidates/joined/setup.mjs && node redteam/joined/setup.mjs
npx vitest run redteam/joined/breaks                                   # 10 seconds
npx vitest run redteam/joined/conformance --testTimeout 120000         # the shared suite, cut after each call
node redteam/joined/busy-measure.ts 5000 3 1 5000                      # B5b, with numbers
cp -r candidates/joined redteam/joined-mended && patch -p1 -d redteam/joined-mended -i "$PWD/redteam/joined/mends/mends.patch"
```
