# The reservations client

**40 moves.** One day for Ada, Ben and the front desk, in [`script.ts`](./script.ts). Moves are numbered from 0.
It has 3 `reopen`s (9, 21, 35) and 6 `resend`s (10, 11, 17, 20, 36, 37), 5 of them after a `reopen`.

## What it covers

- `claim`: `ok`, `ok` again for a slot you hold, `Taken`, `Closed` for hour 18 and for hour 9.5.
- `cancel`: `ok`, `NotHeld`, `NotYours`.
- `holder` (a name and `null`), `mine` (two rooms, in order), `free` (full, one hour left, empty).
- `claimed` and `freed`, and that a failed input and a claim again announce nothing.
- The same id again: right after, after a `reopen`, and after the world changed (move 20: `m2` was `Taken` by Ada,
  Ben holds the slot now, the reply must still be `Taken` by Ada).
- Holds and announcements over a `reopen`.
- The last free hour: the desk fills oak, Ada and Ben both claim hour 17, Ada first.

## What the spec leaves open, and what the client does there

- **The fields of `NotHeld`.** None are named. Move 15 compares only the name.
- **The order of an object's keys.** Never compared. Replies are compared by value.
- **How rooms are ordered in `mine`.** "By room" names no rule. The script uses `elm` and `oak`, which sort the same
  way under any plain rule.
- **A claim again: does it announce?** The spec says it "changes nothing", and `claimed` is "once for each new hold".
  I read that as no announcement, and move 8 pins it.
- **The last free hour, "whatever the order".** A script is one order. It sends Ada first. The other order, and two
  claims at once, are for the tester.
- **Not used, since the spec is silent:** the same id with a different payload, an unknown input or question, a
  cancel on a closed hour, a payload with a missing field, extra fields in a reply.

## Where a second implementation could force this client to change

- **Extra fields.** An `ok` or an announcement with one more field (a time, an id, a sequence number) fails here,
  since the spec gives the exact fields. This is the most likely break after a change.
- **`NotHeld` with `data`** is fine. A new name for it is not.
- **`Closed` data.** The script expects the hour as sent (`9.5`, `18`). A program that rounds or drops it fails.
- **`mine` and `free` as lists.** Their order is compared. `events` order is compared too.
- **`holder` of a free slot** must be `null`, not a missing `ok`.
- **A thrown error** in place of a `failed` reply counts as a difference.

## What ran

`npx vitest run findings/v1/study/reservations/client/` from `lab/`. [`mine.ts`](./mine.ts) passes, `playAcross`
passes at every cut, and three broken copies fail at moves 20 (does not keep the reply of a failed input), 8 (announces a claim
again) and 12 (loses announcements over a reopen).

## What this cannot tell us

It does not test two claims sent at the same time, or the second order of the last-hour race. It was run only on my
own small program, so a reading of the spec I share with it would not show.
