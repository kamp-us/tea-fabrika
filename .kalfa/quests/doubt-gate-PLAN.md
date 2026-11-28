
Plancheck-Version: 3

# Plan: a kalfa pull request answers each of its plan's doubts before it merges (ticket to be filed)

This is today's lead tooling (`.agents/skills/lead/scripts/`, `.agents/skills/plan/scripts/`) and skill prose. It is not
`next/` and not product. The ticket is to be filed; its title and body are in the plan step's report. The owner decided
on 2026-11-28 that plan doubts get settled, not only written down. Later the same day the owner narrowed it: doubts
matter for kalfa product code only, so the gate reads only pull requests whose change touches `kalfa/`, and the build
is the least code that does the job.

**The answer first.** A plan lists its doubts in `## Doubts`, its first section, as `D1`, `D2`, and so on;
`plancheck.sh --draft` refuses a doubt with no id. The review answers each id. The lead copies the answers into the
pull request's description, one line each. `land.ts check`, and every merge path, refuses a pull request that changes
a path under `kalfa/` until each doubt of its plan has one answer: `D<n> held: <evidence>`, `D<n> wrong: fixed in
<sha>`, or `D<n> open: #<issue>`, where the issue is an open GitHub issue labeled `doubt`. No step is added: the
review already writes the answers, and the gate only reads text.

```ts
// The whole idea, a sketch.
//
//   plan (.kalfa/quests/kalfa-git-x-PLAN.md, at the head)     pull request 2450's description
//     ## Doubts                                                Plan: `.kalfa/quests/kalfa-git-x-PLAN.md`
//     - **D1. Several merge bases fail, 75%.** ...             D1 held: P7 runs a criss-cross; refused as planned
//     - **D2. The caller gives the author, 75%.** ...          D2 wrong: fixed in 3f2a9c1
//     - **D3. Theirs in ours still commits, 75%.** ...         D3 open: #2451
//
//   land.ts check 2450
//     Changes.paths(head)      touches kalfa/? no -> the doubt check passes, reads nothing more
//     plans                    changed in the diff, or named on a `Plan:` line -> read each at the head (Repository.readText)
//     Doubts.ids(plan)         [1, 2, 3]
//     Doubts.answers(body)     held 1, wrong 2 (sha 3f2a9c1), open 3 (#2451)
//     Issues.issue(2451)       open, labels ["doubt"] -> ok
//   -> passes; with D3 unanswered: "D3 of .kalfa/quests/kalfa-git-x-PLAN.md has no answer; write `D3 held: <evidence>`,
//      `D3 wrong: fixed in <sha>` or `D3 open: #<issue>` on a line of its own"
```

## Doubts

- **D1. A later slice that names no plan is not checked, 75%.** The gate finds the plan two ways: a plan file the
  change adds or edits, and a `Plan: <path>` in the description. A slice 2 whose plan landed with slice 1 and whose
  description leaves out the `Plan:` line passes with no doubt read. The pr skill asks for the line, and the bodies of
  merged slices 2311 and 2305 already carry it. What would settle it: a count of kalfa pull requests over the next
  month that have a plan and give the gate neither.
- **D2. Two readers of one doubt format, 75%.** `plancheck.sh` checks the format in Python (it is one Python program
  today), and the gate reads the ids in TypeScript (`pr/Doubts.ts`). One generator, in a shared test-support file,
  feeds the laws of both, so a change to one reader turns the other's law red. The other way was a node script that
  plancheck calls, as it calls `sizecap.plan.ts`: one reader, but more plumbing. What would settle it: a drift found by
  the shared generator, or none found in a month.
- **D3. The gate does not check that the `wrong` commit is on the branch, 70%.** It checks only that the sha is 7 to 40
  hex letters. Checking it against `origin/main..head` needs one more git call and its laws, and the owner asked for
  the least code. A made-up sha passes, as made-up `held` evidence does: the gate stops a forgotten answer, not a false
  one (decision 0093 draws the same line for the review record). What would settle it: one false `fixed in` found by a
  person.
- **D4. The format is checked in draft mode only, with no new Plancheck-Version, 75%.** Saved plans keep free-form
  doubt sections under headings such as `## Doubts, read first` (69 plans on main), and `--approved` must keep passing
  them. A draft with a `## Doubts` section gets the id rules; a draft with no such section has no doubts. What would
  settle it: an amendment that adds a doubt with no id and is signed in `--approved` mode only.

