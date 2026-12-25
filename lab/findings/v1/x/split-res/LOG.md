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
