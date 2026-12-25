# An author's report on the rival

**The answer.** Yes, I would choose this API for a program with one author, one kind of sender and no timers: Calendar
compiled the first time, read like its examples, and cost no cast. I would not choose it as it stands for a program
where it matters who sent a message, where a rule must hold over the whole program, or where outside work runs side by
side. I am fairly sure of the first half (three programs, 18 tests, all green) and sure of the three faults below (each
has a test).

**The three worst things.**

1. **A handler cannot see who sent a message.** A handler gets the model and the payload (`../rival/Machine.ts`, line 50). So "only a member may say" and "your own message" rest on a `who` that the sender types. Anyone who names
   ada may take back ada's message (`test/room.test.ts`, "`who` is what the payload says").
2. **A rule is a wrapper I write around my own inputs, and it does not hold over the program.** It does not see a
   library's input or an outside answer. With Undo over `items`, a receive is taken back from under a reservation and
   the free count is -5, and the rule never ran (`test/inventory.test.ts`, "With Undo over `items` alone"). The wrapper
   also costs the types: the model and every wrapped payload typed by hand.
3. **Outside work of one name is a queue, and the page cannot ask for anything else.** The kernel has
   `mode: "concurrent"` (`../../../candidates/joined/kalfa/Command.ts`, line 43). The rival's `outside` does not pass it
   on (`../rival/Machine.ts`, lines 56 to 63 and 279 to 286). So a second reservation's timer starts when the first
   has run out (`test/inventory.test.ts`, "Two timers do not run side by side"). I learned it from a test that hung.

**The smallest thing the API cannot say.** One word: `mode: "concurrent"` on an outside command. The smallest idea it
cannot say: "the sender".

## The counts

