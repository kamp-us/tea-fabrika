# Plan: the two slow `@kalfa/codehost` test files under 30 s (ticket 3366)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3366. Map: https://github.com/kamp-us/tea-fabrika/issues/3373.
Version: today's tooling, `kalfa/codehost`, at main `0d8b2fb64`. Vitest 5.1.2 and Effect 4.2.0 resolve for this package
(`kalfa/codehost/node_modules`). No product change is planned.

**Doubt at the top (70%).** Slice 3 makes the `IssueComments.test.ts` fake build each row once, the same fix as slice 1.
That file is not over the bar (median 29.6 s), and the ticket only asks that it stay under. I put it in because its median
sits 0.4 s under the bar and the fix is about 15 lines with no claim changed. The lead can drop slice 3; slices 1 and 2
stand alone.

The map's Q1 is not answered, so this plan lowers no case count and drops no law. Every law keeps its body, title, seed,
run count and timeout.

## Where the time goes (measured on the laptop, a hint only)

The laptop was loaded (load average about 29) and ran Node 22.22, while the repo asks for Node 26.13. CI's numbers are
the ticket's. Per-test times come from `vitest run <file> --reporter=json`; the hot spots come from a CPU profile
(`--execArgv=--cpu-prof`) of each file alone.

| File                                | CI median | Laptop | Where the time is                                                                                                                             |
| ----------------------------------- | --------: | -----: | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/github/Issues.test.ts`         |    75.1 s | 38.5 s | The shared suite I1 to I8 runs twice, once per `since` mode: 15.6 s and 18.0 s. GI1 to GI6: 4.9 s. I2, I3 and I6 are about 2/3 of each suite. |
| `src/github/CodeHostGitHub.test.ts` |    57.1 s | 26.7 s | Spread over 30 tests. No law is over 3.2 s and no helper is over 5% of the profile.                                                           |
| `src/github/IssueComments.test.ts`  |    29.6 s | 15.6 s | The fake's rows and Effect Schema decoding.                                                                                                   |
| `src/github/Commit.test.ts`         |    29.0 s | 16.0 s | not profiled                                                                                                                                  |
| `src/github/Grants.test.ts`         |    26.3 s | 15.4 s | not profiled                                                                                                                                  |

CI ran each file about 2 times slower than this laptop (75.1 / 38.5, 57.1 / 26.7). So a file needs about 13 s or less here
to land under 30 s on CI, and 10 s or less to keep some room.

**Issues: 40% of the file is the fake rebuilding GitHub's JSON on every request.** Of 40.3 s profiled, `rowsOf` in
`src/github/Issues.test-support.ts` (line 151) takes 16.0 s. On every list request, and on every one-issue request, it
writes the JSON of every issue and pull request the repository holds: `pullRow` 12.3 s, `issueRow` 3.1 s, and inside
them `iso` (`DateTime.formatIso`) 9.6 s and `repositoryUrl` 4.2 s. The shared subject adds 101 pull requests in one
second plus one beside each issue (`pullsFor`, line 126), so each repository holds about 150 rows, and a read at a limit
of 1 to 4 sends dozens of requests. The rows never change between two requests unless an issue is edited, and an edit
makes a new issue value (`change`, line 254). This is repeated work: the same input gives the same row every time. The
product code under test (`Issues.issue` and `Issues.scan`) takes about 1.4 s.

**CodeHostGitHub: no waste worth a fix.** The biggest single item is `textsOf` in `src/Comment.test-support.ts` at 1.2 s
of 23.7 s, shared with other files. The laws are many and each is modest: H2 3.1 s, F6 3.0 s and 2.8 s, J3 2.2 s, W6
2.1 s, J2 2.1 s. So the fix is a split by law group, as https://github.com/kamp-us/tea-fabrika/pull/2755 did.

**No law here needs a real host.** Every law in these files runs on `@kalfa/github/test`'s fake or the cell fakes, so
none moves to `*.integration.test.ts`.

## How others do it

- **Vitest spreads files, not tests.** Tests inside one file run one after another in one worker; files are scheduled
  over workers (`fileParallelism`, on by default). The 2462 plan read this in the installed Vitest 5.1.2 CLI
  (`.kalfa/quests/2462-quota-runner-split-PLAN.md`). Elm's `Test.describe` and Erlang/OTP Common Test's groups are the
  same idea: a named group of cases, run as a unit (cited in `.kalfa/quests/2812-PLAN.md`).
- **Fix repeated work before splitting.** The 2462 plan checked caching first and found 10%, so it split. Here the
  profile finds 40%, so the fix comes first, then a split for what is left.
- **A fixture made once from values that never change.** xUnit Test Patterns (Meszaros, 2007) names "Slow Tests" as a
  smell and an "Immutable Shared Fixture" as a remedy: data built once is safe to share when no test changes it. From
  memory, not read for this plan. A memo keyed by the value itself is that remedy in its smallest form.
- **This repo's own split shape.** This package already runs shared suites one per file:
  `CodeHostGitHub.changeRequests.test.ts`, `CodeHostGitHub.review-check.test.ts` and `CodeHostGitHub.host-settings.test.ts`
  each call one suite and check its tally. The 2812 plan (identity) checks a split with a one-time `vitest list`
  comparison of full test names, with no permanent inventory test and no file-name parser. This plan does the same.

## Considered and not done

- **Run I1, I7 and I8 once, not once per mode.** Their reads never reach the `since` rule that tells the two modes apart.
  I1 uses only the one-issue route, which ignores `since`. I7 and I8 list from `start - 1`, so the adapter sends
  `since = start - 2`, and no row sits at `start - 2` or `start - 1`. So the second mode repeats about 2.9 s of identical
  work. Running them once needs a way to pick a subset of the shared suite, which `issueSuite` does not have. After
  slices 1 and 2 each file is well under the bar, so this is not worth the new shape. It stays an option if a mode file
  stays slow.
- **Fewer runs for the second mode.** That lowers a generated case count. It waits on Q1.
- **Stop `Keyset.scan` reading a page past `most + 1`.** That is product code; see Findings.

## The shape

### Slice 1: the Issues fake builds each row once, and the two mode suites get their own files

`src/github/Issues.test-support.ts`, a sketch. `Row` keeps its fields, and `json` becomes the row's JSON text: a string
cannot be changed by a caller, so a shared row cannot go stale by being edited in place.

```ts
interface Row {
  readonly number: number;
  readonly at: number;
  readonly created: number;
  readonly state: "open" | "closed";
  readonly labels: ReadonlyArray<string>;
  readonly milestone: number | undefined;
  /** The row as GitHub's JSON text, written once. */
  readonly text: string;
}

