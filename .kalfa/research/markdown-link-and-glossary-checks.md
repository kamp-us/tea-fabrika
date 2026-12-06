---
summary: Which standard tools check Markdown links (relative files, heading anchors, GitHub issue and PR links) and a glossary's shape; lychee, remark-validate-links, markdownlint-cli2 with MD043 and mdschema were run on this repo's 996 Markdown files (time, findings, false alarms); what no standard tool covers; 2026-12-06
---

# Standard tools for Markdown link and glossary shape checks

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3448, on the map https://github.com/kamp-us/tea-fabrika/issues/3442.
The map's standing rule is standard tool first, a custom check last.

Question: before `kalfa records` grows a check for every Markdown link and every glossary's shape, which standard tools
already check links and glossary shape, how fast and noisy are they here, and what is left over?

Read and run on 2026-12-06 at `main` `96697b61c`. The tools were installed in scratch space, never in this repo's
`package.json`. Every number below is from a run on this tree.

## Answer first

- **Links: use lychee, offline.** It reads all 996 tracked Markdown files in about 0.06 s and finds 160 broken links in
  41 files. It checks relative files and heading anchors, and skips fenced code. It exits 2 when a link fails.
- **Scope matters more than the tool.** Of the 160, 158 sit in `.kalfa/quests/` (old plans) and `fixtures/`. The other
  582 files give 3 findings, and all 3 are real broken links. So the first decision is whether old plans are checked.
- **remark-validate-links finds the same links but is slower and noisier.** 13 s, 176 warnings, about 12 of them false
  alarms from pinned GitHub permalinks. It adds nothing lychee lacks offline.
- **markdownlint-cli2 is not a link checker for files.** Its link rules (MD011, MD042, MD051, MD052, MD053) found 0
  problems in 9 s and look only inside one file.
- **GitHub issue and PR links cannot be checked offline.** There are 1,009 distinct same-repo issue or PR links. Online,
  lychee checks that each one resolves (200 or 404). It does not say whether it is the right issue, or open or closed.
  100 links took 11 s.
- **Glossary shape: half is standard.** markdownlint's MD043 checks the heading skeleton (one H1, then `## Language`).
  mdschema can also demand that `_Avoid_:` text appears in a section. Neither checks each term block. That part, and
  "every glossary is listed in the map", has no standard tool.
- **Recommendation:** lychee for links, MD043 or nothing for glossary headings, and a small `kalfa records` check for
  the term blocks and the map. Why, cost and confidence are at the end.

## What the repo checks today

| Check | Where | What it covers |
|---|---|---|
| `map` | `kalfa/records/src/MapSize.ts` | A tracked `AGENTS.md` over 200 lines (warning). |
| `runbook` | `kalfa/records/src/Runbooks.ts` | Each runbook has a `summary`. Each `sev-*` runbook has five headings. The sev skill links every sev runbook, and each of its links exists (`records/dangling-link`). |

Source: `kalfa/records/README.md`, `kalfa/records/src/Runbooks.ts`. The link check there is narrow: it reads only
`.agents/skills/sev/SKILL.md` and only links to `sev-*.md`. No check reads every Markdown link, and none reads a
glossary. `package.json` runs the two through `lint:records` and `lint:runbooks`, and `lint-prose` runs both.

The package already reads Markdown with micromark into mdast (`kalfa/records/src/Markdown.ts`: links, link definitions,
and blocks of prose with their line numbers), so a block-level glossary check would reuse what is there.

A search of the tree for lychee, markdownlint and remark-* found them only in old plans. A plan for the records work says
link checkers "check that a link's target exists, not what the target says"
(`.kalfa/quests/rules-and-records-build-PLAN.md`). That is still true, and it is the check the owner now asks for.

## The glossary format

From `.agents/skills/domain-modeling/GLOSSARY-FORMAT.md`: an H1, one or two sentences, `## Language`, then terms. Each
term is a `**Term**:` line, its meaning, and an `_Avoid_:` line, with no blank line inside (the glossary map
`.kalfa/glossary/GLOSSARY-MAP.md` says the same). Other terms are bolded inside a definition. Subheadings group terms.

The repo has 29 glossaries, about 690 terms. All 29 have
the H1 then `## Language`. A throwaway script (not kept) read each term block strictly. 21 of 29 glossaries fit the
strict shape with no exception. The other 8 use a few deliberate variants: a term with a qualifier
(`**Key** (a tool's):`), two terms in one line (`**Refusal** and **failure**:`), a term whose last line is prose, and
a closing paragraph after the terms. So a term-block check needs the owner to pick which variants are allowed.

