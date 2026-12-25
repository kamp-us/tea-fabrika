# listen-edit: does the listening library take the hard part out of "edit a note"?

## The answer

**Half of it goes away. The other half only moves, unless the library also does the order.** The hard part of
the change had two halves, both in the host:

- **How Brief hears the notebook: gone**, on both APIs. The host starts one feed and waits for it with one line. No
  copy of the notes in a message, no name made from a count, no third saved folder.
- **How two records' announcements get one order: not touched by `listen/`.** With that library as it is, the
  host needed more new lines than in `split-notes` on both sides (41 against 23, 52 against 13). I moved the order into the library (`inOrder`, about 45 lines).
  It works because the place Brief saves is exactly the fact that the order needs.

Once both programs listen, "edit a note" is an easy change: 24 lines on candidate 2 and 22 on the rival, **none in
Brief** and 2 or 3 in the host. But a build that does not listen yet pays more to start listening than
`split-notes` paid for the whole change: 105 and 112 lines. It is still a tie between the two APIs.

The forged place can be stopped in the library, with about 22 lines and no kernel change.

## The numbers

Lines added / removed against the authors' first builds (`git diff --no-index --numstat`). One line per host that
only moved an import path is taken out.

|                     | candidate 2, `split-notes` | candidate 2, here | the rival, `split-notes` | the rival, here |
| ------------------- | -------------------------- | ----------------- | ------------------------ | --------------- |
| `notebook.ts`       | 18 / 0                     | 36 / 2            | 18 / 0                   | 41 / 3          |
| `brief.ts`          | 5 / 3                      | 41 / 15           | 7 / 12                   | 39 / 17         |
| `open.ts`, the host | 23 / 14                    | **28 / 39**       | 13 / 8                   | **32 / 24**     |
| all                 | 46 / 17                    | 105 / 56          | 38 / 20                  | 112 / 44        |
| tries               | 2                          | 3                 | 1                        | 1               |

- **The host with `listen/` as it is** (my first commit of the builds): 41 / 36 and 52 / 25, with a shorter `retell`.
- **The host's whole length**: 91 lines at first, 100 in `split-notes`, 96 with `listen/` as it is and 80 here on
  candidate 2. On the rival 80, 85, 107 and 88. So the host got shorter on candidate 2 only.
- **The library**: 117 lines before, 181 now, shared by both. That is where the order went.
- **The edit alone**, from a build that already listens (`plain/`, the same `brief.ts`) to one with `edit`:

|               | candidate 2 | the rival |
| ------------- | ----------- | --------- |
| `notebook.ts` | 21 / 1      | 20 / 1    |
| `brief.ts`    | 0           | 0         |
| `open.ts`     | 3 / 2       | 2 / 2     |

The host's lines for the edit are the input's name and the failure's name. Nothing about hearing, nothing about order.

Tests: from `lab/`, `npx vitest run findings/v1/x/listen-edit --maxWorkers=2` gives 119 passed in 5 files.
`npx tsc --noEmit -p findings/v1` is clean. `split-notes/checks.ts` and the study's client and 12 starting checks are
used unchanged. No paid call: 0 dollars.

## The smallest code that shows it

```ts
// brief.ts: Brief says where it had heard up to. It does not count anything.
yield* Brief.emit("matched", { ...answer, heard: yield* State.get(at) });

// open.ts: the host's part of hearing, and of the order.
await now.caughtUp();
events: () => now.brief.run(Listen.inOrder(ears, now.notebook.p, matches)),
```

## What an old record costs

`split-notes/checks.ts` starts from the first builds, whose records hold no `wrote` event. Three things came up.
None shows when you start on an empty folder, so `listen/`'s own tests did not see them.

1. **Old notes are never heard.** The feed carries events, and an old notebook never said `wrote`. The builds of
   `listen/` opened on such a record answer `heard: 0` where 2 is right, with no error. The mend is a `retell` input on
   the notebook that says `wrote` for the next old note, one for each message. The host asks until there is none, under
   fixed message ids, so it runs once in the life of a record.
2. **An empty payload does not drop old keys** (candidate 2). The old `connect` carried `notes`. With
   `payload: {}` in the new contract, the old message sent again is a defect, because Effect's `Schema.Struct({})` keeps
   keys it does not know. A payload with any declared key drops them, which is why `changed` was fine. The mend is one
   odd line: a key that is never sent. Anybody who takes the last field out of an input walks into this.
3. **The rival refuses to open** when Brief had run before, since `listen/`'s new model field is required. That is
   the better failure: it is loud. `Schema.optionalKey` mends it.

