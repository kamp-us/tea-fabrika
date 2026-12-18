# Working in this repo

[`README.md`](./README.md) says what the repo holds. Tickets live on GitHub issues, as
[`.kalfa/issue-tracker.md`](./.kalfa/issue-tracker.md) says. Before you read or write a record, run `pnpm kalfa records`
for each kind, where it lives and what goes in it, and `pnpm kalfa records <kind>` for that kind's records. Before a
plan, a design or a question to the owner, run `pnpm kalfa records search <wording> <wording>...` with 2 or 3 wordings
(the thing, the act, the industry's word) and read every hit. When a hit says something was dropped or moved, read the
ticket it names. A decision made while work is still planned lives on its ticket, so search closed wayfinder tickets
too (**Search answers** in the tracker rules). Knowledge that lives only in a chat or an agent's memory is in the wrong
place: write it here.

**Standard tools first.** Use each tool's defaults and its own configuration (GitHub, Vitest, Turborepo, oxlint, pnpm,
git). Custom tooling is added only as a kalfa package or part of one, and only where no tool holds the line
([2602](./.kalfa/decisions/2602-skills-say-what-good-looks-like.md)). Each package owns its own config, scripts and
tests ([2563](./.kalfa/decisions/2563-each-package-owns-its-own-parts.md)).

**Two versions.** `fabrika/` is what we build; read [`fabrika/AGENTS.md`](./fabrika/AGENTS.md) before you touch it.
Older records call it `next/`. `frozen/` is today's version: its own pnpm workspace
(`pnpm --dir frozen install --frozen-lockfile`), kept running for daily use, and nothing builds on it; the root's checks
and CI never read it, except oxlint, which lints it too
([3519](./.kalfa/decisions/3519-one-top-folder-per-domain-frozen-in-its-own-workspace-kalfa-a-thin-host.md),
[3649](https://github.com/kamp-us/tea-fabrika/issues/3649)). A search
finds both, so check each file's path and say which version a claim is about. If your brief does not say which version,
new work is `fabrika/`. Until `fabrika/`'s Electron window is back, a small visual tryout in today's app is allowed; its
lesson goes into `fabrika/`, rethought. `fabrikalfa/` is a folder of packages, neither version: `app/` runs this repo's own work
([2626](./.kalfa/decisions/2626-fabrikalfa-exists-so-we-can-leave-github.md)); its words are in
[`fabrikalfa/GLOSSARY.md`](./fabrikalfa/GLOSSARY.md).

## Finish your task

Finish everything the task asked for: an error, timeout or red check is an obstacle to work through. Stop only for a
real blocker (a person's decision, held-back access, a design call), finish the rest, then say exactly what you need.
Formatting, linting, your own narrow tests and committing your own paths need no approval. Report the answer first,
then what changed, what ran and what could not, with a path or full URL for each thing you cite. A failure seen twice
gets its root cause fixed the same day.

## How a change lands

Each pull request takes the lead skill's steps; CI and the merge queue land it. Landing needs no person: the agent
that opened the pull request queues it (`gh pr merge --auto`) and sees it merge. It then removes its worktree; work
that is not on main goes to a branch on GitHub first. No agent approves a pull request or answers a question the
machine put to a person. Read [designing](./.kalfa/guidelines/practice/designing.md) before a
plan or a question to the owner, and [changing the product](./.kalfa/guidelines/practice/changing-the-product.md)
before a change a person sees. Before a paid model run, estimate the cost, try a handful of cases, then scale, and
record each run's cost in dollars. Move files with `git mv`. On a `pnpm-lock.yaml` conflict, take either side and run
`pnpm install`; pnpm rewrites the file. Turn on `git rerere` once per machine: `git config --global rerere.enabled true`
and `git config --global rerere.autoupdate true`. Worktrees share it.

## Checks

```sh
pnpm format                                                  # first: formats and applies safe fixes, in place
pnpm lint                                                    # changes nothing; a warning fails it too
pnpm lint-prose                                              # instead of lint, for a change to Markdown alone
nice -n 15 pnpm exec vitest run <test file> ...              # test files by path while you work
nice -n 15 pnpm exec turbo run test --filter=<package>       # one package's tests
nice -n 15 pnpm exec turbo run test typecheck --affected     # once at the end: every package your change reaches
```

Every machine runs these same commands; its limits and its cache come from its own environment. The laptop sets
`TURBO_CONCURRENCY`, `VITEST_MAX_WORKERS` and `PNPM_CONFIG_CONCURRENCY_GROUPS='{"tsc":1}'` (one compiler at a time).
A cloud box reads the remote cache that CI writes (`TURBO_API`, `TURBO_TEAM`, `TURBO_CACHE=local:rw,remote:r`), so
its end check replays what CI already ran; the token's runbook is [kalfa/turbo-cache](./kalfa/turbo-cache/README.md).
A new worktree runs `pnpm install --frozen-lockfile` before any check; a linked `node_modules` is not enough.
`pnpm lint` and `pnpm lint-prose` run lychee, which is not on npm: install the version `check.yaml`'s lychee step
pins, once per machine (its release binary, or `cargo install lychee@<version> --locked`).
Run the narrowest check that covers the change; a change to Markdown alone needs only `pnpm lint-prose`, which runs
lychee's link check and the format check, since the other passes never read Markdown. Fix a lint finding in the code, never by switching its rule off. Never run a test on
the laptop that sends a real signal, calls `launchctl` or starts Electron.

On a pull request and in the merge queue, CI's lint runs every pass but `lint:dead`, which reads the whole repo and
runs after merge in main's scheduled run.
So a green pull request does not prove `pnpm lint`: run it yourself before you call a code change done.

## This repo is public

- No secrets, and never print or write a key. Open security holes go in a private GitHub security advisory, not here.
- Paths are repo-relative or start with `~`. No personal or account names, except in a license notice the law requires.
- Record the decision, not the conversation: never quote what a person typed in a chat.

## How to write here

Plain everyday words, short sentences, the answer first. Commas, colons or parentheses, not em dashes. American
English. Size work in files, lines and agent hours. Each recommendation says why, what it costs and how sure you are.
A write-up ends with what it cannot tell us, and a failure is told whole. Write skills and maps by the
`writing-for-agents` skill; a skill may name `.kalfa/kalfa.toml` and the `kalfa` command, never project content.
