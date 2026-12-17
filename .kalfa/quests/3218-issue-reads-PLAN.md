# Plan: ticket 3218, codehost reads issues as Open or Closed, a page at a time by update time

Today's tooling: `kalfa/codehost` (a kalfa package, not `next/`). One pull request, about 520 product lines. Ticket:
[3218](https://github.com/kamp-us/tea-fabrika/issues/3218). Decided design:
[3186's answer](https://github.com/kamp-us/tea-fabrika/issues/3186#issuecomment-7403386704), items 1 to 3, and
[3183's answer](https://github.com/kamp-us/tea-fabrika/issues/3183#issuecomment-7402443400). Map
[3179](https://github.com/kamp-us/tea-fabrika/issues/3179), order
[3193](https://github.com/kamp-us/tea-fabrika/issues/3193#issuecomment-7405064555). Closing issues on GraphQL (3219)
and issue comments with `Comment.Posted` (3220) are left out.

**Doubt first (two calls under or near 80%, both mine to make, both reversible in this pull request):**

1. `next` is not a bare `DateTime`. The decision says `next: Option<DateTime>`, and it also says "fall back to a page
   number for that second" when one second holds more issues than a page. A page number has to travel somewhere, so
   `next` must carry more than a time. This plan carries the issue numbers already given at that second
   (`Issue.Since`, below), not a page number, because GitHub documents no order among issues of one second, so a count
   to skip can skip an issue it never gave. **80% sure.**
2. The GitHub list does not follow `link` pages with `GitHub.pages`. The ticket says "through `GitHub.pages`". Following
   page numbers loses an issue when another issue, already read, is edited mid-read: it moves to the end, every later
   issue shifts back one place, and the first issue of the next page is never seen. The adapter instead asks page 1 again
   with a newer `since` after each GitHub page (keyset paging), and uses a page number only inside one second, which is
   the decision's own fallback. Each request still goes through `GitHub.call`. **75% sure**: it is about 40 lines more
   than `GitHub.pages`, and the race needs a write during a multi-page read. GI4 below is the law that tells them apart.

```ts
// The whole idea (sketch). A first full read and a catch-up are the same loop.
const loop = (repository: RepositoryPath, from: Issue.Since) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    const seen = new Map<Issue.IssueNumber, Issue.Issue>();
    let since = Option.some(from);
    while (Option.isSome(since)) {
      const page = yield* host.get(
        Read.issues(repository, new Issue.Filter({ states: ["Open"], updatedSince: since.value })),
      );
      for (const each of page.issues) seen.set(each.id.number, each); // a later one replaces an earlier: keep one by id
      since = page.next;
    }
    return seen;
  });
// page: Issue.Page { issues: [Open{#1, 10:00:00}, Open{#2, 10:00:05}], next: Some(Since{ at: 10:00:05, given: [2] }) }
```

## The answer

- **`Issue = Open | Closed`**, two `Schema.TaggedClass`es like `ChangeRequest`'s. Both carry `id`, `title`, `labels`,
  `milestone`, `assignees`, `createdAt`, `updatedAt`. `Closed` adds `closedAs` (`Completed | NotPlanned | Duplicate`)
  and `closedAt`. No body, no author.
- **`Read.issues(repository, Issue.Filter)` gives one `Issue.Page`**: `{ issues, next: Option<Issue.Since> }`, oldest
  update first, at most `codehost.list.most` issues. It never fails `TooMany`. Its type is `Read<Issue.Page>`.
- **`Issue.Since`** is where a read starts: a time, and the numbers of the issues updated exactly then that an earlier
  page already gave. `Issue.Since.from(time)` starts a first read. Its rule (`admits`) and how a page makes the next
  one (`Page.cut`) live in `Issue.ts`, so the core, the memory host and the GitHub adapter share one rule.
- **`Issue.Filter`**: `states`, `labels` (all of them, exact text), `milestone` (by number), `updatedSince`.
- **`Read.issue(IssueId)`** gives `Option<Issue>`. A number that is a pull request, gone, or moved gives none.
- **The memory host** holds whole issues: `file(host, issue)` takes an `Issue`, and a new `changeIssue` edits one.
  The shared laws I1 to I8 go in `/test`; the memory host and the GitHub adapter both run them.
- **On GitHub:** `GET /repos/{owner}/{repo}/issues` with `sort=updated&direction=asc&per_page=100`, `since` one second
  before `Since.at`, and pull requests dropped on this side.

## How others do it

- **Keyset (seek) paging.** The industry's answer to "page a list that changes while you read it" is to remember the
  sort key of the last row seen and ask for rows after it, not to count rows to skip. An offset "has no reference to
  the last row seen", so rows inserted or moved between pages shift the window
  ([use-the-index-luke, "No offset"](https://use-the-index-luke.com/no-offset)). Keyset needs a unique sort key; where
  the key ties, a database adds a unique column (the id). GitHub cannot sort by `(updated_at, number)`, so `Since.given`
  is the tie-breaker done on this side: "after `(at, these numbers)`".
- **GitHub's own catch-up.** REST `since` with `sort=updated` is GitHub's documented way to read what changed
  ([list repository issues](https://docs.github.com/en/rest/issues/issues?apiVersion=2022-11-28#list-repository-issues)).
  The REST page says "updated after"; the GraphQL schema's `IssueFilters.since` says "at or after". Which REST really
  does was not tested ([research note](../research/codehost-watch-and-issue-catch-up.md), section 3). The adapter asks
  one second early and drops older issues on this side, so it is right either way. Pull requests come back in the same
  list, marked by a `pull_request` key.
- **Erlang/OTP and Elm** have no paging story to borrow. The nearest shape is a cursor value the caller owns and hands
  back, as Elm's `Http` users do with a next-page token: the caller's loop holds state, the read is pure.
- **Our base.** `ChangeRequest` already has one class per state with a `Filter` whose `matches` the core checks every
  answer against (`kalfa/codehost/src/ChangeRequest.ts`). `Read.changeRequests` already takes `most + 1` from the
  adapter to tell "more" from "exactly `most`" (`kalfa/codehost/src/github/CodeHostGitHub.ts`, `list`). This plan reuses
  both shapes. The glossary's rule for accounts, "its name is only shown; two are the same when their ids are"
  (`kalfa/codehost/GLOSSARY.md`, Host account), is the reason a milestone is filtered by number, not title.

## The shape

### `kalfa/codehost/src/Issue.ts` (sketch, about +170 lines)

```ts
import { DateTime, Equal, Option, Schema } from "effect";

import { HostAccount } from "./HostAccount.ts";
// IssueNumber and IssueId stay as they are.

/** A label's name, exact text: "bug" and "Bug" are two labels here, though GitHub's filter takes them as one. */
export const Label = Schema.NonEmptyString.pipe(Schema.brand("@kalfa/codehost/Label"));
export type Label = typeof Label.Type;

export const MilestoneNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/MilestoneNumber"),
);
export type MilestoneNumber = typeof MilestoneNumber.Type;

/** A milestone, the same one as another when the numbers are; its title is only shown. */
export class Milestone extends Schema.Class<Milestone, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Milestone",
)({
  number: MilestoneNumber,
  title: Schema.String,
}) {}

const fields = {
  id: IssueId,
  title: Schema.String,
  labels: Schema.Array(Label), // host order
  milestone: Schema.OptionFromNullOr(Milestone),
  assignees: Schema.Array(HostAccount), // host order
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
};

export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssueOpen",
)("Open", fields) {}

export const ClosedAs = Schema.Literals(["Completed", "NotPlanned", "Duplicate"]);
export class Closed extends Schema.TaggedClass<Closed, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssueClosed",
)("Closed", {
  ...fields,
  closedAs: ClosedAs,
  closedAt: Schema.DateTimeUtc,
}) {}

export const Issue = Schema.Union([Open, Closed]);
export type Issue = typeof Issue.Type;
export const State = Schema.Literals(["Open", "Closed"]);

/**
 * Where an issue read starts: issues updated after `at`, and those updated exactly at `at` whose numbers are not in `given`.
 * `given` holds the issues an earlier page gave at that second, so the next read neither repeats nor skips one.
 */
export class Since extends Schema.Class<Since, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssueSince",
)({
  at: Schema.DateTimeUtc,
  given: Schema.UniqueArray(IssueNumber), // ascending
}) {
  /** A first read from a time: every issue updated at or after it. */
  static from(at: DateTime.Utc): Since;
  /** Whether a read from here gives this issue. */
  admits(issue: Issue): boolean; // updatedAt > at || (updatedAt == at && !given.includes(number))
}

export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssueFilter",
)({
  states: Schema.optionalKey(Schema.NonEmptyArray(State)),
  labels: Schema.optionalKey(Schema.NonEmptyArray(Label)), // all of them
  milestone: Schema.optionalKey(MilestoneNumber),
  updatedSince: Schema.optionalKey(Since),
}) {
  /** Its state is listed or none are; it has every label, by exact text; its milestone has this number; `updatedSince` admits it. */
  matches(issue: Issue): boolean;
}

/** One page of an issue read, oldest update first, and where to read from next: none when the read reached the end. */
export class Page extends Schema.Class<Page, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssuePage",
)({
  issues: Schema.Array(Issue),
  next: Schema.OptionFromNullOr(Since),
}) {
  /**
   * The page from up to `most + 1` admitted issues sorted by `updatedAt`: the first `most`, and a next point only when one
   * more was there. The next point is the last given issue's time, with every given number at that time, and the
   * earlier `given` too when the time did not move (one second holding more than a page).
   */
  static cut(from: Since | undefined, sorted: ReadonlyArray<Issue>, most: number): Page;
}
```

`cut` with `from` undefined starts at no time: the first `given` is the page's own numbers at its last time.

### `kalfa/codehost/src/Read.ts` (about +70 lines)

```ts
export type Name = "changeRequest" | "changeRequests" | "reviews" | "checks" | "hostSettings" | "issue" | "issues";

export interface Reads {
  // ...today's five, unchanged
  readonly issue: (id: Issue.IssueId) => Effect.Effect<Option.Option<Issue.Issue>, ReadError>;
  /** Issues `filter` passes, oldest update first, at most `most + 1`: one past `most` says the page has more. */
  readonly issues: (
    repository: RepositoryPath,
    filter: Issue.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Issue.Issue>, ReadError>;
}

/** Reads one issue: none when the host has none here. An answer for another id fails `HostUnreadable`. */
static issue(id: Issue.IssueId): Read<Option.Option<Issue.Issue>>;
// span: kalfa.codehost.repository, kalfa.codehost.issue.id (the number); then kalfa.codehost.found and kalfa.codehost.issue.state

/**
 * Reads one page of a repository's issues that pass the filter. An issue of another repository, or one the filter does not
 * pass, fails `HostUnreadable`. The core sorts by `updatedAt` (stable) and cuts with `Issue.Page.cut`. Never `TooMany`.
 */
static issues(repository: RepositoryPath, filter: Issue.Filter): Read<Issue.Page>;
// span: kalfa.codehost.repository; then kalfa.codehost.count and kalfa.codehost.more (whether next is some)
```

`ReadError` keeps `TooMany`: `Read.issues` is typed with the shared error union, and the law I6 shows it never fails
with it. No title, label, milestone title or account name goes on a span.

### `kalfa/codehost/src/Settings.ts` (1 line)

`listMost`'s description gains: "An issue read gives a page of at most this many instead." The value and default stay.

### The memory host

`MemoryHost.ts` is 998 lines and `max-lines` is 1,000, so the issue part goes in a new
`kalfa/codehost/src/internal/memoryIssues.ts` (like `internal/memoryRead.ts`), re-exported from `MemoryHost.ts`:

```ts
// Host.issues: HashSet<IssueId>  becomes  HashMap<IssueId, Issue.Issue>
export const file: (host: Host, issue: Issue.Issue) => Result.Result<Host, BadHost>;        // "held" when its id is held
export const changeIssue: (host: Host, issue: Issue.Issue) => Result.Result<Host, BadHost>; // "not held" when it is not
// Reads.issue:  HashMap.get(now.issues, id)
// Reads.issues: held issues of the repository that filter.matches, sorted by updatedAt, ties by number descending
//               (any order is allowed; this one differs from GitHub's fake on purpose), first most + 1
```

The comment check (`refusal`) reads `HashMap.has` and `HashMap.keys` in place of the set. A posted comment does not
change an issue's `updatedAt` on the memory host: whether it does on GitHub is not known (see "What this plan cannot
tell us").

### The laws suite: `kalfa/codehost/src/IssueTest.ts` (new, exported through `/test`)

```ts
export interface IssueSubject<R> {
  /** A new host holding these issues, with these settings: one for each run of each law. */
  readonly host: (
    held: ReadonlyArray<Issue.Issue>,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  /** A person edits a held issue: the new one, with a later updatedAt, replaces it. */
  readonly change: (issue: Issue.Issue) => Effect.Effect<void, never, R>;
  readonly fail: (
    name: "issue" | "issues",
    error: Option.Option<Errors.ReadError>,
  ) => Effect.Effect<void, never, R>;
}
export const ISSUE_LAWS = ["I1", "I2", "I3", "I4", "I5", "I6", "I7", "I8"] as const;
// CodeHostTest.ts gains `issueReads(name, subject, options)` and re-exports ISSUE_LAWS and IssueSubject, as it does for
// reviewChecks. CodeHostTest.ts is 992 lines: add at most 8, and shorten its header comment if needed.
```

### On GitHub: `kalfa/codehost/src/github/Issues.ts` (new, about 170 lines) and `Routes.ts` (+45)

```ts
// Routes.ts (sketch)
const IssueRow = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  state: Schema.Literals(["open", "closed"]),
  state_reason: Schema.optionalKey(Schema.NullOr(Schema.String)), // read on this side: unknown on a closed issue is HostUnreadable
  labels: Schema.Array(
    Schema.Union([Schema.String, Schema.Struct({ name: Schema.optionalKey(Schema.String) })]),
  ),
  milestone: Schema.NullOr(Schema.Struct({ number: Schema.Int, title: Schema.String })),
  assignees: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.Int, login: Schema.String })),
  ),
  created_at: Schema.String,
  updated_at: Schema.String,
  closed_at: Schema.NullOr(Schema.String),
  repository_url: Schema.String,
  pull_request: Schema.optionalKey(Schema.Struct({})),
});
export const ListIssues = GitHub.route("GET /repos/{owner}/{repo}/issues", {
  successStatus: 200,
  query: {
    state: Schema.Literals(["open", "closed", "all"]),
    sort: Schema.Literal("updated"),
    direction: Schema.Literal("asc"),
    per_page: Schema.Int,
    page: Schema.optionalKey(Schema.Int),
    since: Schema.optionalKey(Schema.String),
    labels: Schema.optionalKey(Schema.String),
    milestone: Schema.optionalKey(Schema.String),
  },
  success: Schema.Array(IssueRow),
});
export const ReadIssue = GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}", {
  success: IssueRow,
});
// Today's GetIssue (the comment check) stays as it is: it reads only number and pull_request.
```

`Issues.ts` holds three things, each pure but the last:

- `issue(asked, row)`: a row as the core's encoded form, decoded by `Issue.Issue` (as `Pull.ts`'s `changeRequest` does).
  `state_reason` `null`, absent or `completed` is `Completed`, `not_planned` is `NotPlanned`, `duplicate` is
  `Duplicate`, anything else on a closed issue (`reopened`, a new word) is `HostUnreadable`. A closed row with no
  `closed_at`, or a label object with no `name`, is `HostUnreadable`. No `assignees` is none.
- `query(filter)`: `state` from the states (both or none named is `all`), `labels` joined by `,` only when no label
  holds a comma (else this side filters alone), `milestone` as its number in text.
- `scan(repository, filter, most)`: the keyset loop. State `(since, page)`. Each request is `ListIssues` with
  `since` one second before `since.at` (none when the filter has none), `page`, `per_page: 100`. Of each GitHub page,
  rows with `pull_request` are dropped, the rest translated, kept when `filter.matches` (which holds `since.admits`).
  It stops at `most + 1` kept, or at a GitHub page shorter than 100. Otherwise the next state is
  `Since` after every translated row of this GitHub page (matching the filter or not): when its `at` moved, page 1;
  when it did not (one second fills the GitHub page), the same `since` and `page + 1`.

`CodeHostGitHub.ts` gains two reads, each behind `guard(repository, ["read"])` (the `read` action already asks
`issues: read`, `Permissions.ts`):

- `issue`: `ReadIssue`; a 404 or 410 is none; a row with `pull_request`, another `number`, or a `repository_url` whose
  path is not the asked one (letter case aside, as `hasBase` does) is none.
- `issues`: `scan`.

## One value, traced

`most = 2`. Repository `acme/board` holds, by `updatedAt`: #1 at 10:00:00, #2, #3, #4 at 10:00:05, #5 at 10:00:09. On
GitHub, pull request #6 is also at 10:00:05.

1. Read 1, `Filter({ updatedSince: Since.from(09:00:00) })`. The adapter asks `since=08:59:59Z&page=1`. GitHub answers
   #1, #3, #2, #6, #4, #5 (ties in any order). #6 is dropped. Kept, stopping at 3: #1, #3, #2. The core sorts
   (stable): #1, #3, #2; `cut` gives page [#1, #3] and `next = Since{ at: 10:00:05, given: [3] }`.
2. Read 2, `updatedSince = next`. Asks `since=10:00:04Z&page=1`. GitHub answers #2, #6, #3, #4, #5. `admits` drops #3
   (given). Kept: #2, #4, #5. Page [#2, #4], `next = Since{ at: 10:00:05, given: [2, 3, 4] }` (the time did not move,
   so the old `given` joins).
3. Read 3. Kept: #5 only, fewer than 3: page [#5], `next` none. The loop ends with #1 to #5, each once.
4. A catch-up an hour later starts from `Since.from(last time seen)`: the same loop.

With a skip count in place of `given` ("skip 1 at 10:00:05"), read 2 skips whichever tie GitHub lists first. If that is
#2, then #3 comes twice and #2 never: the reason for call 1.

## Laws

Every law runs in CI and on the laptop: no signal, no `launchctl`, no Electron, no real GitHub. Seed 119120, 100 runs, as
the other codehost suites.

| Law | Kind         | File                    | Holds                                                                                                                                                                                                                                                      | Inputs                  | Plant (product code that turns it red)                                                                                                                                                       |
| --- | ------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IV1 | test         | `Issue.test.ts`         | `Since.admits` gives an issue iff `updatedAt > at`, or `= at` and its number is not in `given`.                                                                                                                                                            | (h), (c)                | `admits` as `updatedAt >= at` (ignores `given`); `admits` as `updatedAt > at` (drops the rest of a second)                                                                                   |
| IV2 | test         | `Issue.test.ts`         | `Page.cut`: the page is the first `most`; `next` is none iff at most `most` were given; reading the same admitted list under `next` gives exactly those after the page.                                                                                    | (c), (i)                | `given` not joined when the time did not move (c); `next` taken from the `most + 1`th issue (i); `next` some on a list of exactly `most` (i)                                                 |
| IV3 | test         | `Issue.test.ts`         | `Filter.matches`: states listed; every label, exact text; milestone by number; `updatedSince` admits.                                                                                                                                                      | (d), (e), (f), (h)      | labels "any of" (d); labels compared without case (d); milestone compared by title (e); `matches` skips `updatedSince` (h)                                                                   |
| IV4 | type         | `Read.types.test.ts`    | `Read.issues` is `Read<Issue.Page>` and not assignable to `Read<ReadonlyArray<Issue.Issue>>`; `Open` takes no `closedAs` or `closedAt`, `Closed` needs both.                                                                                               | n/a                     | `issues` returns a list; one `Issue` class with optional close fields                                                                                                                        |
| I1  | test, shared | `IssueTest.ts`          | `Read.issue`: each held issue of each class reads back equal; a number not held, and a held number asked in another repository, give none; after `change`, the new one.                                                                                    | (a), (b)                | memory `issue` ignores the repository (b); the core's id check dropped and the adapter stamps the asked number (b)                                                                           |
| I2  | test, shared | `IssueTest.ts`          | Each page holds at most `most` issues, sorted by `updatedAt`, all of the asked repository and passing the filter.                                                                                                                                          | (b), (c), (f)           | the core skips its sort; the core skips its `matches` check (b, with a stand-in adapter answer in `Read.test.ts`)                                                                            |
| I3  | test, shared | `IssueTest.ts`          | The loop: from a time before all, reading with `updatedSince = next` until none, keeping the last per number, gives exactly the held issues the filter passes, and ends within `ceil(n / most) + 2` reads.                                                 | (c), (d), (e), (f), (i) | `given` not joined (c: the loop never ends, so the bound fails); a skip count in place of `given` (c with (l) on GitHub: one issue missed); next from the `most + 1`th issue (i: one missed) |
| I4  | test, shared | `IssueTest.ts`          | Catch-up: after a full loop, `change` some issues; a loop from `Since.from(t)`, `t` the earliest new time, gives exactly the changed ones, in their new form, plus any held at or after `t`.                                                               | (g), (h)                | memory `changeIssue` keeps the old `updatedAt`; `admits` with `>` (h: an issue at exactly `t` missed)                                                                                        |
| I5  | test, shared | `IssueTest.ts`          | Changes between pages: an issue already given is edited to a later time, and an issue not yet given is edited too; the loop still ends with every issue once, each in its newest form.                                                                     | (g)                     | `next` taken as the newest time held rather than the page's last (an unread issue skipped)                                                                                                   |
| I6  | test, shared | `IssueTest.ts`          | More held than `most` never fails `TooMany`: every page answers, `most` from 1 to 4.                                                                                                                                                                       | (c), (i)                | `Read.issues` reuses `changeRequests`'s `TooMany` check                                                                                                                                      |
| I7  | test, shared | `IssueTest.ts`          | Each of `HostUnavailable`, `HostRefused`, `HostUnreadable` set on `issue` or `issues` fails that read with it, never an empty page; the other answers; after none, both answer.                                                                            | `hostErrors`            | memory `issues` ignores `failing`; GitHub's 503 mapped to an empty page                                                                                                                      |
| I8  | test, shared | `IssueTest.ts`          | Each read ends one `codehost.get` span with read, repository, issue number or count and `more`, found and state; no span, attribute or event holds a title, label, milestone title or account name.                                                        | (a), (d), (e)           | the core annotates the title or a label                                                                                                                                                      |
| GI1 | test         | `github/Issues.test.ts` | No pull request comes back from either read, including a GitHub page made only of pull requests and pull requests sharing a second with issues.                                                                                                            | (j)                     | the `pull_request` drop removed; a PR-only GitHub page read as the end of the list                                                                                                           |
| GI2 | test         | `github/Issues.test.ts` | Each wire form reads as its class or fails `HostUnreadable`, as listed under `issue(asked, row)`.                                                                                                                                                          | (n)                     | `null` reason read as unreadable; `reopened` on a closed row read as `Completed`; string labels refused                                                                                      |
| GI3 | test         | `github/Issues.test.ts` | `Read.issue` gives none for a 404, a 410, a pull request's number, another number, and another repository's `repository_url`; a 5xx is `HostUnavailable`.                                                                                                  | (o)                     | 410 left as `HostRefused missing`; `repository_url` not read                                                                                                                                 |
| GI4 | test         | `github/Issues.test.ts` | One read over several GitHub pages, while the fake edits an issue already served between two requests, still gives every issue: the loop of I3 ends with all of them.                                                                                      | (m)                     | `issues` built on `GitHub.pages` (link-following page numbers): the issue that shifts back across the page edge is missed                                                                    |
| GI5 | test         | `github/Issues.test.ts` | The query sent: `sort=updated`, `direction=asc`, `per_page=100`, `since` one second before `Since.at`, `labels` only when no label holds a comma, `milestone` as a number, `state` from the states. Under both fake modes of `since` the shared I3 passes. | (d), (k)                | `since` sent as `Since.at` (with (k) strict: the rest of a second is missed); labels sent with a comma inside a name                                                                         |
| GI6 | test         | `github/Issues.test.ts` | Under `granted`, a grant without `read`, or an expired one, fails both reads `HostRefused` and sends nothing.                                                                                                                                              | (p)                     | `issues` not behind `guard`                                                                                                                                                                  |

The GitHub runner runs the shared suite twice, once per fake mode of (k), each with (j) and (l) on. A builder checks every
`ISSUE_LAWS` id ran on both runners, as `MemoryReviewCheck.test.ts` does with `lawsRun`.

## Generators

In `kalfa/codehost/src/Issue.test-support.ts` unless named. Times are whole seconds, drawn from a small window so ties
are common.

- **(a)** One issue of each class: `Open`, and `Closed` with each `closedAs`. With and without a milestone, labels and
  assignees.
- **(b)** Two repositories holding the same issue numbers. Passes the filter, reaches the repository checks.
- **(c)** A run of issues sharing one second, longer than `most` (`most` drawn 1 to 4): once at the start of the read
  (the first page is all one second), once in the middle (a page cut inside the second).
- **(d)** Labels: an issue with every filter label and more; one with all but one; one with a label differing only in
  case; a label name holding a comma.
- **(e)** Milestones: two with the same title and different numbers; an issue with none.
- **(f)** Each non-empty subset of states, over both classes.
- **(g)** Edits between pages: an issue already given moved to a later time; an issue not yet given moved past the
  current page; at least one edit landing in the same second as another issue.
- **(h)** Start points: before every issue, exactly at a tie second, after every issue (empty page, `next` none).
- **(i)** Exactly `most` issues left (`next` none) and `most + 1` left (`next` some).
- **(j)** GitHub fake only (`github/Issues.test-support.ts`): a pull request beside each issue in the same second, and a
  run of more than 100 pull requests in a row, so a GitHub page holds none.
- **(k)** GitHub fake only: `since` as strict "after", and as "at or after".
- **(l)** GitHub fake only: ties listed in a new order on each request (reversed each time), as GitHub documents none.
- **(m)** GitHub fake only: an edit applied between two requests of one read, to an issue on a page already served.
- **(n)** GitHub rows: `state_reason` absent, `null`, `completed`, `not_planned`, `duplicate`, `reopened` on a closed
  row, and an unknown word; a closed row with `closed_at: null`; labels as strings, as objects, and an object with no
  `name`; no `assignees`; `milestone: null`.
- **(o)** One-read answers: 404, 410, a row with `pull_request`, a row of another number, a row whose `repository_url`
  names another repository, a 503.
- **(p)** Grants: one opening only `comment`, one expired.

## Files

| File                                                                                                     | Change                                                                                                                                                      | Product lines expected     |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `kalfa/codehost/src/Issue.ts` (28)                                                                       | the classes, `Label`, `Milestone`, `Since`, `Filter`, `Page`                                                                                                | +170                       |
| `kalfa/codehost/src/Read.ts` (190)                                                                       | `Name`, `Reads.issue`, `Reads.issues`, `Read.issue`, `Read.issues`                                                                                          | +70                        |
| `kalfa/codehost/src/Settings.ts`                                                                         | `listMost`'s description                                                                                                                                    | +1                         |
| `kalfa/codehost/src/internal/memoryIssues.ts` (new)                                                      | `file`, `changeIssue`, the two memory reads                                                                                                                 | +60                        |
| `kalfa/codehost/src/MemoryHost.ts` (998)                                                                 | `Host.issues` a map, re-exports, reads wired, `refusal`                                                                                                     | +0 net (stays under 1,000) |
| `kalfa/codehost/src/github/Routes.ts` (425)                                                              | `IssueRow`, `ListIssues`, `ReadIssue`                                                                                                                       | +45                        |
| `kalfa/codehost/src/github/Issues.ts` (new)                                                              | `issue`, `query`, `scan`                                                                                                                                    | +170                       |
| `kalfa/codehost/src/github/CodeHostGitHub.ts` (628)                                                      | the two reads, the layer's doc comment                                                                                                                      | +25                        |
| `kalfa/codehost/src/index.ts`                                                                            | `Issue`'s one-line doc                                                                                                                                      | +1                         |
| `kalfa/codehost/src/IssueTest.ts` (new)                                                                  | I1 to I8                                                                                                                                                    | 0 (about +330)             |
| `kalfa/codehost/src/CodeHostTest.ts` (992)                                                               | `issueReads`, re-exports                                                                                                                                    | 0 (at most +8)             |
| `kalfa/codehost/src/Issue.test-support.ts` (new)                                                         | (a) to (i), `openIssue(id)` for comment seeds                                                                                                               | 0 (about +200)             |
| `kalfa/codehost/src/Issue.test.ts` (new)                                                                 | IV1 to IV3                                                                                                                                                  | 0 (about +150)             |
| `kalfa/codehost/src/Read.types.test.ts`, `Read.test.ts`                                                  | IV4; I2's stand-in adapter answer                                                                                                                           | 0 (about +40)              |
| `kalfa/codehost/src/MemoryIssue.test.ts` (new)                                                           | runs I1 to I8, `lawsRun` check, `file`/`changeIssue` refusals                                                                                               | 0 (about +60)              |
| `kalfa/codehost/src/github/Issues.test-support.ts` (new)                                                 | the fake: held issues and pull requests, (j) to (m)                                                                                                         | 0 (about +220)             |
| `kalfa/codehost/src/github/Issues.test.ts` (new)                                                         | runs I1 to I8 twice, GI1 to GI6                                                                                                                             | 0 (about +380)             |
| `kalfa/codehost/src/Write.test-support.ts`, `MemoryHost.test.ts`, `MemoryChangeRequests.test-support.ts` | `file` takes `openIssue(id)`                                                                                                                                | 0 (about +6)               |
| `kalfa/codehost/README.md`                                                                               | Read (issue reads, the loop), memory host (`file`, `changeIssue`), laws (`IssueSubject`), On GitHub (routes, keyset, PRs dropped, `since` one second early) | 0 (about +70)              |
| `kalfa/codehost/GLOSSARY.md`                                                                             | the words below                                                                                                                                             | 0 (about +16)              |
| `.changeset/codehost-issue-reads.md` (new)                                                               | `"@kalfa/codehost": minor`, one paragraph                                                                                                                   | 0 (+6)                     |

About 540 product lines in all. Every file stays under 1,000 lines.

## Size

1. **The words.** `Issue.ts`, IV1 to IV4, `Issue.test-support.ts` (a) to (i), the glossary. Lands whole: nothing reads
   the new types yet.
2. **The reads, on both hosts.** `Read.ts`, `Settings.ts`, `internal/memoryIssues.ts`, `MemoryHost.ts`, the three
   `file` callers, `Routes.ts`, `github/Issues.ts`, `CodeHostGitHub.ts`, `IssueTest.ts`, `CodeHostTest.ts`,
   `MemoryIssue.test.ts`, the fake, GI1 to GI6. One slice: `Reads` grows two members, so the memory host and the GitHub
   adapter must both fill them in the same commit to compile.
3. **The docs.** The README and the Changesets note. Lands whole on top of 2.

About 6 agent hours, most in the fake and GI4.

## Words

For `kalfa/codehost/GLOSSARY.md`, a new `### Issues` section after `### Comments` (the **Issue** entry moves into it):

- **Issue page**: One page of an issue read: at most the list limit of issues, oldest update first, with where to read
  from next, or nothing when the read reached the end. _Avoid_: batch, chunk, result set, issue list (a list is whole)
- **Since**: Where an issue read starts: a time, and the issues updated exactly then that an earlier page already gave.
  A first read starts from a time alone. _Avoid_: cursor, offset, page number, token, checkpoint, bookmark
- **Closed as**: Why an issue was closed: completed, not planned, or a duplicate. An issue closed before the host kept a
  reason reads as completed. _Avoid_: state reason, resolution, close reason
- **Milestone**: A named goal on a repository that issues are grouped under, the same one as another when its number
  is; its title is only shown. _Avoid_: sprint, release, version, target

The glossary's **Open** and **Closed** stay change request words; each gains one line: "An issue is open or closed too,
with no draft and no merge."

## What this plan cannot tell us

- Whether REST `since` is "after" or "at or after": not tested. The one-second-early ask makes it not matter, at the
  cost of re-reading one second of issues per request.
- Which edits bump an issue's `updated_at` (a comment, a label, a linked pull request). If a label change does not, a
  catch-up misses it. The memory host bumps nothing by itself; a law cannot settle what GitHub does.
- How GitHub orders ties. The fake assumes the worst (a new order per request). Inside one second larger than 100
  issues, page numbers can still miss an issue edited mid-read; that is the decision's accepted fallback.
- How often a real read hits GI4's race: no numbers. The keyset loop costs one extra request each time the time does
  not move.
- Cost on a repository with many pull requests: every pull request row is paged and dropped. A repository with 3,000
  pull requests and 100 issues pages about 31 GitHub requests for a full read.

## Findings

- **The Changesets note lands before Changesets is set up.** There is no `.changeset/` folder and no
  `@changesets/cli` on main yet; [3198](https://github.com/kamp-us/tea-fabrika/issues/3198) (open) adds them. The note
  file is plain Markdown that nothing reads until 3198 lands, so it is written here as the ticket asks, and 3198 picks
  it up. No fix proposed.
- **`codehost.list.most`'s description says "it is never cut".** After this ticket an issue read pages at that size;
  the description is changed in this pull request (above), not a separate finding to fix.
- **`MemoryHost.ts` is at 998 of 1,000 lines.** Any new control after this one needs a split; this plan starts
  `internal/memoryIssues.ts`, but the change request and commit controls stay in the big file.

## Calls taken (mine, with how sure)

- `next` is `Option<Issue.Since>` carrying given numbers, not a page number: 80%. Why above, under "Doubt first".
- Keyset requests through `GitHub.call`, not `GitHub.pages`: 75%.
- `since` sent one second early, older rows dropped here: 90%.
- Milestone filtered by number, as accounts are by id (glossary, Host account): 85%.
- An unknown `state_reason` on a closed issue is `HostUnreadable`, as `ReviewChecks` closes the check conclusion's
  words: 75%. The other way is to read it as `Completed`; that hides a new GitHub word silently.
- `Read.issue` gives none for a pull request's number, a 404, a 410 and a moved issue, never `HostRefused`: 80%. The
  comment write keeps refusing `moved` and `kind`; a read has nothing to protect.
- `MemoryHost.file` takes a whole `Issue` (one way to hold an issue, not two): 90%.
- Labels compared by exact text on this side after GitHub's case-blind filter, so a GitHub answer never fails the
  core's check: 90%.

## Open questions

None for the owner. Lead may overrule:

- `Since` with given numbers vs page number in that second?
- Keyset via `GitHub.call` vs `GitHub.pages`?