/**
 * Each issue's and pull request's row, made once. Both are values never changed in place: an edit makes a new issue
 * (`change`), so the row made for a value is the row every request gives for it.
 */
const made = new WeakMap<Issue.Issue | Pull, Row>();

const rowOf = <A extends Issue.Issue | Pull>(each: A, make: (each: A) => Row): Row => {
  const found = made.get(each);
  if (found !== undefined) return found;
  const row = make(each);
  made.set(each, row);
  return row;
};

const rowsOf = (held: Held, repository: string): ReadonlyArray<Row> => [
  ...held.issues
    .filter((each) => each.id.repository === repository)
    .map((each) => rowOf(each, issueRowOf)),
  ...held.pulls
    .filter((each) => each.repository === repository)
    .map((each) => rowOf(each, pullRowOf)),
];

// In `listed`: the page body, byte for byte what `JSON.stringify(rows.map((row) => row.json))` wrote before.
const body = `[${rows
  .slice((page - 1) * perPage, page * perPage)
  .map((row) => row.text)
  .join(",")}]`;
// In `one`: raw(ONE, 200, row.text).
```

`issueRowOf` and `pullRowOf` are today's two `.map` bodies of `rowsOf`, with `text: JSON.stringify(issueRow(each))` and
`text: JSON.stringify(pullRow(each))`. `issueRow` and `pullRow` stay exported as they are; GI2 and GI3 call them.

`JSON.stringify` of an array writes `[`, each item's own text joined by `,`, then `]`, so the body is the same bytes as
before. The fake's sort, filters, tie order (l), edits (m) and `link` header do not change.

Then the split. Each mode's shared suite moves to its own file, with the same suite name, the same test titles and the
same options:

```ts
// src/github/Issues.after.test.ts (and Issues.atOrAfter.test.ts, with "atOrAfter")
// The shared issue laws I1 to I8 on GitHub, with `since` read as strict "after" (k). Issues.test.ts holds GI1 to GI6.
import { expect, it } from "@effect/vitest";

