# Lessons

- 2026-11-28: The most common review send-back is a law written as a few examples where the plan names a class. Every tests brief says to check each law draws the whole class.
- 2026-11-28: Three tickets were mislabeled. Read the real title with `gh issue view` before briefing.
- 2026-11-28: CI shard next (2) times out at 17 minutes when a PR selects all 376 test files (tracker 1337). Hit on PR 2401.
- 2026-11-28: Under load, H4 in GitHubLive.test.ts (PR 2407) and one transport test (PR 2398) time out.
- 2026-11-28: `land.ts` (check, queue and the rest) calls `gh pr view`, `gh pr list` and `gh pr merge`, which use GraphQL. Cloud sessions get REST only, so `land.ts check 2409` was refused from the cloud lead. Code: `.agents/skills/lead/scripts/pr/PullRequestsGh.ts` and `land.ts`, as of branch main on this date. Fix: port these calls to REST.
- 2026-11-28: Supersedes the "port to REST" fix above. The merge queue enqueues only through GraphQL, so the plan is a `land.yaml` workflow_dispatch that runs `land.ts` inside Actions. Open doubts: whether the job token may enqueue, and whether turning on auto-merge over REST enqueues.
