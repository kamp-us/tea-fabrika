# Notes: the outline on the rival

Plain facts for the study.

## The first attempt

- It compiled the first time. `npx tsc --noEmit -p findings/v1` gave no error in my files. It did print two errors
  in `findings/v1/x/ids/Things.ts` (TS2379, `CurrentStep` is not assignable to `never`). That file is not mine and I
  did not open it.
- No test gave a wrong result. My three tests passed on the first run. One try.
- The first attempt is the commit `first attempt`, as it was.
- After it I probed odd calls through the port (an input that is not declared, a payload that does not fit, a
  question that is not declared). They gave a failure whose data was a dump of the schema problem. I changed
  `open.ts` so that these give `Refused` with a short reason, and added a fourth test. That is the only change.

## Counts

- Lines of the program: 49 (`tree.ts`) + 139 (`program.ts`) + 51 (`open.ts`), 239 in all. Tests: 104.
- Casts (`as`): 1, in `open.ts`, to name the shape of the saved events (`body.events`), which `rows` gives as
  untyped JSON.
- Payload types written by hand: 3. The arguments of the questions `item`, `children` and `path` are typed in the
  `read` function by hand, because an output has a schema for its result only, not for its argument. The `Item` type
  in `tree.ts` is also by hand (it repeats the schema of the model), so that `tree.ts` needs nothing of the API.
- The kernel: I opened one file under `lab/candidates/joined/`, and it is `test/support.ts`, not the `kalfa` folder.
  The kit re-exports it, and I needed to know what an opened copy offers (`exit`, `kill`) and what shape `said` and
  `rows` read from the file. I did not open `kalfa/`.
- I read no folder that was off limits.

## Decisions

- The tree is one flat list. Each item names its parent. The order of siblings is their order in the list. So `at`
  is never saved, it is counted, and positions can have no gap.
- A removed item is gone from the model. The next id is a counter of its own, so ids are never used twice.
- `move` takes `at`, `id` and `under` as any number, not as whole numbers, so that `at: 1.5` gives `NoPlace` and an
  id like `1.5` gives `NoItem`, as the spec says, and not a refusal of the payload.
- The announcements are read from the record on disk (`rows`), not kept a second time in the model.
- A message sent again is answered by the kernel from the record. The program does nothing for it.
- A `move` to the same place still makes a step in the record (the API has no way to answer and keep nothing), but
  the model is the same and nothing is announced.
- `Empty` has no fields, so its reply has no `data` key.
- Not in the spec, so I decided: an input or a question that is not declared, or a payload that does not fit, gives
  `failed` with the tag `Refused` and `{ problem }`. A question with no argument is read as `{}`: `item` and `path`
  then give `null`, `children` gives `[]`.
- `close` kills the copy, the same as the first half of `reopen`. Nothing is lost: every step is on disk before its
  answer.

## What I wanted and did not find

- A typed way to read an output with its argument from an opened program. The `start` helper in the test does it by
  reading the whole model and calling `machine.read`. I copied that.
- A schema for the argument of an output. A wrong argument is not refused. It reaches `read` as it is.
- A way to open and ask a program outside a test. `kit.ts` imports `afterEach` from vitest, so `open.ts` works only
  under vitest.
- A typed list of the announcements. I read `body.events` from the rows of the file, by the shape `said` shows.
- A helper that turns a failed exit into the tag and fields of the failure. I wrote `failed` in `open.ts`.

## Warnings for the next person

- A new failure must be added in three places: its class in `program.ts`, the `error` of its input, and the
  `DECLARED` set in `open.ts`. If you forget the last, the port says `Refused`.
- The `error` of an input is not checked against what `run` returns in any way I could see fail. I did not test what
  happens when `run` fails with a class that is not in `error`.
- `tree.ts` trusts its caller: `place` does not check for a loop or a bad position. The checks are in `move`.
- `pathTo` and `below` walk the list again at each level. Fine for a small outline, slow for a very large one.
- The whole model is saved at each step.
- The events have one schema for `added` and `moved` (`Placed`). If one of them must change, split it.

## What this cannot tell

- I do not know the hidden checks, so the choices under "not in the spec" may not match them.
- The two crossing moves were sent at the same time in one process only. I did not test two copies on one folder.

## The end

- Branch: `claude/study-outline-rival`.
- Commit: the one named `outline on the rival: refusals, notes` at the tip of the branch (after `first attempt`).
- My own tests: 4 of 4 pass. `tsc` is clean for my files.
- The two hardest things: (1) finding how a program is opened, asked and read, since that lives in the test kit and
  its support file and not in the API; (2) turning what comes back (an exit with a tagged error, rows of the file)
  into the port's `Reply` and events, with no helper for it.
