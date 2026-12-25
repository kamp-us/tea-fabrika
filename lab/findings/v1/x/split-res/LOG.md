# split-res: log

## The guess, written at 08:04 UTC before any run

Three changes a real owner of room reservations would ask for:

1. **Order of holds (I expect candidate 2 to win).** Every hold must carry a required number `seq`, the order it was
   made in, and a new question `oldest {room}` gives the hold made first. Holds saved before the change must get
   their `seq` from their place in the old list.
2. **Swap (I expect the rival to win).** One input `swap` lets two people exchange two slots, all or nothing, with
   two `freed` and two `claimed` in a fixed order. A step that is one returned value should make this plain.
3. **A question that can refuse (unsure).** `holder` of an hour outside 8 to 17 must answer `Closed`, not `null`.
   A read on candidate 2 may not fail, and the rival's reads are plain functions the host calls.

I build change 1 on both, the rival first, since I expect it to lose there.

What I expect: candidate 2 does it with one migration on the `holds` state, about 15 changed lines, 1 try. The
rival has no migration hook, so the old layout must stay readable by hand (an optional key or a union), about 25
lines, and its first try fails when new code opens an old folder in the client's `playAcross`.

What would prove me wrong: the rival needs no more lines or tries than candidate 2, or candidate 2's migration
fails across the switch while the rival's hand-kept layout passes. Then the split is not real.

## What happened

- The guess above was committed at 08:02 UTC by the clock, not 08:04 as its heading says. I wrote the time by guess.
- The rival, done first: 1 try. 5 of 5 tests green on the first run.
- Candidate 2: 2 tries. The first failed one test: an old folder, every old hold canceled, then a new claim got
  `seq` 1 and not 4. My new counter state `made` starts at 0 in an old folder, and I had read the top number from
  the holds that are left. The mend is 2 lines in `cancel`.
- Then the attacks in `attack.test.ts`: the plain way (a required `seq`, nothing else) and a switch back to the old
  code. All four refuse to open, with a message that names the key.
- Decided without asking: `seq` never repeats, and an old hold's `seq` is its place in the old list.

## A second guess, 08:05 UTC, before the second change

A second layout change on top of the first: holds are saved by room, `{ [room]: [{ hour, who, seq }] }`, with no
new behavior. A folder from the first build and a folder from the first change must both open. I expect the split
here: candidate 2 adds one migration (about 10 lines, 1 try), and the rival's `current` must read three layouts
and cannot drop the old key `holds` from its one model (about 20 lines, a failed try). Wrong if the rival is again
within a few lines and no try behind. The rival first.

## The second change, what happened

- The rival, first: 2 tries. Try 1 failed the client at switch point 0: `free` answered `BadArgument`. The three
  old questions still read `holds` from the model, and it is now empty or missing. `tsc` shows it as 3 errors. I
  had run the tests before the type check.
- Candidate 2: 1 try. One migration, and the reads go through one `load`.
- 34 tests green, `tsc` clean, at 08:06 UTC.
