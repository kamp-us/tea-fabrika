# Require owner review for changes under `.github/`

For https://github.com/kamp-us/tea-fabrika/issues/3054, add an active repository branch ruleset with one required reviewer team for `.github/**/*`. The owner is the team's only member. Use the default branch target and an empty bypass list. This is a GitHub settings change. The owner applies it.

```yaml
# GitHub settings sketch. Do not import as JSON.
name: Owner review for .github
branch: Default branch
status: Active
bypass: []
pull_request:
  required_approving_review_count: 0
  require_code_owner_review: false
  dismiss_stale_reviews_on_push: true
  require_last_push_approval: false
  required_reviewers:
    - team: ci-owner-review
      minimum_approvals: 1
      file_patterns: [".github/**/*"]
```

## Why this rule

GitHub supports required reviews by team and path on repository branch rulesets. The team needs direct Write access or higher to the repository. A one-person team makes the owner's approval the required approval. This public organization repository can use repository rulesets on GitHub Free for organizations. GitHub layers rulesets so each applies to the default branch. [Required reviewers](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets#required-reviewers) · [Rule layering](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets#about-rule-layering)

I recommend a separate rule (90% confidence). The existing ruleset has an always-on Repository admin bypass. The new rule has an empty bypass list, so that old bypass cannot satisfy the new approval rule. The existing ruleset still controls `ci-required`, `gitleaks` and the squash merge queue. The emergency admin merge of an existing PR outside `.github/` under ADR 0095 is expected to keep working. Verify it in a scratch repository. An outstanding **Request changes** review may block the merge under the new rule even with zero required approvals. The new pull request rule does prevent admins from pushing directly to main, even for unrelated files. [Existing ruleset](https://github.com/kamp-us/tea-fabrika/rules/26683281) · [ADR 0095](../decisions/0095-landing-relies-on-ci-and-the-merge-queue.md)

`.github/CODEOWNERS` names eight design paths outside `.github/`. Turning on Require review from Code Owners would also require approval for those changes. Leave that switch off. The existing file still asks for review on those design paths, and the new pattern covers changes to the file itself. GitHub documents `.gitignore` patterns in the UI and `fnmatch` in the API. `.github/**/*` matches direct children and deeper files in both forms. Locally, Ruby's pathname matching with dotfiles enabled matched `.github/CODEOWNERS` and `.github/ci/fixtures/example/test.txt`, while excluding `.github-extra/file` and `src/.github/file`. GitHub still needs a live check. [Current CODEOWNERS](https://github.com/kamp-us/tea-fabrika/blob/main/.github/CODEOWNERS) · [REST rules schema](https://docs.github.com/en/rest/repos/rules#create-a-repository-ruleset) · [Git path patterns](https://git-scm.com/docs/gitignore#_pattern_format)

## Apply in this order

1. Resolve the current owner-authored CI PR before activation. The only open PR touching `.github/` in the scan was the draft at https://github.com/kamp-us/tea-fabrika/pull/2797. Prefer landing it through the ordinary queue before activation. If the rule needs to go live first, have a distinct authorized author open a new PR that links to and supersedes the draft. Reopening the draft keeps its original author. Recheck open CI PRs just before activation.
2. Pick the authorized separate author for future `.github/` PRs. GitHub prohibits authors from approving their own PRs. The current agent `gh` login is also the owner's login. `fabrikalfa[bot]` is the planned distinct author once https://github.com/kamp-us/tea-fabrika/issues/2669 lands and the installed App can open PRs. An already-authorized person with a different login can open CI PRs before the bot is ready using their existing access. [GitHub review rules](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews)
3. In the organization, create a visible `ci-owner-review` team with the owner as its sole member and no child teams. Give the team repository Write access to `tea-fabrika`. There was no team assigned to the repo when checked. [GitHub team access settings](https://docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/managing-team-access-to-an-organization-repository)
4. In [repository Rulesets](https://github.com/kamp-us/tea-fabrika/settings/rules), create a new branch ruleset named `Owner review for .github`. Choose **Default branch** as the sole target and leave the bypass list empty. Under **Require a pull request before merging**, select all three allowed merge methods, set **Required approvals** to `0`, and add **Required reviewers** for `ci-owner-review` with `1` approval and the single pattern `.github/**/*`. Turn on **Dismiss stale pull request approvals when new commits are pushed**. Leave review thread resolution, last-push approval, additional unattributed Copilot approval, code owner review and dismissal restrictions off. Leave every other branch rule unchecked in the new ruleset. Select **Active** when the author is ready and save. Do not edit the existing rule. [Creating a ruleset](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository)
5. Read back the active rules and team membership, then check the cases below. Save the new ruleset URL and proof PR links on the ticket. If an unexpected ordinary PR gets blocked after activation, disable the new ruleset while the owner fixes its settings. The old rule remains active throughout.

Stale review dismissal asks the owner to review a changed diff after an approval. GitHub can dismiss approvals when the merge base introduces new changes too. This setting also applies to optional approvals on other PRs. A regular outside-path PR still needs zero approving reviews.

## One PR through the rule

A distinct authorized author opens a PR changing `.github/ci/config.mjs`. The file matches `.github/**/*`. Green CI alone leaves the PR awaiting approval. The owner reviews that diff in GitHub and approves it. The PR can enter the normal queue, which runs the existing checks before squash-merging. If the author changes the diff after approval, GitHub requires a fresh approval.

## Checks

Use GitHub for these checks because the behavior lives in GitHub. Use an ordinary green PR and a necessary CI PR for the two real queue passes. Use harmless files and short-lived branches for extra cases. Close probes without merging them. Use a scratch repository with the same rules for cases that would need a real failed merge or push to prove the block. The wrong settings below describe what would fail each check. No repo test files are needed.

| Case | Expected on GitHub | Wrong setting this catches |
| --- | --- | --- |
| Existing branch rules and team | New rule is active on the default branch, with no bypass, team Write and one owner member. Old checks and queue remain. | Rule saved as Disabled, wrong target, a bypass actor, extra team member, or old rules edited. |
| `.github/CODEOWNERS`, `.github/workflows/check.yaml`, and a deeply nested `.github/ci/` file in separate diffs | Each green PR is blocked until the owner approves. An authorized admin sees the same review block. | Pattern skips root files or only matches one level, or an admin can bypass the rule. |
| A `.github/.probe` file and a deeply nested `.github/ci/.probe/nested/file` in separate diffs | Both green PRs need owner review. | Wildcard matching skips hidden files or directories. |
| A write-access reviewer outside `ci-owner-review` approves a green `.github/` PR | The owner review is still required. | Any writer approval counts in place of the team approval. |
| File addition, deletion and rename into or out of `.github/` in separate diffs | Each PR needs owner review, even when the change removes the protected path. | Matching only current filenames skips removals. |
| An approved `.github/` PR receives a push that changes its diff | GitHub shows the owner review as required again. A fresh approval allows queue entry. | Stale review dismissal is off. |
| Ordinary green PR outside `.github/`, including a design-owned path and a similarly named path | No required approving review. A normal PR reaches the merge queue, passes both checks and merges. | Global approval count raised, Code Owner review turned on, or pattern too broad. |
| Ordinary green PR outside `.github/` receives an optional approval, then a push changes the diff | GitHub dismisses the approval and the PR still enters the queue once green. | Stale dismissal creates a review requirement outside `.github/`. |
| Green `.github/` PR by a distinct author | Owner approval lets the PR enter the queue, and it merges only after both required checks pass. | Reviewer team lacks write access or the queue and status checks were dropped. |
| Existing unrelated green PR, emergency path | In the scratch repo, try the ADR 0095 admin REST squash merge pinned to the PR head SHA. Expected to succeed with no outstanding **Request changes** review. Repeat on another PR with an outstanding **Request changes** review and record whether that blocks the pinned merge. | Old admin bypass removed, a global review added, or outstanding review state now blocks the emergency path. |

Read back after saving. Replace `RULESET_ID` with the ID of the new ruleset.

```sh
gh api repos/kamp-us/tea-fabrika/rulesets
gh api repos/kamp-us/tea-fabrika/rulesets/RULESET_ID
gh api repos/kamp-us/tea-fabrika/rules/branches/main
gh api repos/kamp-us/tea-fabrika/teams
gh api orgs/kamp-us/teams/ci-owner-review/members --paginate
```

The ordinary queue has a baseline. The timeline for https://github.com/kamp-us/tea-fabrika/pull/3055 shows auto-merge enabled, then queue entry, then merge. It had no GitHub reviews. Recheck the same path with a fresh PR after activation.

## Files and size

| File or setting | Change | Product lines expected |
| --- | --- | --- |
| GitHub repository branch ruleset | Add one required reviewer team and path pattern on the default branch. | 0 |
| GitHub organization team | One member, Write access for this repository. | 0 |
| `.kalfa/quests/t3054-PLAN.md` | Local instructions for the owner, pending the lead's choice of where to retain them. | 0 |

1. Owner setup, 0 product files and lines, about 15 minutes once a distinct author is available.
2. Verify and record links, 0 product files and lines, about 1 agent hour plus CI and owner review time.

No new glossary words. GitHub owns the live settings. There is no product change to move through a PR, so the recommendation is to keep the plan as a draft and put the exact settings and verification links on the ticket.

## Open question

Which authorized identity will open `.github/` PRs before the bot can?

## Findings

The rule and its GitHub behavior are not yet verified on this repository. GitHub documents path-based team reviews. Its docs leave open whether a rename out of `.github/` checks the old path. Run that probe before closing the ticket. The proposed rule covers merges into the default branch. Workflow runs on source branches follow their own GitHub Actions settings.
