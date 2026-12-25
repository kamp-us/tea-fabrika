# q5-counter

Prediction: a rejected preview stays local only for work sent through the preview's own port.
I expect a break when the preview's work reaches the real recorder by a path the preview does not wrap (a fork, a captured sender, or work started before the reject).

## What I ran

Command, from `lab/`: `npx vitest run findings/v1/late/q5-counter` (file `counter.test.ts`).

Before it, the brief's setup, plus one more step the brief does not name:
`pnpm install --frozen-lockfile --filter ./kalfa/ledger...` from the repo root. Without it the import failed with
"Cannot find package 'fast-sha256'" from `kalfa/ledger/src/EntryId.ts`.

## What I saw

1 test, 1 passed. The test asserts the break, so a pass means the wanted behavior does not hold.

The smallest input that breaks it is one move: `save { text: "pay rent" }` in a preview of proposal B
(`study/futures/two-futures/skeptic/proposalB.ts`), on an empty folder, then stop the preview and delete its folder.
The recorder of real requests holds `["pay rent"]`: 1 request, not 0.

My prediction was too careful. No fork, captured sender or timing is needed. The plain path breaks it: the save step
calls the recorder directly, and a reject only drops the folder. The study's own replay already says the same
(`builder/REPORT.md` answer 3: 1 request from preview B).

## What this cannot show

It cannot show whether a preview that holds outside work until adoption would keep the count at 0, since no such
mechanism exists in the lab code I ran.
