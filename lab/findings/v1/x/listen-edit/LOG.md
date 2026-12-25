# Log of `listen-edit`

## The guess (08:23 UTC, before any run)

I have read the reports of `split-notes` and `listen`, not yet their code.

- **The host's hard part shrinks, and half of it stays.** Two things were hard. How Brief hears the notebook goes
  away: no copy of the notes in a payload, no saved `handed` folder. How two records' announcements get one order
  stays, because listening says nothing about it. I guess the place Brief saved can serve as that order, so the
  host keeps about 10 merging lines and loses the rest.
- **Lines.** With the library already there, "edit a note" costs about 20 lines in each notebook, 0 to 5 in
  Brief, and 1 to 5 in the host. `split-notes` paid 13 (rival) and 23 (candidate 2) in the host.
- **Tries.** 1 on candidate 2 and 1 on the rival, since both builds of `listen` are known.
- **Attacks.** An edit while Brief is down is heard after the open. Two edits of one note before Brief hears end
  on the last text, and both are announced. The place that is one count of steps will be enough for the order.
- **The forged place.** The smallest cure is that the feed's input takes a sender's name that only the feed can set.
  I guess under 15 lines, and that a check inside the listener's step is enough, with no kernel change.

What would prove me wrong: the host does not get shorter than in `split-notes`; Brief must change for the edit
to be heard; an order of announcements that differs from `split-notes/checks.ts` in some race; or a forged place
that still gets through the closed input.

## What came (08:30 UTC)

- Try 1 on candidate 2: 9 of 25 checks failed. I had used a step's `cursor` as its place.
- Try 2: 1 of 25. An old `connect` sent again was "another content", because an empty payload keeps old keys.
- Try 3: green. The rival after it: green on try 1.
- With `listen/` as it is, both hosts grew. The order went into a copy of the library, with a seal on the input.
- The first seal was signed by place alone. It was still good after a reopen in the same run, so I replaced it
  with a list of seals that are good only while their message is on its way.
- Broken on purpose: five ways. One mutant passed twice before the test was sharp enough.
- The guess was half right. The report says which parts were wrong.
- Late find: `retell` in one step could not open a record of 600 long notes. It now says one note for each message.
