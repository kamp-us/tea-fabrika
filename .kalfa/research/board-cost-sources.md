---
summary: Where the status board (a claude.ai artifact) can read what the agent work costs, live, the way it reads GitHub today; which sources exist (Claude usage and admin APIs, Claude Code telemetry, local transcripts, cloud session records, GitHub Actions minutes), what each gives per session, per PR and per day, what access each needs, and whether the board's connectors can reach it; every claim cited
---

# Where the board can read what the work costs

Question (ticket https://github.com/kamp-us/tea-fabrika/issues/2630, part of the map
https://github.com/kamp-us/tea-fabrika/issues/2605): where can the status board
(https://claude.ai/artifact/HT7oNwV2346qJHegZDJJiv) read what the work costs, live, the way it reads GitHub today? Today
a session's cost can only be read one session at a time, and GitHub holds none of it.

Read on 2026-11-29, from the pages, API replies and files linked on each line. A line marked "my reading" is mine, not
a source's claim. Only first-party sources: Anthropic's docs, GitHub's docs, the artifact platform's own tool answers,
and files on disk. Paths are repo-relative or start with `~`. This note is about `next/`'s agents and the board, not
about today's version of the code.

## The short answer

1. **No Anthropic cost API can feed the board.** Two reasons, and either one is enough. (a) The Admin API, the Usage and
   Cost Analytics API and the Claude Code Analytics API need an organization admin key, and Anthropic says the Admin API
   "isn't available to organizations on the claude.ai Team plan or to individual Claude Console accounts". The Claude
   Code Analytics API also does not return usage from a Pro, Max or Team sign-in. (b) The board cannot make outside web
   calls. It can only call connectors in the viewer's claude.ai account, so a key-based API has no way in.
2. **The board can read anything that lands on GitHub, with the connector it already uses.** Its page code can call
   other tools on the same connector, and the connector has comment, check run and file reads. So the way in is: the
   agent run writes its own cost to GitHub, and the board reads it there.
3. **Per session, the cost is already on the machine that ran the session.** Claude Code computes a session's cost in
   dollars at list price from token counts, and the local transcript holds those counts per request. It is an estimate,
   and for a Pro or Max plan it is not a bill, because usage is inside the plan.
4. **Per PR is one join away**: a session's commits carry a `Claude-Session` trailer and its PR body carries the session
   link (cloud sessions), and a transcript line carries the branch name. Either one ties a session to a PR.
5. **CI cost is a separate, smaller story.** The repo is public, so Actions minutes are free. GitHub's billing API still
   reports them (at list price, discounted to zero), but the board's connector cannot call it. Per PR, the check runs
   the board already reads give start and end times.

Recommendation: see "What this suggests" below. In one line: have each agent run post one cost line to its PR or ticket
when it ends, and read those lines on the board. Defer OpenTelemetry to a collector until the one-line version proves
too thin.

## 1. What the board can reach

The board is a "Data" dashboard made from an artifact type. Its own tool answers say:

- **Its datasets are connector calls.** The stored datasets (`alarms`, `maps`, `merged`, `prs`, `tickets`) are each one
  call on the connector named `github`: `list_issues` and `list_pull_requests`. Source: the board's stored datasets,
  read with the artifact tools on 2026-11-29.
- **A loader can make more calls on the same connector.** The board's `prs` loader already does this: for each open PR
  it calls `pull_request_read` with `method: get_check_runs`. The type's guide says a loader gets
  `call(tool, args)` "for a next page or a running query" on "the same connector"
  (type guide, `artifact-type/reference/sources.md`, "A loader").
- **Which connectors a page may use.** The page's `mcp` capability is `dynamic: true`, so it calls the viewer's own
  claude.ai connectors, "with the viewer's credentials, never exposing tokens"
  (artifact platform, `describe_capabilities` for `mcp`; the board's page header). A connector runs as each viewer unless
  one person shares it, and then it runs as that person for everyone.
- **No outside web calls.** The type's guide: "Other hosts can't be fetched" (type guide, `SKILL.md`, "The rest is as on
  any artifact"). A page cannot call `api.anthropic.com` or a collector.
- **Files are copies.** A dataset can be an uploaded JSON or CSV file, but "a newer one shows only when someone, or a
  routine, uploads it" (`artifact-type/reference/sources.md`, "Files, and older forms"). That is not live.
- **A local connector exists but is narrow.** `host:<name>` reaches "a local MCP server on the viewer's device (Claude
  app only)" (`describe_capabilities`, `mcp`). It could serve local transcripts, but it would see only that laptop's
  sessions, only in the Claude app, and not the cloud sessions.
- **The `files` capability does not apply.** It reads a Claude Code project's files and needs a declared project id
  (`describe_capabilities`, `files`). The board's type sets its own capabilities and does not include it.

What the GitHub connector offers today (tool definitions read in this session):

| Tool and method | What a cost line could use it for |
|---|---|
| `pull_request_read`, `get_comments` | read a cost comment on a PR |
| `pull_request_read`, `get_check_runs` | job start and end times, per PR (already called by the board) |
| `pull_request_read`, `get_commits` | commit messages, where a trailer could carry cost |
| `issue_read`, `get_comments` | read a cost comment on a ticket |
| `get_file_contents` (any ref) | read a cost ledger file on a branch |

It has no tool for Actions runs, workflow timing or billing. Those read only through the REST API with `gh api`.

## 2. Anthropic's APIs

### Usage and Cost Analytics API (the newer one)

- `GET /v1/organizations/analytics/usage` gives token counts and request counts. `GET .../analytics/cost` gives cost in
  USD. It is beta and needs the header `anthropic-beta: analytics-usage-cost-2026-08-24`
  ([Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api)).
- It groups by `product` (including `claude_code`), `actor`, `model`, `api_key_id`, `workspace_id` and more, and by
  1 minute, 1 hour or 1 day buckets. A request spans at most 31 days
  ([endpoint reference](https://platform.claude.com/docs/en/api/beta/organization/analytics/usage/list)).
- **It has no per-PR or per-Claude-Code-session grouping.** The `session_id` group is documented as the "Claude Managed
  Agents session that incurred the usage", and it is null "for usage outside a managed session" (same reference). My
  reading: a Claude Code CLI or cloud session does not show up under it.
- Freshness: "typically refreshed every 4 hours", and values can be revised until about 7 days after month end (same
  reference).
- Access: an Admin API key or an OAuth token with the `org:admin` scope for a Console organization, or an Analytics API
  key for a Claude Enterprise organization. "The Admin API isn't available to organizations on the claude.ai Team plan
  or to individual Claude Console accounts"
  ([Analytics APIs](https://platform.claude.com/docs/en/manage-claude/analytics-api)).
- Reachable from the board: no (key-based, no outside calls).

### Claude Code Analytics API

- `GET /v1/organizations/usage_report/claude_code?starting_at=YYYY-MM-DD` gives one UTC day per call: per user (or API
  key), sessions, lines, commits, pull requests, and tokens and estimated cost per model. "Data freshness: Metrics are
  available with up to a 1-hour delay"
  ([Claude Code Analytics API](https://platform.claude.com/docs/en/manage-claude/claude-code-analytics-api)).
- It is per day and per user. It has no per-session or per-PR rows.
- **It leaves out subscription sign-ins.** The page: "When someone signs in to Claude Code with a Claude subscription
  plan, such as Pro, Max, Team, or Enterprise, their usage is attributed to their claude.ai organization, and this API
  doesn't return it." It covers only usage "authenticated against your Claude Console organization".
- Access: an Admin API key, an `org:admin` OAuth token, or a personal or service account key not scoped to a workspace
  (same page). Reachable from the board: no.

### The older Usage and Cost API

- `usage_report/messages` and `cost_report`, daily cost buckets, "typically appears within 5 minutes", an Admin API key
  ([Usage and Cost API](https://platform.claude.com/docs/en/build-with-claude/usage-cost-api)). It is marked legacy.
  Reachable from the board: no.

### Enterprise Analytics API and the claude.ai dashboards

- Per-user cost and usage for Claude Enterprise, with an Analytics API key made by the primary owner. For seat-based
  Enterprise plans "they reflect usage credits only", and the data is "typically available within 4 hours of the
  underlying usage but might take up to 24 hours"
  ([Analytics APIs](https://platform.claude.com/docs/en/manage-claude/analytics-api)).
- Team plans get a spend report CSV, updated daily, and "usage inside the seat allowance isn't metered in dollars"
  ([Manage costs](https://code.claude.com/docs/en/costs), "Claude for Teams and Enterprise").
- An individual Pro, Max or Ultra plan has "no organization to manage": the only view is the claude.ai usage page
  (same page, "Manage costs for your organization"). Reachable from the board: no.

I could not call any of these. `ANTHROPIC_ADMIN_KEY` and `ANTHROPIC_API_KEY` are not set on this machine, and by the
docs above an individual plan would not qualify anyway. What I know of these APIs is from the docs only.

## 3. Claude Code's own numbers

### `/usage` and the status line

- `/usage` shows "Estimated cost" computed "locally from token counts at list price", unless an administrator sets a
  `modelPricing` table. "The figure is an estimate". For Pro, Max and Ultra, "the session cost figure isn't relevant for
  billing purposes" ([Manage costs](https://code.claude.com/docs/en/costs), "Using the `/usage` command").
- The status line gets JSON on stdin with `cost.total_cost_usd` ("estimated session cost in USD, computed client-side at
  list price"), `session_id` and `transcript_path`
  ([Status line](https://code.claude.com/docs/en/statusline)).
- Per session: yes. Per PR and per day: no, one session at a time. This is the "one at a time" the ticket describes.
- Reachable from the board: no, it is on the machine.

### OpenTelemetry export

- Turn it on with `CLAUDE_CODE_ENABLE_TELEMETRY=1` and `OTEL_*` variables. It emits `claude_code.cost.usage` (USD) and
  `claude_code.token.usage` metrics, and a `claude_code.api_request` event with `cost_usd`, `cost_usd_micros` and token
  counts. Every metric and event carries `session.id` by default
  ([Monitoring](https://code.claude.com/docs/en/monitoring-usage), "Metrics" and "Standard attributes").
- Cost metrics "are approximations. For official billing data, see Manage costs for your organization" (same page,
  "Cost monitoring").
- It "works on every setup" and is "the only option that streams per-user token and cost metrics into your own
  observability stack in near real time" ([Manage costs](https://code.claude.com/docs/en/costs)). The Analytics API page
  names it as the route for subscription sign-ins ([Claude Code Analytics API](https://platform.claude.com/docs/en/manage-claude/claude-code-analytics-api),
  "Does this API include usage from Claude subscription plans?").
- **Cloud sessions are covered.** Set the variables in a cloud environment's environment variables or in server-managed
  settings. Metrics then carry `session.id`, `ccr.session.id` (the session's `CLAUDE_CODE_REMOTE_SESSION_ID`) and
  `organization.id`. "To tell cloud sessions apart, group or filter on `ccr.session.id`, not `session.id`"
  ([Monitoring](https://code.claude.com/docs/en/monitoring-usage), "Telemetry from cloud sessions and Claude Tag").
- Constraints for cloud: the collector's domain must be on the environment's network allowlist, and anyone who uses an
  environment can read its variables, so no credential goes there (same section).
- There is no PR attribute. The nearest is the commit's head revision and branch name on a `tool_result` event, when
  `OTEL_LOG_TOOL_DETAILS=1` (same page, "Correlation attributes"). `OTEL_METRICS_INCLUDE_REPOSITORY=true` adds repository
  attributes (v2.1.269 or later).
- Per session: yes. Per PR: only by joining on commit or session id. Per day: yes, the backend sums it.
- Reachable from the board: **only if a collector sits behind a claude.ai connector.** The board cannot call a collector
  directly. That means building or finding an MCP server in front of a metrics store. This repo's own note on agent
  observability backends (`.agents/skills/software-factory/OBSERVABILITY-PLATFORMS.md`) already says to pick one only
  when a per-run cost rollup is needed.

## 4. The local transcripts

- Claude Code writes one transcript per session in `~/.claude/projects/<project>/<session id>.jsonl`. I read one
  transcript's field names (not its text). Each assistant line has `message.usage` (input, output, cache read and cache
  creation tokens, with the 5 minute and 1 hour cache split), `message.model`, `requestId`, `sessionId`, `timestamp`,
  `cwd` and a field naming the branch. There is no cost field.
- **So cost can be derived, but it is a calculation, not a read.** Cost is tokens times the per-model list price on
  Anthropic's pricing page (linked from [Manage costs](https://code.claude.com/docs/en/costs); I did not read the price
  table). That matches how Claude Code computes its own figure, by the docs above.
- **The lines repeat.** In one transcript of 575 lines, 88 were assistant lines but only 47 distinct `message.id`
  values. A sum must count each message once. I did not check which duplicate holds the final output count, so "take
  the last, or the largest" is my reading and needs a test.
- Branch on every line is a per-PR join for local sessions. In the one transcript I counted, every line said `main`, so
  it only works when the agent works on a branch.
- Per session: yes. Per PR: via the branch name. Per day: via `timestamp`. Reachable from the board: no, it is a file on
  the machine. It must be turned into something on GitHub first.
- Cloud sessions run the same Claude Code, so I would expect the same transcript inside the session's VM, but I could
  not check that.

## 5. Cloud session records

- A cloud session "counts toward your plan's usage limits alongside the rest of your Claude and Claude Code usage, and
  there's no separate charge for the cloud VM"
  ([Claude Code on the web](https://code.claude.com/docs/en/claude-code-on-the-web)).
- Each cloud session has an ID and a transcript URL on claude.ai. The ID is in `CLAUDE_CODE_REMOTE_SESSION_ID`. "Commits
  that Claude creates in a cloud session include a `Claude-Session: <url>` git trailer, and PR bodies include the session
  URL on its own line" ([Cloud environments](https://code.claude.com/docs/en/cloud-environments), "Link output back to
  the session"). That is a ready-made per-PR join, and this repo's commits already carry the trailer.
- I found no documented API that lists cloud sessions or reads one session's usage. The docs name a session list at
  claude.ai/code and a Remote Control surface. What I found documents sending a message to a session, not reading its cost.
  The repo's settings allow tools named `mcp__claude-code-remote__*` (`.claude/settings.json`). I could not call them
  here, so whether they show usage is not known.
- Reachable from the board: no known route.

## 6. GitHub Actions minutes

- This repo is public. For public repos GitHub's hosted runners are free, and the numbers show it:
  `GET /organizations/{org}/settings/billing/usage` (run with `gh api`) returned, for this repo in November 2026 (17
  days with usage): 101,055 Actions Linux minutes, 1,253 Actions macOS 3-core minutes, 490 Linux ARM minutes and 107
  GB-hours of storage. Gross at list price came to about $686 and the discount was the same amount, so net was $0.
  Source: that API reply, read 2026-11-29.
- The endpoint needs "an administrator of an organization within an enterprise or an organization account" and the
  enhanced billing platform. It takes `year`, `month` and `day`, not a repository filter, and gives `repositoryName` per
  item ([GitHub REST, billing usage](https://docs.github.com/en/rest/billing/usage)). So it is per repo and per day.
- Per run: the run timing endpoint returned `billable` with `total_ms: 0` for a recent run of this public repo, so it is
  no use. The jobs list does give `started_at` and `completed_at` per job.
- Reachable from the board: **the billing and timing endpoints, no** (the connector has no such tool). **Per PR, yes by
  a side route**: `get_check_runs`, which the board already calls, returns each check's start and end times. Summing
  them per PR gives CI wall time per PR with no new access. My reading: check run times are wall time, not billed
  minutes, and a matrix of jobs counts once per job.

## 7. Anything in the repo already

I searched `.kalfa/`, `.agents/` and the root Markdown files for cost, token and usage words. Nothing records agent cost.
The one hit is `.agents/skills/software-factory/OBSERVABILITY-PLATFORMS.md`, a general note that a per-run cost rollup
is a reason to pick a trace backend. The board has a stub card: "Cost: Not tracked here yet: GitHub keeps no record of
what the work costs" (the board's stored page, read 2026-11-29).

## 8. What this suggests

The options, from the board's side:

| Option | Per session | Per PR | Per day | Needs | Board reaches it |
|---|---|---|---|---|---|
| A. Agent posts one cost line to its PR or ticket at the end | yes | yes | yes | a hook or end step per run | yes, GitHub connector |
| B. CI minutes from check runs | no | yes | yes | nothing new | yes, already called |
| C. OpenTelemetry to a collector with a connector | yes | by join | yes | collector, connector, allowlist | only with a new connector |
| D. Anthropic admin or analytics APIs | by org, not session | no | yes | admin key, Console org | no |
| E. Local MCP server over transcripts | yes | by branch | yes | `host:` server, Claude app | laptop sessions only |

**Recommendation: A first, with B added for free. Hold C.**

- **Why.** The board's one working way in is GitHub, through a connector it already has, and the agent already writes to
  GitHub (commits, PR bodies, comments). Cost written there is read the same way as everything else, with no new
  service, no key, and no access beyond what a viewer has now. It covers cloud and laptop sessions alike, which
  options D and E do not.
- **What A is.** When a run ends, a hook reads its own `session_id` and `transcript_path` (the status line JSON names
  both; the hooks page is the place to confirm the hook gets them), sums each message once, and posts one comment on the
  PR or ticket: session link, model, token counts, and the list-price estimate. The board reads those comments with
  `get_comments` and sums per PR, per day, per session. Fixed line shape, so the loader only parses.
- **Cost of A.** About one hook script, one comment format, one loader on the board, and a test for the repeated lines.
  My guess is two files and a few agent hours. Each comment is one more GitHub write per run.
- **What A will not give.** A bill. The figure is an estimate at list price. On a Pro or Max plan the true cost is a share
  of plan limits, which no source above reports per session. So the board should say "estimated at list price" and show
  tokens beside dollars.
- **Why hold C.** It is the best live data (every request, with `session.id` and `ccr.session.id`), but it needs a
  collector, an MCP connector in front of it that the board can call, and a network allowlist entry per environment.
  That is three moving parts to run for a number A gives at one comment per run. Pick it up if A proves too coarse, for
  example if the owner wants cost per skill or per subagent, which only the OpenTelemetry attributes give.
- **Why not D.** It cannot reach the board, and an individual Max or Pro sign-in is not in the Claude Code Analytics API
  at all. It would only make sense on a Console API organization, for a monthly total.
- **Confidence: about 70%.** A is sound as a shape: it needs only things I verified (the connector reads comments, the
  board loaders can call it, transcripts hold usage). The 30% is: whether a hook can read its transcript and total the
  cost inside a cloud session (I could not test it), and whether the plan type makes the dollar figure too far from the
  truth to be useful. A one-hour test in one cloud session settles the first. A look at the plan type settles the second.

## 9. What this cannot tell us

- **The plan type.** I assumed an individual Pro or Max plan, as the ticket's wording does. If the account is a Console
  API organization, D works but still cannot reach the board.
- **Whether a cloud session can run the end-of-run hook and read its own transcript.** Documented for the CLI, not tested
  in a cloud session.
- **Whether the final duplicate line holds the true token count.** I saw the repeats and counted them. I did not compare
  token counts across them.
- **Any Anthropic admin API reply.** No key, and the plan does not qualify.
- **Whether `mcp__claude-code-remote__*` tools expose usage.** Not callable from this session.
- **Real dollar cost on a subscription.** No source reports it per session.
- **Whether the board's viewers all have the GitHub connector.** The connector runs as each viewer unless one person
  shares it. A viewer without access sees nothing on a cost card, as with the other cards.
- **Rate limits.** Fetching comments for every PR is one call per PR on the board's loader, the way `get_check_runs`
  already is. I did not measure the load.

## Sources

Anthropic, read 2026-11-29:

- Manage costs effectively: https://code.claude.com/docs/en/costs
- Monitoring usage (OpenTelemetry): https://code.claude.com/docs/en/monitoring-usage
- Status line: https://code.claude.com/docs/en/statusline
- Claude Code on the web: https://code.claude.com/docs/en/claude-code-on-the-web
- Cloud environments: https://code.claude.com/docs/en/cloud-environments
- Usage and Cost Analytics API: https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api
- Usage endpoint reference: https://platform.claude.com/docs/en/api/beta/organization/analytics/usage/list
- Usage and Cost API (legacy): https://platform.claude.com/docs/en/build-with-claude/usage-cost-api
- Claude Code Analytics API: https://platform.claude.com/docs/en/manage-claude/claude-code-analytics-api
- Analytics APIs (which key for which plan): https://platform.claude.com/docs/en/manage-claude/analytics-api

GitHub, read 2026-11-29:

- Billing usage REST endpoint: https://docs.github.com/en/rest/billing/usage
- The billing usage and Actions run replies for this repo, called with `gh api`.

The artifact platform, read 2026-11-29 with its own tools: the `mcp` and `files` capability descriptions, the board's type
guide and `sources.md`, and the board's stored datasets and page.

Files on this machine, field names only: one Claude Code transcript under `~/.claude/projects/`.

In this repo: `.claude/settings.json`, `.agents/skills/software-factory/OBSERVABILITY-PLATFORMS.md`.