|                                      | Calendar                                                 | Inventory                                                                                                     | Room                                                                                                                               |
| ------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Lines of the page                    | 134                                                      | 184                                                                                                           | 145                                                                                                                                |
| Of those, working around the API     | 0                                                        | about 30 (rule wrapper, `Stock` type)                                                                         | about 55 (`member`, `ownOnly`, `Chat` type)                                                                                        |
| Casts (`as`)                         | 0                                                        | 2                                                                                                             | 3                                                                                                                                  |
| Payloads typed by hand               | 0                                                        | 4                                                                                                             | 2                                                                                                                                  |
| Models typed by hand                 | 0                                                        | 1 (`Stock`)                                                                                                   | 1 (`Chat`), and Undo's slice in part                                                                                               |
| Times I read `Machine.ts`, and why   | 1: the shape of `Next`, how an output takes its argument | 3: what `onSuccess` may give back (no failure); the `Use` shape for my library; a look for `mode` (not there) | 2: the `Input` and `Use` shapes to wrap Undo; lines 209 to 217, to see that a library input's `error` joins the program's failures |
| Times I read another file of the API | 1 (`Undo.ts`, what `over` means)                         | 1 (the kernel's `Command.ts`, for the queue)                                                                  | 1 (`Undo.ts`, for the slice I had to read)                                                                                         |
| Compile errors                       | 0                                                        | 1, readable but 6 lines long                                                                                  | 0                                                                                                                                  |
| Compile errors I could not read      | 0                                                        | 0                                                                                                             | 0                                                                                                                                  |
| Wanted and not found                 | 4                                                        | 4                                                                                                             | 3                                                                                                                                  |
| Tests                                | 5                                                        | 7                                                                                                             | 6                                                                                                                                  |

All 18 tests pass. `npx tsc --noEmit -p findings/v1` is clean. Each program has tests for plain use, a reopen, the same
message id sent twice, and a failure. The time by the clock was about 5 minutes; the clock here runs slower than the
work, so take the count of tool calls instead: 3 rounds of writing, 2 test fixes, 1 type fix.

## Every stumble, with the line that caused it

### Calendar (`calendar.ts`)

1. **"Undo of a move" cannot be said.** `Undo.use("edits", { over: ["entries"] })` takes back the last edit of the
   key, whatever input made it. There is no `only: ["move"]`. Cause: `../rival/Undo.ts`, the fold, which keeps an act
   for every step that changed a key. Test: "Undo of a move by a held button", last line.
2. **Undo says no event.** The move said `moved`. The undo put the entry back and said nothing, so a reader of events
   thinks the entry is still on day 2. Undo's inputs could give events, but the library does not know my tags. Cause:
   `../rival/Undo.ts`, the `undo` input's `run`, which gives a model and an answer only. Same test.
3. **An output's argument has a type and no schema.** `on("tuesday")` is not refused: it reads as `[]`. The
   declaration lists `on` with its result and does not say that it takes a day. Cause: `../rival/Machine.ts`, lines 97
   to 103: `A` is a type only. Test: "An output's argument has a type and no schema".
4. **No clock.** A handler is pure, so "today" must come in the payload. I did not need it, but "refuse an entry in
   the past" would. Not tested.
5. **The weekly repeat** is one boolean, kept as a rule. All the cost is my own arithmetic. The API was neutral. A
   repeat that ends, or one moved for a single week, would need more of my model, not more of the API.

### Inventory (`inventory.ts`)

6. **The model's type is not given out.** `Machine.model(fields)` gives `fields`, `input`, `output` and `outside`,
   and no `Type`. A helper that takes the model (`held`, `free`, the rule) needs it. I wrote `Stock` by hand
   (`inventory.ts`, `type Stock`). I later saw that `Schema.Struct(I.fields)["Type"]` would do; the examples type it by
   hand too (`../rival/pages.ts`, lines 107 and 187).
7. **A wrapped handler loses its payload type.** `I.input` types the payload of the `run` it is given. Once `run` is
   `neverNegative(...)`, the inner function is typed by the wrapper, so I wrote the payload again, four times. The
   example does the same (`../rival/pages.ts`, line 143).
8. **The one compile error.** `neverNegative((model, payload) => ...)` with two kinds of `Machine.fail` inside:
   TypeScript took `E` from the first and refused the second ("Type 'Short' is not assignable to type 'BadCount'").
   Readable, but it does not say that the fix is to name the type arguments. Fixed at the `reserve` input.
9. **The rule does not cover Undo.** See worst thing 2. With `over: ["items", "holds"]` it is safe, and only because
   `reserve` asked for the timer, which blocks Undo. That is luck, not a rule.
10. **The rule does not cover the timer's answer.** `onSuccess` gives a model and events and cannot fail
    (`../rival/Machine.ts`, line 61). Mine only ends a hold, so nothing broke. An answer that took stock could.
11. **The timer is a queue.** See worst thing 3. Also not found: `retry` and `start`, which the kernel has.
12. **A timer is not a timer.** The wait lives in `run`, in memory. A reopen runs it again from zero (test: "a
    reservation runs out"). So a 15 minute hold lasts 15 minutes from the last reopen, unless I keep a deadline in the
    model and pass it in. There is no clock in the handler to compare it with.
13. **My library's fold reads an untyped model.** `fold: (slice, before, after, step)` gets `Model`, a record of
    unknowns, so the library casts to the page's type (`inventory.ts`, `lowStock`). A library that is general would
    take accessors, as `search` does. The fold itself was easy: 17 lines.
14. **`status: "held" as const`.** One cast, as in the example's `"running" as const`.

### Room (`room.ts`)

15. **Where does "only a member" go?** In a wrapper of mine, `member`, 9 lines, around `leave` and `say`. Cost: two
    payloads typed by hand, type arguments named by hand at both uses, and nothing stops me from forgetting it on a
    new input. The failure is declared on each input by hand too (`error: Schema.Union([NotMember, Empty])`), and the
    compiler does check that.
16. **"Your own" can be said, at a price.** A `Use` is plain data, so `ownOnly` replaces Undo's two inputs with ones
    that take `who` and refuse with `NotYours`. Cost: 36 lines, 3 casts, and my code reads Undo's slice (`done`,
    `undone`, `of`), which is no contract. It worked the first time, which surprised me. It also shows that a page may
    change a library's inputs freely, for good or bad.
17. **`who` is a claim.** See worst thing 1.
18. **Undo is one line of edits for the room, not one for each member.** After bo speaks, ada's button answers
    `changed`, and the next button is bo's, so ada cannot take back her last message at all (test: "Undo is one line
    for the room"). "My last message" needs a different library, or my own input. Cause: `../rival/Undo.ts`, `next`,
    which looks at `done.at(-1)` only.
19. **Search was one line and right**, also after an undo and a redo.

## What worked without a stumble

- One object for a program. Inputs with their handlers, read top to bottom.
- A typed failure: `return Machine.fail(new Overlap(...))`, declared once, checked by the compiler.
- An output with an argument: `(model, day: number) => ...`.
- Events as `[["moved", {...}]]`. Their tags are plain strings: a wrong tag is not a compile error. I did not test what
  it does at run time.
- The same message id twice, and a reopen: nothing to write. All three programs passed these the first time.
- A typed failure keeps nothing. I never had to think about half a write.

## What this cannot tell us

- One author, about five minutes of clock, three small programs. I had read the examples just before, and they were
  written by the API's builder for this API, so my pages follow its grain.
- I did not look at candidate 2, so nothing here says the other design does better on any stumble.
- No measure of speed or of bytes on record. The low-stock fold and the search fold both read the whole model at
  every step.
- I did not test a wrong event tag, a failure that is not declared, a library added to a program with a record, or a
  fold that throws.
- The counts of "workaround lines" are my reading, not a tool's.
- Whether a real sender (stumble 17) belongs in this API or in the layer that delivers messages, I cannot say from
  here. I can only say that the page cannot ask for it.
