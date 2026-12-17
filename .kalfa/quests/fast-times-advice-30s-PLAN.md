# Fast times: flag plain test files over 30 s, keep 20 s as the goal

Today's CI tooling, serving both versions. Ticket https://github.com/kamp-us/tea-fabrika/issues/2507, the "advise, at
which bar" part only. Read at main `bd07486` (R2's fix, https://github.com/kamp-us/tea-fabrika/pull/2782, has landed).

**The call is the chief of staff's (a lane, not the owner's words), 75% sure; the owner may overturn it.** The doubt:
D3's 20 s is the owner's number, and flagging at 30 s means a file between 20 s and 30 s gets no "yes" in the table. The
count line still says how many files are over 20 s, so the goal does not drop out of sight.

```text
Vitest reports --> pick (unchanged) --> measured files --> filesTable
                                                            |- count line: N over 30 s (flagged), K over 20 s (the goal)
                                                            |- gap line: why the flag is at 30 s, with the measured rates
                                                            '- table: ... | Tests' seconds | Over 30 s
```

## Problem and scope

`.github/ci/fast-times.ts` flags a file "Over 20 s" when its tests took over `BUDGET = 20` (D3's budget). The measure in
https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468 (335 `check.yaml` runs, 2026-11-29 05:22 to
2026-11-30 09:20 UTC, 16,452 measured rows over 556 files) found 20.1% of those flags are runner noise. The design
reference (`.agents/skills/plan/references/design.md`, "A check that can block needs its false alarms measured first")
allows up to 10% for advice. At 30 s the rate is 6.6% and the flag still names 42 of the 44 slow files.

So: keep 20 s as D3's stated goal, flag at 30 s, and say the gap in the table itself.

In scope: `.github/ci/fast-times.ts` and `.github/ci/fast-times.repo.test.ts`.

Out of scope: any workflow file (another lane owns CI workflows; the `fast times` step stays `continue-on-error`, so it
stays advice), the run tables, `pick`, blocking, and per-package slow-file tickets (D3's other half).

## How others do it

- **Google, CACM 2018** ("Lessons from Building Static Analysis Tools at Google"), the source the design reference
  cites: a check people see as noise gets ignored, so advice keeps its false alarms under about 10%. The bar here is
  set from our own measure against that number, not from a tool default.
- **Google SRE workbook, "Alerting on SLOs"** (https://sre.google/workbook/alerting-on-slos/): the target (the SLO) and
  the alert threshold are two different numbers. An alert fires on a level chosen for precision, so a page means real
  trouble, while the target stays where it is. That is this plan's shape: goal 20 s, flag 30 s.
- **Erlang/OTP `os_mon`**: `memsup` raises its alarm at a watermark (`system_memory_high_watermark`), a set level that
  is separate from how much memory a node aims to use. The alarm's level is tuned to stay quiet on normal swings.
- **Vitest 5.1.2** (the version in `pnpm-lock.yaml`) has `slowTestThreshold` (in `node_modules/vitest/dist/config.d.ts`):
  one number that marks a test slow in the reporter. One number is the maker's default; we keep two because the goal
  and the flag answer different questions (where we want to be; what is worth a person's look now).
- **The Elm answer**, data first: the numbers are data with a source, kept in one place, and the table is a view of them.

**Call: two numbers, the goal unchanged, the flag at 30 s (the lane's call, 75% sure).** Why: it meets the advice bar
and keeps 42 of 44 slow files named. Cost: two slow files (median over 20 s, rows mostly under 30 s) lose their "yes";
the count line's 20 s count and the seconds column still show them.

## The shape

```ts
/** D3's budget for one plain test file at fast depth on CI, in seconds: the goal. */
export const BUDGET = 20;

// Where the table flags a file, in seconds. Measured on 335 check.yaml runs, 2026-11-29 05:22 to 2026-11-30 09:20 UTC,
// 16,452 measured rows over 556 files (cache-replayed rows dropped). A false flag is a row over the bar for a file
// whose median is at or under BUDGET. At 20 s: 1,216 flags, 245 false, 20.1%. At 30 s: 694 flags, 46 false, 6.6%,
// still naming 42 of the 44 files with a median over 20 s. The design reference's bar for advice is 10%.
// Source: https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468
// The lane's call (not the owner's), 75% sure; the owner may move it.
export const ADVICE = 30;

/** The measure behind ADVICE, as the table states it; each number's source is the comment above. */
export const MEASURED = {
  runs: 335,
  atBudget: "20.1%",
  atAdvice: "6.6%",
  named: 42,
  slow: 44,
  source: "https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468",
} as const;
```

Sketch: `MEASURED` may stay unexported if the law reads the line text directly; the build picks. Rates stay strings,
as measured and rounded, so the table never re-rounds them.

`filesTable` keeps its signature. Under "Measured on", the count line and a new gap line, then the table:

- Count line: `3 of 41 files measured this run whose tests took over 30 s (import and setup not counted), flagged as
  advice; 7 took over D3's 20 s budget, the goal for one plain test file.`
- Gap line: `D3's goal is 20 s; this table flags at 30 s. At 20 s, 20.1% of flags were runner noise, over the 10% bar
  for advice; at 30 s, 6.6% were, and the flag still named 42 of 44 slow files ([measured on 335 runs](<source>)).`
- Header: `| File | Package | Tests' seconds | Over 30 s |`, cell `yes` when `seconds > ADVICE`.

Both counts, one column. **Call (mine, 80% sure):** the table shows both counts but flags only at 30 s. Why: the 20 s
count tracks the goal and lets the next false-alarm measure read it from the same line; a second "Over 20 s" column
would put the noisy flags back into every row, the thing this change removes. Cost: a reader sees a file at 25 s only
by its seconds.

Both bars are strict, as today: a file at exactly 30.0 s is not flagged; at exactly 20.0 s it is not counted.

The header comments at the top of both files change "the files over D3's budget counted" to say both counts and the
flag.

## One value traced through

A PR run measures four files: `a` 12.0 s, `b` 20.0 s, `c` 24.5 s, `d` 31.2 s.

1. `pick` keeps all four (each task missed the cache); unchanged.
2. Over `ADVICE` (30): `d` only. Over `BUDGET` (20): `c` and `d` (`b` is on the bar, not over).
3. Count line: `1 of 4 files measured this run whose tests took over 30 s ..., flagged as advice; 2 took over D3's 20 s
   budget, ...`
4. Gap line, as above, the same on every run.
5. Rows, slowest first: `d` `31.2` `yes`; `c` `24.5` empty; `b` `20.0` empty; `a` `12.0` empty.

## Laws

Every law is a test: the text the table writes is what is checked, so no type or lint holds it. Each plant is run once
on `fast-times.ts`, undone, and named in the commit body, as the test file's header says.

| Law                          | What it holds                                                                                                                                                                                                    | Kind           | Inputs                                                   | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                          |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FT2 (changed)                | The files table has one row per file; its last column says `yes` only over `ADVICE`; the count line counts files over `ADVICE` and, separately, over `BUDGET`; the gap line is there; the left-out line as today | test, property | generated: (g-) (g=) (g+) (a-) (a=) (a+) (n), as below   | (1) flag the column at `BUDGET`: red on (g+), (a-), (a=). (2) count the advice line with `>=`: red on (a=). (3) count the goal with `ADVICE`, or leave the 20 s count out: red on (g+), (a-). (4) count the goal with `>=`: red on (g=). (5) drop the gap line: red on every case |
| FT8 (new)                    | pinned: D3's goal stays 20 s, the flag is 30 s, and the gap line states 20.1%, 6.6%, 42 of 44, 335 runs and the comment's URL                                                                                    | test, example  | the constants and one `filesTable` call on an empty read | (6) set `ADVICE = BUDGET`, or `BUDGET = 30`: red. (7) change a rate or the URL in the line: red                                                                                                                                                                                   |
| FT1, FT3, FT4, FT5, FT6, FT7 | unchanged                                                                                                                                                                                                        |                |                                                          |                                                                                                                                                                                                                                                                                   |

FT8 is a pin on purpose: every other law derives its edges from the constants, so only a pin turns red when a constant
moves. Its test name starts `pinned:` and its comment cites the measure's URL. Why no generated input: the values are
two numbers and one line, with nothing to vary.

FT2's `afterAll` tally grows from `on, over, under` to the seven edge classes below plus the four left-out kinds, so a
run that never draws a class fails.

## Generators

FT2's `FileDrawn.edge` gains classes at each bar (milliseconds, `BUDGET` and `ADVICE` times 1000):

- `(g-)` 1 ms under `BUDGET`; `(g=)` on `BUDGET`; `(g+)` 1 ms over `BUDGET` (over the goal, not flagged).
- `(a-)` 1 ms under `ADVICE` (over the goal, not flagged); `(a=)` on `ADVICE`; `(a+)` 1 ms over `ADVICE` (flagged).
- `(n)` any time from 0 to 900 s, as today's `none`.

Each class passes the row and package checks before it and reaches the column and count rules. Up to 12 files a case
and 100 cases (`runsFor({ fast: 100, full: 200 })`) reach all seven; the tally proves it on each run.

## Files

| File                                 | Change                                                                                                            | Product lines expected  |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `.github/ci/fast-times.ts`           | `ADVICE` and `MEASURED` with their source comment; `filesTable`'s count line, gap line and column; header comment | about 20                |
| `.github/ci/fast-times.repo.test.ts` | FT2's edges, count, column and gap-line checks; FT8; tally; header comment                                        | 0 (about 50 test lines) |

## Size

1. One slice, one commit of laws then one of the build, about 1 agent hour. It lands whole: the column, the count and
   the line change together or the table contradicts itself.

## Words

No `GLOSSARY.md` covers `.github/ci/`, and today's tooling is frozen, so no glossary file changes. In the code:

- **budget** (D3's): the 20 s goal for one plain test file at fast depth on CI. _Avoid_: limit, threshold.
- **advice bar**: the seconds over which the table flags a file, set from the measured false-alarm rate. _Avoid_:
  budget, cutoff, threshold.

## Open questions

None for the build. For the owner, through the lead: keep the 30 s flag, or overturn the lane's call? The lane leans
keep, 75% sure. Saying no contradicts no decision: D3's 20 s is the owner's number.

## What this plan cannot tell us

The measure covers about one day of runs, so a file sped up inside it counts its earlier rows as false. The repo
project's own `*.repo.test.*` files were not in the window (the label's forced run never ran), so the 30 s bar is not
measured on them. The rates are a snapshot: the gap line will grow stale as files are split, and nothing here re-measures
it.

## Findings

- None outside the ticket. Note for D3's other half: ticket 2507 still asks for one ticket per package for its slow
  files; this plan files none.
