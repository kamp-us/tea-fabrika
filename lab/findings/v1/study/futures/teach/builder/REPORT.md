# Teach a move by doing it once: builder's report

## The answer

On this input the dream does not beat a plain keyboard macro on the counts. Replay by position got 3 of 6 right
with no wrong edit. Replay by name got 3 of 6 right and made the only wrong edit of the study: it lost an item.
Replay by name with refusal got 2 of 6 right, made no wrong edit, and asked a person 4 times.

What the demonstration really bought is small and exact: the person did not have to write the names down. The
recorder read `inbox`, `book the room` and `today` off the screen while the person clicked. After that, the taught
move is the same thing as a saved input `move { item: "book the room", from: "inbox", to: "today" }`. If the
program already has that input, demonstration adds nothing to it. Confidence: high for this input, low beyond it.

## The source and its real mechanism

**Not read in this session.** Step 1 asked for a primary source. Both hosts were refused by this session's network
rules (`www.gnu.org` and `acypher.com`, HTTP 403 from the proxy), and no copy of the Emacs manual is on the
machine. So nothing below is checked against the source today. It is from memory and must be read as unverified.

- The source I meant to cite: GNU Emacs manual, node "Keyboard Macros"
  (<https://www.gnu.org/software/emacs/manual/html_node/emacs/Keyboard-Macros.html>).
- The mechanism, as I recall it: a keyboard macro is a saved sequence of keys. Running it feeds the same keys to
  the editor again, from wherever point is now. It keeps keys, not meaning. It has no idea what was selected or
  why. If a command in it fails (a search finds nothing, a motion hits the end), the macro stops there, and what it
  did before that stays done.
- A macro can still carry some meaning if the person types it in: a search for `book the room` inside a macro
  is a selection by text. The system does not do that for you. The person must think of it while recording.

Someone with network access should check those three lines against the manual before this report is relied on.

## Where the demo goes beyond the source

| Step in `teach.ts`                                                      | In a keyboard macro?                                   |
| ----------------------------------------------------------------------- | ------------------------------------------------------ |
| Record the five steps as given, by position                             | Yes. This is level a.                                  |
| Stop at the first step that fails, keep what was done                   | Yes (from memory). Levels a and b.                     |
| Note what each selection held (the label, the item's text)              | **Beyond.** The recorder reads the list, not the keys. |
| Replay by what was held, first match (level b)                          | **Beyond.**                                            |
| Refuse when a name is missing or there twice (level c)                  | **Beyond.**                                            |
| Change nothing at all when refusing (level c)                           | **Beyond.** A macro has no undo of its own half-run.   |
| Say "already done" when the demo's end state is already there (level d) | **Beyond**, and beyond the three levels asked for.     |

The rule of the generalization, in one sentence: **a selection means the one section with that label, or the one
item with that text inside the selected section; never a position.** No model, no guessing.

Level d's rule, in one sentence: **if the text that was cut is already the last item of the one section that was
pasted into, do nothing and say so.**

## The counts

Run `node findings/v1/study/futures/teach/builder/replay.ts` from `lab/`. It prints every list before and after.

| Variant              | a: by position | b: by name, first match    | c: by name, refuses | d: c + "already done" |
| -------------------- | -------------- | -------------------------- | ------------------- | --------------------- |
| control              | right          | right                      | right               | right                 |
| order                | refusal        | right                      | right               | right                 |
| duplicate label      | right          | right                      | refusal             | refusal               |
| target removed       | refusal        | refusal                    | refusal             | refusal               |
| target moved already | refusal        | refusal                    | refusal             | right no-op           |
| renamed              | right          | **wrong edit** (item lost) | refusal             | refusal               |

| Level | Right moves | Wrong edits | Refusals | Right no-op | Person steps in |
| ----- | ----------- | ----------- | -------- | ----------- | --------------- |
| a     | 3           | 0           | 3        | 0           | 3               |
| b     | 3           | 1           | 2        | 0           | 3               |
| c     | 2           | 0           | 4        | 0           | 4               |
| d     | 2           | 0           | 3        | 1           | 3               |

A person steps in after every refusal and every wrong edit. "Right no-op" is: nothing changed, nothing needed to,
and the move said so.

Three calls I made as judge, since the input does not settle them:

1. **duplicate label.** The first `today` is the one from the demonstration, so a move into it counts as right.
   Level b gets it by luck of order. Had the empty `today` been added first, b would make a wrong edit.
2. **renamed.** The input says `now` is the old `today`, so the right outcome is the item at the end of `now`.
   Level a gets it, because the position did not change. If you judge instead that nobody can know, a's move
   becomes a wrong edit (a: 2 right, 1 wrong) and c's refusal becomes the right answer.
3. **A macro that stops before any edit counts as a refusal.** It did say it could not. But it said "no item 2",
   which tells the person nothing about the move.

## The smallest wrong edit of each level

- **a: none on this input.** That is luck. In `order`, section 1 is `later` and has one item, so "item 2" fails
  and the macro stops. Outside the input (a test, not in the counts): give `later` a second item, `call home`, and
  level a moves `call home` into `today` and says "done".
- **b: `renamed`.** It cuts `book the room` from `inbox`, cannot find `today`, and stops. The item is in the
  clipboard and in no section. One item lost. This is the worst outcome of the study, and it came from the
  "smarter" level. Selecting by name without checking first is more dangerous than position here.
- **c and d: none.** They check every selection before the first edit and hand back the list untouched.

## Where the dream broke

1. **Half-runs.** A recording is a list of steps, and steps can fail in the middle. Naming things is not enough.
   The move must be all or nothing. That is not a demonstration idea. It is a transaction.
2. **Refusing is wrong for "target moved already".** Levels a, b and c all say "could not find `book the room`".
   The list is already right. Doing nothing is right, but the move does not know that, so a person comes to look
   at a list with nothing wrong. A recording holds how, not what for. Level d fixes it only by reading a goal
   back out of the steps (cut X, paste at end of Y, so "X is last in Y"). That works for this one shape of move.
   It is the start of writing the meaning down, which is what a typed input does on day one.
3. **Refusal costs.** Level c is the only safe level and also the one that asks a person most (4 of 6). In
   `duplicate label` and `renamed` a person would have been fine with what the cruder levels did.
4. **Names are also positions.** A label is where a thing sits in name space. Rename it and the by-name move is
   as lost as the by-position move is after a reorder. Only a stable id survives both, and the demonstration
   steps in the input select by number, so the recorder never sees an id unless the list hands it one.
5. **One demonstration cannot say which part is the variable.** "Move `book the room`" or "move the last item of
   inbox" or "move whatever is selected"? All three fit the one demo. The rule here picks the first, always. A
   move that works on a different item needs a second demonstration or a person to mark the slot. So "teach by
   doing it once" teaches one constant move, not a move with a parameter.

## What it needs from Program v1

**Nothing new.** I read `lab/findings/v1/candidate2/kalfa.ts`: a program declares typed inputs (an RPC group),
each sent with a payload and kept as a step on record.

- A move taught once is a saved input with its payload: `move { item: "book the room", from: "inbox", to: "today" }`.
  Level c is that input's handler: look up each name, refuse on zero or two matches, else do it in one step.
- All or nothing comes free if the handler is one step. The recording had to earn it with a check-first pass.
- "Already done" belongs in the handler, as an answer of the input (`moved`, `already there`, `not found`,
  `ambiguous`). It should not be guessed back out of recorded clicks.
- Replay twice is the message id's job: the same id sent again must not move a second item. I did not test this.

What is left for demonstration to add when inputs already name things by meaning: **only the filling in.** Doing
it by hand is a way to fill the payload without typing names, and to learn which input fits. That is a front-end
feature: watch the person's edit, offer "save this as `move {…}`?". It asks nothing of the program API. One
thing it does ask of the product: the screen must know the label and text behind each click, which any screen
drawn from the program's state already does.

## What this cannot tell us

- Whether people like teaching this way, or trust a move they taught. The actors here are scripted.
- Whether the mechanism I named for the keyboard macro is exactly what the manual says. I could not read it.
- Anything about Pygmalion. I did not study it.
- How often real lists get reordered, renamed or doubled. Six variants, one each, picked by the study, are not
  rates. The level order could flip with a different mix.
- Moves with a parameter, moves across programs, or lists edited by someone else during the replay.
- What the skeptic's saved command scored. I expect it matches level c or d, since they are the same thing.