import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { issueSubject, RUNS } from "./Issues.test-support.ts";

const name = "GitHub issue reads, since read as after";
CodeHostTest.issueReads(name, issueSubject("after"), { runs: RUNS, timeout: 120_000 });
it("scenario: GitHub ran every shared issue law, since read as after", () => {
  expect(CodeHostTest.lawsRun(name)).toEqual(CodeHostTest.ISSUE_LAWS);
});
```

`RUNS = 100` moves to `Issues.test-support.ts` so the three files share one number. `Issues.test.ts` keeps GI1 to GI6
and `MODES`; GI1 and GI4 still loop over both modes. Its header says where I1 to I8 now run.

### Slice 2: CodeHostGitHub.test.ts splits into three law groups

Each block moves whole, with its plant comment, using `git mv` for the file that keeps the most lines.

| File                                    | Laws                                                 | Laptop sum today |
| --------------------------------------- | ---------------------------------------------------- | ---------------: |
| `CodeHostGitHub.test.ts` (stays)        | H1 with the shared read suite C1 to C7, H2 to H8, K4 |            8.8 s |
| `CodeHostGitHub.comments.test.ts` (new) | J4 with the shared comment suite W1 to W7, J1 to J3  |           10.5 s |
| `CodeHostGitHub.forgers.test.ts` (new)  | F2 and F6, each over `layer` and over `granted`      |            7.4 s |

- J4's test today checks two tallies: `lawsRun("github comments")` and `lawsRun("github")`. The second repeats H1 and
  cannot hold in another file, since each file loads its own tally. It goes; H1 keeps that claim in the file where the
  read suite runs. J4's title drops its last clause, "and the read suite every one of its own". This is the one title
  that changes, and the one-time name check below lists it.
- The comments file copies `RUNS`, `everything`, `ask` and `over` (four short lines), as the sibling
  `CodeHostGitHub.changeRequests.test.ts` keeps its own `RUNS`. The forgers file copies `RUNS` and takes `overMemory`
  whole.
- Each file's header comment names its laws. Two comments elsewhere point at the old place:
  `src/Write.test.ts` line 5 (F6, now in the forgers file) and `src/github/Frozen.test.ts` line 3 (the "github comments"
  runner, now in the comments file). `src/Package.test.ts` line 133 points at K4, which stays.

### Slice 3: the IssueComments fake builds each row once

`src/github/IssueComments.test-support.ts`: `paged` (line 97) maps `commentRow` over each page on each request. The
same `WeakMap` memo over `Comment.Comment` values holds each row's text, and the body joins the texts. In the profile the
fake's rows take about 2.5 s of 15.6 s; this saves about 1.2 s of them. No law, title or count changes.

## One value traced through

A world from `issueWorlds` with `most = 2` holds 25 issues in `acme/board`, so `pullsFor` adds 25 + 101 pull requests.
I3 asks the "no key" filter from `start - 1`.

1. The core asks `issues` with `updatedSince` at `start - 1`. `Issues.scan` sends `GET .../issues` with `since` at
   `start - 2`, `per_page=100`.
2. The fake's `listed` calls `rowsOf`. Today it writes about 150 rows of JSON. After slice 1 the first request writes
   them once and stores each in `made`; every later request finds all 150 in the `WeakMap`.
3. `listed` filters by `since` and state, sorts by update with this request's tie order, and joins the first 100 texts.
   The body is the same text as before.
4. The live client's real decoding reads the page (`GitHub.call`). `Keyset.scan` keeps 3 issues and returns. The core
   gives a page of 2 and `next`.
5. Steps 1 to 4 repeat about 13 times until `next` is none. Only the first request paid for the rows.
6. I4 then edits two issues. `change` puts two new `Issue` values in `held.issues`; `made` has no row for them, so the
   next request writes their rows from the edited values, and the read gives them as they are now.

## Laws

No new laws and no new generators. The table names, for each law whose file or fake changes, a fault to plant in
product code. The builder plants each one on main and runs the old file filtered to that law (`-t "I3 "`): it must turn
red. Then the same plant on the branch, running the new file: red again. Then the plant is removed and nothing of it is
committed. If a listed plant does not turn the old law red on main, the builder picks another from that law's own
`Plant:` comment and says so in the pull request.

| Law                                 | Kind                                                | Old file to new file                                                      | Plant in product code                                                                                                                                                                                                                                                                                                                                                   | Red in                     |
| ----------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| I1                                  | test, generated (`issueWorlds`, 100 runs, per mode) | `Issues.test.ts` to `Issues.after.test.ts` and `Issues.atOrAfter.test.ts` | `Issues.issue` (`src/github/Issues.ts`): an assignee's `name` from `String(each.id)` instead of `each.login`                                                                                                                                                                                                                                                            | both mode files            |
| I2                                  | same                                                | same                                                                      | `Issues.scan`: `keeps: () => true` (the filter `matches` check dropped; a label holding a comma is not sent, so GitHub's page holds issues it does not pass)                                                                                                                                                                                                            | both mode files            |
| I3                                  | same                                                | same                                                                      | `Keyset.askOf` (`src/github/Keyset.ts`): `since` sent as the point's own second, not one second early (the rest of a second missed when GitHub reads "after")                                                                                                                                                                                                           | `Issues.after.test.ts`     |
| I3, mode (k)                        | same                                                | same                                                                      | `Keyset.scan`: drop the `Keyset.admits` check, so rows of the second already given come back                                                                                                                                                                                                                                                                            | `Issues.atOrAfter.test.ts` |
| I4                                  | same                                                | same                                                                      | `admits` in `src/internal/keyset.ts`: `isGreaterThan` only, the same-second branch dropped (an issue at exactly the start missed)                                                                                                                                                                                                                                       | both mode files            |
| I5                                  | same                                                | same                                                                      | `Issues.scan`'s `read`: a module-level `Map` from number to the first issue read, returned for every later row of that number (an edited issue read as it was)                                                                                                                                                                                                          | both mode files            |
| I6                                  | same                                                | same                                                                      | `Read.issues` (`src/Read.ts`): reuse the list reads' `TooMany` check                                                                                                                                                                                                                                                                                                    | both mode files            |
| I7                                  | same                                                | same                                                                      | `Issues.scan`'s `request`: `Effect.catchTag("HostUnavailable", () => Effect.succeed([]))` (a 503 read as an empty page)                                                                                                                                                                                                                                                 | both mode files            |
| I8                                  | same                                                | same                                                                      | `Read.issue`: annotate the span with the issue's title                                                                                                                                                                                                                                                                                                                  | both mode files            |
| tally scenario, per mode            | test, scenario: the suite's own tally               | same                                                                      | leave the `issueReads` call out of one mode file                                                                                                                                                                                                                                                                                                                        | that mode file             |
| GI1                                 | test, generated (`issueWorlds`)                     | stays in `Issues.test.ts`, faster fake                                    | `Issues.scan`'s `read`: drop the `pull_request` check                                                                                                                                                                                                                                                                                                                   | `Issues.test.ts`           |
| GI4                                 | test, generated (drawn counts 101 to 199)           | stays, faster fake                                                        | `Keyset.after`: always the next page number with the same `since` (page numbers followed; the issue that shifts back across the edge is missed)                                                                                                                                                                                                                         | `Issues.test.ts`           |
| GI5                                 | test, generated (`issueWorlds`)                     | stays, faster fake                                                        | `Keyset.askOf`: `since` as the point's own second                                                                                                                                                                                                                                                                                                                       | `Issues.test.ts`           |
| W1 to W7, through J4                | test, generated (`commentScene`, 100 runs)          | `CodeHostGitHub.test.ts` to `CodeHostGitHub.comments.test.ts`             | W1: trim the text in `/github`'s payload. W2: give every posted comment id 1. W3: `/github` skips the target check. W4: `/github` refuses a 403 as `login`. W5: map `Unclear` to `HostUnavailable`. W6: annotate the text. W7: hand out `{ ...writerOf("comment", ...) }` in the adapter. (Each from that law's `Plant:` comment in `src/CommentTest.test-support.ts`.) | comments file              |
| J4 tally                            | test, scenario                                      | same                                                                      | leave the `CodeHostTest.comments` call out                                                                                                                                                                                                                                                                                                                              | comments file              |
| J1                                  | test, generated                                     | same                                                                      | send `body: text.trim()`                                                                                                                                                                                                                                                                                                                                                | comments file              |
| J2                                  | test, generated                                     | same                                                                      | map a post's `ServerError` to `HostUnavailable`                                                                                                                                                                                                                                                                                                                         | comments file              |
| J3                                  | test, generated                                     | same                                                                      | drop the cause in `readError` (`src/github/Client.ts`)                                                                                                                                                                                                                                                                                                                  | comments file              |
| F2, over `layer` and over `granted` | test, generated (`commentScene`, `commitScene`)     | `CodeHostGitHub.test.ts` to `CodeHostGitHub.forgers.test.ts`              | give `/github`'s comment writer a public field that holds its adapter function                                                                                                                                                                                                                                                                                          | forgers file               |
| F6, over `layer` and over `granted` | test, generated (`commitScene`, `commentScene`)     | same                                                                      | let a GitHub writer take its `GitHub` from the caller's context                                                                                                                                                                                                                                                                                                         | forgers file               |
| IssueComments laws (slice 3)        | test, generated                                     | stay, faster fake                                                         | `IssueComments.comment` (`src/github/IssueComments.ts`): `updatedAt` read from `row.created_at` (an edited comment read as it was)                                                                                                                                                                                                                                      | `IssueComments.test.ts`    |

Two checks on the memo itself, planted in test support, not product code:

- Key `made` by issue number instead of by the value: an edit then serves the old row. I1's "after an edit, the new one"
  and GI4 must turn red.
- Write the body with `JSON.stringify(row.text)` (text quoted twice): every list read fails `HostUnreadable`, and I2 and
  GI1 must turn red.

One-time preservation checks, in the build, not committed (the 2812 way):

- **Names.** `pnpm exec vitest list --staticParse=false --json` on the old files at main and on the new files on the
  branch, from `kalfa/codehost`. The full test names, sorted with their counts and ignoring the file path, are the same,
  except J4's title (one clause removed, as above). 24 names for Issues, 31 for CodeHostGitHub.
- **Bodies.** `git diff -w --color-moved` shows each moved law block moved, not changed: same seeds (`SEED`), `runs: 100`,
  timeouts (120 s for the issue suites, 60 s here), assertions and plant comments.
- **Passing.** Each changed file passes alone, run by path with `nice -n 15`. No `*.integration.test.*` runs on the
  laptop.

## Files

| File                                                        | Change                                                                                                            | Product lines expected |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `kalfa/codehost/src/github/Issues.test-support.ts`          | `Row.text`, the `made` memo, `rowOf`, `issueRowOf`, `pullRowOf`; `listed` and `one` use the text; `RUNS` exported |                      0 |
| `kalfa/codehost/src/github/Issues.test.ts`                  | the mode loop and its scenarios leave; GI1 to GI6 stay; header                                                    |                      0 |
| `kalfa/codehost/src/github/Issues.after.test.ts`            | new: the shared suite, `since` read as after                                                                      |                      0 |
| `kalfa/codehost/src/github/Issues.atOrAfter.test.ts`        | new: the shared suite, `since` read as at or after                                                                |                      0 |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts`          | keeps H1, C1 to C7, H2 to H8, K4; header                                                                          |                      0 |
| `kalfa/codehost/src/github/CodeHostGitHub.comments.test.ts` | new: J4 and W1 to W7, J1 to J3                                                                                    |                      0 |
| `kalfa/codehost/src/github/CodeHostGitHub.forgers.test.ts`  | new: F2, F6                                                                                                       |                      0 |
| `kalfa/codehost/src/Write.test.ts`                          | line 5's pointer to F6                                                                                            |                      0 |
| `kalfa/codehost/src/github/Frozen.test.ts`                  | line 3's pointer to the "github comments" runner                                                                  |                      0 |
| `kalfa/codehost/src/github/IssueComments.test-support.ts`   | slice 3: the same memo in `paged`                                                                                 |                      0 |

