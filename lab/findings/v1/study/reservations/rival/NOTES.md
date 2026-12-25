# Notes: reservations on the rival

## First attempt

- It compiled the first time: `npx tsc --noEmit -p findings/v1` printed nothing.
- No first compile error.
- No wrong result in a test. The first test passed on its first run. Two more tests (the race, a bad payload) were
  added after and also passed on their first run.
- Tries: one. So there is no separate `first attempt` commit: the first attempt is the program as committed. Only
  formatting was applied after.

## Counts

- Program: `reservations.ts`, about 85 lines. Port adapter: `open.ts`, about 45 lines. Tests: one file, three tests.
- Casts (`as`): one, in `open.ts`, to read the fields of a failure (`error as Record<string, unknown>`). None in
  the program.
- Payload types written by hand: two, the arguments of the questions `mine` (`{ who }`) and `free` (`{ room }`).
  `holder` takes its argument type from the `Slot` schema. Input payloads were typed by the API.

## Kernel

- I did not open the kernel folder `lab/candidates/joined/kalfa/`.
- I did read `lab/candidates/joined/test/support.ts`, which the kit re-exports, to learn what `exit`, `kill` and
  `said` give. The kit file alone did not say.
- I read no forbidden folder.

## Decisions

- A failure with no fields (`NotHeld`) is given as `{ tag }` with no `data` key.
- An input or question the program does not have gives `failed` with `UnknownInput` or `UnknownQuestion`. A question
  whose argument throws gives `BadArgument`. A payload that does not fit gives whatever failure the kernel raises.
- `hour` is a plain number in the payload, so that `Closed` can answer for `7.5`. The handler checks it is whole.
- Events are read from the saved record with the kit's `said`, so they survive `reopen` with no work of mine.

## What I wanted and did not find

- A way to declare two failures for one input. `error` takes one schema, so I wrote `Schema.Union([Taken, Closed])`.
  It worked, but no example in `pages.ts` shows it.
- The argument of an output has no schema: it is typed by hand and not checked when it arrives.
- A list of events from the program itself. I had to use the test kit's reader of the file.

## Warnings for the next person

- A handler must return no `model` and no `events` when nothing changes (see the repeat claim), or a repeat would
  announce twice.
- `cancel` removes the hold by identity (`hold !== held`). Keep `holdOf` as the one way to find a hold.
- The hours are `FIRST_HOUR` and `LAST_HOUR` at the top of `reservations.ts`. Both `claim` and `free` use them.
- Time was short (about ten minutes on the clock), so the tests are few. Bad question arguments are not tested.
