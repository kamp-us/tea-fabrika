Approved by the lead agent, builds 0097; body 1ecbaec568e5
Plancheck-Version: 3

# The leak check goes; two lint rules take its em dash and home path shapes

```text
today: push, publish, gate, merge -> leakgrep.sh (keys, home and temp paths, em dash, canvas links, private words)
after: keys -> GitHub secret scanning and push protection (on already, nothing built here)
       em dash -> fabrika/no-em-dash, home path -> fabrika/no-home-path, both in pnpm lint and CI
       Markdown and every other tracked text file -> tracked-text.ts, called by lint.ts, same matchers
       private words, canvas links, temp paths, per-commit and PR-text reads -> dropped (0097)
```

Version: today's lead tooling, the lint layer and `AGENTS.md`; no `next/` code. Decision:
[0097](../decisions/0097-the-leak-check-gives-way-to-secret-scanning-and-two-lint-rules.md), on this branch at 1e99ba0.
plancheck still runs the leak check on this plan, so the shapes are written escaped (`\/home\/<name>\/`,
`\/Users\/<name>\/`, `C:\\Users\\<name>\\`) and the em dash is called U+2014.

## Doubts

- **D1. Build after `fabrikalfa/delete-guards` merges, 85%.** It deletes `drive.ts`, `chain.ts`, `replay.ts`,
  `flow/landing.ts`, `tracked-scripts.ts` and the box tooling, and rewrites `skillscheck.sh` (the K6 leak pin goes),
  `plancheck.sh`, `land.ts`, the pr modules, five skills and the root `lint` script line. It does not touch
  `botpush.mjs` (the brief thought it does), `pr/Pushes*.ts`, `pr/Leaks.ts`, `lint.ts` or `.oxlintrc.json`. Lean:
  merge `origin/main` once it lands, touch nothing it deleted; "both" rows are then line-level. Else skip the
  deleted files and tell the lead.
  **Lead's call, 2026-11-29 (amendment):** delete-guards has no pull request yet, so the build does not wait. It
  builds on `origin/main` and takes the "else" branch of every "deleted there" row: drop the leak code from
  `drive.ts`, `chain.ts`, `replay.ts`, `flow/landing.ts` and `tracked-scripts.ts` with the smallest edit, so main
  never calls a deleted script whichever branch lands first. Whoever merges second takes the deletion in a conflict.
- **D2. Markdown reaches the rules through `lint.ts`, 75%.** Oxlint parses only JS and TS and ignores the fixtures,
  vendor and `.claude` folders; no check reads tracked text for a character today. So `tracked-text.ts` reads every
  tracked text file oxlint does not, with the rules' own matchers, and `lint.ts` calls it (whole run: all tracked
  files; path run: those paths). Not a new `pnpm lint` part: that edits the script line delete-guards edits. Doubt:
  the owner said "an oxlint rule"; this keeps one and adds its reach.
