
Plancheck-Version: 3

# Plan: the cloud lead puts a reviewed pull request into the merge queue (ticket to be filed)

This is today's lead tooling (`.agents/skills/lead/scripts/`), not `next/`, and not product. The ticket is to be filed;
its title and body are in the plan step's report. Lead tooling is fast-tracked (the lead skill, "Lead tooling is
fast-tracked"), and the lead asked for a plan and a tests step all the same.

**The answer first: yes.** On a branch whose ruleset requires a merge queue, turning on auto-merge adds the pull request
to the queue once its required checks pass, and adds it at once when they have passed already. So the fix is small:
`PullRequestsGh.ts` reads a pull request by REST, and when GitHub's GraphQL is refused it marks a draft ready and turns
on auto-merge through the cloud session's REST routes. No gate moves, and no workflow is added.

```ts
// The whole idea, a sketch. Only the GitHub adapter changes; Gate, Queue, Merge and land.ts do not.
//
//   land.ts queue 2410 --wait-ci            (in a cloud session)
//     view       GET  repos/<repo>/pulls/2410                              REST, on the laptop too
//     Gate.before(...)                                                     unchanged
//     ready      gh pr ready 2410        -> HTTP 403 from /graphql  ->  POST repos/<repo>/pulls/2410/ccr/ready_for_review
//     ci-required green at the head                                        unchanged (ChecksGh is REST already)
//     enqueue    gh pr merge --squash --match-head-commit <oid>
//                                        -> HTTP 403 from /graphql  ->  PUT  repos/<repo>/pulls/2410/ccr/auto_merge  merge_method=squash
//                                                                       GET  repos/<repo>/pulls/2410  (the head must still be <oid>)
//                                                                       a moved head: DELETE .../ccr/auto_merge, and refuse
//     prints `queued`, as today
```

## Doubts, read first