## The tools

Adoption is stars and last push, read from the GitHub API on 2026-12-06.

| Tool | Adoption | Checks relevant here |
|---|---|---|
| lychee 0.24.2 | 4,184 stars, pushed 2026-11-30, Apache-2.0 | Local files, heading anchors, URLs; Markdown, HTML, CSS, XML. |
| remark-validate-links 13.1.0 | 125 stars, last push 2025-02-21 | Local files and headings in a git repo; full URLs to the repo's own git host. |
| markdownlint 0.42.2 and markdownlint-cli2 0.24.2 | 6,465 and 998 stars, pushed this week | Link syntax and same-file anchors; MD043 heading structure; custom rules in JS. |
| remark-lint | 1,044 stars | About 70 style rules. No required-structure rule. |
| remark-lint-no-dead-urls 2.0.1 | 83 stars | External URLs only. |
| mdschema 0.16.1 | 86 stars, MIT | A YAML schema for a document's headings and some content. |
| markdown-link-check | 722 stars | Not run. Not needed: lychee covers it. |
| github-action-markdown-link-check | 419 stars, **archived** | Not an option. |

### lychee

Claims, from lychee's README and `lychee --help` (the installed 0.24.2):

- `--offline`: "Only check local files and block network requests."
- `--include-fragments=anchor-only` checks `#section` anchors. Lychee does not run a browser, so anchors added by
  JavaScript can be missed.
- `--root-dir` is required only if absolute links (starting with `/`) appear in local files. A run without it gave the
  same 160 errors here, so this repo needs no `--root-dir`.
- `--github-token` (or `GITHUB_TOKEN`) is "to avoid rate limiting" on github.com links.
- Exit codes: 0 success, 1 a missing input or config error, 2 at least one link failed, 3 a config file error.
- It reads `lychee.toml` by default, so one file in the repo holds every option.
- Install: Homebrew, cargo, prebuilt binaries, Docker, and `lycheeverse/lychee-action`. It is not on npm. So it is a
  binary that each machine and each CI job must get, like gitleaks in `.github/workflows/text-rules.yaml`.

Run (my commands, with the Markdown list taken from `git ls-files`, no symlinks among them):

```text
lychee --offline --no-progress --include-fragments=anchor-only --files-from <list of 996 files>
```

| Measure | Result |
|---|---|
| Time, three runs | 0.06 s each |
| Links found | 6,026 (3,199 distinct) |
| Checked and fine | 1,652 distinct |
| Skipped as offline (every http and https link) | 4,214 |
| Broken | 160, in 41 files |

