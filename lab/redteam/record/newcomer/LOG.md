# Log

## Before starting
- Read MODEL.md and Notes.ts. README points to REPORT.md, state/Store.ts and state/laws.ts; out of bounds, not opened.
- Not in the README: where `Store` and `Process` are imported from (guess: state/index.ts and program/index.ts), whether
  `Store.layerMemory` is a value or a function, and what the undo inputs are called and take.
- The README had already told me a handler may not wait and to use a command, so my task 2 plan is a command from the start.

## Task 1: tags
- Plan from the "Add a field to a saved value" row: `tags` with `withDecodingDefaultKey`. The table speaks of saved values
  and events, not of inputs; I guess the same works for the `save` input (senders of the old message still send `{ text }`).
- Guesses on imports and `Store.layerMemory` as a value were right first time.
- **Failed compile 1.** I used the defaulted `Tags` for the input too: `Property 'tags' is missing in type '{ text: string; }'
  but required in type '{ readonly text: string; readonly tags: readonly string[]; }'` at `send("save", { text })`.
  Clear about what, not about why: `send` wants the decoded type, so the README's recipe for a new field, used on an
  input, breaks every TypeScript sender (at run time the same test passed, both tests green). README has nothing on
  adding a field to an input. Fix, from knowing Effect: `Schema.optionalKey` on the input and `tags = []` in the handler.
- Undo's inputs are not named in the README. I guess `undo` and `redo` with `{}`; trying it.
- Second try compiles and passes. `undo` with `{}` was a right guess, and it takes back an old-program step from the new
  program. Task 1: 1 failed compile, 0 failed runs.

## Task 2: titles
- Tried first: a `Command` (README told me so, nothing else tried). `save` keeps the note at once without a title and
  asks; the answer's step puts the title in. `title` is an optional field, so older notes stay readable.
- Decided on failure: `run` retries twice, gives up on a call after 10 s, and then the note stays, untitled, with an `untitled` event that gives the
  reason. Saving must not depend on somebody else's service.
- Guess: `mode: "concurrent"`, else ten quick saves wait 20 s for the last title.
- **Failed compile 1 and failed run 1.** My mistake in Effect, not the library's: `Property 'TaggedErrorClass' does not exist
  ... Did you mean 'TaggedClass'?` (the hint is wrong, the class would not be an error). It set off about 18 errors. One of them blamed the
  wrong place: `uses` said `"a command or library says this, and the program's events do not list it"` although `events`
  listed everything. I would have chased that one if I had read it first; it also does not name the event. README never shows how to define a
  typed error, though its command example uses `WorktreeError`.
- Fixed with `Schema.TaggedError` (Effect's guide says so).
- **Failed compile 2.** Tags.test.ts did not provide `Titles`: `Type 'Titles' is missing the following properties from type
  'Scope'`. Expected and useful: `Process.make` now needs what `run` needs, as the README says.
- **Failed run 2.** `ask waits for the title`: `Test timed out in 20000ms`, nothing more. The message told me nothing.
  Suspect my test: the clock moves two seconds before the forked `ask` has started the work. Probing.
- Found: it was my test. The forked `ask` had not begun when the clock moved, so the work started at second 1 and ended at 3.
  On a real clock `ask` took 2.0 s. The README says nothing on testing with a test clock.
  A wait for the fork before moving the clock fixes it.
- Slip with vitest, not the library: `--disable-console-intercept <path>` swallowed the path, so for two minutes I ran every
  test in lab/ by accident, the other folders' tests too. I stopped it and read none of its output.
- Probing edges next (undo then redo while the title is under way, undo of an archive with a title in between, a defect
  in the service, the old program on new data).
- Runs green (failed compiles 2, failed runs 2 up to here), but the probes found **a bug in my solution that no error message told me about**:
  archive a note while its title is under way, and afterwards `undo` answers `cannot-undo ... reason: "overtaken"`, for the
  archive and then for the save as well. The title's step wrote the same state value after the archive did. It is an event, not a failure,
  so it is easy to miss. The README says undo takes back "everything it set off", and nothing about an answer that
  arrives late and blocks it.
- Also: undo, then the answer, then redo leaves the note untitled for good (I dropped the answer).
- Old program on new data: refused, `Is this older code?`. Good message. No way back to the old version, though.
- Same id sent again with other tags: `IdReused`, as documented.
- A defect in the service (`Effect.die`): no event, the note just stays untitled. Looking at what `ask` and a restart do.
- What a defect in `run` does (probed with the first solution): `ask` still had no answer after 5 minutes of test clock,
  while the service was called 9 times (again and again, with a growing wait it seems), and 9 more after a restart. Nothing
  was said in the events. The README does not mention it. I now turn a defect into a `TitleError`.
- Fix for the undo bug: the title moves to a state family of its own, `titles`, and is joined to the note on reading.
  Adding a new state to saved data needed nothing. Both undos work now.
- **Failed run 3.** I also tried to keep the title of a note whose saving was undone, so that redo would bring both. The assertion
  showed `notes: []`; a probe said `nothing-to-redo`. So a command's answer that writes a state after an undo empties the
  redo list, and the note could not come back at all. Not in the README. Went back to dropping that answer: redo then brings
  the note untitled, which is the smaller loss.
- Probe: the title of note 2 landing between an undo and a redo of something on note 1 also gives `nothing-to-redo`. I left this.
- Task 2: 2 failed compiles, 3 failed runs (one was the wrong Effect name, one my test's clock, one a wrong idea about redo).
  Passing runs hid the real bug (undo blocked by a late title); only a probe I thought of myself showed it.

## Questions the README did not answer
1. How to add a field to an input. The recipe for saved values makes the field required for senders.
2. The names, payloads and answers of Undo's inputs, and that `cannot-undo` and `nothing-to-redo` come as events.
3. How an answer that arrives late works with undo and redo. This one bites.
4. What happens when `run` dies. It is run again and again, silently.
5. How to test: imports, `Store.layerMemory`, the test clock.
6. How to ask for titles for notes that already exist (perhaps `start:`, which runs at each start; not tried).

## What I am unsure of in my solution
- A title that lands between an undo and a redo empties the redo list, even for another note.
- Save, undo, answer, redo: the note is back and never gets a title. Nothing asks again.
- An `untitled` note stays untitled; there is no input to try again. Old notes get no title.
- Retries inside `run` are not saved: a restart starts at the first of three calls again. The service can be called twice for one
  note after a kill, and I do not pass it `request.id`, since the given `suggest(text)` has no place for it.
- `concurrent` has no limit that I know of: a hundred saves may be a hundred calls at once.
- `Note.title` is filled on reading only. Code that reads the `notes` state directly sees no title and must read `titles`.
- Tested with the store in memory only, not SQL. Old data was one small journal.

## What I would warn a colleague about
- Do not let a command's answer write to a state value that an undoable input also writes. Give it a state of its own.
- Turn defects in `run` into typed errors, and give every call a time limit.
- For a new field on an input use `Schema.optionalKey`, not the default recipe.
- Once the new program has saved, the old one is refused: there is no rolling back.
- When `events do not list it` appears at `uses`, look for an earlier error first.
