
Plancheck-Version: 3

# Plan: the merge gate checks `Closes #<N>` against GitHub issues, and tickets move to GitHub issues (ticket to be filed)

This is today's lead tooling (`.agents/skills/lead/scripts/`, `.agents/skills/step-commit/`) and skill prose, not
`next/`, and not product. The ticket is to be filed; its title and body are in the plan step's report. The owner is
present. On 2026-11-28 the owner asked to remove what slows cloud agents down, and then decided that tickets go to
GitHub issues (the lead relayed the decision; this plan records it, see Records).

**The answer first.** The app's tracker cannot be read from a cloud session, and no longer has to be: from now on a
ticket is a GitHub issue of this repo, a pull request closes one with GitHub's own `Closes #<N>`, and the gate reads
each N over REST (`gh api repos/<repo>/issues/<N>`), which works from a cloud session. The gate refuses a number that is
not an open issue of this repo: closed, missing, moved, or a pull request. The old `fabrika close ticket <N>` line is
refused everywhere, laptop included, with a line that names the new form. The skills and `AGENTS.md` lines that send
agents to the app's tracker are rewritten.

```ts
// The whole idea, a sketch. Gate.ts reads issues through a new Issues service; PullRequestsGh.ts is not touched.
//
//   land.ts check 2420                         (cloud session or laptop, the same answer on both)
//     body (title + description)               "Plan: X\n...\nCloses #2417\nfixes: #2418\nfabrika close ticket 1290"
//     Gate.closing(text)                       { issues: [2417, 2418], elsewhere: [], tracker: [1290] }
//     tracker line  -> refuse                  "fabrika close ticket 1290: tickets are GitHub issues now; a pull request
//                                               closes one with a line `Closes #<N>`. Close tracker ticket 1290 by hand"
//     (with no tracker line)
//     Issues.issue(2417)  GET repos/<repo>/issues/2417   -> open   -> ok
//     Issues.issue(2418)  GET repos/<repo>/issues/2418   -> pull   -> refuse "#2418 is a pull request: merging this
//                                               one would close it too"
//   No read of the app's tracker, no app, no home folder.
```

## Doubts, read first

- **GitHub's own parser is not published.** The docs list the nine keywords, an optional colon, any letter case, the
  `#N` and `owner/repo#N` forms, and that the pull request must merge into the default branch. They do not say whether a
  keyword inside a code block or a quote counts. The gate reads the whole title and description, fences included, so it
  may refuse a pull request that GitHub would not act on; it never lets one pass that GitHub would act on. 75% sure that
  is the right side to err on. A person can settle it by merging one test pull request with a keyword inside a fence.
- **A merge through the merge queue closes the issue.** The docs say a keyword closes the issue when the pull request
  merges into the default branch; they do not name the merge queue. 85% sure it does (the queue's merge is a merge into
  main). H1 below checks it on the build's own pull request.
- **The URL form** (`Closes https://github.com/<owner>/<repo>/issues/<N>`) is not in the docs I read. The gate refuses
  any closing keyword followed by a URL and asks for `#N` instead. 75% sure GitHub acts on that form; refusing it costs
  one edit of a body.

## What changes, in one paragraph

