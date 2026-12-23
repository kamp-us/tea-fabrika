# @kampus/measure

How this repository's work moves: how long merged pull requests took, where that time went, and what each open one waits
for. The words are in the [glossary](./GLOSSARY.md). It is private to this repository and runs on your own computer.

```sh
pnpm measure delivery --json --refresh                 # read GitHub, then answer
pnpm measure delivery --json                           # answer from the saved file, with no network
pnpm measure delivery --json --window 7d
pnpm measure delivery --json --from 2026-12-22T08:00:00Z --to 2026-12-23
```

The answer goes to standard output and everything else to standard error. It needs `gh`, signed in. The page comes in a
later pull request.

It ends 0 when it answered and 1 when not. **0 does not mean that the answer is fresh:** a read that failed or stopped
early leaves the older answer in place. Standard error then says from when it is and how old, and that newer work is
missing. A script reads `read.at` and `read.lastTry.failed` instead.

## Reading the answer

- `DeliveryAnswer` in [`src/Delivery.ts`](./src/Delivery.ts) is its whole shape. Times are UTC, lengths are minutes.
- `null` means unknown. `unknown` counts each gap and names the pull requests behind it.
- A total such as `queue.tries` leaves out the pull requests in its gap, so with a gap above 0 it may be too low.
- `window.covered` is false when the file reaches over only a part of the window. `window.holds` is that part. When it is
  null the file holds none of it, and everything about merged pull requests is null too.
- `read.lastTry.failed` says why the last read stopped early. The answer then comes from what was whole.

```sh
# The open pull requests that nobody moves
pnpm --silent measure delivery --json | jq '.open.pullRequests[] | select(.waitsFor == "nobody") | {number, since, url}'

# Where the time of merged work went
pnpm --silent measure delivery --json | jq '.parts[] | {part, share}'
```

## The read

`--refresh` asks one question at a time and saves pieces that are whole. The first piece is the open pull requests and
every merge since the last read. Older days follow, one by one, when the window needs them. The last hour of merges is
read twice, since GitHub's search can lag.

After more than a day without a read, the days in between are read first, and each is saved when it is whole. A read that
spends its points goes on from there the next time. Until then the answer stays the old one, and `read.at` says from when.
After more than 7 days without a read it starts again from the newest day and drops the older ones, also those within
`measure.keep`. A window that needs them reads them again.

| On 23 December 2026                          | GraphQL points | Time |
| -------------------------------------------- | -------------- | ---- |
| One busy day, 130 merges, from an empty file | 106            | 46 s |
| Six more days, 250 merges                    | 184            | 74 s |

Settings are in the `[measure]` table of `.kalfa/kalfa.toml`, or in the environment, as `KALFA_MEASURE_MOST_POINTS`.
[`src/Settings.ts`](./src/Settings.ts) has each one and its default. The budget protects an account that others share.

The one file is `~/.kalfa/measure/delivery.json`, for its owner only. It holds numbers, titles, links, times, check names
and results. It never holds a comment, a description, a person's name or the token. Delete it to start again.

## What it cannot tell

- Who is working, or for how long. Time open is not agent hours.
- Which ticket a pull request was for. Most say "part of", so **tickets a merge closed** leans to small tickets.
- Work before a pull request opens, and pull requests closed without a merge.
- A build that was canceled before its required check began, or whose commit a force push took away.
- When a check was run again. The time from its build's first start to its last end counts as **checks running**.
- Which commit a review read, when its text names several or none. That was 26 of 338 answers on the trial day.
- The machine wait of a build whose jobs `check.yaml` no longer has.

## Tests

`pnpm exec turbo run test --filter=@kampus/measure`. The laws draw a story, tell it in GitHub's own JSON, and compare
the answer with the story. `Store.integration.test.ts` writes a real file and runs in main's scheduled run.
