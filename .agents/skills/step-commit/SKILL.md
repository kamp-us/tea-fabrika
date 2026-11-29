---
name: step-commit
description: Commit one pipeline step's work in one command. Use whenever the tests, build, mutation or lead step commits, instead of running git commit by hand.
---

# Commit a step

One command stages the paths you name, refuses a build commit that holds an exam path, checks the
staged files' format and lint, commits as the bot with the person as co-author, and pushes it. Run it
from the repo root.

```sh
sh .agents/skills/step-commit/scripts/stepcommit.sh <step> <ticket> "T<ticket> <step>: <subject>" <path>...
sh .agents/skills/step-commit/scripts/stepcommit.sh --commit-only <step> <ticket> "T<ticket> <step>: <subject>" <path>...
sh .agents/skills/step-commit/scripts/stepcommit.sh --body-file plants.md tests 277 "T277 tests: one refusal per request" <path>...
sh .agents/skills/step-commit/scripts/stepcommit.sh build 277 "T277 build: one refusal per request" next/apps/fabrika/src/door.ts
```


## The rules

- **`<step>` is `tests`, `build`, `mutation`, `lead` or `fix`.**
- **`fix` is a fix round**: one agent
  writes the law and the fix, so the commit may hold exam paths.
- **A `tests` commit carries its plant record.** `--body-file <file>` puts the file's text in the
  commit body. For `tests` the body needs a `Plant: <law title>: <what you broke>: <the failure's first line>`
  line per new law, or the script refuses (exit 7) and commits nothing. The tests skill's reach table
  goes under those lines; the script does not check it. A `fix` commit that names a test file (`*.test.ts`,
  `*.test-support.ts`) needs the same line; a `fix` of product files only does not. The review reads
  the record from `git log`. Other steps may pass a body; none must.
- **`--empty` makes a commit with no files.** The `lead` step uses it to open a slice's pull request. A
  `tests`, `build` or `fix` commit may too, to carry `Survivor:` lines (a `tests` one needs no `Plant:` line then): its body holds those lines and nothing else, each
  one a line `survivors.ts` takes as an answer, or the script refuses (exit 2) and names the line. A line
  answers when its evidence, after ` -- `, names a proof (`plant:`, `rg:` or `law:`); [the build
  skill](../build/SKILL.md#steps) gives the three forms with an example of each, and the line stays on one row. A `Survivor-withdrawn: <file>:<line> <reason>` line, which takes an earlier row of that place back, is accepted in the same body.
  It is pushed like that step's other commits.
- **Start with nothing staged.** If the index already holds changes, the script refuses (exit 4)
  before it stages anything, and lists them. Do not unstage another step's work: name the staged
  paths in your report, and finish the work that does not need the commit. A `git rm` you already
  staged is no such change when you also name that path: name a deleted path and it commits, staged or not. A path staged as deleted that is on disk again commits its current content.
- **A `build` that names an exam path is refused** (exit 3) and nothing is committed. The paths are in
  `exam-paths.json`. Do not work around it: commit those paths as a `tests` commit, with their plants, before the build commit.
- **One commit per call.** Several commits mean several calls, in order.
- **Never rewrite history.** No `reset`, `rebase`, `commit --amend` or force-push. A takeover is a
  new commit on top.
- **It pushes for you.** A commit is pushed at once, after the leak grep, and the branch gets
  a draft pull request when it has none. If the push cannot run, it exits 6 with the commit
  made: put the command it prints in your report and go on with your step, and the lead
  runs it. `--commit-only` pushes nothing here.
- **It ends a merge of main.** With a merge in progress (`git merge --no-commit origin/main`), name
  your own paths and each conflict you resolved, and it makes the merge commit. Main's files the
  merge left staged, unchanged, need no naming. Any other staged path refuses with exit 4.
- The co-author comes from `FABRIKA_COAUTHOR` (`Name <email>`), or your global git config. It never
  reads a box's own git config.

## When it fails

stepcommit.sh checks named paths, exam paths and staged formatting. It also lints the committed JS and TS files with `oxlint-plugins/lint.ts` run on those paths only (about a second), and refuses with exit 9 and the findings printed when one blocks, so fix them and commit again. That path run is a subset of `pnpm lint`: it cannot cover CI's whole-repo checks (the script-reads check, stale warn lines, the anti-slop lock, ledger pruning, `lint:dead` and the like), so `pnpm lint` still runs before a push. It runs no typecheck: `pnpm typecheck` still runs once, before the push.
`--commit-only` runs the same checks and pushes nothing.

`scripts/exam.py <exam-paths.json> <path>...` prints each path that is an exam path, with its glob,
and exits 1 when it finds one. The plan step's check uses it too.
