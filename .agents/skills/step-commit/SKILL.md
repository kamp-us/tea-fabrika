---
name: step-commit
description: Commit one pipeline step's work in one command. Use whenever the tests, build, mutation or lead step commits, instead of running git commit by hand.
---

# Commit a step

One command stages the paths you name, refuses a build commit that holds an exam path, commits as
the bot with the person as co-author, writes the step note, and pushes it. Run it from the
repo root.

```sh
sh .agents/skills/step-commit/scripts/stepcommit.sh <step> <ticket> "T<ticket> <step>: <subject>" <path>...
sh .agents/skills/step-commit/scripts/stepcommit.sh --commit-only <step> <ticket> "T<ticket> <step>: <subject>" <path>...
sh .agents/skills/step-commit/scripts/stepcommit.sh --body-file plants.md tests 277 "T277 tests: one refusal per request" <path>...
sh .agents/skills/step-commit/scripts/stepcommit.sh build 277 "T277 build: one refusal per request" next/apps/fabrika/src/door.ts
```


## The rules

- **`<step>` is `tests`, `build`, `mutation`, `lead` or `fix`.** `mutation` is noted as `tests` for now, a
  stopgap until it has a role of its own (field note 2026-11-08-19).
- **`fix` is a fix round**: one agent
  writes the law and the fix, so the commit may hold exam paths and takes the paths the plan gives to
  `tests` or `build`, and an exam path it gives to no step. A path the plan gives to any other step is
  refused. It leaves no step note; it still pushes.
- **A `tests` commit carries its plant record.** `--body-file <file>` puts the file's text in the
  commit body. For `tests` the body needs a `Plant: <law title>: <what you broke>: <the failure's first line>`
  line per new law, or the script refuses (exit 7) and commits nothing. The tests skill's reach table
  goes under those lines; the script does not check it. A `fix` commit that names a test file (`*.test.ts`,
  `*.test-support.ts`) needs the same line; a `fix` of product files only does not. The review reads
  the record from `git log`. A box's commit (drive's) needs none. Other steps may pass a body; none must.
- **`--empty` makes a commit with no files.** The `lead` step uses it to open a slice's pull request. A
  `tests`, `build` or `fix` commit may too, to carry `Survivor:` lines (a `tests` one needs no `Plant:` line then): its body holds those lines and nothing else, each
  one a line `survivors.ts` takes as an answer, or the script refuses (exit 2) and names the line. A line
  answers when its evidence, after ` -- `, names a proof (`plant:`, `rg:` or `law:`); [the build
  skill](../build/SKILL.md#steps) gives the three forms with an example of each, and the line stays on one row. A `Survivor-withdrawn: <file>:<line> <reason>` line, which takes an earlier row of that place back, is accepted in the same body.
  It is noted and pushed like that step's other commits.
- **Start with nothing staged.** If the index already holds changes, the script refuses (exit 4)
  before it stages anything, and lists them. Do not unstage another step's work: name the staged
  paths in your report, and finish the work that does not need the commit. A `git rm` you already
  staged is no such change when you also name that path: name a deleted path and it commits, staged or not. A path staged as deleted that is on disk again commits its current content.
- **A `build` that names an exam path is refused** (exit 3) and nothing is committed. The paths are in
  `exam-paths.json`. Do not work around it: answer `send` to tests with the paths.
- **Each path must be the step's own in the plan's files table**, or the script refuses with
  `not_owner: <path>`. One exception: the exam is the test writer's, so a `tests` commit may hold
  an exam path that no row names. A path the plan gives to another step stays refused, exam path
  or not. `box.sh fetch --note` holds the same rule. Both read an exam list the step cannot edit:
  the script reads the box base's, fetch reads main's.
- **A `lead` commit is noted only under a real ticket, and one no other branch's open PR holds.** The
  number must be an open tracker ticket or an open GitHub issue of this repo (the kalfa build tickets
  are issues), or the script refuses (exit 5, `unknown_ticket`) and commits nothing. A made-up number
  such as 0, a closed ticket or issue, and a pull request's number are refused, so lead tooling files a
  ticket first (`tracker_file`). If neither the tracker nor GitHub can say, it refuses too. Then, a
  ticket whose open PR is on another branch refuses (exit 5, `shared_ticket`) and names that PR and
  branch: `box.sh new` reads the notes, and a second branch under one ticket would stick the wrong quest.
  Write field rows and other lead work under a lead ticket of its own. `--commit-only` skips this check.
- **One commit per call.** Several commits mean several calls, in order.
- **Never rewrite history.** No `reset`, `rebase`, `commit --amend` or force-push. A takeover is a
  new commit on top.
- **The step note is plain.** A commit without `--commit-only`, and not a `fix`, carries a git note on
  `refs/notes/fabrika` that says its step and ticket, `{"step":"build","ticket":"277"}`. Nothing signs it
  and nothing checks it against a key. `box.sh` reads it for step order and for the shared-ticket check,
  and `chain.ts` reads it to list a quest's commits by step.
- **It pushes for you.** A commit is pushed at once, after the leak grep, and the branch gets
  a draft pull request when it has none. If the push cannot run, it exits 6 with the commit
  made: put the command it prints in your report and go on with your step, and the lead
  runs it. `--commit-only` and a box's commit push nothing here; the quest's host part pushes them.
- **It ends a merge of main.** With a merge in progress (`git merge --no-commit origin/main`), name
  your own paths and each conflict you resolved, and it makes the merge commit. Main's files the
  merge left staged, unchanged, need no naming and no owner. Any other staged path refuses with exit 4.
- The co-author comes from `FABRIKA_COAUTHOR` (`Name <email>`), or your global git config. It never
  reads a box's own git config.

## When it fails

stepcommit.sh checks named paths, owners, exam paths and staged formatting. It also lints the committed JS and TS files with `oxlint-plugins/lint.ts` run on those paths only (about a second), and refuses with exit 9 and the findings printed when one blocks, so fix them and commit again. That path run is a subset of `pnpm lint`: it cannot cover CI's whole-repo checks (the script-reads check, stale warn lines, the anti-slop lock, ledger pruning, `lint:dead` and the like), so `pnpm lint` still runs before a push. For every step but tests (its laws are red on types until the build), it also runs the typecheck of each package that owns a committed .ts file.
fetch --note checks owners and writes missing step notes in MAIN.
A step that `drive.ts` runs in a box calls this script with `--commit-only` on its tree.
`--commit-only` runs the same checks and leaves the step note to fetch.
Owner checks read the box's saved plan. Older worktrees without `.box` keep the legacy route.
Existing notes stay unchanged. Put a note that does not read in your report for the lead.

`scripts/exam.py <exam-paths.json> <path>...` prints each path that is an exam path, with its glob,
and exits 1 when it finds one. The plan step's check uses it too.
