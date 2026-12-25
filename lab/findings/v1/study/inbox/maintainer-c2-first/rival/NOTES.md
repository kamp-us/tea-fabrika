# Notes: the change on the rival's version

## The answer

- The unchanged client works at every point of its script: 41 switches (after 0 to 40 moves), 41 pass.
- `changeChecks`: 65 of 65. That is 9 checks of the change and the 56 starting checks after a switch.
- `startChecks` on my version alone: 56 of 56.
- Tries: 1. The first run passed everything, 162 of 162. `tsc` was clean too. That state is the commit
  `first attempt, rival`. The program did not change after it.
- This was my second version of the same change, and I had read the checks. I carried the design over from the first.

## My first wrong assumption

I expected a new key of the model to start from `init` when the saved record does not have it, as a new state does on
candidate 2. It does not. `Machine.ts` fills in a missing key only for a library's slice, not for the author's own keys.
The author's notes warn of this ("old saved records will not have it"), and I read `Machine.ts` to be sure, so no red
check came of it. I took the default away in a throwaway copy to see: 49 of 163 tests fail, and the program answers
`Stopped`. The type check stays clean.

## Size

- Lines, the author's folder against mine: `inbox.ts` +98 -14, `open.ts` +3 -3.
- Of these, 5 lines on each side are only paths, since my folder is one level deeper: 2 in `inbox.ts`, 3 in `open.ts`.
  The change itself is +96 -12 in one file.
- Files the change needs: 1, `inbox.ts`.
- Touched outside the program: nothing. `open.ts` has new paths only. No library, no API.

## What I did

- The same design as on candidate 2: a second key of the model, `earlier`, holds the outcomes before the newest attempt.
  It has a decoding default of `{}`, for records from before the change.
- `heldByOther` no longer asks that the state is `taken`. See "a trap" below.
- `attempts` is written in two places: `outputs`, and the table `questions` that `open.ts` checks.
- The rest (which attempts are `Stale`, who may close) is as in the notes of the first version.

## A trap that no check catches

The author's `heldByOther` was true only for a build in the state `taken`. That was right: before the change, only a
taken or closed build had a holder. After `again`, a `waiting` build can have one. With the old helper, a stranger may
close a build that someone holds. The spec says `NotYours`. I put the old line back in a throwaway copy: all of the
tester's checks and the client still pass, and only the test I added fails. That test is the last one in `change.test.ts`.
I added it after the first attempt.

## What I read outside the author's folder, and why

- `lab/findings/v1/rival/Machine.ts`, in full: the API. I read it for one question above all, what happens to a saved
  model that has no `earlier`.
- `node_modules/effect/dist/Schema.d.ts`, one search: the exact name of the decoding default.
- I had read the spec, the port, the client, the checks, the test kit and parts of the kernel for the first version. I
  did not read `rival/pages.ts`, `Undo.ts` or `Others.ts`.

## What the author did

- Helped: the warning in the notes that an old record will not have a new field. It named the one real risk.
- Helped: the note that a question is added in two places. Without it I might have found out from a red check.
- Helped: "How to change it" on top of `inbox.ts`, and one file for the whole program.
- Hurt: `heldByOther`. Its name says who holds the build, and its code also asks for a state.
- Hurt a little: `result` wrote the state `ready` as a fixed word, as on candidate 2.

## Four kinds of trouble

- A missing feature of the API: the author's own model keys have no "fill in from `init` when missing". Slices of
  libraries do. A schema default does the job, but nothing in the API points to it, and leaving it out is not a type
  error. Second: a question's argument has no schema, so the shape is written twice.
- An awkward API: the names and shapes of announcements are not checked where a handler gives them. I misspelled
  `asked-again` in a throwaway copy: `tsc` was clean and 7 tests failed. The same slip on candidate 2 is a type error.
- An author's mistake: none in the starting behavior. `heldByOther` was right for the spec the author had.
- A wrong check: none found. One gap: the one above.

## What this cannot tell

- How a stranger does who meets the rival first. See the report.
- It does not test a change that must rewrite saved data. Mine only adds.