## What changes, in one paragraph

A new pure module, `pr/Doubts.ts`, reads the doubt ids out of a plan and the answers out of a description, and says
what is unanswered. `pr/Gate.ts` gets one more check, after the description checks: when the change touches `kalfa/`
and the pull request is not merged, it finds the plan, reads it at the head with `@kalfa/git`'s `Repository.readText`
(already used by `pr/Review.ts` through `pr/ReviewGit.ts`), and refuses each doubt with no answer, each answer that
names no doubt, each malformed answer, and each `open` whose issue is not an open issue labeled `doubt`. The issue read
is pull request 2421's `Issues` service, whose `open` case gains the issue's label names. `plancheck.sh --draft` gets
the format rules. The plan, review, pr and lead skills get a few lines each. The lead writes one decision. The label
`doubt` is made once on the repository by the lead.

## Searched first

- The gate as built on main: `.agents/skills/lead/scripts/pr/Gate.ts` (`CHECKS`, `body`, `review`, `Needs`, `Unread`),
  `pr/Changes.ts`, `pr/ChangesGit.ts`, `pr/ChangesTest.ts`, `pr/Sections.ts` (its `prose` masker drops every line that
  holds inline code, so it cannot read an answer line such as ``D1 held: `Gate.test.ts` G4``), `pr/Review.ts`
  (`REVIEWED`, and git only through `@kalfa/git`), `pr/ReviewGit.ts`, `pr/Gate.test.ts` (the `Defect` table),
  `land.ts` (the gate's layers at lines 786, 1009 and 1146, and `ReviewGit.layer` at 1092), `chain.ts` (its `services`
  at 2137 already holds `ChangesGit.layer` and `ReviewGit.layer`), `flow/landing.ts` line 228.
- `kalfa/git/src/Repository.ts` lines 382 and 424 to 431: `readText(commit, path)` answers `Option<string>`, none when
  git proved no file is there.
- `.agents/skills/lead/scripts/sizecap.plan.ts`: its `unfenced` (line 21) blanks every fenced line, as plancheck's own
  fence reader does; it is not exported yet.
