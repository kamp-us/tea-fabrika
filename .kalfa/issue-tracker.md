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

**Every map here plans and builds.** This repo overrides the skill's plan-only default: a map's destination is the
thing working, never only a plan of it, and its Notes say so. When a ticket's decision is settled, its build tickets
are cut from it (see **Build tickets**, with the closed ticket as their source) and built with the lead skill's steps
while the map is still open. A map closes when its destination works.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. Create it as in **Create an issue**, with `-f 'labels[]=wayfinder:map'`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: see **Blocking** under Conventions.
- **Frontier query**: list the map's open children (`gh api 'repos/{owner}/{repo}/issues/<map>/sub_issues?per_page=100' --jq '[.[] | select(.state == "open") | {number, title, assignees: [.assignees[].login]}]'`, or the map's task list), drop any with an open blocker (see **Count open blockers**, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh api 'repos/{owner}/{repo}/issues/<n>/assignees' -f "assignees[]=$(gh api user --jq .login)"`, the session's first write.
- **Resolve**: comment the answer and close the issue (see **Comment on an issue** and **Close**), then append a context pointer (gist + link) to the map's Decisions-so-far. Other sessions edit the same map, so read its body again right before you write it.
- **An input for another ticket**: a fact or request one session holds for a ticket it does not own goes on that ticket as a comment, by the session that holds it. A message between sessions does not reach the session that later takes the ticket.

## Build tickets

Used by `/to-tickets`, for any work in this repo: it is how work is cut into pull requests. Each build ticket then goes to the plan step before it is built.

- **Source**: the issue the work is cut from, often a closed wayfinder ticket. Each build ticket is its sub-issue (see **Make an issue a sub-issue of a parent**). The source is left unedited.
- **From a map**: build tickets are cut as each decision lands, with the closed ticket as their source. When several decisions build together, `/to-spec` gathers them into one spec issue, and `/to-tickets` cuts that spec into build tickets. The spec is their source, not a build ticket itself, even though it carries `ready-for-agent`.
- **Blocking**: see **Blocking** under Conventions.
- **Label**: `ready-for-agent`, and no `wayfinder:` label. It is the only triage label this repo has.
- **Frontier query**: open issues labelled `ready-for-agent` with no open blocker, no assignee and no open sub-issue (a spec with open sub-issues is a source, not a ticket to build).
- **In the pipeline**: where a step, a brief or a script asks for a ticket, give the GitHub issue's number.
- **Close**: the pull request that builds a ticket closes it with `Closes #<n>` in its body.
