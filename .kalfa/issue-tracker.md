# Issue tracker: GitHub

Every ticket here is a GitHub issue. Use `gh api` and REST for issue operations on a laptop and in a cloud session. The cloud proxy refuses GraphQL with HTTP 403. See [Pull requests](#pull-requests) for merge commands. Run each command bare from the repo root, never after `cd ... &&`. Quote the endpoint so `gh api` fills `{owner}/{repo}` from the checkout. In a wait loop use the explicit repository name so a removed worktree cannot change the target.

## Conventions

- **References.** Use the ticket's real title as the link text and its full URL as the target. Across sessions use a full URL or `owner/repo#n`, never a bare number. A ticket is one a member filed on the tracker. Read its state from that repo before calling it closed.
- **Progress and findings.** For build work post 2 to 5 plain lines with full URLs at step start, on a finding, when blocked and when done. The lead files a separate ticket for a fault outside the task, with proof, the same day. One already on main follows [Faults after merge](#faults-after-merge). A session answering a lane records its own call and confidence on the ticket. Never attribute that call to the owner.
- **Create an issue**: write the body to a file, then `gh api 'repos/{owner}/{repo}/issues' -f title="..." -F body=@body.md`. Add `-f 'labels[]=<label>'` once per label. It answers the new issue's JSON; `--jq .number` gives its number. Set its [milestone](#milestones) and [priority](#priorities) if its work has a milestone.
- **Read an issue** with `gh api 'repos/{owner}/{repo}/issues/<number>' --jq '{number, title, body, state, author_association, assignees: [.assignees[].login], issue_dependencies_summary, sub_issues_summary, labels: [.labels[].name]}'`, and its comments with `gh api 'repos/{owner}/{repo}/issues/<number>/comments?per_page=100&page=1' --jq '[.[] | {id, body, html_url, author_association, created_at}]'`. Before working a ticket, read the whole body and all comments. Read subsequent pages while a page holds 100 rows.
- **Read a parent or children.** Use `gh api 'repos/{owner}/{repo}/issues/<n>/parent'` for a parent and `gh api 'repos/{owner}/{repo}/issues/<n>/sub_issues?per_page=100&page=1'` for children. Check subsequent pages. Where these links are unavailable, follow the parent reference in the child. For a map use its task list. For a spec, check open tickets for that exact parent reference.
- **List issues** with `gh api 'repos/{owner}/{repo}/issues?state=open&labels=<label>&per_page=100&page=1' --jq '{count: length, issues: [.[] | select(.pull_request | not) | {number, title, state, html_url, sub_issues_summary}]}'`. Read the next page whenever the unfiltered count is 100, even if filtering out pull requests left fewer issues. Apply this rule to every list, including comments, children and blockers.
- **Make an issue a sub-issue of a parent** with `gh api -X POST 'repos/{owner}/{repo}/issues/<parent>/sub_issues' -F sub_issue_id=<child-db-id>`, where `<child-db-id>` is the child's numeric **database id** (`gh api 'repos/{owner}/{repo}/issues/<n>' --jq .id`, _not_ the `#number` or `node_id`). Without sub-issues, put `Part of [<parent title>](<parent URL>)` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh api -X POST 'repos/{owner}/{repo}/issues/<child>/dependencies/blocked_by' -F issue_id=<blocker-db-id>`, the blocker's database id as above. Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers** with `gh api 'repos/{owner}/{repo}/issues/<n>' --jq .issue_dependencies_summary.blocked_by`. Zero clears only the blocker check.
- **Claim an unassigned ticket.** Recheck the ticket and its comments. Use `gh api 'repos/{owner}/{repo}/issues/<n>/assignees' -f "assignees[]=$(gh api user --jq .login)"` and verify the result. Leave an existing assignee in place.
- **Comment on an issue**: `gh api 'repos/{owner}/{repo}/issues/<number>/comments' -F body=@comment.md`.
- **Apply / remove labels**: `gh api 'repos/{owner}/{repo}/issues/<number>/labels' -f 'labels[]=<label>'` / `gh api -X DELETE 'repos/{owner}/{repo}/issues/<number>/labels/<label>'`.
- **Close**: post the explanation as a comment (above), then `gh api -X PATCH 'repos/{owner}/{repo}/issues/<number>' -f state=closed -f state_reason=completed` (`not_planned` for one dropped).

File issues only into the user's own repo. Never file into `mattpocock/skills` (the repo these skills come from) unless the user owns it. In a fork, `{owner}/{repo}` can name the upstream parent, so before the first issue of a session, check the target with `gh api 'repos/{owner}/{repo}' --jq .full_name` and confirm it with the user if it is not their repo.

## Milestones

A parent holds at most 100 sub-issues, and blockers miss follow-ups. So each spec being delivered has one open milestone, set on the spec too: the whole set of its tickets. Parent links and blockers stay as they are.

- **Create it** when delivery starts and the spec has none: `gh api 'repos/{owner}/{repo}/milestones' -f title="<name>" --jq .number`, then set it on the spec. Read a spec's number with `gh api 'repos/{owner}/{repo}/issues/<spec>' --jq .milestone.number`.
- **Set it when you file or adopt a ticket of that work**, with split tickets, corrections and the follow-ups that belong: add `-F milestone=<number>` to **Create an issue**, or `gh api -X PATCH 'repos/{owner}/{repo}/issues/<n>' -F milestone=<number>`. Read it back with `--jq .milestone.title`. A sub-issue link that GitHub refuses at the limit becomes the parent reference in the body.
- **Find work** with `gh api 'repos/{owner}/{repo}/issues?milestone=<number>&state=open&per_page=100&page=1'`, and follow the blockers of what it lists.
- **What belongs.** A ticket belongs when the spec needs it, or when it corrects what one of its tickets built. A mention, or work for after the spec, does not. A prerequisite of another effort stays with that effort, and the spec links it. Before you move a ticket out of another milestone, ask that milestone's owner.
- **Reconcile hourly**, inside the [audit](#faults-after-merge): compare the milestone with the spec, its children, linked tickets, blockers, the log and each issue filed or changed since the last pass. Add a clear omission, send an unclear one to its owner, and give each open ticket an owner or a next step. Log what changed on the log.
- **Done** means every ticket in it is closed or has an accepted, written deferral, every outside prerequisite is met, and the spec's proofs have passed.

## Priorities

Each open ticket in a [milestone](#milestones) carries exactly one priority label. The spec, the log and other tracking records carry none, and neither does a `wayfinder:` ticket: when one blocks a `p0`, work it as you would a `p0`, by its link alone. The **first proof** is the ticket that the spec's [delivery handoff](#handoffs) says to prove first.

- **`p0`**: without it the first proof would fail, or nobody could trust its result. This covers its prerequisites, and each fault in correctness, recovery or access that the proof would meet.
- **`p1`**: the agreed spec or a later proof needs it.
- **`p2`**: it can wait until the first proof has passed.

**At intake.** Set the priority in the same step in which you file, adopt, split, reopen or correct a ticket. Judge each part of a split, and each correction, on its own. Read what fails, who calls it and the first proof's criteria, then ask which criterion would fail without the ticket. A missing blocker link proves nothing: when a criterion needs the ticket, label it `p0` and [link it as a blocker](#conventions) of the proof, or of the `p0` ticket it holds up. Every open blocker of a `p0` is `p0` too, also outside the milestone. If two priorities fit, take the higher one and say on the ticket what would settle it.

**To change one**, remove the old label, add the new one, and leave one line on the ticket with the reason. A priority orders work and does nothing else: milestone, scope, claims, holds and running lanes stay as they are, and a closed ticket keeps its label. An open ticket already in the milestone that no proof and no part of the spec needs is a `p2` there.

**Dispatch order.** List the open ones with `gh api 'repos/{owner}/{repo}/issues?milestone=<number>&state=open&labels=p0&per_page=100&page=1'`.

1. A ready `p0` comes first for writers, reviewers, shared files, the merge queue and devices.
2. For a blocked `p0`, follow its open blockers to the ones that nothing blocks, and work those.
3. Start a `p1` when it takes nothing that a ready `p0` waits for.
4. Start a `p2` once the first proof has passed.

**Each hourly reconcile** also looks for the following, and fixes it or sends it to the ticket's owner:

- an open ticket with no priority, or with two, apart from those that carry none
- a `p0` with no path of blockers to the first proof, or with an open blocker labeled `p1` or `p2`
- a blocker link whose reason is gone
- a ready `p0` that nobody works on: no assignee, or a claim whose lane released it or ended
- a ready `p0` that waits while lower work holds its writer, reviewer, files, queue place or device: the lower lane goes on to its next safe handoff, then the `p0` takes its turn

Change a label or a link only on new evidence, so a second pass over the same tickets changes nothing.

## Handoffs

**Where to leave the scope.** When the owner chooses or changes the work, put a comment starting with `## Delivery handoff` on the chosen spec, map, standalone ticket or pull request. Give the first goal, links and limits. Say whether to finish existing pull requests only, start planned tickets too, pause or stop. Publishing tickets alone does not start delivery. Keep this note on the open work. If its source closes, put any remaining scope on the open ticket or pull request that takes it over.

**What to resume.** Start with what the owner named. A single ticket stays a single ticket even if it has siblings. Check the live handoff before resuming, including on a scheduled start.

1. For a bare `$chief-of-staff` invocation, find candidates with `gh api -X GET search/issues -f per_page=100 -f page=1 -f q="repo:$(gh api 'repos/{owner}/{repo}' --jq .full_name) is:open in:comments \"Delivery handoff\""`. Page through the results. Search can lag. If results are missing or incomplete, check the open [specs](#specs), issues and pull requests directly.
2. Read all [comments](#conventions) on the work from oldest to newest. Take handoffs from project members
   (`author_association` of `MEMBER` or `OWNER`) whose first line is exactly `## Delivery handoff`. Apply each
   change to the common scope or assignment it names. Carry forward the other assignments. Honor later owner
   instructions and holds. Other comments cannot redirect the work.
3. Check children, linked pull requests and named follow-ups. Skip paused, stopped or finished scopes. Count
   unfinished verification linked from the open handoff. For a scope limited to existing pull requests, open
   tickets alone do not count. Resume only the sole active match for your assignment. On a bare invocation
   with no match or several, ask once which work to pick up, by name.

**Transfer an assignment.** At wind-down, stop new dispatch and queue entries for that assignment, including
scheduled dispatch. Let running writers checkpoint. Once they stop and their work is accounted for, record the
departing chief's release and the named receiver's matching receipt on the open work with `## Delivery handoff`.
Link the scope, previous claim, checked remote heads and outstanding steps. The receiver checks the current remote
heads against the release before confirming receipt. A trusted handoff can name the transfer and link the release
and receipt as evidence. Hold new writers on both sides until the release and receipt agree and live claims confirm
the transfer. Only the named receiver can resume the transferred work. Keep other assignments moving.

**Existing work first.** Read the relevant ticket, comments, pull request, current head, checks and active sessions. Resume the live worker. Before replacing one, verify it stopped. Account for unpushed work and check the published head and outstanding review. Record the transfer on the ticket, naming the previous claim and the new lane. Keep a shared account assigned throughout. A different assignee must hand over before reassignment. If ownership is unclear, hold this item and keep going elsewhere.

**New work.** When the scope allows starts, take its [milestone](#milestones), pick by [dispatch order](#priorities) and follow [Build tickets](#build-tickets) through blockers. Visit each shared prerequisite once by repository and issue number. Check its own ticket and parent for decisions, human steps and holds, even across specs. A pause on a prerequisite keeps its dependents blocked. Other work can proceed.

**The whole set, before its first new ticket starts.** Do this once for a set of tickets, also for one you inherit already cut. Read what its source promises and ask:

1. If every ticket shipped exactly as written, could a person accomplish every promised outcome from the supported starting point? For each outcome, follow one actual action from there to the result that person sees. For each step name the production caller, or the ticket that will provide it.
2. What does the test harness do for that person that the shipped system still needs to do? Look at what tests set up, connect and recover. A final proof that assumes the setup exists cannot supply that setup.

A step with no production caller and no linked ticket is **missing work**. Say which action stops and for whom. Reuse the open ticket that covers it, or open one and name the chief responsible in it. Link it as a blocker of the work that needs it, then label it `ready-for-agent`. Keep unrelated tickets moving. These are not missing work: a proof nobody has run yet, a manual step with written instructions and someone authorized to do it, and a test substitute for an outside service that production calls itself.

**One writer.** Before dispatch, recheck scope, claims and blockers. For fresh work [claim the unassigned ticket](#conventions) and record the responsible lane there. For a transfer, use the handover above. Reread before writing. Two sessions can share a GitHub account. If claims overlap, only the first active claim comment may proceed. Stop on unclear ownership.

**Where progress goes.** Use [Conventions](#conventions) on the owning ticket, or on the pull request once it exists. Link the two. Before a pause, a change of hands or the end of a session, leave one next action, who owns it, what to wait for and what proves it finished. Include open owner questions, any hold and which lane owns a still-running step. Keep private session details out of public comments. Read live status from its source on return. The lead owns a queued pull request until it verifies the merge or takes up the failure.

**Unfinished local checks.** Keep each pending check reachable from the open handoff after its pull request or
ticket closes. Link the pull request and exact commit, and name the check, the responsible lead and the next
action or cleanup condition. Read the live result on return. Record the outcome once on the pull request or
owning ticket and link it from open work. Report required CI, verified merge and the local result separately.
The local result applies only to the commit tested.
If the run is inaccessible, keep the result unknown and recover it or assign a rerun on the intended commit.
Keep what an active run needs. Once the outcome is recorded or the loss and rerun are accounted for, verify
the old checkout has no active work or unique changes before cleanup. Check a local failure against current main.
If it reproduces there, follow [Faults after merge](#faults-after-merge). A completed check needs no separate handoff.

**Cloud lead heartbeat.** Each turn the cloud lead leaves a one-line heartbeat on the [cloud lead log](https://github.com/kamp-us/tea-fabrika/issues/2411) for the [quiet alarm](../.github/workflows/lead-quiet.yaml). This thread only signals activity. Keep handoffs and work selection on the work itself.

## Incidents

Use the incident's own issue for the handoff and the same-day closing write-up. For a single cause use its ticket. For several, link the cause tickets and their fixes from the incident issue. Link the incident from affected work when it explains a hold.

- A red full run on main opens one ticket labeled `broken-main`, if none is open. Use it as the incident's issue. No job closes it.
- During a freeze, apply `sev-fix` only to an incident fix pull request using [Conventions](#conventions). It still goes through [Pull requests](#pull-requests).
- If no annotation names a failing test, read the failed job log. See [An async fast-check property failure gets no run annotation](https://github.com/kamp-us/tea-fabrika/issues/3720).

## Faults after merge

For a fault in merged work. A red full run on main is an [incident](#incidents). The **log** is the findings issue the chiefs share, such as [the first run's](https://github.com/kamp-us/tea-fabrika/issues/4078). With no log, the correction ticket holds the record.

- **Own.** Reproduce it on current main. Search the log, open tickets and open pull requests for the same cause, and add to what exists. Record the original pull request, the affected caller, the failure or broken decision, and the smallest check that shows it. The chief whose team found it owns it until one receiving chief acknowledges it there.
- **Correct.** The owning chief links one ticket, in the work's [milestone](#milestones) and with its own [priority](#priorities), and one fresh lead to the original pull request and the log. A `p2` correction gets its lead when the dispatch order reaches it. The lead sees a regression test fail on main, makes the smallest correction, reruns the affected callers, and lands it through review and the queue. Hold only work that would spread the fault.
- **Close.** The correction's pull request says `Part of`, since its merge does not finish the ticket. The owning chief sees the original failing case pass on main with the correction in it, links the result and the prevention step that missed the fault, then closes. If it still fails, the ticket stays open. Close a mistaken alarm with the evidence against it.
- **Audit hourly.** One chief, named on the log, compares what every chief merged or queued with its decisions, inside the hourly check that chief already runs. Start from the main commit the last audit recorded. Add new evidence to an existing finding. Post new findings and the new end commit on the log. Then reconcile the [milestone](#milestones) and its [priorities](#priorities).

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, over the same REST routes:

- **Read a PR**: `gh api 'repos/{owner}/{repo}/pulls/<number>' --jq '{number, title, body, state, head: .head.ref}'`, its comments as for an issue (`issues/<number>/comments`), and its diff with `gh api 'repos/{owner}/{repo}/pulls/<number>' -H 'Accept: application/vnd.github.diff'`.
- **List external PRs for triage**: `gh api 'repos/{owner}/{repo}/pulls?state=open&per_page=100' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: comment and label through the issue routes above with the PR's number; close with `gh api -X PATCH 'repos/{owner}/{repo}/pulls/<number>' -f state=closed`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: `gh api 'repos/{owner}/{repo}/issues/42' --jq 'if .pull_request then "pull request" else "issue" end'` tells which.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as decision tickets. The map and its children carry only `wayfinder:` labels, never a triage label. Load the map body once per session. Find open children by query, and read related ticket bodies and comments on demand.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. Create it as in **Create an issue**, with `-f 'labels[]=wayfinder:map'`.
- **One destination per map.** When charting or adding tickets, keep the decisions needed for one plan together. If a group of questions spans sessions and can produce its own usable plan while the rest stay open, give it a separate map. In **Notes**, link related maps by name and say when to open each.
- **Index by topic.** Keep **Notes** for what every session needs. Put background for one question on its ticket. Group **Decisions so far** under topic headings.
- **Child ticket.** Link each question to its map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues are unavailable, add the parent link as above and list the child in the map body. Use `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Read the type from its label when taking a ticket. Link assets made while working the ticket from the issue. Create all new children before wiring dependencies and cross-references using their real identifiers. Remove each graduated question from **Not yet specified**. Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions. If a ticket needs an answer from another map, mark the ticket that will supply it as the blocker.
- **Frontier query.** List the map's children using [Conventions](#conventions). Keep open, unassigned tickets with no open blocker. The first in map order wins unless the owner named a ticket.
- **Claim** the chosen ticket as your first write using [Conventions](#conventions).
- **When you claim a ticket,** state on it what the answer must settle. If a new question belongs on the map but its answer would not change this decision, give it its own ticket on the map and link it from this one.
- **Before adding a new piece to a design,** walk through a concrete example using the existing pieces. Show what they can already express and guarantee, and where they fall short. Use the gap in the example to justify the addition.
- **Before asking the owner,** [check what is settled](./guidelines/practice/designing.md#check-what-is-settled-first). Show who is trying to do what and what changes with the answer. If you use a demo, open on that scene with one action. Show its effect before offering the other cases and controls.
- **When recording an experiment on a ticket,** link a runnable version pinned to a commit. Give the steps to rerun it, what worked, what failed and what remains unproven.
- **Progress**: in a talk that runs past one round of questions, each ruling goes on the ticket the turn it is made, as a numbered progress note comment with two parts, **Settled** and **Open**, written as decisions. Keep no private copy beside it. After a compaction, or in a new session, read the newest note whole and trust it over any summary.
- **The talk stays, the work leaves**: a session that talks with the owner keeps two things, the talk and the ticket. The rest goes to subagents with fresh context windows: reading past one file, building a page, writing a records pull request. Brief each with pointers, take back a few lines, and read its change before it lands.
- **Post first, then look.** Post the answer as a comment. A fresh reader looks for a clash, as **Open first, then look** in the `adr` skill says, with the posted answer in the pull request's place. Include related tickets on other maps that changed since work began. Report review as pending until the reader finishes and you answer each finding in a comment on the ticket.
- **Resolve** after review. Close the issue and add one line under the right topic in **Decisions so far**. Link the ticket title directly to the answer comment and give the gist. Other sessions edit the same map, so reread its body right before you write it.
- **Out of scope**: close an existing ticket that falls beyond the destination with `state_reason=not_planned`. Add one line to the map under **Out of scope** with the ticket link, gist and reason. Leave it out of **Decisions so far**.
- **The answer is the decision's home.** On any ticket, mark a guess as an open point. While work is planned, keep each ruling in its ticket's answer comment. Leave decision files alone until implementation. The `adr` skill says when a file is written. A progress note or an answer whose ruling ends an existing decision file, or a line of one, names the file and the line, and leaves the file as it is. Keep that one comment true: a later ruling, on this ticket or another, edits it (`gh api -X PATCH 'repos/{owner}/{repo}/issues/comments/<comment-id>' -F body=@answer.md`), and a short new comment gives each changed line as it was, since the REST API returns only the current text.
- **Search answers**: before a question to the owner, search the wayfinder tickets, open and closed, beside the records search, with the same wordings: `gh api -X GET search/issues -f per_page=100 -f q="repo:$(gh api 'repos/{owner}/{repo}' --jq .full_name) is:issue label:wayfinder:grilling,wayfinder:research,wayfinder:prototype,wayfinder:task <wording>" --jq '.items[] | {number, state, title}'`. It matches titles, bodies and comments, so it finds a ruling in a progress note too.
- **An input for another ticket**: a fact or request one session holds for a ticket it does not own goes on that ticket as a comment, by the session that holds it. A message between sessions does not reach the session that later takes the ticket.

## Specs

Used by `/to-spec`. Publish the spec as a GitHub issue titled `Spec: <name>` with the label `ready-for-agent`. This is the source for build tickets. When a planning map clears, gather all its decisions into the spec before cutting the build tickets. For a guidelines study, name the prototype branch and the approved page's pull request in the spec and file it the same day as the merge. A study on a map that only plans leaves the build requirements in its resolution instead, until the map clears.

A spec is never itself a build ticket, including before the cut and after all its children close.

## Build tickets

Used by `/to-tickets`, for any work in this repo: it is how work is cut into pull requests. Each build ticket then goes to the plan step before it is built.

- **Publish.** After the owner's approval of the breakdown, create one issue per slice, in dependency order (blockers first). Wire blockers by database ID using **Blocking** under Conventions. Use body references only where native dependencies are unavailable. Apply `ready-for-agent` after the edges are in place. It is the only triage label this repo has, and a [priority](#priorities) goes beside it. Build tickets carry no `wayfinder:` label.
- **Source.** Use the issue the work is cut from, often a spec or a closed wayfinder ticket. Make each build ticket its sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues are unavailable, use the titled parent reference in the child. Put each in the source's [milestone](#milestones), if it has one, each with its own priority. Leave the source issue unedited and open or closed as it was. For a guidelines study, set each ticket's `from` to the approved page's pull request.
- **Frontier query.** Select open build tickets in scope labeled `ready-for-agent` with no open blocker, no assignee and no open sub-issue. Exclude [specs](#specs) and other sources. Follow dependencies across sources with `gh api 'repos/{owner}/{repo}/issues/<n>/dependencies/blocked_by?per_page=100&page=1'` (page as needed), and check the actual state of each blocker. Where native dependencies aren't available, check the issues named in the `Blocked by` line. Work the unblocked tickets in [dispatch order](#priorities), blockers before dependents.
- **In the pipeline.** Where a script asks for a ticket number, give the GitHub issue number. In a brief use the link and real title.
- **Close** through [Pull requests](#pull-requests).

## Plans and reviews

- **Post the plan.** Draft it in the shared scratch folder as `t<n>-plan.md`. Post one ticket comment with `gh api 'repos/{owner}/{repo}/issues/<n>/comments' -F body=@<file> --jq .html_url`. Over 65,536 characters (`wc -m`), split at `## ` headings and post in order, each opening with `Plan, part i of k`. Include the heading when checking each part's length.
- **Change the plan.** Post a new comment. Never edit a posted plan. The build and review briefs list all current plan parts and amendments in order. Read each whole with `gh api 'repos/{owner}/{repo}/issues/comments/<id>' --jq .body`. Later comments override earlier ones.
- **Check for edits.** For each link in the current plan, the reviewer runs `gh api 'repos/{owner}/{repo}/issues/comments/<id>' --jq 'select(.updated_at != .created_at) | .html_url'` and expects no output. An edit blocks review with `answer: send plan`. The lead reposts the full text as a new comment and identifies which part it replaces. Substitute its link in the original position so later amendments still apply. Keep the edited link separately under history. Check the replacement on recheck. Historical links stay out of the plan and its edit check.
- **Post the review.** Publish the [review skill's answer](../.agents/skills/review/SKILL.md#the-answer) as one comment on the pull request. A recheck reads the earlier findings there and posts its own answer on the same pull request.

## Pull requests

- **Briefs.** Read the ticket's actual title using [Conventions](#conventions). Give its full URL, version, worktree and branch. Before a pull request exists, use the worktree's branch. Once open, include its full URL and refresh the branch and head before each brief with `gh api 'repos/{owner}/{repo}/pulls/<n>' --jq '{branch: .head.ref, head: .head.sha, merged, draft}'`. Include [plan links](#plans-and-reviews) once posted.
- **Open a draft.** Write the body with the [pr skill](../.agents/skills/pr/SKILL.md). Run `gh api 'repos/{owner}/{repo}/pulls' -f title="<title>" -f head="<branch>" -f base="<base>" -F draft=true -F body=@body.md --jq .html_url`.
- **Related work.** Search open pull requests in the same area with `gh api -X GET search/issues -f q="repo:$(gh api 'repos/{owner}/{repo}' --jq .full_name) is:pr is:open <area>" --jq '.items[] | [.number, .title, .html_url]'`. Include relevant clashes in the brief.
- **Closing.** Include `Closes #<n>` in the pull request body only if merging it finishes that issue. Verify closure after the merge to the default branch.
- **Queue an ordinary PR.** The lead checks that CI passed on the final head, marks the pull request ready and turns on auto-merge. On a laptop use `gh pr ready <n>` and `gh pr merge <n> --auto`. In a cloud session use `gh api -X PUT 'repos/{owner}/{repo}/pulls/<n>/ccr/auto_merge' -f merge_method=squash`. Check `merged` on the pull request itself. If the queue drops it, investigate and recheck the head. If a queued pull request proves to hold an unsupported [departure](../.agents/skills/plan/SKILL.md#departures), take it out of the queue until it is corrected. Never merge directly or approve a pull request.
- **Stacked PRs.** Follow the [gh-stack skill](../.agents/skills/gh-stack/SKILL.md), landing the reviewed PR and approved layers below it with `gh stack merge <reviewed PR>`. Auto-merge goes only on a PR based on `main`; on a higher layer it merges into the branch below and never reaches `main`.