- **D3. The gate's fetch moves into `ChangesGit`, 80%.** `PushesProcess.leakChange` also fetches `origin main
  <head>`, and `ChangesGit.ts` says it relies on that. Without it the Changes check reads an unfetched head. The same
  `--no-write-fetch-head` fetch goes first in `ChangesGit`'s one question.
- **D4. Escapes pass, 85%.** The rules read source text, so `\u2014`, `\u{2014}` and a JSON `\u2014` pass. That keeps
  `packages/pipeline/src/verdict.ts` parsing verdict lines that real comments wrote with the character. No HTML
  entity for it is tracked today.
- **D5. Fixtures: JSON escapes, two diffs allow-listed, 75%.** 34 JSON hits become `\u2014` (same decoded value).
  `fixtures/review/compare-first.diff` and `compare-final.diff` are recorded vectors with no escape syntax, so they
  go on the em dash rule's `allow` list. Other way: rewrite the recorded text in them and their JSON twins.
- **D6. What is lost is accepted, 95%.** 0097's consequences name it: no read of each commit, a PR's title,
  description or comments (`Review.ts`, the `Merge.ts` override), commit messages, canvas links (`claude.ai/design`,
  `claude.ai/artifacts`, `*.claude.site`) or temp folders (`/private/tmp`, `/var/folders`, `/tmp/<x>-<number>`).
  Nothing refuses a push any more.
- **D7. A stale allow entry fails a whole run, 75%.** As `advice.ts` does for warn lines, so the lists only shrink.

## How others do it

ESLint's `no-irregular-whitespace` reads raw source, comments and strings included; markdownlint reads Markdown as
text (neither fetched here). `no-stage-word.ts` reads comments and strings the same way.

## The shape

```ts
// oxlint-plugins/no-em-dash.ts (sketch). No fixer: a comma, colon or parentheses is a judgment.
export const emDashes = (text: string): ReadonlyArray<{ line: number; column: number }>;
export const noEmDash: CreateRule; // reports emDashes(context.sourceCode.text) unless the file is in `allow`
// oxlint-plugins/no-home-path.ts (sketch). No fixer: the stand-in folder is a judgment.
export const homePaths = (text: string): ReadonlyArray<{ line: number; column: number }>;
export const noHomePath: CreateRule;
// oxlint-plugins/tracked-text.ts (sketch): git ls-files, minus symlinks, binary (a NUL byte or not UTF-8) and
// files oxlint lints; each one through both matchers and both allow lists, read from .oxlintrc.json.
```

A home path hit starts at line start or after a character outside `[A-Za-z0-9._~-]`, then holds `\/home\/` or
`\/Users\/` in exactly that case, or a drive letter, `:`, a separator, `users` in any case and a separator (a
separator is `\`, `\\` or `/`), then a name `[A-Za-z0-9_][A-Za-z0-9._-]*`. So `<name>`, `${user}` and a bare prefix
pass. Both rules take `["error", { "allow": [globs] }]` in the root `rules` of `.oxlintrc.json`, matched with
`node:path`'s `matchesGlob`. The em dash list holds the patches folder, the vendor folder (upstream text, as leakgrep
let a patch's hunks keep it) and the two compare diffs; the home path list holds only
`oxlint-plugins/no-home-path.test.ts`.

## One value traced

`fixtures/code-host/draft.json` line 37 holds "PASS @ ... U+2014 no contradiction". `pnpm lint` runs `lint.ts`, whole
run; `tracked-text.ts` lists the file (oxlint ignores fixtures), it is text and not allowed; `emDashes` gives line 37;
the pass prints `fixtures/code-host/draft.json:37:<col>: use commas, colons or parentheses, not em dashes
(fabrika/no-em-dash)` and `lint.ts` exits 1. After the fix commit the line holds `\u2014`, no hit, same decoded value.

## Generators

- (a) the Linux shape, (b) the Mac shape, (c) the Windows shape with each separator and drawn case.
- (d) places: line start; after a space, quote, backtick, `(`, `=` or `file://`; in a string, template, comment, JSX
  text; in a `.md`, `.json`, `.yaml` and `.sh` file.
- (e) look-alikes that pass: the bare prefix, `<name>`, `${user}`, lowercase `\/users\/<name>\/` (GitHub's API),
  a host name before a home-like path, `~` before it, the Linux and Mac shapes in other case.
- (f) an allowed path, and a neighbor path one character off.
- (g) a binary file holding the bytes, a symlink, a JS file oxlint already reads.
- (h) U+2014 in each place of the place list. (i) passing look-alikes: U+2013, a hyphen, `--`, `\u2014`, `\u{2014}`.
- (j) an allow entry matching no file, and one matching a file with no hit.

## Laws

| Law                                                                                                    | Kind (lint, type or test?) | Generator                                                    | Plant                                                                                                                                                 | Where                                                         |
| ------------------------------------------------------------------------------------------------------ | -------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| H1, each shape fires once per place, in code and in text files; 100 runs                               | test                       | fc.tuple: shape and place                                    | match only the Linux shape, (b) red; one backslash only, (c) red; skip comments, (d) red; read strings by value, (d) red; no line-start case, (a) red | oxlint-plugins/no-home-path.test.ts                           |
| H2, every look-alike passes; Unix shapes keep case, Windows takes any; 100 runs                        | test                       | fc.oneof: look-alikes                                        | drop the name class, (e) red; case-insensitive Unix shapes, (e) red; case-sensitive `users`, (c) red                                                  | oxlint-plugins/no-home-path.test.ts                           |
| H3, an allowed file is silent for that rule only; its neighbor fires                                   | test                       | scenario: one allowed file, its neighbor, both rules         | match by prefix, (f) red; apply one list to both rules, (f) red                                                                                       | oxlint-plugins/no-home-path.test.ts                           |
| E1, each U+2014 fires at its line and column in every place; look-alikes pass; 100 runs                | test                       | fc.tuple: place and look-alike                               | also match U+2013, (i) red; read string values so `\u2014` fires, (i) red; one report per file, (h) red                                               | oxlint-plugins/no-em-dash.test.ts                             |
| E2, the em dash allow list is silent for em dashes and still read for home paths                       | test                       | scenario: a patch file holding both                          | drop the patches entry, (f) red; skip the folder for both rules, (a) red                                                                              | oxlint-plugins/no-em-dash.test.ts                             |
| T1, the pass reads each tracked text file oxlint does not, once; binary files and symlinks are skipped | test                       | scenario: a temp repo with each file kind and each skip case | read JS files too, (g) red; read binary, (g) red; read only Markdown, (d) red                                                                         | oxlint-plugins/tracked-text.test.ts                           |
| T2, a stale allow entry fails a whole run and names it                                                 | test                       | scenario: both stale cases                                   | never check staleness, (j) red                                                                                                                        | oxlint-plugins/tracked-text.test.ts                           |
| G1, the gate's Changes check reads a head never fetched into the checkout                              | test                       | scenario: a fresh clone and a pushed branch                  | drop the fetch: red                                                                                                                                   | .agents/skills/lead/scripts/pr/ChangesGit.integration.test.ts |
| B1, `botpush.mjs` pushes a change holding a home path and U+2014, with no leak call; default runs      | test                       | fc.record: botpush.test.ts's input, its leak flag removed    | keep a leakgrep call: red                                                                                                                             | .agents/skills/lead/scripts/botpush.test.ts                   |

G1 needs real git fetch: no stand-in shows a missing ref. It runs in CI, not on the laptop.

## Files

| File                                                                                                                                                                                                                                                                                                                                                                                                                    | Owner | Product lines expected | delete-guards     | Change                                                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .agents/skills/lead/scripts/leakgrep.sh, .agents/skills/lead/scripts/leakgrep.test.ts, .agents/skills/lead/scripts/leakgrep.commits.test.ts, .agents/skills/lead/scripts/leakgrep.lines.test.ts, .agents/skills/lead/scripts/leakgrep.patches.test.ts, .agents/skills/lead/scripts/leakgrep.respaced.test.ts, .agents/skills/lead/scripts/leakgrep.shallow.test.ts                                                      | tests | -340                   | no                | delete                                                                                                                                                   |
| .agents/skills/lead/scripts/pr/Leaks.ts                                                                                                                                                                                                                                                                                                                                                                                 | build | -26                    | no                | delete                                                                                                                                                   |
| .agents/skills/lead/scripts/pr/Pushes.ts, .agents/skills/lead/scripts/pr/PushesProcess.ts, .agents/skills/lead/scripts/pr/PushesTest.ts                                                                                                                                                                                                                                                                                 | build | -90                    | no                | drop `LeakGrepRefused` and the three leak methods; keep `push`                                                                                           |
| .agents/skills/lead/scripts/pr/ChangesGit.ts                                                                                                                                                                                                                                                                                                                                                                            | build | 10                     | no                | fetch first (D3)                                                                                                                                         |
| .agents/skills/lead/scripts/pr/Gate.ts, .agents/skills/lead/scripts/pr/Queue.ts, .agents/skills/lead/scripts/pr/Merge.ts, .agents/skills/lead/scripts/pr/Arm.ts, .agents/skills/lead/scripts/pr/Publish.ts, .agents/skills/lead/scripts/pr/Review.ts, .agents/skills/lead/scripts/pr/PullRequestsGh.ts                                                                                                                  | build | -60                    | both              | drop the leak steps, the `Unread` member, the comments                                                                                                   |
| .agents/skills/lead/scripts/land.ts, .agents/skills/lead/scripts/publish.ts                                                                                                                                                                                                                                                                                                                                             | build | -40                    | both              | drop `leakCheck`, the PR body grep, the `leak` check name                                                                                                |
| .agents/skills/lead/scripts/botpush.mjs                                                                                                                                                                                                                                                                                                                                                                                 | build | -20                    | no                | drop its three leakgrep calls                                                                                                                            |
| .agents/skills/lead/scripts/botpush.test.ts, .agents/skills/lead/scripts/botdraft.test.ts, .agents/skills/lead/scripts/land.test.ts, .agents/skills/lead/scripts/pr/Gate.test.ts, .agents/skills/lead/scripts/pr/Queue.test.ts, .agents/skills/lead/scripts/pr/Merge.test.ts, .agents/skills/lead/scripts/pr/Arm.test.ts, .agents/skills/lead/scripts/pr/Publish.test.ts, .agents/skills/lead/scripts/pr/Review.test.ts | tests | tests                  | both              | drop leak laws, leak calls in recorded calls and `FABRIKA_LEAK_WORDS`; B1                                                                                |
| .agents/skills/lead/scripts/pr/ChangesGit.integration.test.ts                                                                                                                                                                                                                                                                                                                                                           | tests | tests                  | no                | G1                                                                                                                                                       |
| .agents/skills/lead/scripts/drive.ts, .agents/skills/lead/scripts/chain.ts, .agents/skills/lead/scripts/replay.ts, .agents/skills/lead/scripts/flow/landing.ts                                                                                                                                                                                                                                                          | build | 0                      | deleted there     | none if D1 holds; else drop `leaksIn`, `SHAPES`, the `~/.fabrika/leak-words` read, the `leak` stuck kind, the leak-grep step, and their tests' leak laws |
| oxlint-plugins/tracked-scripts.ts                                                                                                                                                                                                                                                                                                                                                                                       | tests | 0                      | deleted there     | none if D1 holds; else drop its leakgrep row                                                                                                             |
| .agents/skills/lead/scripts/skillscheck.sh, .agents/skills/lead/scripts/skillscheck.test.ts                                                                                                                                                                                                                                                                                                                             | tests | tests                  | both              | drop the K6 leak pin if still there                                                                                                                      |
| .agents/skills/plan/scripts/plancheck.sh, .agents/skills/plan/scripts/plancheck.test-support.ts, .agents/skills/plan/scripts/plancheck.draft.test.ts                                                                                                                                                                                                                                                                    | tests | tests                  | both              | drop the leakgrep call and `FABRIKA_LEAK_WORDS`                                                                                                          |
| exam-paths.json, .agents/tsconfig.json, vitest.shards.json, vitest.shards.full.json                                                                                                                                                                                                                                                                                                                                     | tests | 0                      | both              | drop the leakgrep rows (`shard-rows.ts` fails on stale ones)                                                                                             |
| oxlint-plugins/no-em-dash.ts, oxlint-plugins/no-home-path.ts, oxlint-plugins/tracked-text.ts                                                                                                                                                                                                                                                                                                                            | tests | 150                    | no                | new: the rules and the pass                                                                                                                              |
| oxlint-plugins/no-em-dash.test.ts, oxlint-plugins/no-home-path.test.ts, oxlint-plugins/tracked-text.test.ts                                                                                                                                                                                                                                                                                                             | tests | tests                  | no                | H1 to H3, E1, E2, T1, T2                                                                                                                                 |
| oxlint-plugins/index.ts, oxlint-plugins/lint.ts, oxlint-plugins/README.md, .oxlintrc.json                                                                                                                                                                                                                                                                                                                               | tests | 20                     | no                | register, call the pass, a README section, the rules with `allow`                                                                                        |
| AGENTS.md                                                                                                                                                                                                                                                                                                                                                                                                               | build | docs                   | both, other lines | "How to write here": Use commas, colons or parentheses, not em dashes                                                                                    |
| .agents/skills/lead/SKILL.md, .agents/skills/plan/SKILL.md, .agents/skills/guidelines/SKILL.md, .agents/skills/build/SKILL.md, .agents/skills/step-commit/SKILL.md, .agents/skills/pr/SKILL.md, .agents/skills/sev/SKILL.md, .agents/skills/write-pattern/SKILL.md                                                                                                                                                      | build | docs                   | both              | drop each line that says to run the leak grep or that a merge waits on it                                                                                |
| .kalfa/runbooks/run-a-pipeline-ticket.md, .kalfa/runbooks/sev-nothing-lands.md, .kalfa/patterns/a-law-watches-calls-with-a-recorder.md                                                                                                                                                                                                                                                                                  | build | docs                   | no                | drop "The leak check" and the leak grep condition; the pattern's example uses `push`                                                                     |
| kalfa/secrets/src/Secrets.test-support.ts                                                                                                                                                                                                                                                                                                                                                                               | tests | tests                  | no                | its comment names push protection, not the leak check                                                                                                    |
| packages/pipeline/src/verdict.ts, packages/pipeline/src/verdict.test.ts, packages/pipeline/src/code-host-github.test.ts, packages/pipeline/src/stages/operate/writes.ts, packages/pipeline/src/stages/operate/writes.test.ts, packages/pipeline/src/stages/sort/brief.ts                                                                                                                                                | build | 0                      | no                | the em dash fix commit                                                                                                                                   |
| fixtures/code-host/, fixtures/review/change-first.json, fixtures/review/change-final.json                                                                                                                                                                                                                                                                                                                               | build | 0                      | no                | the em dash fix commit: JSON escapes                                                                                                                     |
| packages/pipeline/src/tsh/ledger.test.ts, packages/pipeline/src/stages/test-writer/failures.test.ts                                                                                                                                                                                                                                                                                                                     | build | 0                      | no                | 3 home paths become a neutral folder                                                                                                                     |
| .github/ci/changes.mjs, .github/ci/changes.test.ts                                                                                                                                                                                                                                                                                                                                                                      | tests | 10                     | no                | amendment 2, A1: a text path sets `check: true`; its law                                                                                                 |
| .agents/skills/plan/scripts/plancheck.sh, .agents/skills/step-commit/scripts/stepcommit.sh, oxlint-plugins/lint.ts                                                                                                                                                                                                                                                                                                      | tests | 20                     | both              | amendment 2, A2 and A3: the text pass on a plan, on staged text files, on a text-only path run                                                           |
| .agents/skills/step-commit/scripts/stepcommit.test.ts, oxlint-plugins/tracked-text.test.ts                                                                                                                                                                                                                                                                                                                              | tests | tests                  | no                | amendment 2, the A2 to A4 laws                                                                                                                           |
| .kalfa/decisions/0059-checking-what-goes-public-is-repo-tooling.md, kalfa/quality/GLOSSARY.md                                                                                                                                                                                                                                                                                                                           | lead  | docs                   | no                | 0059 points at 0097                                                                                                                                      |

`.kalfa/quests/` plans and `.kalfa/research/` keep their leak mentions as history; neither holds U+2014 today.

## Hit counts

Tracked files (`git ls-files`, then `rg`) at 59c0dfc plus the ADR:

- U+2014: 88 matches in 23 files. 2 are bytes inside PNG images (binary, skipped), 8 in 2 patch files and 4 in the 2
  compare diffs (allowed). 74 get fixed in 17 files: 40 in `packages/pipeline/src/` (verdict.test.ts 20,
  code-host-github.test.ts 8, verdict.ts 7, writes.ts 2, writes.test.ts 2, brief.ts 1) and 34 JSON escapes in
  `fixtures/` (30 in 9 code-host files, 4 in the 2 change files). Under 200, so the build fixes them by hand, in a
  commit of their own. A pattern that matches the character (verdict.ts, the reviewer's FAIL item) takes `\u2014`.
- Home paths: 4 lines in 3 files. `leakgrep.test.ts` (1, Windows) goes with its file. `ledger.test.ts` (2) and
  `failures.test.ts` (1) hold made-up paths and get fixed. None needs the allow list.

## Existing tools

- Rule shape: `no-stage-word.ts` and its test; an `allow` option: `inner-cause` in `.oxlintrc.json`.
- `oxlint-plugins/tracked-text.ts`: searched the oxlint-plugins folder and `.agents/skills/lead/scripts/`; `exact-versions.ts`
  (git ls-files, exit codes) and `gitignore.mjs`'s `checkTracked` are the models, none reads text for a character.
- `.agents/skills/lead/scripts/pr/Leaks.ts`: searched `.agents/skills/lead/scripts/pr/`; it exists on main and is deleted here, not new.
- Reading `.oxlintrc.json`: `withoutComments` in `one-rule.test-support.ts`. Globs: `node:path` `matchesGlob`.

## Records

Read: 0097, the oxlint-plugins README, `no-stage-word.ts`, `lint.ts`, `leakgrep.sh`, `pr/PushesProcess.ts`,
`pr/ChangesGit.ts`, `drive.ts` near line 1009, and the delete-guards diff stat.

## Size

1. One pull request: about 180 new product lines, about 800 lines deleted; the em dash fix in its own commit. 3 agent
   hours, 70% sure (the "both" rows depend on D1).

Estimate: 4 steps, $40

## Amendment 2: every change reaches the text pass (lead, 2026-11-29)

The review of 4adfe0d found that only a change with code in it reaches `pnpm lint`. The lead's calls, one fix round:

- **A1. CI.** `.github/ci/changes.mjs` sets `check: true` for any change holding a path the text pass reads, so a
  docs-only pull request, a merge group and a push to main run the check job's lint. Its law: `classify` on a
  docs-only change (`docs/x.md`, `AGENTS.md`, skill prose) gives `check: true`, on every event; the old laws that
  pinned `check: false` for them change with it. `required.mjs` needs no change.
- **A2. Plans.** A plan-only change still starts no run (ticket 988 stays). `plancheck.sh` runs the text pass on the
  plan file where it ran the leak check, for `--draft` and `--approved`. Its law: a plan holding U+2014 or a home path
  fails both, naming the line.
- **A3. Commits and path runs.** `stepcommit.sh` hands every staged text file to `lint.ts`, not only JS and TS. A
  `lint.ts` path run whose paths oxlint does not read runs the text pass on them and exits by it, in place of "No
  files found to lint". Its law: `lint.ts README.md` with a hit exits 1 naming it, with none exits 0.
- **A4. A rule turned off.** A law that the text pass skips a rule turned off in `.oxlintrc.json`
  (`tracked-text.ts:83`).
- **A5. Words.** The rule's test and comments use the glossary's word ("banned characters"), not "em dash rule".
- Decision 0059's changed lines are reworded with a pointer to 0097, and 0097 names 0059: the lead does that.

## Open questions

None.

## What this plan cannot tell

Whether push protection covers every key shape leakgrep refused (a bare private key block, for one), and how often an
agent typed a home path or U+2014 only in a PR's text, which nothing reads now.

## Findings

- None outside the task.