The 160, by cause (counted from lychee's JSON output):

| Cause | Count | Real? |
|---|---|---|
| Target file does not exist | 32 | Yes |
| Target file does not exist, and the link has a `#L123` line mark | 77 | Yes. The file is gone, such as `next/apps/fabrika/src/door.test.ts`. |
| One `../` too many, so the path climbs above the repo (for example `../../../.kalfa/decisions/0022-each-client-has-own-key.md` in `.kalfa/quests/t953-PLAN.md`; `.kalfa/quests/` needs `../decisions/...`) | 43 | Yes |
| Heading anchor missing in an existing file | 3 | Yes. The heading was renamed or removed. |
| `#L80-L81` line mark on an existing `.md` file | 5 | **False alarm.** GitHub accepts line marks, lychee reads them as headings. markdownlint's MD051 accepts `#L20`. |

By place: 82 findings in `.kalfa/quests/`, 76 in `fixtures/next/p10/`, and 3 elsewhere. With those two folders left out
(582 files, 0.03 s), lychee reports exactly 3 findings, and each is a real broken link:

- `.agents/skills/README.md` links `mutation/SKILL.md`, and that skill folder is gone.
- `.kalfa/patterns/effect-tests-run-in-it-effect.md` links `oxlint-plugins/README.md#where-a-rule-still-advises`, and
  `oxlint-plugins/` is gone.
- `next/programs/inbox/README.md` links `inbox-runner.laws.test.ts`, which is now `inbox-runner.laws.integration.test.ts`.

A fenced code block is not read: a test file with a broken link inside a fence and one outside gave one finding, the
outside one. (`--include-verbatim` turns code on.)

Online, a sample of 100 same-repo issue and PR links plus one made-up number, `--max-concurrency 8` and a token from
`gh`: 11 s, 100 fine, the made-up one reported 404. A PR link that does not exist redirects to the issue URL, and
lychee still reports 404. All 2,273 distinct external links (2,829 of them on github.com) would take about four to five
minutes by that rate. That is a guess from one sample; I did not run them all.

### remark-validate-links

From its readme: it checks local files and headings in a git repo, definitions, and full URLs to the repo's own git host
when the repo is on GitHub, GitLab or Bitbucket; line links only with `urlConfig.lines`. It does not check external
URLs, undefined references, or headings in other files through the API (the CLI does). It runs `git remote` and
`git rev-parse` for processed files. ESM only, Node 16 or newer.

Run through `remark-cli` 12.0.1 with `remark-frontmatter` and `remark-gfm`, on the same 996 files:

| Measure | Result |
|---|---|
| Time | 13 s (about 200 times slower than lychee) |
| Warnings | 176 in 46 files |
| Against lychee | Nearly the same relative-link findings (counts differ a little: it reports a missing file and a missing heading for one link), and none of the 5 `#L` false alarms |
| False alarms | About 12: a GitHub URL with a pinned commit (9) or with a branch that has a slash, `archive/twin-handoff` (3). It reads them as paths in today's checkout. |
| Only it found | 2 links to `blob/main/docs/plan/tier-1.md`, a page deleted from main. Lychee would find those only online. |

The pinned permalinks are on purpose (a research note cites a file as it was at one commit), so they are a steady source
of false alarms unless excluded with `skipPathPatterns`.

### markdownlint-cli2

From the rule pages: MD051 "is triggered when a link fragment does not match any of the fragments that are
automatically generated by GitHub for headings in the document", and it accepts `#L20` line marks. It looks at the
document it is reading. MD043 is the required-headings rule; its wildcards are `*` (zero or more headings), `+`, `?`,
and a `%` prefix for a regular expression on a heading.

Run with only MD011, MD042, MD051, MD052 and MD053 on, over 996 files: 0 problems, 9 s. That is a real result (these
rules pass today), but none of them checks that a link points to a file that exists. Nothing here replaces lychee.

### remark-lint

About 70 rules, three presets. The readme lists none for required headings or repeated blocks. The nearest community
rule validates frontmatter against a JSON schema, which does not help a glossary body. The link rules it lists
(`no-undefined-references`, `no-dead-urls` and others) are syntax or external URLs. It adds no check this repo lacks.

## Glossary shape with standard tools

**markdownlint MD043.** This config is one JSON object, and no code:

```json
{ "default": false, "MD043": { "headings": ["% .+", "## Language", "*"] } }
```

It passed all 29 glossaries in 0.3 s. As a control, it failed `README.md` and `kalfa/records/README.md` with
"Expected: ## Language". It would catch a missing H1 or a missing or misspelled `## Language`, and nothing finer.

**mdschema.** A YAML schema; the CLI is a Go binary on npm as `@jackchuka/mdschema`. A schema asking for an H1, then a
`## Language` section containing the text `_Avoid_: ` (a regular expression) passed all 29 glossaries in 0.06 s and
failed `README.md`. Its schema (from `mdschema schema`) offers heading rules, required and forbidden text per section,
counts of paragraphs, lists, tables and code blocks, and link rules (`validate_files`, `validate_internal`). Its
paragraph rule has only `min` and `max`. No rule reads each paragraph or term. So it can say "this section contains
`_Avoid_`" once, not "each term has one". It is young (86 stars, created July 2025), and it would be one more tool for
the same job MD043 half does.

**markdownlint custom rules.** A rule is a JS object with `names`, `description`, `tags`, `parser` and a `function`; the
guide prefers the micromark parser. This is the standard extension point, but it is custom code in markdownlint's
shape, not in `kalfa`'s.

## What no standard tool covers

1. **Each term block.** `**Term**:` first line, `_Avoid_:` last line, no blank line between, at most two or three
   sentences, and which variants are allowed (see "The glossary format").
2. **Bold terms in a definition name real terms.** The format says to bold other glossary terms; whether
   `**Order**` is a term anywhere is a lookup across glossaries.
3. **The map lists every glossary.** `.kalfa/glossary/GLOSSARY-MAP.md` links 28 of the 29 glossaries.
   `kalfa/turbo-cache/GLOSSARY.md` has no line there (checked by search of the map for the path and for "turbo").
   A link checker only tests the other direction: that each listed file exists. This is the same shape as the existing
   `records/unlinked-runbook` rule.
4. **`_Avoid_` words stay unused.** Whether a word listed under `_Avoid_` appears elsewhere as a term. This is the
   agreed-words problem in `.kalfa/research/agents-keep-agreed-words.md`, and no Markdown tool knows it.
5. **Whether an issue or PR link is the right one**, or open or closed. A link checker sees only the status code.

## Recommendation

1. **Links: lychee, offline, in `lint` (and so `lint-prose`).** Why: it is the standard tool, 0.06 s, and it found real
   breaks with 5 false alarms in 160. Cost: one binary on each machine and CI job (not on npm), a `lychee.toml`, and a
   decision on old plans. Confidence 85%.
   - The 5 `#L` false alarms: `--exclude '\.md#L[0-9]'` drops exactly those 5 (160 to 155) and keeps the 77 real
     ones. Tested. A looser `#L[0-9]` would hide those 77 too (160 to 78), so do not use it.
   - Old plans and fixtures hold 158 of the 160. Either exclude `.kalfa/quests/` and `fixtures/` (3 findings left, all
     real, and fixable in one small change), or fix the 158 once. The owner picks. Plans are records, and a plan that
     points at a deleted file is the plan's own history, so I lean to excluding them. 65% sure.
2. **GitHub issue and PR links: online lychee, in the scheduled run, with a token.** Not in every pull request: it
   needs network, a token and four to five minutes. Confidence 60%, because I ran only 100 links.
3. **Glossary headings: MD043 is optional.** It is one config line but needs markdownlint-cli2, a new tool, for a check
   that the term-block check would cover anyway. I would skip it and do the heading check in the same `kalfa records`
   check as the term blocks. Confidence 65%. mdschema: skip (young, and it cannot read each term).
4. **Term blocks, bold references and the map: one `kalfa records` check.** No standard tool does these, the package
   already reads Markdown into mdast, and `Runbooks.ts` is the model (shape, then "linked from the map" and "dangling").
   Confidence 85%. It starts with a real finding: `kalfa/turbo-cache/GLOSSARY.md` missing from the map.
5. **Do not add remark-validate-links.** It overlaps lychee, is 200 times slower, and trips on pinned permalinks.

## What this cannot tell us

- The online run covered 100 of 2,273 external links, so the full run's time and any rate limiting are guesses.
- The false-alarm counts are by hand sampling and a script on this tree. The 12 for remark-validate-links is from
  matching each warning's source line against commit-hash and `archive/` URLs, so it could be off by one or two.
- I did not run lychee in CI, or through `turbo`, so how it fits the cache and the merge queue is untested.
- The strict reading of term blocks (21 of 29 fit) used my own throwaway script, not a tool. The 8 others were not read
  one by one to say which variants are mistakes and which are choices.
- mdschema and markdownlint were run on glossary headings only, not on term blocks, because neither can read them.
- A glossary's wording quality ("one or two sentences", "only terms of this context") is a judgment no tool here checks.

## Sources

- lychee: https://github.com/lycheeverse/lychee (README: install, exit codes, fragments, offline, `lychee.toml`), and
  `lychee --help` of 0.24.2.
- lychee guide: https://lychee.cli.rs/guides/cli/
- remark-validate-links: https://github.com/remarkjs/remark-validate-links
- remark-lint: https://github.com/remarkjs/remark-lint
- remark-lint-no-dead-urls: https://github.com/remarkjs/remark-lint-no-dead-urls
- markdownlint rule MD051: https://github.com/DavidAnson/markdownlint/blob/main/doc/md051.md
- markdownlint rule MD043: https://github.com/DavidAnson/markdownlint/blob/main/doc/md043.md
- markdownlint custom rules: https://github.com/DavidAnson/markdownlint/blob/main/doc/CustomRules.md
- markdownlint-cli2: https://github.com/DavidAnson/markdownlint-cli2
- mdschema: https://github.com/jackchuka/mdschema (README, and the schema from `mdschema schema`)
- Star counts, last-push dates and the archived flag: the GitHub API, read 2026-12-06.
- In this repo: `kalfa/records/README.md`, `kalfa/records/src/Runbooks.ts`, `kalfa/records/src/Markdown.ts`,
  `.agents/skills/domain-modeling/GLOSSARY-FORMAT.md`, `.kalfa/glossary/GLOSSARY-MAP.md`, `package.json`,
  `.github/workflows/text-rules.yaml`.