`pr/Gate.ts` drops its tracker check (`unopenTickets`, which needs `Tickets`) and gets a closing check that needs a new
`Issues` service (`pr/Issues.ts`, contract only), with a `gh` REST layer (`pr/IssuesGh.ts`) and an in-memory layer
(`pr/IssuesTest.ts`). Every composition root that runs the gate (`land.ts`, `chain.ts`, `flow/landing.ts`) provides
`IssuesGh.layer`; the type checker names any it misses. `stepcommit.sh` signs a lead link under an open GitHub issue,
read over REST, in place of the tracker list and `gh issue view` (GraphQL, refused from a cloud session). The skills,
`AGENTS.md` and `.kalfa/issue-tracker.md` say tickets are GitHub issues; `skillscheck.sh` refuses the tracker's tool
names in skill prose and `AGENTS.md`. A new decision records the owner's choice. The after-merge tracker closes
(`Queue.closeNamed`, `Queue.reconcile`, `TicketsCli.ts`, the timer's ticket pass) stay as they are: they close the
tracker tickets that already-merged pull requests name, and a later cleanup ticket removes them (Findings).

## Searched first

- How the tracker could be read from the cloud, before the owner's decision. Evidence, for the record: the tracker is
  a stream on the app's ledger (`.kalfa/decisions/0031-tickets-live-on-our-ledger.md`, `programs/tracker/README.md`).
  A home's ledger is its own `ledger.sqlite` file unless `ledger.json` connects it to a ledger server
  (`apps/fabrika/src/host/connection.ts`). No ledger server is deployed: "Nothing here has been deployed"
  (`packages/ledger-server/README.md`) and "A deployed Durable Object. Only the local one has been run"
  (`packages/fabrika/src/host/README.md`). The agents' tracker tools are served on a local socket of the running app
  (`packages/fabrika/src/mcp/serve.ts`). The lead tooling reads it through `node apps/fabrika/src/cli.ts post list`
  under `~/Library/Application Support/@kampus/fabrika-app` (`pr/TicketsCli.ts`). A cloud session has none of that
  (`~/Library` does not exist there). The cloud session's proxy also refuses the GitHub Actions variables route (HTTP
  403) and GraphQL (HTTP 403), and allows the REST issues route: `gh api repos/<repo>/issues/2409` answered
  `{"state":"closed"}` with a `pull_request` key, and `issues/999999` answered HTTP 404 `Not Found`.
- The gate as built on main: `pr/Gate.ts` (`PHRASE`, `namedTickets`, `unopenTickets`, `body`, `Needs`),
  `pr/Tickets.ts`, `pr/TicketsCli.ts`, `pr/TicketsTest.ts`, `pr/Queue.ts` (`closeNamed`, `reconcile`, which keep using
  `namedTickets`), `land.ts` (the layers at `queueServices`, the `check` command and `arm`), `chain.ts` (`services`),
  `flow/landing.ts`, `gcloop.ts` (the ticket pass), `pr/command.ts`, `pr/ReviewsGh.ts` and its test (the model for a
  `gh` layer and its stand-in), `pr/PullRequestsGh.ts` (`openIssues`, REST already, read only, not changed).
