# Wave A of the second window: what each worker does

The owner set a second research window, 07:58 to 09:58 UTC on 25 December 2026. You are one worker in its first
wave. Your name is in your prompt. **Push by 08:27 UTC** by `date -u +%H:%M`. **Hard stop 08:30 UTC**: push what you
have, finished or not. One finished experiment is worth more than two half done.

## Rules for every worker

1. **Guess first.** Make your folder `lab/findings/v1/x/<your name>/` and write `LOG.md` with your guess in a few
   lines: what you expect, and what would prove you wrong. Commit and push to your branch `claude/x-<your name>`
   before you run anything.
2. **Setup.** `pnpm install --frozen-lockfile` at the repo root, `cd lab && npm install`, then
   `node candidates/joined/setup.mjs && node findings/edits/setup.mjs && node findings/author/setup.mjs && node findings/v1/setup.mjs`.
   Run tests from `lab/` with `npx vitest run <your folder> --maxWorkers=2`.
3. **A healthy control.** Show the thing working in the plain case before you break it.
4. **The smallest counterexample.** Look for the smallest input that breaks your own result.
5. **Recovery, repetition, failure.** Close and open again, send the same message id again, and make a step fail.
6. **Keep the suite green.** A test that states a wanted behavior the code lacks is written with `it.fails`.
   `npx tsc --noEmit -p findings/v1` from `lab/` must be clean with your files in it.
7. **Report.** `REPORT.md` in your folder: the answer first. Then the numbers, the smallest piece of code that
   shows it, each guess of yours that was wrong, how sure you are and why. End with what this cannot tell us.
8. Change nothing outside your folder. Copy a file into your folder if you must change it. No product code, no
   paid calls, no outside services. Public repo: no secrets, no personal names, never quote a chat.
   Plain everyday words, short sentences, no em dashes, American English. Format with
   `pnpm exec oxfmt <your paths>` from the repo root, your own paths only.
9. Commit with the attribution lines your session gives you. Push after each finished part. Open no pull request.
   Send no message. Ask no question: decide and note it.

Read first, whoever you are: the two candidates and what is known. `lab/findings/v1/REPORT.md` (sections 7, 8, 11,
12, 13), `lab/findings/v1/late/RESULTS.md`, and the code in `lab/findings/v1/candidate2/` (candidate 2, on the
kernel in `lab/candidates/joined/kalfa/`) and `lab/findings/v1/rival/` (the rival). Read only what you need.

## The tasks

### `join`: every small kernel patch in one kernel

Earlier workers each wrote a patch of 5 to 21 lines in a copy of the kernel: a step that cannot be kept is one
refused record (`w-doors`, 13 lines), a replay that no longer reads is a declared refusal (`w-contract`, 7 lines),
the step's time as the clock (`w-time`, 21 lines), a view with an argument (section 8 of the report, 5 lines), and
the sender as a field of the saved message (`w-sender`, in the wiring). Nobody has put them together. Make one copy
of the kernel with all of them, run the kernel's own tests against the copy (`lab/candidates/joined/`, 155 tests)
and each patch's own tests. Report: do they compose, what conflicts, how many lines in all, which old test changes
its answer and why.

### `read-fail`: a read that can fail with a declared error

On candidate 2 a read's contract accepts `error:` and the code may not fail, and a stranger lost a try to it
(`study/RESULTS.md`). The host turns `null` into `NoNote` by hand (`late/q7-*`). Find the smallest change that lets
a read fail with a declared, typed error that reaches the caller, in a copy of the wiring or the kernel. Count the
lines. Then attack it: a read that fails during a step, after a reopen, on a record from before the change, and
through upstream `RpcClient` (`w-rpc`). Also the other way: make the contract refuse `error:` on a read at compile
time, and say which of the two is smaller and safer.

### `senders`: the first sender across a forward

The saved message holds one name, set by the last host (`w-sender`, `late/q6-*`, `late/review-q6`). The lab has no
real forward. Build the smallest real one: program A takes a message from a person and sends one to program B,
using `w-talk`'s way for one program to send to another. Then compare three designs for B to know the person: one
name (today), a list that each host adds to, and a name the forwarder passes in the payload. For each: can a
forwarder lie, what survives a reopen and a resend, what does replay see. Say which Effect piece carries it best
(look at how `effect/rpc` carries headers and middleware before you invent a field).

### `outside-service`: outside work as a service that a preview can swap

`w-outside/Deploys.ts` imports its worker from a module, so a preview in the same process shares the real worker,
and a rejected preview's work is real (`late/q5-*`, `study/futures/two-futures/`). Change a copy so that the worker
is an Effect service the program asks for, given by a `Layer` when the program is opened. Then: a preview is a copy
of the saved folder opened with a worker that sends nothing. Show a rejected preview with the real recorder at 0,
an adopted preview whose work is then done once for real, and what happens to a job that the preview believed was
done. Find what still leaks: a plain effect in a step, a timer, a second program.

### `undo-result`: Undo and the result of outside work