- `.agents/skills/plan/scripts/plancheck.sh` whole (the section reader, `classes()` and `estimate()` as the model for a
  draft-only rule), `.agents/skills/plan/SKILL.md`, `.agents/skills/review/SKILL.md`, `.agents/skills/pr/SKILL.md`,
  `.agents/skills/lead/SKILL.md` (steps 8 and 9, the `land.ts check` row, the review brief, "Lead tooling is
  fast-tracked").
- Open pull requests. https://github.com/kamp-us/tea-fabrika/pull/2421 is a plan only today
  (`.kalfa/quests/cloud-tickets-PLAN.md` on `fabrikalfa/cloud-tickets`): it adds `pr/Issues.ts` (`Issue` is
  `open | closed | pull | missing | moved`, with no labels), `pr/IssuesGh.ts`, `pr/IssuesTest.ts`, puts `Issues` in
  `Gate.Needs` and provides `IssuesGh.layer` in every root, and claims decision number 0094.
  https://github.com/kamp-us/tea-fabrika/pull/2412 removes the signatures check from `Gate.ts` (`+2 -14`).
  https://github.com/kamp-us/tea-fabrika/pull/2413 changes `pr/PullRequestsGh.ts` and its test, which this plan does
  not touch.
- How the plan of a pull request can be found, measured on the last 60 merged pull requests (REST, `pulls?state=closed`
  and `pulls/<n>/files`): 30 changed a `.kalfa/quests/*-PLAN.md` file. A plan named after the branch
  (`fabrikalfa/<quest>` to `<quest>-PLAN.md`) missed 5 of those 30 (2373, 2314, 2313, 2219, 2058), so the branch name is
  not used. Later slices with no plan in their diff (2311, 2305) name it in the description as
  ``Plan: `.kalfa/quests/<quest>-PLAN.md` ``.
- The doubts on main: 108 of 126 plans say "doubt"; 69 have a `##` heading that starts with "Doubts", worded seven ways
  ("Doubts, read first", "Doubts, at the top", "Doubts first", ...), and none gives an id.
- The REST issues route answers `labels` as a list of objects with a `name` (seen: `gh api
  repos/kamp-us/tea-fabrika/issues?labels=ci-scheduled` gave `[{"name":"ci-scheduled"}]` for issue 2389). The label
  `doubt` does not exist yet (`gh api repos/kamp-us/tea-fabrika/labels`).
- Settled notes: `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "doubt",
  "uncertain|under 80|80%", "review.*answer|verdict" and "merge gate|land.ts check". Hits read: 0093 (a review verdict
  is a record on the head; the gate stops a forgotten review, not a forged one; `kalfa/` needs a review), 0090 and 0092
  (a doubt named in a decision, no rule about doubts), `.kalfa/patterns/effect-reach-for-what-ships.md`,
  `.kalfa/runbooks/sev-close-and-walk.md` (the word only). No note decides how a doubt is tracked.
- Installed versions (the lockfile at the repo root): effect 4.1.3 with a local patch, fast-check 4.10.2, vitest 5.1.2.

## How others do it

- **Architecture decision records** keep "consequences" and open risks in the record, not in chat (Michael Nygard,
  "Documenting Architecture Decisions", 2011; not fetched in this session). This plan does the same at plan scale, and
  the gate makes sure each one is answered.
- **GitHub's own required checks** read a pull request's text and state, not a person's word: a check that is cheap and
  mechanical runs on every merge path, and judgment stays with the reviewer (decision 0093 follows that line).
- **Pull request templates with a checklist** (GitHub docs, "Creating a pull request template"; not fetched) ask the
  author to tick each item; a check that reads the ticks is the common way to make a checklist binding.
- **Elm and Erlang/OTP** have nothing to say about review text. The shape follows this folder's pattern: a pure module
  (as `Sections.ts` and `Names.ts`), one check in `CHECKS`, services read through their contracts.

## The shape

```ts
// pr/Doubts.ts: pure. A sketch; the build picks the code.
import { unfenced } from "../sizecap.plan.ts";

/** A plan's doubt ids, in order: the `- D<n>` items (bold or not, `-` or `*`) of its `## Doubts...` section, outside fences. */
export const ids = (plan: string): ReadonlyArray<number> => ...;

/** One answer line of a description, outside fences: `D<n> held: <evidence>`, `D<n> wrong: fixed in <sha>`, `D<n> open: #<N>`. */
export const Answer = Schema.TaggedUnion({
  held: { id: Schema.Number, evidence: Schema.String },
  wrong: { id: Schema.Number, sha: Schema.String },
  open: { id: Schema.Number, issue: Schema.Number },
  /** A line that starts `D<n> <word>:` and is none of the three, kept whole so the refusal can quote it. */
  bad: { id: Schema.Number, line: Schema.String },
});

export const answers = (body: string): ReadonlyArray<typeof Answer.Type> => ...;

/** The plans a description names: each `Plan: <path>` (backticks optional) whose path is `.kalfa/quests/<name>-PLAN.md`. */
export const named = (body: string): ReadonlyArray<string> => ...;

/** Why the answers do not settle the plan's ids, or null: a missing answer, an answer to no doubt, a second answer, a bad line. */
export const refusal = (plan: string, ids: ReadonlyArray<number>, found: ReadonlyArray<typeof Answer.Type>): string | null => ...;
```

```ts
// pr/Gate.ts, the new check, a sketch. It sits after the description checks and before the review check.
const LABEL = "doubt"; // the one label that marks a doubt issue; only a member with triage access can set it
const PLAN = /^\.kalfa\/quests\/[^/]+-PLAN\.md$/;

const doubts = Effect.fn("Gate.doubts")(function* ({ dir, found }: Ask) {
  if (found.state === "MERGED") return null; // an issue's state moves after the merge, so a replay would lie
  const paths = yield* (yield* Changes).paths(dir, found.oid);
  if (!paths.some((p) => p.startsWith("kalfa/"))) return null; // the owner's scope: kalfa product code only
  // plans: changed plan files, then each plan the body names; a named one missing at the head is refused,
  // a changed one deleted at the head is skipped. Repository.readText(found.oid, path); any read failure is a refusal
  // that names the plan and the failure's tag, never a pass.
  // more than one plan with ids -> refuse: "one plan's doubts per pull request"
  // Doubts.refusal(...) ?? each `open`: Issues.issue(n) must be { _tag: "open", labels } with LABEL in labels;
  //   otherwise "D3 open: #2451 is <closed | a pull request | no issue | moved | open but not labeled doubt | unreadable: why>"
});
// export type Needs = PullRequests | Pushes | Issues | Changes | Reviews | Repository;  (as on main after 2412 and 2421)
```

```ts
// pr/Issues.ts after pull request 2421, the one change: an open issue carries its label names.
export const Issue = Schema.TaggedUnion({
  open: { labels: Schema.Array(Schema.String) },
  closed: {}, pull: {}, missing: {}, moved: { to: Schema.String },
});
// pr/IssuesGh.ts decodes `labels: Schema.Array(Schema.Struct({ name: Schema.String }))` and maps to the names.
```

The format plancheck checks, in draft mode, when a plan has a heading `## Doubts` (first word, any case):

- it is the first `##` section of the plan;
- each line in it, outside fences, is blank, `None.`, an item `- D<n>` or `* D<n>` (the id may be inside `**`), or an
  indented line that continues the item above;
- the ids are unique and go up; a gap is allowed, so an amendment can drop a doubt without renumbering the answers.

## One value traced: pull request 2450, a kalfa slice with three doubts

1. The plan `.kalfa/quests/kalfa-git-x-PLAN.md` was drafted with `## Doubts` first and items D1 to D3;
   `plancheck.sh --draft` passed it, and it would have refused a fourth item with no id.
2. The review answers in its report, under "Doubts": `D1 held: P7 runs a criss-cross and it is refused as planned`,
   `D2 wrong: the author must be the settings' committer (Repository.ts:382)`, `D3 open: needs a month of queue data`.
3. D2 goes back to the build as a finding. The fix lands as `3f2a9c1`; the recheck writes `D2 wrong: fixed in 3f2a9c1`.
4. The lead files issue 2451 for D3 with the label `doubt`, and writes the three lines and the `Plan:` line in the
   description with the pr skill.
5. `land.ts check 2450`: the earlier checks pass. `doubts` reads the paths, sees `kalfa/git/src/MergeCommit.ts`,
   finds the plan in the diff and on the `Plan:` line (one plan), reads it at the head, gets ids `[1, 2, 3]`.
6. `Doubts.answers` gives held 1, wrong 2 with `3f2a9c1`, open 3 with 2451; `Doubts.refusal` gives null.
7. `Issues.issue(2451)` answers `{ _tag: "open", labels: ["doubt"] }`. The check passes; the gate goes on to the
   review record. `check` prints its line, which now ends "...; each plan doubt answered".
8. The same pull request with no `D3` line: `check` exits 1 with "D3 of .kalfa/quests/kalfa-git-x-PLAN.md has no
   answer; ...". With issue 2451 unlabeled: "D3 open: #2451 is open but not labeled doubt; add the label or answer D3
   another way".

## Generators

Plans (one test-support generator, read by the plancheck laws and the `Doubts` laws):

- (a) a `## Doubts` first section with one to six items, ids going up with gaps, `-` and `*` markers, ids bold and
  plain, indented continuation lines, and `None.`.
- (b) a section with one line that is no item: an item with no id, or a prose line.
- (c) a repeated id, or an id lower than the one before.
- (d) a `## Doubts` section that is not the first `##` section.
- (e) a `## Doubts` heading or a `- D9` item inside a fenced block, in a plan, and an answer line inside a fenced
  block in a description.

Descriptions:

- (f) answer lines of each verdict, with and without a `- ` marker, between prose lines, in any order.
- (g) bad answer lines: an unknown word (`D1 fixed: ...`), `wrong` with no `fixed in <sha>` or a sha of 6 or 41 hex
  letters, `open` with no `#<N>`, `held:` with nothing after it.
- (h) an answer to an id the plan does not list, and a second answer to one id.

The gate, on `ChangesTest`, an in-memory `Repository` and `IssuesTest`:

- (i) the plan only in the diff; only on a `Plan:` line; on both; a `Plan:` path missing at the head; a changed plan
  deleted at the head; a changed `.kalfa/quests/` file that is not a `-PLAN.md`.
- (j) changes that touch no `kalfa/` path: `next/`, `.agents/`, `.kalfa/`, a top-level `kalfa.md`, a `kalfakit/` folder.
- (k) the answer to an `open` issue: open labeled `doubt` among others; open with other labels only; closed labeled
  `doubt`; a pull request; missing; moved; a read failure.
- (l) a merged pull request whose answers would be refused.
- (m) two found plans that both list doubts.

## Laws

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| P1: `plancheck.sh --draft` passes every plan of (a), refuses (b), (c) and (d) naming the line, and ignores what (e) puts in a fence (100 runs) | test | fc.record: a plan from (a), with one fault of (b), (c), (d) or (e) or none | accept a line with no id, (b) red; drop the going-up check, (c) red; drop the first-section check, (d) red; read fenced lines, (e) red | `.agents/skills/plan/scripts/plancheck.draft.test.ts` |
| P2: `plancheck.sh --approved` still passes every saved plan on main | test | scenario: each `.kalfa/quests/*-PLAN.md` on main | run the doubt rule in approved mode | `.agents/skills/plan/scripts/plancheck.test.ts` |
| D1: `Doubts.ids` gives exactly the ids of each (a) plan, in order, and none from (e) (100 runs) | test | fc.record: the P1 generator, (a) and (e) | read fenced lines, (e) red; read only `-` items, (a) red | `.agents/skills/lead/scripts/pr/Doubts.test.ts` |
| D2: `Doubts.refusal` is null exactly when each id has one answer of (f), and else names each missing id, each (g) line whole, and each (h) id (100 runs) | test | fc.record: ids from (a), answers from (f), (g) and (h) | accept `held:` with no evidence, (g) red; drop the id-in-plan check, (h) red; keep the last of two answers, (h) red; read only lines that start `D`, (f) red | `.agents/skills/lead/scripts/pr/Doubts.test.ts` |
| G1: a change that touches no `kalfa/` path passes the doubt check and reads no plan and no issue, whatever its description (100 runs) | test | fc.record: paths from (j), a body with bad answers | test `includes("kalfa")` in place of a `kalfa/` start, (j) red; delete the scope check, (j) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G2: the gate reads the plan in the diff and on a `Plan:` line, refuses a `Plan:` path missing at the head, skips a deleted plan and a non-plan file, and refuses two plans with doubts (100 runs) | test | fc.record: each case of (i) and (m), with a kalfa path | read only the diff, (i) red; refuse a deleted plan, (i) red; drop the `-PLAN.md` match, (i) red; read only the first plan, (m) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G3: an `open` answer passes only for an open issue labeled `doubt`; each other answer of (k) refuses with its own words; a read failure never passes (100 runs) | test | fc.array: answers of (k), one per `open` line | skip the label check, (k) red; skip the state, (k) red; let a read failure pass, (k) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G4: a merged pull request passes the doubt check and reads nothing | test | scenario: (l), a merged pull request with a kalfa path and no answers | delete the merged check, (l) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G5: every path (`check`, `queue`, `run`, `merge`, `merge --admin`, `admin`, `arm`) refuses an unanswered doubt with the gate's own words | test | scenario: the `Defect` table with a new `doubt` row | let `arm` skip the doubt check | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| I1: `IssuesGh` reads an open issue's label names, and an exit-0 answer with no `labels` key is an `IssuesError`, never `open` | test | vector: the real answer for issue 2389 (labeled `ci-scheduled`) trimmed to the keys read, and the same with `labels` removed | read labels as `[]`, I1 red; default a missing `labels` to `[]`, I1 red | `.agents/skills/lead/scripts/pr/IssuesGh.test.ts` |
| T1: `Gate.Needs` holds `Repository`, and every root that runs the gate provides it | type | type | leave `ReviewGit.layer` out of `flow/landing.ts` | `pnpm typecheck` |

No law needs the owner's Mac, launchd, the real app or a real socket, so none is host-only, and no `.integration.`
file is added: `Repository.readText` already has its real-git laws in `kalfa/git`, and the gate's laws run on the
in-memory `Repository` that `kalfa/git` ships.

## Files

| File | Owner | Product lines expected | Change |
|---|---|---|---|
| .agents/skills/lead/scripts/pr/Doubts.ts | build | 60 | new: `ids`, `Answer`, `answers`, `named`, `refusal` |
| .agents/skills/lead/scripts/pr/Doubts.test.ts | tests | tests | D1, D2 |
| .agents/skills/lead/scripts/pr/Doubts.test-support.ts | tests | tests | the plan generator of (a) to (e), shared with P1 |
| .agents/skills/lead/scripts/pr/Gate.ts | build | 35 | the `doubts` check in `CHECKS`, `Repository` in `Needs`, the head comment's list |
| .agents/skills/lead/scripts/pr/Gate.test.ts | tests | tests | G1 to G5; the in-memory `Repository` in its layers |
| .agents/skills/lead/scripts/pr/Queue.test.ts | tests | tests | its gate layers gain the in-memory `Repository`; `IssuesTest` open answers gain `labels` |
| .agents/skills/lead/scripts/pr/Merge.test.ts | tests | tests | its gate layers gain the in-memory `Repository` |
| .agents/skills/lead/scripts/pr/Arm.test.ts | tests | tests | its gate layers gain the in-memory `Repository` |
| .agents/skills/lead/scripts/land.test.ts | tests | tests | its gate layers gain the in-memory `Repository`, where it builds them |
| .agents/skills/lead/scripts/pr/Issues.ts | build | 2 | `open` carries `labels` |
| .agents/skills/lead/scripts/pr/IssuesGh.ts | build | 4 | decode `labels[].name` |
| .agents/skills/lead/scripts/pr/IssuesTest.ts | tests | tests | open answers take labels |
| .agents/skills/lead/scripts/pr/IssuesGh.test.ts | tests | tests | I1 |
| .agents/skills/lead/scripts/sizecap.plan.ts | build | 1 | export `unfenced` |
| .agents/skills/lead/scripts/land.ts | build | 3 | `ReviewGit.layer(env.MAIN)` in the three gate layers |
| .agents/skills/lead/scripts/flow/landing.ts | build | 1 | `ReviewGit.layer` for `Queue.add` |
| .agents/skills/plan/scripts/plancheck.sh | build | 20 | the draft-mode doubt rules, beside `classes()` |
| .agents/skills/plan/scripts/plancheck.draft.test.ts | tests | tests | P1 |
| .agents/skills/plan/scripts/plancheck.test.ts | tests | tests | P2, if no saved-plan law covers it already |
| .agents/skills/plan/SKILL.md | build | docs | see "Prose that changes" |
| .agents/skills/review/SKILL.md | build | docs | see "Prose that changes" |
| .agents/skills/pr/SKILL.md | build | docs | see "Prose that changes" |
| .agents/skills/lead/SKILL.md | build | docs | see "Prose that changes" |
| .kalfa/decisions/0095-a-kalfa-pull-request-answers-each-plan-doubt-before-it-merges.md | lead | docs | new decision, by the adr skill (see Records); the number is the next free one when it lands |

## Prose that changes

Each rule a check holds leaves the prose and becomes a pointer; only judgment stays.

- `.agents/skills/plan/SKILL.md`, "The open questions test", line 118: "put the doubt at the top of the plan" becomes
  "put it in `## Doubts`, the plan's first section, as the next `D<n>`, with its percentage and what would settle it;
  `plancheck.sh --draft` checks the ids". One bullet in "The shape": every call under 80% is a doubt in `## Doubts`,
  in any plan, and a kalfa pull request cannot merge until each is answered.
- `.agents/skills/review/SKILL.md`, step 3, one bullet: answer each doubt of the plan by its id, as `D<n> held:
  <evidence>` (a path and line, a law, a run), `D<n> wrong: <where, and what a fix must do>` (a finding, sent back like
  any other), or `D<n> open: <why it cannot be settled in this pull request, and what would settle it>`. Step 4: the
  answer carries these lines under "Doubts". "Recheck": a fixed `wrong` doubt is answered again as `D<n> wrong: fixed
  in <sha>`.
- `.agents/skills/pr/SKILL.md`, "In this repo", one bullet: a pull request that builds a plan names it on a
  `Plan: <path>` line, and a kalfa one answers each doubt on a line of its own, in the three forms; `land.ts check`
  refuses a missing or malformed one. The `land.ts check` bullet's list gains "each plan doubt".
- `.agents/skills/lead/SKILL.md`: step 9 (Land it), one sentence: copy the review's doubt lines into the description,
  and file each `open` one as an issue with the label `doubt`; on a lead tooling pull request with no review, the lead
  answers them. The `land.ts check` row gains "an unanswered plan doubt on a pull request that changes `kalfa/`". The
  review brief's "Look hardest at" keeps its line.

## Existing tools

- `.agents/skills/lead/scripts/pr/Doubts.ts`: searched `pr/` for a reader of plan sections or of answer lines
  (`Sections.ts` reads headings and drops lines with inline code, so it cannot read ``D1 held: `x.ts` ``; `Names.ts`
  reads one section of a description; `Gate.namedTickets` reads one fixed phrase), `sizecap.plan.ts` (its `unfenced`
  is reused, exported), and npm's `remark`/`mdast` parsers (a new dependency for two line patterns). None fits whole.
- Reading the plan at the head: searched `pr/Changes.ts` (paths only), `git/Git.ts` (`top`, `diff`), and `@kalfa/git`:
  `Repository.readText` fits and is already reached from this folder through `pr/ReviewGit.ts`. Reused, no new git code.
- `.agents/skills/lead/scripts/pr/Issues.ts` and `.agents/skills/lead/scripts/pr/IssuesGh.ts`: not new here. Searched
  main and the open pull requests for a reader of one issue: pull request 2421 adds both files; this plan reuses them
  and only its `open` case gains `labels`, so it lands after 2421.
- The doubt rules in `plancheck.sh`: a new function in an existing file, beside `classes()`, which reads a section the
  same way. Searched plancheck for a section rule to extend: `classes()` and `estimate()` read one section each; neither
  checks list items.

## Calls taken

- **Read the plan with `Repository.readText`, not a new `Changes.file`, 80%.** Why: an existing tool, with its own laws;
  the cost is `Repository` in `Gate.Needs` and one line in three `land.ts` layers and `flow/landing.ts`.
- **A merged pull request is not checked, 85%.** Why: an issue's state moves after the merge, so `replay.ts` on old
  pull requests would refuse what passed. The review check does the same.
- **Answer lines are read anywhere in the description, outside fences, 85%.** Why: no new section heading, so the pr
  skill's template keeps its three sections; a fence holds examples, never answers.
- **Refuse a kalfa pull request whose plans both list doubts, 80%.** Why: bare ids would be ambiguous, and a prefix
  grammar is more code for a case not seen in the 60 merged pull requests read.
- **`doubt` is a constant, not a setting, 90%.** Lead tooling has no settings file (`pr/ReviewGit.ts` says so), the
  owner named the label, and changing it means changing the issues that carry it.
- **The kalfa scope is a constant `kalfa/` prefix, not `Review.REVIEWED`, 85%.** The owner named `kalfa/` alone;
  `REVIEWED` also holds `next/` and root config files.
- **No glossary change, 80%.** Today's lead tooling has no context in `.kalfa/glossary/GLOSSARY-MAP.md`, and "doubt",
  "held" and "open" are plain words used as the plan skill already uses them.
- **No change to `ci-required`, 85%.** The owner asked for the least code; the `land.ts` paths are the gate, as for the
  description checks today.

## Is this a setting?

- The label: no (Calls taken). The scope: no, a constant the owner named. The three verdict words: no, they are the
  format, and the review and the gate must agree on them.

## What fact is lost if not recorded now

- Which doubt a pull request settled and how: the description becomes the squash commit's message on main, so each
  answer line is kept with the code it judged. Without the gate, only chat holds it.
- That the old 69 doubt sections have no ids and are not read by the gate: the decision says so.

## Validation

The tests step runs its own new and changed test files by path. The lead runs `--changed origin/main` and
`pnpm typecheck` at the end, outside any box, and makes the `doubt` label once before the first kalfa pull request
needs it: `gh api repos/kamp-us/tea-fabrika/labels -f name=doubt -f description="A plan doubt left open at merge"`.

## Size

85% sure of the size, from the files read: the module is two line patterns and a comparison, the check is as long as
`review`, and the plancheck rule is as long as `classes()`.

1. One pull request, after 2412 and 2421 land: `Doubts.ts`, the gate check, `labels` on `Issues`, the plancheck rule,
   the prose and the decision. 126 lines of product code, about 25 lines of prose, about 300 lines of tests. It lands
   whole: the skills that tell the review and the lead to write the lines and the gate that reads them must merge
   together.

Estimate: 4 steps, $35

## Order with other pull requests

2421 lands first: this plan reuses its `Issues` service and its `Needs`. 2412 lands before or after 2421; it removes the
signatures check beside the new one, so this branch merges main in after both. 2413 touches nothing here. If 2421's
build has not started when this plan is approved, adding `labels` to its `open` case there saves this pull request
three files; the lead can make that one-line amendment to 2421's plan.

## New names

- `Doubts` (`ids`, `answers`, `named`, `refusal`, `Answer` with `held`, `wrong`, `open`, `bad`): plain words, as the plan
  skill already says "doubt". _Avoid_: risk, concern, caveat.
- `Gate.doubts`: the check's name, beside `Gate.review`.

## Records

- A new decision, written by the lead with the adr skill, titled "A kalfa pull request answers each plan doubt before
  it merges", at `.kalfa/decisions/0095-a-kalfa-pull-request-answers-each-plan-doubt-before-it-merges.md` (or the next
  free number). Points: the owner's decision of 2026-11-28 that doubts get settled, not only written; why (about 171
  doubts sat in 59 plans on main with nothing tracking them, and one turned out wrong and was a security hole); the
  owner's narrowing the same day to kalfa product code and the least code; the three answers and the `doubt` label
  (only a member with triage access can set a label, so an outsider's issue cannot settle a doubt); the plan is found
  in the diff or on a `Plan:` line; what it gives up (D1 and D3; the gate stops a forgotten answer, not a false one, as
  0093 says of the review record; a merge outside the `land.ts` paths skips it, since `ci-required` does not read it);
  the options not taken (the branch name, which missed 5 of 30; a check of the `wrong` commit; a new Plancheck-Version;
  a review status per doubt).
- No pattern doc changes.

## What this cannot tell us

- How often a later slice names no plan (D1), and whether the two readers drift (D2).
- Whether `held` evidence is true: the review judges it, the gate only sees it is there.
- Whether the 69 old doubt sections hold doubts that are still wrong. Nothing here reads them.
- The false alarms of the new refusal on real pull requests: no plan on main has ids yet, so `replay.ts` on the open
  and last 20 merged pull requests can only show zero refusals. The generated laws stand in until the first kalfa plans
  with ids land.

## Open questions

1. Should the doubts already sitting in merged kalfa plans (the about 171 in 59 plans) be swept once, each answered or
   filed as a `doubt` issue? My lean: no sweep now, and one ticket to sweep only the kalfa plans whose code is still
   being built, 70%, because the owner asked for the least work and most of those doubts were about code that has
   since been reviewed.

## Findings

- None outside the task. Pull request 2421's plan says the lead link in `stepcommit.sh` still reads GraphQL; that is
  its own finding, not repeated here.
