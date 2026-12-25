# Follow-up on question 2

Guess, before any run: no. A step that reads `waits` and writes nothing saves nothing, so the first version opens
the folder again.

## What I found by reading

No input of the program reads `waits` from its default in a step that writes nothing
(`lab/findings/v1/study/reservations/maintainer/c2/program.ts` lines 84 to 122):

- `claim` never reads `waits`.
- `cancel` reads `waits` only after its checks pass, and then always writes `holds`.
- `wait` reads `waits`, then writes it, unless the person is already in line. That one branch (line 91) reads and
  writes nothing, but it needs an earlier `wait` that wrote the line.

So the question cannot be asked through the program's inputs. The nearest case is `wait` twice by the same person,
in `follow.test.ts`. It cannot split the two readings, since the first `wait` already saved a value that is not the
default.

## The run

Command, from `lab/`: `npx vitest run findings/v1/late/follow-q2/`

Not run. The hard stop left four minutes in all, less than the install and the four setup scripts need. The test
file is written from reading only and may not even load.

## What this cannot show

It cannot show whether a pure read of `waits` saves the state: no input does one, and nothing here was run. The
guess stays a guess. A test that calls the kernel below the program, with a step made by hand, would be needed.