Undo is blocked for the step that asked for outside work, and a result of that work typed in by a plain input can
be undone, which gave two `ended` events for one run (`late/q8-counter`, `late/follow-q8`). Decide what the right
behavior is and say why. Then compare ways to get it on `../edits/lib/Scoped.ts` and `w-outside/Deploys.ts`, each
in a copy: a state marked as not reversible, an input marked as recording outside work, or a rule in the page.
Count lines, run the 96 Undo tests of `../edits/` against your copy if you change the library, and find the
smallest input that still breaks your best one.

### `undo-rename`: Undo across a rename and a migration

A held Undo is good after new code with the same state, and answers `changed` after a rename of the state alone
(`late/q9-*`, `late/follow-q9`). Find out why in `../edits/lib/Scoped.ts` and the kernel's `renamedFrom`. Try the
smallest mend in a copy so that a rename keeps a held Undo good. Then the hard case: a migration that changes the
layout. There the Undo must not write an old-shaped value. Show what it does, on the saved record and not only on
the outputs. Run the Undo tests of `../edits/` against your copy.

### `listen`: one program hears another, as part of the API

Both Notes authors in the matched study hit the same wall: neither API lets one program listen to another, and
each put that in the host (`study/notes/c2/open.ts`, `study/notes/rival/open.ts`). The rival's host names Brief's
message by the count of notes, so an edit breaks it (`late/q1-counter`). `w-talk` built a first piece on candidate 2. Make it whole for candidate 2: a declared way for Brief to hear the notebook's events, with the cursor saved,
no event twice, none lost across a reopen, and a note edit heard. Rebuild `study/notes/c2` on it in your folder and
run the study's hidden checks and client (`study/notes/first.test.ts` shows how). Count the lines that leave the
host. Then say what the same would cost on the rival.

### `ids`: an id for a thing that survives a move, a copy and a preview

Two tasks with the same words cannot be told apart, a pointer by quote picks a copy (`late/q3-*`, `late/q4-*`), and
an id handed out in a preview clashes with one handed out in the original (`study/futures/two-futures/builder`).
Compare ways for a program to name a new thing: a counter in a state, an id made from the message id that created
it, and a random id. Test each across: the same message sent again, a reopen, a copy of the whole record, a
preview and the original that both create a thing, and Undo then Redo of the creation. Which one has no clash and
no change under replay? What does the kernel already give a step that would serve (the message id, the step's
number)?

### `rival-migrate`: give the rival the kernel's migration, then redo the storage swap

The rival's `Machine.make` keeps its model in one kernel state and passes no migration through, so a stranger had
to keep an old layout readable by hand (`study/notes/maintainer/rival/`, `study/RESULTS.md`). Be fair to the rival:
in a copy of `rival/Machine.ts`, pass the kernel's `migrations` and `renamedFrom` through in the smallest way. Then
make the Notes storage change with it, as the director did for candidate 2 in `study/notes/maintainer/probe/`, and
run the same checks (`study/notes/maintainer/rival/change.test.ts` shows how). Count lines on both sides. Does one
model with one migration read better than candidate 2's state with its own migration? Try a second migration on
top of the first on both.

### `split-res` and `split-notes`: a change that splits the two APIs

The matched study was a tie on two changes of about fifty lines (`study/RESULTS.md`). A tie may only mean the
changes were easy. Your job is to break the tie honestly. For your application (`study/reservations/` for
`split-res`, `study/notes/` for `split-notes`), think of three changes a real owner would ask for that you expect
to be much harder on one API than on the other: one you expect to favor candidate 2, one the rival, one unsure.
Write each in two lines. Then build the one you think splits them most, on BOTH versions, in your folder, from the
authors' builds (`study/<app>/c2/`, `study/<app>/rival/`), with one test that the unchanged client still plays
(`study/<app>/client/run.ts`, `playAcross`) and tests of the new behavior. Report lines, tries and the first wrong
assumption on each side, and whether the split was real. Do the side you expect to lose first.

### `spec-inbox` and `spec-outline`: the spec of a new application for the matched study

The study needs two more applications. Write one, in the shape of `study/reservations/SPEC.md` and for the port
in `study/port.ts`: the same size, inputs, questions, announcements and declared failures, each with its exact
replies, and what must hold after `reopen` and after the same message id is sent again.

- `spec-inbox`: a build inbox. Builds are asked for, a runner outside does them and answers later or never, people
  triage results (take, snooze, close). It must have work that starts outside the program.
- `spec-outline`: an outline. Items in a tree, added under a parent, moved, indented, removed with their children.
  It must have things that are moved and must still be the same thing after.

Write two files and nothing else: `lab/findings/v1/study/<inbox or outline>/SPEC.md`, and
`lab/findings/v1/study/<inbox or outline>/withheld/CHANGE.md`. The second is a change that authors will not see
before they build: one change a real owner would ask for later, written like the bullet list a maintainer gets
(see how `study/RESULTS.md` names the two earlier changes), with a lost reply or a reopen in the middle of it. It
must be possible through the same port with the old client unchanged. Do not build the application. Check the
spec by hand against the port for a reply shape that cannot be expressed. For you the folder rule is these two
files, and your `LOG.md` goes beside the change in `withheld/`.