## The attacks (`attack.test.ts`, each on both builds)

| Attack                                                              | Result                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Control: the client's whole script                                  | Passes                                                               |
| An edit while Brief is down                                         | Heard once after the open, and not again after the next open         |
| Two edits of one note before Brief hears either                     | Both are announced, the last text wins                               |
| 40 edits and 40 matches sent in groups at the same time, one reopen | Each match fits the notes as they were announced before it           |
| A forged place 1000                                                 | Refused with an error. Nothing is kept, and Brief still hears        |
| A true message read from the record, sent again or changed          | Refused, 4 forms of it                                               |
| A hearing left in the inbox by a killed run                         | Refused, and the feed brings the event again                         |
| Someone stops waiting for the feed in the middle of a hearing       | Nothing is lost                                                      |
| An event with a date in it (candidate 2)                            | Failed with `listen/`'s way to send. Works here, after a 4 line mend |

My first `retell` said all notes in one step. **With 600 notes of 4,000 letters that step was too big to keep, and the
build could not open the record at all**, on each try, since the refusal is saved under the fixed id. One note for each
message mends it (`big.test.ts`): on both builds all 600 are heard. The first open took 2.5 and 3.3 seconds and the
second about 1 second, in one run on a shared machine.

"An edit of a removed note" was not run: neither build has remove.

I broke the code on purpose to see the tests fail: with no `retell` 5 checks fail, with `payload: {}` 1, with no seal
check 2, with the order off by one event 4, and with the seal dropped too early 2. The last one passed at first, twice,
until I made the test slow down the step.

## The forged place

What it takes: the step must tell the feed's message from any other, and the kernel hands a step only the payload. The
smallest form I found puts a seal in the payload and keeps the list of good seals in memory:

```ts
const carried = new Set<string>(); // not exported, never saved
export const byFeed = ({ at, index, seal }: Sealed) =>
  carried.has(seal) && seal.endsWith(`:${at}.${index}`);
// the feed: add the seal, send, and drop it when the step has ended
// `take`: a message that is not `byFeed` dies, so it is one refused message
```

A seal is good only while its own message is on its way. So the saved record, which anyone may read, gives nothing to a
forger. On candidate 2 `take` checks it and the author writes nothing. On the rival the author must write the
check in the handler, and one who forgets it has the old hole.

What still gets through:

- **Host code that starts a second feed** with a notebook of its own making. The process trusts its host, as `w-sender`
  found too.
- **A seal does not name its listener.** A message on its way to one Brief could be copied to another Brief in
  the same run during that moment. I read this in the code and did not run it.
- **A notebook that starts over** is still not heard, as in `listen/`. The seal does not touch that.

The honest place for this is the kernel: an input marked as the feed's own, which `send` refuses from anyone else.
Then no payload carries a seal and the rival's author cannot forget it. I did not build it.

## My guesses

- **Right:** hearing goes away and the order stays. Brief's saved place is enough for the order. Edits while Brief
  is down and two edits in a row are safe. No kernel change.
- **Wrong: "0 to 5 lines in Brief, 1 to 5 in the host".** True only from a build that already listens. I forgot that the
  judge starts from builds that do not.
- **Wrong: "the host keeps about 10 merging lines and loses the rest".** With `listen/` as it is, the host needed
  more lines to read places from the record than it lost on candidate 2, and twice what it lost on the rival.
- **Wrong: "1 try on candidate 2".** It took 3. First I took a step's `cursor` for its place in the record: they
  are two different numbers. Then the empty payload.
- **Wrong: "under 15 lines for the seal".** About 22. A first form was signed by place and stayed good after a
  reopen in the same run, so I dropped it.

## How sure

Sure that the edit alone is small and leaves Brief alone: the two builds share one `brief.ts`. Sure that the order holds,
since the test with 40 edits at once checks every match against the notebook's own record. Fairly sure about the tie.
Less sure about the tries: I built candidate 2 first, so the rival's one try had both lessons already. The brief for
this wave named candidate 2 first and I followed it.

## What this cannot tell us

- Whether `inOrder` is good for anything but two programs. Three programs, or two that hear each other, have no
  single order from one saved place.
- What a stranger would do. The wait before each input to Brief is still a rule the host must remember, and a
  host that forgets it gets an old answer and no error.
- What `retell` costs on a record of many thousand notes. Each open sends all the old ids again to find the end.
- What `inOrder` costs on a long record. It reads all of the notebook's steps at each call, as the first builds did.
- Whether the seal holds when the feed and the listener run on two machines. The seals are in one process's memory,
  and the lab has no such setup.
