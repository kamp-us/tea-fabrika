# Issue tracker: GitHub

Every ticket for this repo lives as a GitHub issue: wayfinder maps and their tickets, the kalfa package suite's build tickets (see **Build tickets** below), and every other ticket. Use `gh api` and GitHub's REST API for all operations. `gh issue ...`, `gh pr ...` and `gh repo view` ask GraphQL, which a cloud session's GitHub proxy refuses with HTTP 403, so the forms below work on a laptop and in a cloud session alike. Inside a clone, `gh api` fills `{owner}/{repo}` from the checkout; quote the endpoint so the shell leaves the braces alone. Run each command bare from the repo root, never after `cd ... &&`.

## Conventions

- **Create an issue**: write the body to a file, then `gh api 'repos/{owner}/{repo}/issues' -f title="..." -F body=@body.md`. Add `-f 'labels[]=<label>'` once per label. It answers the new issue's JSON; `--jq .number` gives its number.
- **Read an issue**: `gh api 'repos/{owner}/{repo}/issues/<number>' --jq '{number, title, body, labels: [.labels[].name]}'`, and its comments with `gh api 'repos/{owner}/{repo}/issues/<number>/comments?per_page=100' --jq '[.[].body]'`.
- **List issues**: `gh api 'repos/{owner}/{repo}/issues?state=open&labels=<label>&per_page=100&page=1' --jq '[.[] | select(.pull_request | not) | {number, title, body, labels: [.labels[].name]}]'`. The list holds pull requests too, which carry `pull_request`, so the filter drops them. Read page 2, 3 and on while a page holds 100 rows; `--paginate` can stop after the first page.
- **Make an issue a sub-issue of a parent**: `gh api -X POST 'repos/{owner}/{repo}/issues/<parent>/sub_issues' -F sub_issue_id=<child-db-id>`, where `<child-db-id>` is the child's numeric **database id** (`gh api 'repos/{owner}/{repo}/issues/<n>' --jq .id`, _not_ the `#number` or `node_id`). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh api -X POST 'repos/{owner}/{repo}/issues/<child>/dependencies/blocked_by' -F issue_id=<blocker-db-id>`, the blocker's database id as above. Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api 'repos/{owner}/{repo}/issues/<n>' --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable).
- **Comment on an issue**: `gh api 'repos/{owner}/{repo}/issues/<number>/comments' -F body=@comment.md`.
- **Apply / remove labels**: `gh api 'repos/{owner}/{repo}/issues/<number>/labels' -f 'labels[]=<label>'` / `gh api -X DELETE 'repos/{owner}/{repo}/issues/<number>/labels/<label>'`.
- **Close**: post the explanation as a comment (above), then `gh api -X PATCH 'repos/{owner}/{repo}/issues/<number>' -f state=closed -f state_reason=completed` (`not_planned` for one dropped).

