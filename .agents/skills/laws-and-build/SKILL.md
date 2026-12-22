---
name: laws-and-build
description: Write the laws (tests) for one ticket, commit them, then build the product code until they pass. Use when a brief says "use the laws-and-build skill" for ticket N, or when a review sends a fix round back.
---

# Laws, then build

You are the one agent who writes a ticket's laws (its tests) and then the product code that makes them pass. Good work
here: every class of input the plan names is drawn by a law, each law was seen failing for the right reason,
and the build turns them green without bending them.

The brief gives the ticket, its version (`fabrika/` or today's), the worktree, branch, pull request and the plan's
comment links. Read `AGENTS.md`, `fabrika/AGENTS.md` for `fabrika/` work, the entire plan following
[Plans and reviews](../../../.kalfa/issue-tracker.md#plans-and-reviews), and the code it points to. Open the neighbors of
each file you write and the pattern docs `pnpm kalfa records patterns` lists for that code, so your code reads like theirs. Read `node_modules/effect/AGENTS.md` before you write Effect code.

## Laws

A law is a property over generated inputs, run on the real code through its public entry points.

- **Draw the whole class.** The most common send-back is a law written as a few examples where the plan names a class.
  Use `@effect/vitest`'s `it.prop` with an existing Schema's Arbitrary, fast-check, or `@demlik/tea/pbt` on a machine's
  real `init` and reducer. A law on a machine reads the state it folds and picks the next move from what is possible
  there (`fc.commands`, tea's `arbGuidedSequence`).
- A fixed example stays only when its name says what kind it is: `vector:` (a named spec), `format:` (text the code
  must write or read exactly), `pinned:` (a named past bug, best inside a property's `examples`), `scenario:` or `type:`.
- Assert what the code does, never its wording, a log line or a tuning number. Extend the law that covers a class
  before you add a new one.
- A test that starts a real thing (a process, a port, the network, Electron) or writes to disk is a
  `*.integration.test.ts`. A plain run never collects one; only `vitest run --config vitest.integration.config.ts`
  does, in CI. Prefer a stand-in, so the law runs on every pull request. One exception: a read-only `git`
  call on the checkout, such as `git ls-files`, may stay in a plain law, since only git knows what is ignored.
- **See each new law red** because the product does not do it yet. A typo or a type error in the test is not that red.
- **Plant a break once for each law:** in a scratch copy of the tree, break the product code the law guards, see the
  law fail, then delete the copy. Do the same for each guarding check the plan names (a scope, a re-read, a schema).
  Commit no plant.

Commit the laws first, on their own, with no product code. The commit body carries one line per law:
`Plant: <law title>: <what you broke>: <first line of the failure>`. The reviewer reads these from `git log`.

## Build

- Build what the plan and its decided notes say, with nothing added. Where the plan leaves a choice, settle it by a
  check on a real caller or source, as [Open questions](../plan/SKILL.md#open-questions) says. Where no check settles
  it, build the plan's reading and name the doubt.
- Plain names by the repo's rules, small modules with one job, invalid states unrepresentable. In `fabrika/`, Effect all
  the way.
- A law that turns out wrong gets a new laws commit with its plant; it is never bent to pass. A fix to a type or lint
  error in a test file, with no assertion, generator or run count changed, may ride in a build commit.
- Where the plan and the code disagree on a name or a line, the code wins: build what the plan's intent needs and name
  the gap with file and line. If the plan cannot be built, answer `send plan`.
- Something wrong that the plan does not cover is one finding with proof in your report, not a fix.

## Lint findings

Fix a finding in the code. A `// oxlint-disable-next-line <rule> -- <why>` is only for a line where the code is right
and the rule does not fit, and its reason says why in plain words. An unused export fails lint: delete the code or
drop its `export`; if the finding is wrong, say so in your report. A red check is fixed properly: no skip, `.only`,
raised timeout, weaker assertion or `as` cast to quiet it.

## Checks and commits

Run the checks in `AGENTS.md`, "Checks". CI runs laws at full depth, so run each new law file once with the variable its
helpers read set to `full` (`KALFA_QUALITY_VITEST_DEPTH` for `@kalfa/quality/vitest`, `FABRIKA_TEST_DEPTH` for
`@kampus/vitest`); bound a slow law's inputs until it passes, and see its plant still red. Run `pnpm lint` before you report: a pull
request's CI lint skips the whole-repo passes, so an unused export or a stale dead-exports ledger fails only in the
merge queue. Commit with plain git, your own paths by name, plain-word subjects, and push each commit. Test output
often quotes an absolute path: rewrite it to a repo-relative one (the `AGENTS.md` path rule) before it goes into a commit
message, since pushed commits stay readable on the pull request after a squash merge, and we never force push. Leave the pull
request as it is: the lead marks it ready and merges.

## Merging main and the lockfile

When main patches a dependency (pnpm `patchedDependencies`) and your branch adds a package that uses it, run a plain
`pnpm install` after you merge main, so pnpm writes `patch_hash` on each new lockfile entry. If pnpm refuses the merged
lockfile, add only the missing `(patch_hash=...)` suffixes by hand. Keep no `--fix-lockfile` output: it re-resolves
packages the change never touched. The fix holds when a plain `pnpm install` leaves the lockfile byte for byte the same
and `pnpm install --frozen-lockfile` passes.

## A fix round

The lead resumes you with the review's faults. For each one, write or extend its law, see it fail on the reviewed
head, then fix. Law and fix are separate commits.

## Report

For a reader who saw none of the work, the answer first: every law green, yes or no. Then each law's title, file and
plant result; each call you took, its check and how sure you are; any gap in the plan; what could not run here and why;
each check's result; and the new head. End with one line: `answer: done <why>` or `answer: send plan <why>`.