Stays out: `kalfa/effect-peers` and `.github/ci/config.json` (ticket 3339's lane), `vitest.config.ts`, the package's
`test` script, CI settings, every case count.

## Size

1. **Issues fake and mode files.** About 40 changed lines in `Issues.test-support.ts`, two new files of about 10 lines,
   about 15 lines out of `Issues.test.ts`. Projection: `Issues.after` about 9 s and `Issues.atOrAfter` about 10.5 s on
   this laptop, `Issues.test.ts` about 3 s, so about 18 s, 21 s and 6 s on CI. About 1 agent hour with the plants.
2. **CodeHostGitHub split.** About 560 lines move into two new files, under 40 lines of new imports and copied helpers,
   two comment lines elsewhere. Projection: about 19 s, 22 s and 16 s on CI. About 1.5 agent hours with the plants and
   the name check.
3. **IssueComments fake** (optional, see the doubt at the top). About 15 lines. Projection: about 2.5 s off its CI median.
   Under half an hour.

Each slice lands whole and alone. CI sampling is separate elapsed time.

**Closing.** The ticket closes only with at least 5 uncached CI runs of the new layout, read from each run's
"Fast-depth times" table, with every resulting file's median strictly under 30 s, and IssueComments, Commit and Grants
under 30 s in the same runs. Until then the pull request says `Refs #3366`, not a closing keyword, as the 2812 plan did.
If a mode file stays over the bar, the next step is the I1, I7 and I8 de-duplication above, not a lower count.

## Words

No new domain words. "Law group" is a test word for the laws one file runs, as in the 2462 and 2810 plans.

## Calls made without the owner

- **Fix the fake, then split by mode, 90%.** The profile shows 40% of Issues is the fake repeating work, and no claim
  depends on the fake writing a row twice. The fix alone leaves about 22 s here (about 44 s on CI), so the split is still
  needed. Cost: two more small files.
- **Three CodeHostGitHub files by law group, 85%.** Sources: the sibling split files in this package, and 2755 and 2812.
  The groups follow what the laws claim (reads, comments, forgers) and each sums to 10.5 s or less here. Cost: J4 loses
  its repeat of H1's tally check, which H1 still holds.
- **No permanent inventory test, 85%.** The 2812 plan chose a one-time `vitest list` name check over a test that lists the
  folder. The design reference also says a check on the shape of code is a lint rule, not a test, and no rule is worth
  it for two mode files.
- **Slice 3, 70%.** See the doubt at the top.

## Open questions for the owner

None. Q1 on the map would allow a fast count, but this plan does not need it.

## Findings

- **`Keyset.scan` reads a whole GitHub page after it has enough.** `src/github/Keyset.ts` lines 92 to 107 decode every
  row of a 100-row page and only then check `kept.size > most`. With a limit of 1 to 4 that decodes up to 100 issues
  where 5 would do. In the Issues profile `Issues.issue` takes about 1.4 s of 40 s. On a real host the request costs
  more than the decode, so this is small; it is product code and outside this ticket. No fix here.
- **The laptop runs Node 22.22; the repo asks for Node 26.13.** Every `pnpm` run warns. The times above were taken on
  22; CI runs 26.

## What this cannot tell us

- The laptop was loaded, ran a different Node, and ran each file alone. The 2x laptop-to-CI ratio comes from two files and
  is a guess for the new ones. Only the uncached CI runs settle it.
- The fake fix's saving is read from a profile (16 of 40 s), not measured after a change. Profiling adds its own cost.
- More files do not mean more workers: CI runs 2 Vitest workers per task, so the package's whole `test` task may not get
  shorter. It should not get longer either, since the work only moves and the repeated part goes.