- **Most cloud runs will still be refused by two gates this plan does not touch.** Both fail closed, which is right, but
  they block the use the ticket wants:
  1. The ticket gate reads the tracker through today's app on the laptop (`pr/TicketsCli.ts`, the app's home folder). A
     cloud session has no tracker there, so a body with a `fabrika close ticket <N>` line is refused with "cannot read the
     tracker". Pull request 2409, the one the brief names, has such a line
     (https://github.com/kamp-us/tea-fabrika/pull/2409). After this plan, `land.ts check 2409` from the cloud would pass
     the read and stop at this gate.
  2. The signature gate refuses a commit that is neither signed nor made by `stepcommit.sh`. Another session is removing
     signing; until it lands, a cloud-made commit is refused here. This plan does not depend on signing and adds none.
  Changing either gate is out of scope ("keeping every gate the same"). Both are under Findings. 90% sure of the first
  (I read `Gate.ts` `unopenTickets` and `TicketsCli.ts`); 70% of the second (I did not read `SignaturesGit.ts` whole).
- **The cloud route's head pin is checked after the call, not during it, 85%.** `gh pr merge --match-head-commit` sends
  `expectedHeadOid`, so GitHub refuses a moved head at the moment of the call. The route
  `PUT .../ccr/auto_merge -f merge_method=squash` is the only form the proxy's own refusal text names; I do not know if
  it takes a head. So the adapter reads the head right after the call and turns auto-merge off if it moved. The gap that
  is left: a push in the second between the call and the read. The research found the old pin guards only the moment of
  the call anyway, and a head that moved has no green `ci-required`, so the queue cannot take it in that second. What
  would settle it: the proxy's maker saying whether the route passes `expected_head_oid`.
- **What the route does inside is not documented to us, 85%.** The proxy says it turns on auto-merge; I take it to make
  the same `enablePullRequestAutoMerge` call that `gh pr merge` makes. The first live run (H1 below) shows it.

## What changes, in one paragraph

`PullRequestsGh.view` asks `GET repos/<repo>/pulls/<n>` in place of `gh pr view --json`, everywhere, and maps the answer
to the same `Detail`. `ready` and `enqueue` keep their `gh pr` call first; when it fails with an HTTP 403 from
`https://api.github.com/graphql`, they make the cloud route's call once. After the auto-merge call, `enqueue` reads the
pull request again and refuses a moved head, turning auto-merge off first. That fixes `land.ts check`, `review`, `queue`,
`merge` without `--admin`, and `wait` in a cloud session: each needs only `view`, `ready`, `enqueue`, and reads that are
REST already (`files`, `patches`, `openIssues`, the review statuses, the check runs). `arm`, `admin`, `merge --admin` and
`run` stay laptop-only (the calls below).

## Searched first

- Decisions, glossary, patterns and runbooks, for "merge queue", "auto-merge", "merge when ready", "graphql", "cloud" and
  "workflow_dispatch". Hits read: `.kalfa/decisions/0093-a-review-verdict-is-a-record-on-the-reviewed-head-and-ci-required-reads-it-on-the-queue.md`
  (it names "the queue is the one door every path crosses (`queue`, `arm`, the 'Merge when ready' button)", so the repo
  already treats auto-merge as a way into the queue), `.kalfa/decisions/0034-fabrika-owns-the-merge-queue.md` (it is
  about `next/`'s own queue, not this tooling), and the `sev-*` runbooks (the owner empties the queue; nothing here
  dequeues).
- `.kalfa/research/review-and-merge-gates.md`, sections 0 and 6. It quotes the merge queue page, cites the `gh` source,
  and shows from this repo's own history that auto-merge queued pull requests: #1290 and #1247 were queued again by an
  auto-merge that was still on (https://github.com/kamp-us/tea-fabrika/pull/1290,
  https://github.com/kamp-us/tea-fabrika/pull/1247).
- The code: `land.ts` (header and the `check`, `queue` wiring), `pr/PullRequests.ts`, `pr/PullRequestsGh.ts`,
  `pr/Queue.ts` (`add`), `pr/Gate.ts` (`unopenTickets`), `pr/ReviewsGh.ts`, `pr/command.ts`, `ci/ChecksGh.ts`, and
  `pr/PullRequestsGh.test.ts` for how the adapter is tested (a `Recorder` spawner).
- Versions in the root lockfile: `effect` 4.1.3 (patched), `@effect/vitest` 4.1.3, `fast-check` 4.10.2, vitest 5.1.2.

## The auto-merge question, settled with sources

**Yes: with a merge queue required, turning on auto-merge adds the pull request to the queue when its requirements are
met, and at once when they are met already.** Four sources agree:

1. GitHub's docs, "Merging a pull request with a merge queue"
   (https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request-with-a-merge-queue,
   read from `github/docs` main on 2026-11-28): "If the pull request can't be added to the queue immediately, GitHub
   enables auto-merge and adds the pull request to the queue when requirements are met, even if **Allow auto-merge** is
   disabled for the repository." And: `gh pr merge` "automatically adds the pull request to the queue if required checks
   have passed. If required checks have not passed, this command enables auto-merge." Only `enqueuePullRequest` adds "only
   if it can be added immediately, without enabling auto-merge".
2. GitHub's docs, "Automatically merging a pull request" (same tree): "On a branch that requires a merge queue, the
   repository setting doesn't apply. **Merge when ready** enables auto-merge for a pull request that can't be added to
   the queue immediately."
3. The `gh` source, `cli/cli` at `aec38089147ae38264668843fa6126022c56a0e4`, `pkg/cmd/pr/merge/merge.go` lines 298-304:
   when `shouldAddToMergeQueue()`, it sets `payload.auto = true` with the comment "auto merge will either enable auto
   merge or add to the merge queue"; `http.go` lines 88-95 then send `enablePullRequestAutoMerge`. So the call
   `land.ts queue` makes today, `gh pr merge --squash --match-head-commit`, already is an auto-merge call. It never sends
   `enqueuePullRequest`. The brief's "the merge queue enqueues only through GraphQL (enqueuePullRequest)" is right for
   that mutation, and wrong as the only way: marked wrong here.
4. This repo's history (the research's section 6.1): auto-merge events followed by queue entries on #1290, #1247 and
   #2016.

**The ruleset, read by REST on 2026-11-28.** `gh api repos/kamp-us/tea-fabrika/rulesets/26683281`: active on the default
branch; `pull_request` with no required approvals; `required_status_checks` `ci-required` from integration 15368;
`merge_queue` with `merge_method: SQUASH`, `grouping_strategy: HEADGREEN`, `max_entries_to_build: 3`,
`check_response_timeout_minutes: 180`; bypass: the admin role, `always`. Ruleset 26683282 is disabled.
`gh api repos/kamp-us/tea-fabrika/branches/main/protection` answers 404 "Branch not protected": no classic branch
protection, the ruleset is the whole rule. The queue's merge method is squash, so the route's `merge_method=squash`
agrees with it.

**The cloud's routes, read from the proxy's own refusal on 2026-11-28.** A GraphQL call from this session answers HTTP 403
and names `PUT or DELETE /repos/{owner}/{repo}/pulls/{n}/ccr/auto_merge` and
`POST /repos/{owner}/{repo}/pulls/{n}/ccr/ready_for_review`. `GET repos/kamp-us/tea-fabrika/pulls/2404` works and gives
`state`, `draft`, `merged`, `mergeable`, `head.sha` and `auto_merge`. I did not call either ccr route.

## How others do it

- **GitHub's own client falls back by route, not by place.** `gh` picks the mutation from the branch's rules
  (`isMergeQueueEnabled`), not from where it runs. This plan does the same: the adapter asks the usual way, and GitHub's
  answer (a 403 from the GraphQL endpoint) picks the other route. Source: `merge.go` above.
- **Erlang/OTP: let it fail, and fail with the reason.** A refusal that is not the GraphQL one is passed up whole, as
  today; the fallback never hides a second error behind a first.
- **Industry: REST and GraphQL are two views of one pull request.** GitHub documents the REST pull request's `merged`,
  `merge_commit_sha` and `mergeable` (https://docs.github.com/en/rest/pulls/pulls, not fetched today; I read the live
  answer instead). One known trap: on an open pull request, `merge_commit_sha` holds the test merge commit, not a merge.
  The mapping reads it only when `merged` is true.
- **Considered: a `workflow_dispatch` workflow that runs `land.ts` in Actions.** Not needed, since the answer is yes. It
  would cost a new workflow with a write token, a second place the lead's gates run, and a run per landing, and it would
  move the merge out of the lead session's log.
- **Considered: pick the route by an environment variable the cloud sets.** Rejected: a variable says where we run, not
  what GitHub allows. A cloud session that is given GraphQL later would keep the weaker route.

## The shape

All in `pr/PullRequestsGh.ts`. `PullRequests.ts` keeps its contract; only its `enqueue` and `ready` comments say how the
cloud route works.

```ts
// Sketch. The REST pull request: only the keys we read.
const Pulled = Schema.fromJsonString(
  Schema.Struct({
    number: Schema.Finite,
    state: Schema.Literals(["open", "closed"]),
    merged: Schema.Boolean,
    draft: Schema.Boolean,
    title: Schema.String,
    body: Schema.NullOr(Schema.String),
    merge_commit_sha: Schema.NullOr(Schema.String),
    mergeable: Schema.NullOr(Schema.Boolean),
    head: Schema.Struct({ ref: Schema.String, sha: Schema.String }),
    base: Schema.Struct({ ref: Schema.String }),
  }),
);

/** One REST pull request as the contract's `Detail`. Pure, so the laws call it alone. */
export const detail = (p: typeof Pulled.Type): Detail => ({
  number: p.number,
  head: p.head.ref,
  oid: p.head.sha,
  base: p.base.ref,
  state: p.merged ? "MERGED" : p.state === "open" ? "OPEN" : "CLOSED",
  draft: p.draft,
  title: p.title,
  body: p.body ?? "",
  mergeCommit: p.merged ? p.merge_commit_sha : null,
  mergeable: p.mergeable === null ? "UNKNOWN" : p.mergeable ? "MERGEABLE" : "CONFLICTING",
});

/** gh's last line when a cloud session's proxy refuses GraphQL: an HTTP 403 from the GraphQL endpoint. */
export const graphqlRefused = (line: string): boolean =>
  /^HTTP 403: .*\(https:\/\/api\.github\.com\/graphql\)$/.test(line);

/** The cloud route that turns on auto-merge, which with a queue required adds the pull request to the queue. */
export const autoMergeArgs = (repo: string, number: number): ReadonlyArray<string> =>
  ["api", "-X", "PUT", `repos/${repo}/pulls/${number}/ccr/auto_merge`, "-f", "merge_method=squash"];

/** The cloud route that marks a draft ready for review. */
export const readyArgs = (repo: string, number: number): ReadonlyArray<string> =>
  ["api", "-X", "POST", `repos/${repo}/pulls/${number}/ccr/ready_for_review`];
```

```ts
// Sketch of the two writes. `call` is the existing `gh` helper split in two: `attempt` gives the Ran,
// `gh` fails on any exit but 0, as today.
const ready = Effect.fn("PullRequestsGh.ready")(function* (number: number) {
  const ran = yield* attempt(["pr", "ready", String(number), "-R", repo]);
  if (ran.code === 0) return;
  if (!graphqlRefused(lastLine(ran))) return yield* failed(["pr", "ready"], ran);
  yield* gh(readyArgs(repo, number));
});

const enqueue = Effect.fn("PullRequestsGh.enqueue")(function* (number: number, oid: string) {
  const ran = yield* attempt(mergeArgs(repo, number, oid));
  if (ran.code === 0) return;
  if (!graphqlRefused(lastLine(ran))) return yield* failed(["pr", "merge"], ran);
  yield* gh(autoMergeArgs(repo, number));
  yield* Effect.logInfo(`pr ${number}: GraphQL refused; auto-merge on by the cloud route, head checked after the call`);
  const now = yield* view(number);
  if (now.state !== "MERGED" && now.oid !== oid) {
    yield* gh(["api", "-X", "DELETE", `repos/${repo}/pulls/${number}/ccr/auto_merge`]).pipe(
      Effect.mapError((e) => PullRequestsError.make({ reason: `${moved(oid, now.oid)}; auto-merge may still be on: ${e.reason}` })),
    );
    return yield* PullRequestsError.make({ reason: `${moved(oid, now.oid)}; auto-merge turned off again` });
  }
});
```

The error text keeps today's form: `gh <first two args> exited <code>: <gh's last line>`. A refusal that is not the
GraphQL one is that error, unchanged, and no route call follows. `arm`, `queue` (the queue read), `admin`, `all`,
`openOn`, `merged` and `draft` do not change.

## One value traced: pull request 2410, a reviewed draft, queued from a cloud session

1. The lead runs `node .agents/skills/lead/scripts/land.ts queue 2410 --wait-ci` in a cloud session.
2. `Queue.add` calls `view(2410)`: `GET repos/kamp-us/tea-fabrika/pulls/2410` answers `state: "open"`, `merged: false`,
   `draft: true`, `mergeable: true`, `merge_commit_sha: "9f..."` (a test merge), `head.sha: "a1..."`. `detail` gives
   `OPEN`, draft, `MERGEABLE`, `mergeCommit: null`, `oid: "a1..."`.
3. `Gate.before` runs as today: leaks, sections, names, tickets (a body with no close line), signatures, the review record
   on `a1...`. It passes.
4. A draft, so `ready(2410)`: `gh pr ready` exits 1 with `HTTP 403: GitHub GraphQL is not available from Claude Code
   sessions; ... (https://api.github.com/graphql)`. `graphqlRefused` is true, so `POST .../pulls/2410/ccr/ready_for_review`.
5. `ci-required` is waited for at `a1...` through `ChecksGh` (REST), as today, and ends `success`.
6. `enqueue(2410, "a1...")`: `gh pr merge` gets the same 403, so `PUT .../pulls/2410/ccr/auto_merge` with
   `merge_method=squash`. The checks have passed, so GitHub adds 2410 to the queue at once. The read-back finds
   `head.sha` still `a1...`.
7. `land.ts` prints `queued`, as today. The queue's `merge_group` run of `ci-required` checks the review record again
   (0093), and GitHub merges it.

If step 6's read-back found `b2...`, the adapter calls `DELETE .../ccr/auto_merge` and fails: `land.ts` exits 1 with the
queue refusal naming both heads, and nothing says `queued`.

## The rules the code takes, each with its note

- Every path runs the gate first, and `queue` asks nothing until `ci-required` is green at the head the gate read:
  `pr/Queue.ts`, unchanged.
- No `--admin`, no `--auto`, no other merge method, nothing past the queue: the header of `land.ts` (`queue`). The cloud
  route is squash only, and the REST merge (`PUT pulls/<n>/merge`), which skips the queue, is never called (law P6).
- The head is pinned to what was checked: kept by the read-back (P4), because the route takes no head that we know of.
- The review record is read on the queue too: 0093, unchanged.

## What fact is lost if not recorded now

Which route added a pull request to the queue. A later look at a wrong-head merge must tell a pinned call from a call
checked after. So the fallback prints one `Effect.logInfo` line, which `land.ts`'s record under `runs/land/` keeps with
what the command printed (75%: the build checks that `Recorded.ts` keeps log lines, and if not, the line goes to stderr
by `Console.error`). Nothing else is new data.

## Is this a setting?

- The fallback: no. It follows GitHub's answer, which a setting would only second-guess.
- The merge method: no. The ruleset sets `SQUASH` for the queue; the route repeats it.
- Which commands work from the cloud: no. It follows from which calls each needs.

## Generators

Each id is a class a generator must reach. Each has a plant in the Laws table.

- (a) A merged pull request: `state: "closed"`, `merged: true`, `merge_commit_sha` set.
- (b) An open pull request whose `merge_commit_sha` holds a test merge commit.
- (c) A closed pull request that did not merge.
- (d) `mergeable: null`, GitHub still working it out.
- (e) `mergeable: false`.
- (f) `body: null`.
- (g) The GraphQL refusal as gh prints it from a cloud session, on `pr ready` and on `pr merge`.
- (h) Any other failure: an HTTP 403 from a REST URL, an HTTP 403 with no URL, a GraphQL error that is not a 403
  (`GraphQL: Pull request is in clean status`), an exit 1 with no line, a line that ends with the GraphQL URL but holds
  HTTP 404.
- (i) The head moved between the auto-merge call and the read-back.
- (j) The head unchanged at the read-back, and a pull request that reads as merged at the read-back.
- (k) The cloud route itself fails (exit 1 with its own line).
- (l) The `DELETE` fails after a moved head.

## Laws

Plain laws use `it.effect.prop` from `@effect/vitest` 4.1.3 over Effect Schemas, as the landed adapter laws do, on the
`Recorder` spawner of `PullRequestsGh.test.ts`, so nothing asks GitHub. 200 runs each unless the row says otherwise.

| Law | Kind (lint, type or test?) | Generator | Plant | Where |
|---|---|---|---|---|
| P1, the REST view: for any REST pull request, `detail` gives `MERGED` exactly when `merged`, `mergeCommit` equal to `merge_commit_sha` only then and else `null`, `CLOSED` for a closed one that did not merge, `UNKNOWN`, `CONFLICTING` and `MERGEABLE` for `null`, `false` and `true`, and `""` for a `null` body; every other key is copied. 200 runs | test | Effect Arbitrary: Pulled | state from `.state` alone, (a) red; `mergeCommit` always `merge_commit_sha`, (b) red; closed read as merged, (c) red; `null` read as `CONFLICTING`, (d) red; `false` read as `UNKNOWN`, (e) red; body kept as `null`, (f) red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| P2, the view's call and a real answer: `view` runs exactly `gh api repos/<repo>/pulls/<n>` and decodes a recorded answer to the `Detail` written beside it; an answer in a shape we do not read fails, never reads as a default | test | vector: `gh api repos/kamp-us/tea-fabrika/pulls/<n>` for one open and one merged pull request, recorded from a cloud session with the date | read `head.label` for the branch: red; decode failure read as an open pull request: red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| P3, the fallback: `ready` and `enqueue` run their `gh pr` call first; on the GraphQL refusal they run exactly one route call, `readyArgs` or `autoMergeArgs` for the same pull request; on any other failure they run nothing more and fail with gh's own line, in today's words. 200 runs | test | Effect Arbitrary: Failure | never fall back, today's code, (g) red; fall back on any exit but 0, (h) red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| P4, the pin after the call: after the auto-merge route, `enqueue` reads the pull request once; a moved head runs `DELETE .../ccr/auto_merge` and fails naming both heads; an unchanged head, or a merged one, runs no `DELETE` and succeeds. 200 runs | test | Effect Arbitrary: ReadBack | skip the read-back, (i) red; `DELETE` on every read-back, (j) red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| P5, failures stay loud: a failed route call fails `enqueue` or `ready` with the route's own line and reads nothing after; a failed `DELETE` fails with "auto-merge may still be on" and the `DELETE`'s line. 100 runs | test | Effect Arbitrary: Failure | swallow the route's exit code, (k) red; report a failed `DELETE` as "turned off again", (l) red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| P6, never past the queue: over every run of P3 to P5, no call names `pulls/<n>/merge`, `--admin` or `--auto`, and every route call that names a merge method names `squash` | test | Effect Arbitrary: Failure | the fallback calls `PUT repos/<repo>/pulls/<n>/merge`: red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| P7, the refusal line: `graphqlRefused` is true for the recorded cloud refusal and false for each (h) line | test | vector: the stderr line of `gh pr view <n> --json isDraft` in a cloud session, recorded with the date | match any line that holds `graphql`, (h) red | .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts |
| H1, the real route, host-only: from a cloud session, `land.ts check <pr>` and then `land.ts queue <pr> --wait-ci` on this plan's own build pull request (lead tooling, no reviewed path, no close-ticket line) print `queued`, the pull request shows in the merge queue, and it merges with the head that was read | test | scenario: one real pull request, the build's own, from a cloud session | the build's own fallback left out: `land.ts queue` refuses with the 403 line | the lead, by hand, before it lands |

**Every check that guards data has its class and its plant.** In the order the code asks: the view's decode (P2), the
merged test (a, c), the test-merge trap (b), the mergeable map (d, e), the body (f); the refusal test (g, h); the route's
exit code (k); the read-back's head equality (i, j) and the `DELETE`'s exit code (l). Each class passes every check
before its own, and each plant deletes that check.

**Where each law runs.** P1 to P7 are plain laws in one file, on every pull request their change reaches and on the
laptop by path. H1 is host-only: it needs a real cloud session and the real GitHub routes, and no stand-in can show what
the proxy's route does. It is not a `.integration.test.ts` file: it is the lead's own landing of the build pull request,
run once in a cloud session before that pull request lands, not on the owner's Mac. The gates that `queue` runs before
the route (Gate, Queue) keep their landed laws, which do not change.

## Files

| File | Owner | Product lines expected | Change |
|---|---|---|---|
| .agents/skills/lead/scripts/pr/PullRequestsGh.ts | build | 75 | `Pulled`, `detail`, `graphqlRefused`, `autoMergeArgs`, `readyArgs`; `view` by REST; `ready` and `enqueue` fall back; the read-back and `DELETE`; the header comment |
| .agents/skills/lead/scripts/pr/PullRequests.ts | build | 4 | comments only: `enqueue` and `ready` say how the cloud route works and that the pin is checked after the call |
| .agents/skills/lead/SKILL.md | build | docs | one line under "Tool facts that cost us time": from a cloud session `land.ts check`, `review`, `queue`, `merge` without `--admin` and `wait` work; `arm`, `admin`, `merge --admin` and `run` need the laptop, and a body with a `fabrika close ticket` line is refused there until the tracker can be read |
| .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts | tests | tests | P1 to P7 |
| .agents/skills/lead/scripts/pr/PullRequestsGh.fixture.ts | tests | tests | the two `vector:` answers of P2 and the refusal line of P7, each with its command and date |

`land.ts`, `pr/Gate.ts`, `pr/Queue.ts` and `pr/Merge.ts` do not change. Pull request 2404 (stepcommit to TypeScript)
touches `land.ts`, `pr/Gate.ts` and `.agents/skills/lead/SKILL.md`; the only shared file is the skill, one line, so
either can land first.

## Existing tools

- `detail`, `graphqlRefused`, `autoMergeArgs`, `readyArgs` are new functions in `pr/PullRequestsGh.ts`, a file that exists.
  Searched: the repo's other GitHub adapters (`ci/ChecksGh.ts`, `ci/RunsGh.ts`, `ci/HistoryGh.ts`, `pr/ReviewsGh.ts`;
  each maps its own REST answer, none maps a pull request), `@kalfa/github` (not read whole; it serves `next/`, and today's
  tooling does not import it), and npm (`@octokit/rest` would replace `gh` and the login it carries, a larger change than
  the gap). `mergeArgs`, `run`, `lastLine` and the `Recorder` spawner are reused as they stand.

## Calls taken

- **Fall back on GitHub's answer, not on a variable, 90%.** Why: the brief asks for it, `gh` does the same, and the laptop
  keeps its pinned call. Cost: one regular expression on a proxy's text, held by P7's real line.
- **`view` by REST everywhere, laptop included, 85%.** Why: one read path, no fallback on reads, and the adapter's other
  reads are REST already. Cost: the mapping, held by P1 and P2. The doubt: a REST and GraphQL difference I did not list;
  P2's recorded answers would show it.
- **Read the head back after the auto-merge route, 85%.** See the doubts. Send only the documented `merge_method`, not
  an `expected_head_oid` the route may refuse or ignore.
- **`arm` stays laptop-only, 80%.** Why: the ticket is a reviewed pull request, which `arm` refuses anyway (the lead
  skill's step on review records); and `arm` reads a node id by GraphQL. Cost: a docs-only or lead-tooling pull request
  is queued with `land.ts queue` from the cloud, not armed. That is a one-line follow-up if the lead wants it.
- **`admin` and `merge --admin` stay laptop-only, 90%.** Why: they read the queue by GraphQL (`mergeQueue`), and REST has
  no list of queue entries that I know of. An admin merge from the cloud would also need the REST merge, which skips the
  queue on purpose; that is a sev tool and wants its own plan.
- **No workflow, 90%.** The answer to the question is yes.

## Validation

- tests step: no dependency change, so no install. `nice -n 15 pnpm exec vitest run .agents/skills/lead/scripts/pr/PullRequestsGh.test.ts`,
  red on the missing code. The `vector:` answers are recorded once from a cloud session with `gh api` and a read-only
  `gh pr view`, each with its command and date in a comment. No write call is made to record them.
- build step: that file green, `pnpm format`, `pnpm lint`, and each plant run once and undone. No `--changed` run and no
  typecheck in a box; the lead runs those.
- The lead: H1, as the build pull request's own landing, from a cloud session. Before it, `land.ts check <pr>` from the
  cloud; then `land.ts queue <pr> --wait-ci`; then read the queue entry and the merge. If the route turns out to refuse
  or to merge past the queue, the lead stops and says what it saw; nothing else depends on it.

## Size

1. One pull request, the adapter and its laws: 80 lines (`PullRequestsGh.ts` 75, `PullRequests.ts` 4, one skill line). It
   lands whole: from then on a cloud lead can check, record a review on, and queue a pull request whose body names no
   tracker ticket.

About 80 product lines, plus the laws and two recorded answers. About 1.5 agent hours across the steps, 80% sure. The
doubt is H1: if the route needs another field, the build gets one send-back. Priced at about $10 a step at list price,
as the review-record plan's steps were: tests, build, and one send-back.

Estimate: 3 steps, $30

## New names

Each name the pull request exports, with the industry's word:

- `detail`: the contract's own `Detail`.
- `graphqlRefused`: GitHub's GraphQL API and an HTTP 403 refusal.
- `autoMergeArgs`: GitHub's auto-merge (https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request).
- `readyArgs`: GitHub's "ready for review".

No new domain word, so no glossary change.

## Records

- No decision. The fallback is easy to undo, and a rule a check enforces keeps its why in a comment beside the check.
- No pattern doc and no runbook. The skill gains one line on what works from the cloud.

## What this cannot tell us

- What the cloud's `ccr/auto_merge` route sends to GitHub, and whether it takes a head to pin. Only H1 shows the first;
  nothing I can read shows the second.
- Whether a pull request added to the queue by the route shows `auto_merge` in the REST answer afterward. The read-back
  checks the head only, so it does not depend on this.
- Whether every REST and GraphQL difference for one pull request is in P1's list. P2's real answers are the check.
- Whether `land.ts` starts cleanly in a cloud session beyond the GitHub calls (its `env.sh`, the `runs/land` record, the
  main checkout's notes). The brief says `land.ts check 2409` ran up to its GitHub call, which is good evidence, not proof.
- Whether a push to a pull request already in the queue drops it; the research found no answer either.

## Open questions

None.

## Findings

- **The ticket gate cannot run in a cloud session.** `pr/Gate.ts` `unopenTickets` reads the tracker through
  `pr/TicketsCli.ts`, today's app on the laptop's app home. From a cloud session any body with a `fabrika close ticket`
  line is refused with "cannot read the tracker", so most pull requests (2409 among them) still cannot be queued from the
  cloud after this plan. Proof: the code path above, and the body of https://github.com/kamp-us/tea-fabrika/pull/2409.
  A fix needs a tracker the cloud can read, or a choice by the owner about this gate; either is its own ticket.
- **The ruleset does not yet match decision 0093.** 0093 says the queue's grouping goes to `ALLGREEN` and the admin
  bypass to `pull_request`. The live ruleset (read 2026-11-28, `gh api repos/kamp-us/tea-fabrika/rulesets/26683281`)
  still says `HEADGREEN` and `always`. Ticket https://github.com/kamp-us/tea-fabrika/issues/2339 is open and holds it;
  this is a note that it has not landed, not a new ticket.
- **The signature gate refuses cloud-made commits until signing is removed.** Held by the other session's work; no
  ticket from here.
