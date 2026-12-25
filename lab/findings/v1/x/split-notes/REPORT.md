# split-notes: does "edit a note" split the two APIs?

**No. The split was not real.** I guessed that editing a note would be much harder on the rival. It took one try
and 38 new lines on the rival, and two tries and 46 new lines on candidate 2. The change is still a tie, and the
small difference goes against my guess. The hard part of the change is the same on both sides and sits in the
host, where neither API helps: how Brief hears the notebook, and how two records' announcements get one order.

## The three changes

1. **Edit a note** (guess: favors candidate 2). `edit {id, text}` changes a note, announces `edited {id}`, fails
   `NoNote` or `Empty`. Brief must match on the new text, and `edited` must sit in order with `matched`.
2. **A question that can be refused** (guess: favors the rival). `note {id}` gives the note or fails `NoNote`. A
   read on candidate 2 may not fail, so the host turns `null` into the failure by hand.
3. **Pin a note** (unsure). A flag on each note, pinned ones first. Both must read a record in the old layout.

I built change 1, the rival first, since I expected it to lose.

## The numbers

Lines against the authors' first builds (`git diff --no-index --numstat`), with the lines that only moved an
import path taken out (5 on the rival, 4 on candidate 2).

|                      | rival added / removed | candidate 2 added / removed |
| -------------------- | --------------------- | --------------------------- |
| `notebook.ts`        | 18 / 0                | 18 / 0                      |
| `brief.ts`           | 7 / 12                | 5 / 3                       |
| `open.ts` (the host) | 13 / 8                | 23 / 14                     |
| all                  | **38 / 20**           | **46 / 17**                 |
| tries until green    | **1**                 | **2**                       |

Tests: `npx vitest run findings/v1/x/split-notes --maxWorkers=2` gives 51 passed and 3 expected fails in 3 files.
On each side: the unchanged client across the change at 8 swap points (`playAcross`), 5 checks of the new
behavior, and the tester's 12 starting checks on the changed build. `npx tsc --noEmit -p findings/v1` is clean.

The 5 new checks (`checks.ts`, the same file for both): a control with no edit, an edit that search, notes and
Brief all see with the announcements in order, a refused edit that keeps and announces nothing, the same edit and
the same `changed` sent again around two reopens, and a record made by the first build that the new build opens.

## What the change really costs

`naive.test.ts` adds `edit` to the notebook, passes it through the first build's host, and touches nothing else.

| the naive build                    | rival | candidate 2 |
| ---------------------------------- | ----- | ----------- |
| Brief hears the edit               | fails | **passes**  |
| `edited` is announced in its place | fails | fails       |

So candidate 2's first build did hear the edit for free, as I guessed: its host hands Brief the whole list under
the message id. The rival's host names the message by the count of notes, and its Brief only adds notes it does
not know. But the mend on the rival is small, and it makes Brief shorter:

```ts
// rival/open.ts: the name is the count of announcements, not of notes
const seen = said(join(dir, "notebook")).length;
await listener.send(`hear:at:${seen}`, "hear", { notes, seen });
// rival/brief.ts: the whole list replaces what Brief knew
run: (_, { notes, seen }) => ({ model: { notes, seen }, answer: { heard: notes.length } }),
```

The order of announcements cost the same idea on both: Brief records how many of the notebook's announcements it
had heard, in place of how many notes. On a record from before the change the two counts are the same number,
since every old announcement was a `saved`. So neither side needed a migration. The rival added one optional key
to its model (`seen`). Candidate 2 added one optional key to a payload, and its host had to keep reading the old
shape of its own `handed` files, which is where its extra 10 host lines went.

## My wrong guesses

- **"The rival needs about 40 lines and 2 or more tries, candidate 2 about 20 lines and 1 try."** Wrong on both.
  Rival: 38 lines, 1 try. Candidate 2: 46 lines, 2 tries.
- **"The rival has no place for `edited`, since its host rebuilds `saved` from the model."** Wrong. The rival
  writes its events to the same record as candidate 2, so the host can read them with the same `said`.
- **"A new model field on the rival means trouble with an old record."** Wrong here. `Schema.optionalKey` was
  enough, since the old meaning of the count still held.
- **First wrong assumption on candidate 2:** that the host passes the input's name through. It had
  `exit("save", ...)` written out, so my first `edit` saved a new note. One line, found by the first test run.
- **First wrong assumption on the rival:** none that cost a try. The count-of-notes name was known before
  (`late/q1-counter`), so I did not walk into it.

## How sure

Fairly sure that this change does not split them: both builds pass the same 25 checks, and the line counts are
within 8. Less sure about the tries. One person built both, the rival first, so the second build had the design
already. That favors candidate 2, and it still took one more try, but one try is a small number.

A fair worry: I knew the rival's trap before I started. A stranger would likely lose one try to it. That would
make it 2 tries each, still a tie.

## What this cannot tell us

- Whether changes 2 or 3 split the APIs. They were not built. Change 3 with a layout that the old meaning does
  not cover is the better bet for a real split, since the rival passes no migration through.
- What a stranger would do. One worker who had read both builds wrote both sides, in one sitting.
- Anything about a design where one program listens to another as part of the API. Most of the cost here was in
  the host on both sides, so that missing piece, not the two APIs' differences, is what this change measures.
- Whether the count of announcements is a safe name under a step that announces nothing or announces twice. No
  such step exists in Notes, so no test here tries it.