File issues only into the user's own repo. Never file into `mattpocock/skills` (the repo these skills come from) unless the user owns it. In a fork, `{owner}/{repo}` can name the upstream parent, so before the first issue of a session, check the target with `gh api 'repos/{owner}/{repo}' --jq .full_name` and confirm it with the user if it is not their repo.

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

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. Create it as in **Create an issue**, with `-f 'labels[]=wayfinder:map'`.
- **One destination per map.** When charting or adding tickets, keep the decisions needed for one plan together. If a group of questions spans sessions and can produce its own usable plan while the rest stay open, give it a separate map. In **Notes**, link related maps by name and say when to open each.
- **Index by topic.** Keep **Notes** for what every session needs. Put background for one question on its ticket. Group **Decisions so far** under topic headings.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions. If a ticket needs an answer from another map, mark the ticket that will supply it as the blocker.
- **Frontier query**: list the map's open children (`gh api 'repos/{owner}/{repo}/issues/<map>/sub_issues?per_page=100' --jq '[.[] | select(.state == "open") | {number, title, assignees: [.assignees[].login]}]'`, or the map's task list), drop any with an open blocker (see **Count open blockers**, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh api 'repos/{owner}/{repo}/issues/<n>/assignees' -f "assignees[]=$(gh api user --jq .login)"`, the session's first write.
- **When you claim a ticket,** state on it what the answer must settle. If a new question belongs on the map but its answer would not change this decision, give it its own ticket on the map and link it from this one.
- **Before adding a new piece to a design,** walk through a concrete example using the existing pieces. Show what they can already express and guarantee, and where they fall short. Use the gap in the example to justify the addition.
- **Before asking the owner,** [check what is settled](./guidelines/practice/designing.md#check-what-is-settled-first). Show who is trying to do what and what changes with the answer. If you use a demo, open on that scene with one action. Show its effect before offering the other cases and controls.
- **When recording an experiment on a ticket,** link a runnable version pinned to a commit. Give the steps to rerun it, what worked, what failed and what remains unproven.
- **Progress**: in a talk that runs past one round of questions, each ruling goes on the ticket the turn it is made, as a numbered progress note comment with two parts, **Settled** and **Open**, written as decisions. Keep no private copy beside it. After a compaction, or in a new session, read the newest note whole and trust it over any summary.
- **The talk stays, the work leaves**: a session that talks with the owner keeps two things, the talk and the ticket. The rest goes to subagents with fresh context windows: reading past one file, building a page, writing a records pull request. Brief each with pointers, take back a few lines, and read its change before it lands.
- **Post first, then look.** Post the answer as a comment. A fresh reader looks for a clash, as **Open first, then look** in the `adr` skill says, with the posted answer in the pull request's place. Include related tickets on other maps that changed since work began. Report review as pending until the reader finishes and you answer each finding in a comment on the ticket.
- **Resolve** after review. Close the issue and add one line under the right topic in **Decisions so far**. Link the ticket title directly to the answer comment and give the gist. Other sessions edit the same map, so reread its body right before you write it.
- **The answer is the decision's home**: while the work is planned, a decision lives in its ticket's answer comment and in no decision file; the `adr` skill says when a file is written. A progress note or an answer whose ruling ends an existing decision file, or a line of one, names the file and the line, and leaves the file as it is. Keep that one comment true: a later ruling, on this ticket or another, edits it (`gh api -X PATCH 'repos/{owner}/{repo}/issues/comments/<comment-id>' -F body=@answer.md`), and a short new comment gives each changed line as it was, since the REST API returns only the current text.
- **Search answers**: before a question to the owner, search the wayfinder tickets, open and closed, beside the records search, with the same wordings: `gh api -X GET search/issues -f per_page=100 -f q="repo:$(gh api 'repos/{owner}/{repo}' --jq .full_name) is:issue label:wayfinder:grilling,wayfinder:research,wayfinder:prototype,wayfinder:task <wording>" --jq '.items[] | {number, state, title}'`. It matches titles, bodies and comments, so it finds a ruling in a progress note too.
- **An input for another ticket**: a fact or request one session holds for a ticket it does not own goes on that ticket as a comment, by the session that holds it. A message between sessions does not reach the session that later takes the ticket.

## Build tickets

Used by `/to-tickets`, for any work in this repo: it is how work is cut into pull requests. Each build ticket then goes to the plan step before it is built.

- **Source**: the issue the work is cut from, often a closed wayfinder ticket. Each build ticket is its sub-issue (see **Make an issue a sub-issue of a parent**). The source is left unedited.
- **After a map clears**: `/to-spec` gathers the map's decisions into one spec issue, and `/to-tickets` cuts that spec into build tickets. The spec is their source, not a build ticket itself, even though it carries `ready-for-agent`.
- **Blocking**: see **Blocking** under Conventions.
- **Label**: `ready-for-agent`, and no `wayfinder:` label. It is the only triage label this repo has.
- **Frontier query**: open issues labelled `ready-for-agent` with no open blocker, no assignee and no open sub-issue (a spec with open sub-issues is a source, not a ticket to build).
- **In the pipeline**: where a step, a brief or a script asks for a ticket, give the GitHub issue's number.
- **Close**: the pull request that builds a ticket closes it with `Closes #<n>` in its body.
