# said: a kernel call for "every announcement so far"

**Yes, it is a small call: `process.said(from)`, 34 lines added and 10 removed in two kernel files. The kernel's own
suite says the same on the copy: 155 pass, 2 skip. The hand-made door runs on it with no test kit and passes the
judge, 129 of 129. I would put it in the kernel, but the case is one of tidiness and not of need: a library of 42
lines gives the same answers in all 9 attacks, at the price of using `process.store`, which the kernel marks
internal.**

The kernel was closer than the three reports said. It has `process.events` (public, no places, never ends) and
`process.store.said(after)` (places, internal, never ends). What was missing is an end.

```ts
const { events, next } = yield * process.said(from); // from 0: all of it. Then said(next): only what is new.
// events: [{ at: 4, index: 0, tag: "wrote", saved: { n: 3 }, event: { _tag: "wrote", n: 3 } }]
```

A place is the number of saved steps that were read. Every step takes one, also a silent one, a refused one and an open.
`at` and `index` name one event for good. The patch is [`said.patch`](./said.patch), the copy is `kernel/`.

## The finding I did not look for: the judge passes a wrong door

My first version gave each event only as the program reads it, as the public `events` does. All 129 checks passed.
Then I compared the door with the test kit on eight kinds of event (`forms.test.ts`). **Six of eight came out
different**: an option, a bigint (no JSON at all), a `NaN` (became `null`), plain text (became
`{"0":"a","1":"b","2":"c"}`), a list, and an event with a `_tag` of its own, which lost its name. The study's
programs only say plain fields, so no check could see it.

So the call also gives `tag` (the name today) and `saved` (the form on record), and the door sends those. All eight
then agree. **The text, list and `_tag` faults are in the lab kernel's public `events` stream today**, and in the `event`
field of my call, which reads events with the same code. I left that alone.

## The numbers

| Thing                                   | Before                                   | After                                        |
| --------------------------------------- | ---------------------------------------- | -------------------------------------------- |
| Kernel, lines added and removed         |                                          | `Process.ts` 26, 5. `Store.ts` 8, 5          |
| Kernel's suite on the copy              | 155 pass, 2 skip                         | 155 pass, 2 skip                             |
| The judge, candidate 2                  | 129 of 129                               | 129 of 129                                   |
| The door's `events`                     | 2 lines, reads the file past the program | 4 lines, asks the process                    |
| The door's whole file                   | 56 lines and the test kit                | 76 lines and no test kit                     |
| `listen/`: the body that carries events | 24 lines                                 | 24 lines, simpler ones                       |
| `listen/`: its 36 tests                 | 36 pass                                  | 35 pass, 1 changes its answer for the better |

**What it removes for a door** is the dependence, not lines. The door is 20 lines longer because the test kit had been
opening the program for it, which is 24 lines and nothing to do with `said`.

**What it removes in `listen/`** is logic, and no lines: the "read until this place" logic, the lookup of renamed events, and the walk over
steps. What stays on internals: the live loop, which needs to be told when something new was said. A place on
`process.events` would be the next piece. The kernel's `Connection.ts` reads `store.said` in the same way. I did not
change it.

**The changed test** is "a forged place far ahead makes Brief deaf for good, with no error anywhere". Now the next
`caughtUp` dies with "p has not reached the place 999".

## The cost

`node findings/v1/x/said/measure.ts` from `lab/`. 10,000 steps, one small event each, SQLite on this machine. The median
of 15 reads, from two runs.

| Read                                     | From the first | The last 10   | At the end |
| ---------------------------------------- | -------------- | ------------- | ---------- |
| The test kit, straight from the file     | 22 to 25 ms    | always all    | always all |
| `said`                                   | 234 to 260 ms  | 0.4 ms        | 0.1 ms     |
| The library                              | 242 to 260 ms  | 0.7 to 1.0 ms | not timed  |
| The ledger's read alone, nothing decoded | 223 ms         |               |            |

So a full read is about 10 times slower than the kit, and nearly all of that is the ledger's own read, not this
call. On 1,000 steps a full read is 22 ms. A caller that keeps `next` pays almost nothing. A door that asks for everything
each time, as the study's port does, pays the full price each time.