- `stepcommit.sh` lines 103 to 131 (the lead link's ticket check) and its stand-in `gh` in `stepcommit.test.ts`.
- Pull request https://github.com/kamp-us/tea-fabrika/pull/2413 and its plan `.kalfa/quests/land-from-cloud-PLAN.md`
  on its branch: it changes `pr/PullRequestsGh.ts` and adds one line to the lead skill's "Tool facts that cost us time";
  this plan touches neither that file nor that line.
- Settled notes: `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "tracker",
  "cloud session", "ticket" and "github issue". Hits read: 0031 (tickets live on our ledger), 0033 (build our own tools
  first, "the tracker first"), 0002 (today's version is frozen), `.kalfa/runbooks/run-a-pipeline-ticket.md` (a record
  of one run, left as it is), `.kalfa/glossary/GLOSSARY-MAP.md` (no context for today's lead tooling).
- Installed versions (the lockfile at the repo root): effect 4.1.3 with a local patch, @effect/vitest 4.1.3, vitest 5.1.2. The APIs
  the sketch uses (`Schema.TaggedUnion`, `Schema.TaggedError`, `Context.Service`, `Schema.fromJsonString`,
  `Schema.isGreaterThan`) are in effect 4.1.3's `Schema.d.ts` or already used in this folder.

## How others do it

- **GitHub's closing keywords** are the industry's own way to tie a merge to an issue. Read from the source of GitHub's
  docs (`content/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue.md` in the
  `github/docs` repository): the keywords are close, closes, closed, fix, fixes, fixed, resolve, resolves, resolved; "The
  keywords can be followed by colons or in uppercase"; the same repository takes `KEYWORD #ISSUE-NUMBER`, another takes
  `KEYWORD OWNER/REPOSITORY#ISSUE-NUMBER`; several issues need the full syntax for each; "The pull request must be on
  the default branch"; a keyword that names a pull request links them, and "Merging the referencing pull request also
  closes the referenced pull request". The last point is why the gate refuses a number that is a pull request.
- **REST "Get an issue"** (`GET /repos/{owner}/{repo}/issues/{issue_number}`): a pull request answers it too, with a
  `pull_request` key; a moved issue answers 301 and a deleted one 410 (GitHub REST docs, not fetched: the docs host is
  outside this session's network; the 404 and the `pull_request` key were seen in real answers above).
- **Elm and Erlang/OTP** have nothing to say about issue trackers. The shape follows the folder's own pattern: a
  contract file, a `gh` layer, an in-memory layer, as `Reviews`, `Tickets` and `Checks` are built.

## The shape

```ts
// pr/Issues.ts: the contract only (a service file holds only its contract).
import { Context, Schema } from "effect";
import type { Effect } from "effect";

/** GitHub could not be asked, or answered a shape we do not read. The reason never holds a local path or a token. */
export class IssuesError extends Schema.TaggedError<IssuesError, { readonly brand: unique symbol }>()("IssuesError", {
  reason: Schema.String,
}) {}

/** What one number is in this repo, as the issues route answers it. */
export const Issue = Schema.TaggedUnion({
  open: {},
  closed: {},
  /** A pull request answers the issues route too; a closing keyword would close it. */
  pull: {},
  /** 404 or 410: no such issue here, or deleted. */
  missing: {},
  /** The answer belongs to another repository: the issue was transferred. */
  moved: { to: Schema.String },
});
export type Issue = typeof Issue.Type;

export class Issues extends Context.Service<
  Issues,
  { readonly issue: (number: number) => Effect.Effect<Issue, IssuesError> }
>()("lead/pr/Issues") {}
```

```ts
// pr/IssuesGh.ts: a sketch. One `gh api repos/<repo>/issues/<n>` per call, through ./command.ts `run`, as ReviewsGh.
// The answer's keys we read: state ("open" | "closed"), repository_url, and whether `pull_request` is an own key.
const Answer = Schema.fromJsonString(
  Schema.Struct({
    state: Schema.Literals(["open", "closed"]),
    repository_url: Schema.String,
    pull_request: Schema.optionalKey(Schema.Unknown),
  }),
);
// exit 0           decode -> repository_url must end `/repos/<repo>` (else moved) -> pull_request key (else pull)
//                  -> state
// exit != 0        stderr holds "HTTP 404" or "HTTP 410"  -> missing
//                  anything else                          -> IssuesError { reason: lastLine(ran) }
export const layer = (repo: string): Layer.Layer<Issues, never, ChildProcessSpawner.ChildProcessSpawner> => ...
```

```ts
// pr/Gate.ts: the parser and the check, a sketch.
const KEYWORD = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+(https?:\/\/\S+|[\w.-]+\/[\w.-]+#[0-9]+|#[0-9]+)\b/giu;

/** What a title and description ask a merge to close: this repo's issue numbers in order, each once; references
 *  to anywhere else (another repo, a URL); and old tracker lines, which only `PHRASE` matches. */
export const closing = (text: string): {
  readonly issues: ReadonlyArray<number>;
  readonly elsewhere: ReadonlyArray<string>;
  readonly tracker: ReadonlyArray<number>;
} => ...;

// Gate.body: leak grep, Sections, Names, then `closingRefusal(title + "\n" + body)`:
//   tracker lines   -> one refusal naming each, and `Closes #<N>` as the form to write; no issue is read
//   elsewhere       -> one refusal naming each: "only this repo's issues, as `Closes #<N>`"
//   each issue N    -> Issues.issue(N), one at a time, each N once:
//                      open ok | closed "is closed" | pull "is a pull request: merging this one would close it too"
//                      | missing "is no issue of this repo" | moved "moved to <to>" | IssuesError "cannot read: <reason>"
// export type Needs = PullRequests | Pushes | Issues | Signatures | Changes | Reviews;   (Tickets leaves the gate)
```

`namedTickets` and `PHRASE` stay exported: `Queue.closeNamed` and `Queue.reconcile` still read old merged bodies.

```py
# stepcommit.sh, the lead link's ticket check, a sketch: one REST read, no tracker, no GraphQL.
viewed = subprocess.run(["gh", "api", "repos/{owner}/{repo}/issues/" + ticket], capture_output=True, text=True)
# exit 0 and open and no "pull_request" key  -> pass
# exit 0 otherwise, or "HTTP 404" / "HTTP 410" in stderr  -> refuse unknown_ticket, naming `gh issue create`
# any other failure (no network, 403)        -> refuse "GitHub cannot say if ticket N is an open issue"
```

`STEPCOMMIT_TICKETS` and the tracker lister go; the stand-in `gh` in `stepcommit.test.ts` answers `api` instead of
`issue view`.

## One value traced: pull request 2420 from a cloud session

1. A cloud lead writes the body of 2420 with `Closes #2417` and runs `node .agents/skills/lead/scripts/land.ts check 2420`.
2. `land.ts` builds the gate's layers with `IssuesGh.layer(env.GH_REPO)`; `env.sh` gives `GH_REPO` from the origin URL
   (it read the right `<owner>/<repo>` in this session).
3. `Gate.before` runs its checks in today's order. At `body`, the leak grep and the section and name checks pass.
4. `closing(title + "\n" + body)` gives `{ issues: [2417], elsewhere: [], tracker: [] }`.
5. `Issues.issue(2417)` runs `gh api repos/<repo>/issues/2417`: exit 0, `state: "open"`, `repository_url` ends with
   `/repos/<repo>`, no `pull_request` key, so `open`. The body check passes, and the gate goes on to signatures and the
   review record.
6. `check` prints its one line and exits 0. `queue` runs the same gate, then GitHub's queue merges 2420 into main, and
   GitHub closes issue 2417 with a link to 2420 (H1 checks this once).
7. On the laptop, `land.ts merged 2420` says "no fabrika close ticket line; closed no tickets", as for any body today.

## The rules the code takes, each with its note

- A ticket is a GitHub issue of this repo: the owner's decision of 2026-11-28, recorded in the new decision (Records).
- The gate refuses before the merge what would be found too late after it (the comment on `unopenTickets` in
  `pr/Gate.ts`): kept, now against GitHub.
- The title and the description become the squash commit's text (the comment on `Gate.body`), so both are scanned.
- Each layer is its own file and a service file holds only its contract (the head comment of `pr/Tickets.ts`).

## What fact is lost if not recorded now

- That the app's tracker cannot be read from a cloud session, and why (no deployed ledger server; a local socket and a
  local file). The new decision's context holds it, with the paths in "Searched first".
- That the cloud proxy refuses GraphQL and the Actions variables route, and allows REST issues. One line in the lead
  skill's ticket section holds it.

## Is this a setting?

- Which repo: no; `GH_REPO` from `env.sh` already names it, and the gate checks only that repo's issues.
- Which keywords: no; they are GitHub's list, fixed in GitHub's docs, so they are a constant with the docs path in a
  comment.
- Accepting the tracker line on the laptop: no; one rule everywhere is the point (see Calls taken).

## Generators

The closing parser (`closing`) gets titles and descriptions built from these classes:

- (a) each of the nine keywords in mixed letter case, with and without a colon, before `#N`.
- (b) a keyword inside a longer word (`unfixed #3`, `prefixes #4`), a keyword with no `#` after it, and a bare `#N`.
- (c) another repo's form `<owner>/<repo>#N`, and a URL after a keyword.
- (d) a keyword reference in the title only.
- (e) `fabrika close ticket N` on a line of its own, also when N is an open issue.
- (m) one N named several times, in several forms of (a).

`Issues.issue` answers, as `IssuesTest` holds them and as `IssuesGh` reads real `gh` answers:

- (f) an open issue of this repo.
- (g) a closed issue.
- (h) a pull request, open or closed (its answer has a `pull_request` key and passes the shape and repo checks).
- (i) HTTP 404 and HTTP 410.
- (j) an answer whose `repository_url` names another repository (passes the shape check).
- (k) any other `gh` failure: HTTP 403, no network.
- (l) an exit-0 answer that does not decode: no `state`, a `state` of another word, not JSON.

`stepcommit.sh`'s lead link check gets:

- (n) a stand-in `gh` that answers only `api repos/{owner}/{repo}/issues/<N>`, with (f) to (k) as answers.

`skillscheck.sh` gets:

- (o) a generated repo whose skill prose (a `SKILL.md`, a file under a skill's `references/`) or `AGENTS.md` names
  `tracker_file`, `tracker_comment`, `tracker_close` or `tracker_query`.

## Laws

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| G1: `closing` finds each keyword reference to this repo, in any case, with or without a colon, in the title or the body, in order, each N once (100 runs) | test | fc.record: title and body built from (a), (b), (d) and (m), with known references | match only `Closes`, (a) red; drop the leading `\b`, (b) red; scan the body only, (d) red; list each mention, (m) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G2: another repo's form and a URL after a keyword are in `elsewhere`, never in `issues`, and the gate refuses them by name without reading any issue (100 runs) | test | fc.record: bodies of (c) mixed with (a) | read `<owner>/<repo>#N` as `#N`, (c) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G3: a `fabrika close ticket N` line is refused on every path, naming N and the `Closes #<N>` form, and no issue is read, even when N is an open issue (100 runs) | test | fc.integer: N, with the line of (e), and IssuesTest holding N open | accept the line when N is an open issue, (e) red | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| G4: each named N passes only when it is an open issue; a closed one, a pull request, a missing one and a moved one are each refused by name with their own words; a read failure refuses with its reason (100 runs) | test | fc.array: numbers, each given one answer of (f), (g), (h), (i), (j) or (k) in IssuesTest | refuse an open issue, (f) red; skip the state, (g) red; skip the pull request case, (h) red; word a missing one as a read failure, (i) red; skip the moved case, (j) red; let a read failure pass, (k) red | `.agents/skills/lead/scripts/pr/Queue.test.ts` (the `body` laws) |
| G5: every path (`check`, `queue`, `run`, `merge`, `merge --admin`, `admin`, `arm`) refuses a body that G3 or G4 refuses, with the gate's own words | test | scenario: the Gate.test defect table, its `ticket` row now a closed issue and a new `tracker` row | let `arm` skip the closing check | `.agents/skills/lead/scripts/pr/Gate.test.ts` |
| I1: `IssuesGh` asks `gh api repos/<repo>/issues/<N>` once per call and reads open, closed and pull request answers | test | vector: real `gh api` answers for an open issue, a closed issue and a pull request of this repo, trimmed to the keys read | read `issues/<N+1>` | `.agents/skills/lead/scripts/pr/IssuesGh.test.ts` |
| I2: the `pull_request` own key makes `pull`, whatever the state | test | vector: (h), the real answer for pull request 2409 | delete the `pull_request` own-key check, (h) red | `.agents/skills/lead/scripts/pr/IssuesGh.test.ts` |
| I3: HTTP 404 and 410 read as `missing`; any other failure is an `IssuesError` with gh's last line and no local path | test | vector: (i), the real 404 answer seen in a cloud session, and (k) a 403 | read every failure as `missing`, (k) red; read a 404 as an `IssuesError`, (i) red | `.agents/skills/lead/scripts/pr/IssuesGh.test.ts` |
| I4: an answer from another repository reads as `moved`, naming it | test | vector: (j), the open-issue answer with its `repository_url` changed | delete the `repository_url` equality, (j) red | `.agents/skills/lead/scripts/pr/IssuesGh.test.ts` |
| I5: an exit-0 answer that does not decode is an `IssuesError`, never `open` | test | format: (l), three answers: no `state`, `state: "merged"`, not JSON | `Schema.String` for `state` and `open` for any other word, (l) red | `.agents/skills/lead/scripts/pr/IssuesGh.test.ts` |
| T1: every composition root that runs the gate provides `Issues`; `Gate.Needs` has `Issues` and not `Tickets` | type | type | leave `IssuesGh.layer` out of `chain.ts` `services` | `pnpm typecheck` |
| S1: a lead link signs under an open issue, read with `gh api`, and is refused under a closed issue, a pull request or a missing number with `unknown_ticket`, and under a GitHub that cannot answer with its own line; no tracker command runs | test | scenario: (n), each answer of (f) to (k) | keep `gh issue view`, (n) red | `.agents/skills/step-commit/scripts/stepcommit.test.ts` |
| K1: `skillscheck.sh` refuses skill prose and `AGENTS.md` that name the tracker's tool names, and passes the repo after the build | test | scenario: (o), one generated repo per place | read only `SKILL.md`, not `references/` or `AGENTS.md`, (o) red | `.agents/skills/lead/scripts/skillscheck.test.ts` |
| H1: from a cloud session, `land.ts check` and then `land.ts queue <pr> --wait-ci` pass on the build's own pull request with `Closes #<this ticket's issue>`; after GitHub merges it, the issue is closed and links the pull request | test | scenario: one real pull request, the build's own, from a cloud session | a body with `Closes #<a closed issue>`: `check` exits 1 naming it | the lead, by hand, before and after it lands |

No law here needs the owner's Mac, launchd, the real app or a real socket, so none is host-only. H1 uses real GitHub and
needs no `.integration.` file: I1 to I5 prove the reading on real answers recorded once (`vector:`), and H1 is the one
look at a real merge. The tests step records the vectors with read-only `gh api` calls; it runs no write.

## Files

| File | Owner | Product lines expected | Change |
|---|---|---|---|
| .agents/skills/lead/scripts/pr/Issues.ts | build | 30 | new: the contract, `Issue`, `IssuesError` |
| .agents/skills/lead/scripts/pr/IssuesGh.ts | build | 60 | new: the `gh` REST layer |
| .agents/skills/lead/scripts/pr/IssuesTest.ts | tests | tests | new: the in-memory layer, answers by number, `asked` keeps each call |
| .agents/skills/lead/scripts/pr/IssuesGh.test.ts | tests | tests | new: I1 to I5 on a stand-in `gh` and real vectors |
| .agents/skills/lead/scripts/pr/Gate.ts | build | 60 | `closing`, the closing check in `body`, `Needs`; `unopenTickets` goes; comments say GitHub issues |
| .agents/skills/lead/scripts/pr/Gate.test.ts | tests | tests | G1, G2, G3, G5; `IssuesTest` in place of `TicketsTest` where the gate runs |
| .agents/skills/lead/scripts/pr/Queue.test.ts | tests | tests | G4 in place of the tracker `body` laws; layers gain `IssuesTest` |
| .agents/skills/lead/scripts/pr/Merge.test.ts | tests | tests | layers gain `IssuesTest` |
| .agents/skills/lead/scripts/pr/Arm.test.ts | tests | tests | layers gain `IssuesTest` |
| .agents/skills/lead/scripts/land.ts | build | 10 | `IssuesGh.layer(env.GH_REPO)` in each gate layer; the head comment's `check` and `merged` paragraphs |
| .agents/skills/lead/scripts/chain.ts | build | 2 | `IssuesGh.layer` in `services` |
| .agents/skills/lead/scripts/flow/landing.ts | build | 3 | `IssuesGh` for `Queue.add`; its comment |
| .agents/skills/step-commit/scripts/stepcommit.sh | build | 20 | the lead link's ticket check reads one issue over REST; `STEPCOMMIT_TICKETS` and the tracker lister go |
| .agents/skills/step-commit/scripts/stepcommit.test.ts | tests | tests | S1; the stand-in `gh` answers `api` |
| .agents/skills/lead/scripts/skillscheck.sh | tests | 10 | refuse `tracker_file`, `tracker_comment`, `tracker_close`, `tracker_query` in skill prose and `AGENTS.md` |
| .agents/skills/lead/scripts/skillscheck.test.ts | tests | tests | K1 |
| AGENTS.md | build | docs | lines 3 to 7: a ticket for this repo is a GitHub issue; the link to the lead skill's ticket section |
| .agents/skills/lead/SKILL.md | build | docs | see "Prose that changes" |
| .agents/skills/pr/SKILL.md | build | docs | lines 178 and 179: `land.ts check` checks each `Closes #<N>`; the tracker line is refused |
| .agents/skills/step-commit/SKILL.md | build | docs | lines 53 to 56: a lead link needs an open GitHub issue; file one with `gh issue create` |
| .agents/skills/mutation/SKILL.md | build | docs | lines 3, 14, 225, 226 and 234: a gap is a GitHub issue; the duplicate count reads issues over REST |
| .agents/skills/guidelines/SKILL.md | build | docs | line 206: file the build as a GitHub issue |
| .agents/skills/plan/SKILL.md | build | docs | line 20: "the ticket (a GitHub issue)" |
| .kalfa/issue-tracker.md | build | docs | lines 3, 54, 61 and 62: every ticket is a GitHub issue; old tracker numbers are below 1300 and are not GitHub's |
| .kalfa/decisions/0094-tickets-are-github-issues.md | lead | docs | new decision, by the adr skill: the owner's choice, what it replaces, why the tracker could not be read from the cloud |
| .kalfa/decisions/0031-tickets-live-on-our-ledger.md | lead | docs | the changed line reworded with a pointer to 0094 |
| .kalfa/decisions/0033-build-our-own-tools-first.md | lead | docs | "the tracker first" reworded with a pointer to 0094 |

## Prose that changes

The build rewrites each line the lead named, and the review checks them with
`rg -n "tracker_(file|comment|close|query)|fabrika close ticket|app's own tracker" AGENTS.md .agents .kalfa/issue-tracker.md`.
Each remaining hit must say the old form is refused or name a merged pull request's old line.

- `AGENTS.md` lines 3 to 7: what is next lives in this repo's GitHub issues; `.kalfa/issue-tracker.md` says how.
- `.agents/skills/lead/SKILL.md`: line 228 (file the rest as a GitHub issue), 297 and 433 (the quest brief's `## pr`
  and the PR body take `Closes #<N>`), 367 (what `check` checks), 565 (the hourly mutation run files no issue yet),
  636 to 642 (after the merge GitHub closes the issue; `land.ts merged` still closes the tracker tickets of old merged
  pull requests), and 719 to 731, "Tickets and tracker posts": tickets and posts are GitHub issues and their comments,
  through `gh issue create` and `gh issue comment` on the laptop and `gh api repos/<repo>/issues` from a cloud session,
  where GraphQL is refused. The heading keeps its anchor, or `AGENTS.md`'s link changes with it.
- `.agents/skills/pr/SKILL.md` lines 178 and 179, `.agents/skills/step-commit/SKILL.md` lines 53 to 56,
  `.agents/skills/mutation/SKILL.md` lines 3, 14, 225, 226 and 234, `.agents/skills/guidelines/SKILL.md` line 206,
  `.agents/skills/plan/SKILL.md` line 20, `.kalfa/issue-tracker.md` lines 3, 54, 61 and 62.
- Left as they are: `.agents/skills/wayfinder/`, `.agents/skills/to-tickets/` and
  `.agents/skills/software-factory/` say "tracker" for any issue tracker; `.kalfa/runbooks/run-a-pipeline-ticket.md` is
  the record of one run; `README.md` and `programs/tracker/` describe today's app, which keeps its tracker program
  (today's version is frozen, decision 0002).

## Existing tools

- `.agents/skills/lead/scripts/pr/Issues.ts`: searched this folder for a service that reads one issue (none:
  `PullRequests.openIssues` lists open issue numbers and cannot tell a pull request, a closed issue and a missing one
  apart, and its file is changed by pull request 2413), `@kalfa/codehost/github` in `kalfa/` (next's code hosting
  context; today's tooling does not import `kalfa/`), and npm's `@octokit/rest` (a new dependency for one GET that
  `gh` already does). None fits.
- `.agents/skills/lead/scripts/pr/IssuesGh.ts`: searched for a `gh` REST reader to reuse: `pr/command.ts` `run` and
  `lastLine` are used as `pr/ReviewsGh.ts` uses them; no reader of one issue exists.
- `Gate.closing`, a new function in `pr/Gate.ts`: searched for a parser of GitHub's closing keywords in the repo
  (`rg -n -i "closes #|close[sd]?\\b.*#[0-9]" .agents kalfa next` found only prose) and on npm (`issue-regex` matches
  every `#N` reference, not the closing keywords, and would be a new dependency). None fits.

## Calls taken

- **Refuse the `fabrika close ticket <N>` line everywhere, laptop included, 85%.** Why: one rule on every machine is
  what the cloud needs; accepting it on the laptop alone makes `check` answer differently by machine, the failure that
  started this ticket (pull request 2409). Cost: a tracker ticket still open is closed by hand, or moved to an issue.
- **Read each N over REST, one at a time, not the list of open issues, 85%.** Why: only the single read tells a pull
  request (which a keyword would close), a closed issue, a missing one and a moved one apart, so the refusal says what
  to fix; the lead named this route. Cost: one call per number, usually one or two.
- **Scan the title and the description, fences included, 75%.** See Doubts.
- **Refuse another repo's form and the URL form, 80%.** Why: the gate can check only this repo's issues, and a
  reference it cannot check is a close it cannot promise.
- **A comma list after one keyword (`Closes #1, #2`)**: only `#1` is read, as GitHub's docs say only the first is
  closed. The gate does not warn about `#2`, 70%: a warning would need a rule for every bare `#N` in prose.
- **Keep the after-merge tracker closes and the timer's ticket pass for now, 85%.** Why: they close tracker tickets that
  already-merged pull requests name, and removing them is a separate cleanup with its own tests (Findings).
- **`stepcommit.sh` reads only GitHub, 80%.** Why: the tickets are GitHub issues now; a quest in flight under a tracker
  number gets a GitHub issue for its lead links. Doubt: a quest started before the change and committing after it is
  refused until it has an issue; the lead can file one in a minute.
- **No glossary change, 85%.** "Issue", "pull request" and "closing keyword" are GitHub's own words (the docs above),
  and today's lead tooling has no context in `.kalfa/glossary/GLOSSARY-MAP.md`.

## Validation

The tests step runs its own new and changed test files by path. The lead runs `--changed origin/main` and
`pnpm typecheck` at the end, outside any box, and H1 by hand.

## Size

90% sure of the size, from the files read: the contract and the layer are as small as `Reviews` and `ReviewsGh`, and
the gate change replaces one function.

1. One pull request, the gate, the `Issues` service, `stepcommit.sh`, `skillscheck.sh`, the prose and the decision:
   195 lines of product code, about 60 lines of prose, and about 350 lines of tests. It lands whole: the prose that
   says "write `Closes #<N>`" and the gate that checks it must merge together.

Estimate: 4 steps, $45

## New names

- `Issues`, `IssuesError`, `Issue` (`open`, `closed`, `pull`, `missing`, `moved`): GitHub's own words for an issue and
  its state (REST "Get an issue"). _Avoid_: ticket store, tracker.
- `IssuesGh.layer`, `IssuesTest.layer`: the folder's naming for a `gh` layer and an in-memory layer.
- `Gate.closing`: what GitHub's docs call closing keywords. _Avoid_: close lines, ticket lines.

## Records

- A new decision, `.kalfa/decisions/0094-tickets-are-github-issues.md`, written by the lead with the adr skill: tickets
  for this repo are GitHub issues, closed by `Closes #<N>`; why (cloud sessions cannot reach the app's tracker, with the
  evidence in "Searched first"); what it replaces. 0031 and 0033 get their changed lines reworded with a pointer, as
  `.kalfa/kalfa.toml` says. It is hard to reverse (every ticket's home moves) and a real trade-off (it gives up 0031's
  "only members can file" guard against prompt injection, since anyone can open an issue on a public repo; see
  What this cannot tell us).
- No pattern doc changes.

## What this cannot tell us

- Whether GitHub acts on a keyword inside a code block, or on the URL form. The gate errs toward refusing.
- That a merge-queue merge closes the issue. H1 shows it once.
- Who wrote an issue. On a public repo anyone can open one, and an agent that reads it reads text no member wrote.
  0031 called members-only filing its guard against prompt injection. This plan does not replace that guard; the
  decision has to say what does (for example: agents work only issues a member opened or labeled). That is the open
  question below.
- Whether the old tracker's open tickets are moved to issues, and by whom. This plan only stops new lines naming them.

## Open questions

1. 0031's guard: with tickets as GitHub issues on a public repo, may an agent start work only on an issue a member of
   the repo opened, or on any issue that carries a label only members can set? My lean: only an issue opened by a
   member (author association OWNER, MEMBER or COLLABORATOR), checked by the step that starts a quest, as its own
   ticket after this one; 70%, because a label is easier to add to an outside issue but is also easier to forget.

## Findings

- **The after-merge tracker closes become dead weight.** `pr/Queue.ts` `closeNamed` and `reconcile`, `pr/Tickets.ts`,
  `pr/TicketsCli.ts`, `pr/TicketsTest.ts` and the ticket pass in `gcloop.ts` read the app's tracker to close tickets
  that merged bodies name. After this plan no new body names one; once the old tracker tickets are moved or closed,
  they can go, with their tests. Proof: `rg -n "namedTickets" .agents` lists their only readers.
- **`stepcommit.sh` still asks GraphQL for the open pull requests** (`query = "query($owner..."` after the ticket
  check), which a cloud session's proxy refuses with HTTP 403, so a lead link cannot be signed from a cloud session even
  after this plan. Proof: the 403 text from `gh issue list` in this session names GraphQL as not available. Its own
  ticket: read the open pull requests over REST.
- **`Gate.unopenTickets` drops the tracker's reason** when the tracker cannot be read (`Effect.option`), so "cannot read
  the tracker" never says why. This plan removes the function, so nothing is to fix; noted so the pattern is not copied
  into the new check, which keeps the reason.