## The attacks (`attack.test.ts`, each on the kernel call and on the library)

| Attack                                           | What happens, the same on both                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Control, and `said(next)`                        | All, then only what is new. The same events as on the disk                                     |
| A reopen between two calls                       | Nothing twice, nothing lost. Places stand                                                      |
| The same message id again                        | Nothing is said again                                                                          |
| A step that failed, and one that was refused     | Its events are not there. It takes a place                                                     |
| A step that died                                 | Its events are not there. The copy has stopped and still answers                               |
| An event today's code cannot read                | In its place, `event` is `Unreadable`, `saved` is the old form. A renamed one has its new name |
| A copy that was taken over                       | Answers with the truth, with what the newer copy said                                          |
| A place beyond the end                           | A defect that says so, at once                                                                 |
| -1, 1.5, `NaN`, infinity                         | A defect at once. On the kernel call the text is a raw schema error, hard to read              |
| 200 messages while a reader asks again and again | Every event once, in order                                                                     |

**The smallest input that still breaks it**: a process that starts over in an emptied folder and has already said as
much as before. The place then exists, so nothing is refused, and the first events are missed in silence. The test of
this in `listen/` still pins the silence. A place is a number, and does not say which record it counts. The kernel
has a mark for that (`log.born`), and a place that carried it would close this. Not built.

## Kernel or library

The kernel, for three reasons. A library must use `store`, and must know how the kernel names and reads
events. It must also remember to ask for the end first, since a read at the end otherwise waits for ever. And four
places read this record already, each in its own way: the kit, `Listen.ts`, `Connection.ts` and `events`.
The cost is one more public word and 34 lines. **Against it**: before the run I wrote that a library with the same
answers in no more lines would mean no kernel change is needed. It has the same answers in 42 lines against 34, so
that test is nearly met. If the kernel's owner would rather make `store.said` and `store.place` public, the library
is enough.

## My guesses that were wrong

- **15 to 25 lines**: 34, about half of it words and types.
- **10 lines less in `Listen.ts`**: none. The shorter reading was paid back by a line that remembers what was read.
- **A library of 15 lines**: 42 with its comments.
- **2 to 5 times slower than the kit**: about 10 times. I blamed the decoding of events. It is the ledger's read.
- **The form of the events would make the judge fail**: it was wrong and the judge passed.
- **"No test kit in the door"**: my copy still loaded it, through a helper imported from the old door. Every test
  passed. Only the timing script, which runs outside vitest, fell over it. The helper is now copied in.

Right: the suite, the taken-over copy, silence from failed and dead steps, defects for bad places, the live loop.

## How sure

Sure of the answers in the attacks and of the suite. Fairly sure that it belongs in the kernel, about 3 to 1, for the
reason above. Sure that a door must send the saved form.

I also ran 750 older tests (`w-*`, `test/`, `late/`) on the copy: 740 pass, 2 skip and 8 fail. The same 8 fail on the
lab's kernel as it is, and `late/RESULTS.md` already names them. The rest of `study/` and `x/` was not run on the copy.

## What this cannot tell us

- One process on one SQLite file. No remote ledger was tried, where a full read costs trips over a network.
- There is no limit on the answer. All events are held in memory at once, and 10,000 small ones is the most I ran.
- `saved` is the form on record, so an event from before a field was added goes out without that field. No client
  was asked to live with that.
- The door on upstream's server (`../door-rpc/`), `../listen-edit/` and the rival's door were not moved to the call.
- Who may read what was said is not asked anywhere here.
- One agent, one run. Nobody else has attacked it. No paid call was made: 0 dollars.

## Run it

From `lab/`: `npx vitest run findings/v1/x/said --maxWorkers=2` (157 tests). For the kernel's suite on the copy:
`sh findings/v1/x/said/suite.sh <json out> candidates/joined`. For the listening tests:
`LISTEN=1 sh findings/v1/x/said/suite.sh <json out> findings/v1/x/listen/`.
