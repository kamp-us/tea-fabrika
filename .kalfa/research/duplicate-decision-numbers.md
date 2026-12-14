---
summary: Which standard tool, or setting of a tool this repo already runs, catches or prevents two decision records with one number (the 0066 pair) before they land. Decision record tools (adr-tools, pyadr, adrs, log4brains, MADR), file name lint (ls-lint), git and GitHub's merge queue with no check, and how Rust, Go, Kubernetes, Python and others give out numbers; four tools run for real on `.kalfa/decisions/`; every claim cited
---

# Standard tools that catch two decisions with one number

Question ([issue 3603](https://github.com/kamp-us/tea-fabrika/issues/3603), on the map
[issue 3442](https://github.com/kamp-us/tea-fabrika/issues/3442)): two decisions on main share the number 0066.
Parallel sessions pick the next number by hand, and nothing fails when two pick the same one. Which standard tool, or
which setting of a tool we already run, catches or prevents that before it lands? And what is left that no standard
tool covers?

Read and run on 2026-12-14, on a cloud box, against main at `abe562913`. All claims here are about the records in
`.kalfa/decisions/` (137 files), not about `fabrika/` or `frozen/` code.

How to read this file:

- **Quotes** are short and come with a link to the maker's own page or source file.
- **"Ran it"** marks a result I saw on this repo's files. Times are wall clock, the middle of three runs.
- **"Source code"** marks a claim read from the tool's code, not from its prose. Code can change.
- **"Inferred"** marks a reading of mine.
- GitHub pages I read as their Markdown source in the `github/docs` repository and cite by their docs.github.com
  address, as [merge-queue-defaults.md](./merge-queue-defaults.md) does.
- Nothing here comes from a search snippet. Three sites would not load from this box (`ls-lint.org`, `adr.github.io`,
  release downloads on `github.com`), so for those tools I read the source repository in their place.

## The answer

1. **No tool this repo already runs catches it by a setting.** pnpm, Turborepo, oxlint, oxfmt, Vitest, lychee and
   code-graph have no rule that compares one file's name with another's. GitHub's rulesets have none either. The
   basis for each is in "The tools this repo already runs" below.
2. **git and the merge queue do not catch it as the files are named today.** `0066-agents-….md` and
   `0066-deliverys-….md` are two different paths, so git merges them with no conflict. Ran it: clean merge.
3. **Two decision record tools have a "no two records share a number" check: pyadr and adrs.** Neither fits this
   repo without work. pyadr names the 0066 pair in 0.19 s, but in the same run it fails all 137 records for their
   format and has no switch for that; its last release is from 2022. adrs reads the number from inside the file, not
   from the file name, so today it says nothing about the pair.
4. **ls-lint cannot say "this number is used once".** Its rules judge one name at a time. It can count files in a
   folder, so it catches the pair only if each number becomes its own folder.
5. **Three layouts prevent the clash with no check at all:**
   - The number comes from GitHub, not from a hand count. Rust and Ember use the pull request's number. Go and
     Kubernetes use the issue's number. Two sessions can never get the same one.
   - The file is named by its number alone (`0139.md`), as Python's PEPs are. Then two records with one number are
     the same path, git reports a conflict, and the merge queue removes the second pull request. Ran it: conflict.
   - No number at all: a date and a slug, as log4brains does.
6. **What no standard tool or setting covers:** a plain check of "each number is used once" on files named
   `NNNN-slug.md` whose text follows this repo's own format. The smallest thing that does it is one line of shell
   (6 ms), and that is a custom piece.

**My lean: give new decisions the number of their pull request, the way Rust's RFCs do.** Why: it removes the race
at its source, so nobody has to renumber after a failed landing; it needs no tool, no check and no file moves; the
adr skill already says "One decision, one docs pull request". What it costs: one rename and one more push after the
pull request opens; numbers jump from 0138 to about 3600 and stop counting decisions; nothing stops a session that
still picks a number by hand. I am about 65% sure. If the owner wants the clash to be impossible, not just unlikely,
the number-only file name is the one layout where git itself refuses it. That costs 137 renames and every link to
them. The details and the other choices are below.

## What I ran, in one table

| Tool | Setup | Time on `.kalfa/decisions/` | What it says about the 0066 pair |
|---|---|---|---|
| pyadr 0.19.0 | `uvx pyadr`, plus a 2-line `.adr` file that names the folder | 0.19 s | Exit 1. Names both files. Also fails all 137 records on format |
| adrs 0.13.1 | `cargo install adrs` (90 s build), plus a 1-line `.adr-dir` file | 0.03 s | Exit 1 with 694 errors, none about the pair |
| adrs 0.13.1, titles rewritten to `# 66. Title`, every other rule ignored | the same, plus edits to 131 files | 0.03 s | Exit 1. One error that names both files |
| ls-lint 2.3.2, name pattern rule | `npm i @ls-lint/ls-lint`, 3-line config | 0.08 s | Exit 0. Says nothing |
| ls-lint 2.3.2, one folder per number | the same, files moved to `0066/slug.md` | 0.04 s | Exit 1. "`0066` failed … `exists:1 (found 2)`" |
| adr-tools (master) | clone, plus the 1-line `.adr-dir` file | not timed | `adr list` shows both. It has no check |
| git 2.43.0, merge of two branches | none | not timed | Clean merge today. Conflict if the name is the number alone |
| `git ls-files`, `sed`, `sort`, `uniq -d` | none | 0.006 s | Prints `0066` |

I ran every tool on a copy of the folder in a scratch directory, so no config file was added to the repo.

## Tools that keep decision records

The community's own list of such tools is the place I started
([adr.github.io tool list, source](https://github.com/adr/adr.github.io/blob/main/_posts/2024-10-28-adr-tooling.md)).
I read the README of each tool below and searched it for "duplicate", "unique", "lint", "validate" and "doctor".

### adr-tools: no check, and it picks the next number the same way we do

- Its commands are `init`, `new`, `link`, `list`, `generate`, `config`, `help` and `upgrade-repository`. There is no
  check or lint command ([source folder](https://github.com/npryce/adr-tools/tree/master/src)).
- `adr new` takes the highest number in the folder and adds one. Source code:
  `maxid=$(ls $dstdir | grep -Eo '^[0-9]+' | sed -e 's/^0*//' | sort -rn | head -1)`, then `newnum=$(($maxid + 1))`
  ([adr-new](https://github.com/npryce/adr-tools/blob/master/src/adr-new)). Two branches that run it at the same
  time get the same number. That is our race.
- Ran it: `adr list` prints both 0066 files and says nothing. `adr new` would write `0139-…`. Its last commit is from
  2020-03-30.

### pyadr: has the check, and catches the pair, but rejects our format

- `pyadr check-adr-repo` "performs sanity checks on the ADR repo"
  ([README](https://github.com/opinionated-digital-center/pyadr/blob/master/README.rst)). One of them is "Check all
  ADR files have a unique number"
  ([its test file](https://github.com/opinionated-digital-center/pyadr/blob/master/features/pyadr/check-adr-repo.feature)).
  It reads the number from the file name. Source code: `_check_adr_numbers_unique` in
  [core.py](https://github.com/opinionated-digital-center/pyadr/blob/master/pyadr/core.py).
- Ran it. Setup is `pyadr config records-dir .kalfa/decisions`, which writes a 2-line `.adr` file. Output, exit 1:
  "ADRs must have a unique number, but the following files have the same number:" and then both 0066 paths.
- In the same run it also fails every one of the 137 records, because each must start with a title, then
  `* Status:` and `* Date:` lines. Our records have none of those. The command has one option (`-p`, also fail on
  proposed records) and no way to run the number check alone (its own `help check-adr-repo`).
- The README says "This tools is in pre-alpha state". The newest release on PyPI is 0.19.0, from 2022-04-05
  ([PyPI](https://pypi.org/project/pyadr/)).
- pyadr also shows a second idea: a new record is written as `XXXX-title.md` and gets "`<next-available-id>`" only
  when `pyadr accept` runs (README, "Process Details"). The number comes late, but it is still a local count, so two
  branches that accept at the same time can still clash. Inferred.

### adrs: has the check, but reads the number from inside the file

- `adrs doctor` lists "Duplicate Numbers: No two ADRs have the same number", exits 1 on an error, and ships a
  pre-commit hook ([doctor page](https://github.com/joshrotenberg/adrs/blob/main/book/src/commands/doctor.md)). It
  is in active work: version 0.13.1 is from 2026-12-04 ([crates.io](https://crates.io/crates/adrs)). It also has a
  `renumber` command that renames a record and rewrites the links to it
  ([source](https://github.com/joshrotenberg/adrs/blob/main/crates/adrs/src/commands/renumber.rs)).
- Ran it on the records as they are, with a `.adr-dir` file that holds the one line `.kalfa/decisions`. Result:
  694 errors and 74 notes, and not one of them about 0066. The errors are five format rules that 131 files fail
  each (title must be `# N. Title`, a `## Status` section, a `Date:` line, and two section names) and a sixth that
  33 files fail.
- Why it misses the pair. Source code: the duplicate rule (`ADR012`) takes the number from a title of the form
  `# N. Title`. It falls back to the file name only for a file it takes to be in MADR format, which means the file
  starts with YAML frontmatter
  ([adr012.rs](https://docs.rs/crate/mdbook-lint-rulesets/0.16.2/source/src/adr/adr012.rs),
  [format.rs](https://docs.rs/crate/mdbook-lint-rulesets/0.16.2/source/src/adr/format.rs)). Our titles carry no
  number, so the rule finds no number in 131 of 137 files and skips them.
- Ran it again on a copy where each title became `# 66. Title`. Now it reports: "error: [ADR012]
  `.kalfa/decisions/0066-deliverys-….md`: Duplicate ADR number 66. Also used in:
  `.kalfa/decisions/0066-agents-….md`". With every other rule ignored by `--ignore` (16 rule ids and the parse
  errors), that is the only line, and the exit code is 1. Time: 0.03 s.
- One more gap. The 6 records that start with frontmatter (a `status:` line) fail to parse ("missing field
  `number`") and are left out. Ran it: a copy of `0002-….md` under a second name was not reported.
- So adrs would work only after we write the number into all 137 files and switch off most of what it checks. That
  is the tool's format, not its default setup on ours.

### The rest

- **log4brains** drops numbers. Its feature list says "No required file numbering schema (i.e., `adr-0001.md`,
  `adr-0002.md`...): avoids git merge issues"
  ([README](https://github.com/thomvaill/log4brains/blob/master/README.md)). Its own decision on this says: "we
  won't use ADR numbers anymore. An ADR will be uniquely identified by its slug", with files named
  `YYYYMMDD-adr-title.md`
  ([decision](https://github.com/thomvaill/log4brains/blob/master/docs/adr/20201016-use-the-adr-slug-as-its-unique-id.md)).
  It has no duplicate check because it has no numbers.
- **MADR** is a template, not a checker. It names files `NNNN-title-with-dashes.md`, "where `NNNN` indicates the next
  number in sequence", and the only lint it offers is a markdownlint config
  ([MADR docs](https://github.com/adr/madr/blob/develop/docs/index.md)). It chose numbers over dates because
  "`NNNN` provides a unique number, which can be used for referencing"
  ([its decision 0005](https://github.com/adr/madr/blob/develop/docs/decisions/0005-use-dashes-in-filenames.md)).
  It does not say how two branches avoid the same number.
- **dotnet-adr, adr-manager, adr-log, adr-j, Talo, and the Node ports of adr-tools:** their READMEs name no check for
  numbers. I did not read their source. **ADG** has a `validate` command, but it checks "if the files match the
  index file" that ADG itself keeps ([README](https://github.com/adr/ad-guidance-tool/blob/main/README.md)), which
  is a different model from a plain folder.

## File name lint

- **ls-lint** has eight rules. Source code: `lowercase`, `regex`, `exists`, and five letter-case rules
  ([rule.go](https://github.com/loeffel-io/ls-lint/blob/master/internal/rule/rule.go)). Each one is asked about one
  name at a time: `Validate(value string, path string, fail bool)`. None compares two names.
- The one rule that looks across files is `exists`, which counts the files of one extension in one folder and
  checks the count against a number or a range
  ([exists.go](https://github.com/loeffel-io/ls-lint/blob/master/internal/rule/exists.go)).
- Ran it, version 2.3.2. With a rule that every `.md` name in `.kalfa/decisions` matches `[0-9]{4}-[a-z0-9-]+`, it
  exits 0 in 0.08 s and says nothing about the pair. The rule does run: a file named `Bad_Name.md` fails it.
- Ran it on a copy where each record sits in a folder named by its number (`.kalfa/decisions/0066/<slug>.md`), with
  the rule `.md: exists:1` on `.kalfa/decisions/*`. It exits 1 in 0.04 s and prints "`.kalfa/decisions/0066` failed
  for `.md` rules: `exists:1 (found 2)`". So ls-lint can hold the line, but only after 137 files move.
- **pre-commit-hooks**, the common set of ready-made git hooks, has `check-case-conflict` ("files with names that
  would conflict on a case-insensitive filesystem") and nothing about a shared prefix
  ([README](https://github.com/pre-commit/pre-commit-hooks/blob/main/README.md)).
- **markdownlint**'s rule list has no rule about file names; its one "duplicate" rule is about headings inside a
  file ([README](https://github.com/DavidAnson/markdownlint/blob/main/README.md)).

## The tools this repo already runs

- **oxlint** lints code files one at a time, not Markdown. Ran `oxlint --rules` on the repo's version, 1.96.0: the
  rules with "file" in their name are `unicorn/no-empty-file`, `oxc/no-barrel-file`, `react/jsx-filename-extension`
  and `eslint/max-classes-per-file`. None looks at a second file's name.
- **lychee** checks that links resolve ([README](https://github.com/lycheeverse/lychee/blob/master/README.md)). Two
  records with one number break no link, so it stays quiet. The link check the map chose in
  [issue 3452](https://github.com/kamp-us/tea-fabrika/issues/3452) would not see the pair.
- **code-graph** reads code: its gates are layers, boundaries, comments, collapse and unreachable symbols (its own
  `--help`). None is about record files.
- **pnpm, Turborepo, oxfmt, Vitest** install packages, run tasks, format and run tests. I know of no setting in them
  that compares file names, and did not search their docs line by line. A Vitest test could do it, but the test
  would be code we write, so it is a custom piece that happens to run in a standard runner.

## git, the merge queue and GitHub with no check

I made a small repository, two branches from one base, and merged them. git 2.43.0.

| # | What each branch adds | Result |
|---|---|---|
| 1 | `0002-apple.md` and `0002-banana.md` (today's naming) | Clean merge, both files land |
| 2 | `0002.md` and `0002.md` (the number is the whole name) | Conflict on `0002.md` |
| 3 | Today's naming, and each branch adds one line to a shared index file | Conflict on the index file |
| 4 | Today's naming, and each branch bumps a shared "next number" file to the same value | Clean merge |
| 5 | A folder per number with the slug inside (`0002/apple.md`, `0002/banana.md`) | Clean merge |
| 6 | A folder per number with a fixed name inside (`0002/README.md`) | Conflict |
| 7 | Like 3, but the two records have different numbers | Conflict on the index file |

What this shows:

- Rows 1, 4 and 5: git sees no problem when the two paths differ. A counter file does not help, because both
  branches write the same new value and git merges that without a word.
- Rows 2 and 6: when the number is the whole path, a clash is two files at one path, and git refuses it.
- Rows 3 and 7: an index file that every new record adds a line to does conflict, but it conflicts for any two new
  records, clash or not. That is a false alarm on every pair of parallel decisions.

What GitHub does with a conflict: "if there are failed required status checks or conflicts with the base branch, the
pull request will be removed from the queue"
([managing a merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue)).
So with row 2 or row 6, the second pull request cannot land until its author takes a new number. No check runs.

What GitHub cannot do by a setting:

- Rulesets can "Restrict file paths", "Restrict file path length", "Restrict file extensions" and "Restrict file
  size". None compares one path with another. Those four are push rules, and push rulesets "block pushes to a private
  or internal repository"; this repo is public
  ([available rules for rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)).
- The merge queue page names no way to change a file or give out a number at the moment of merging. Not stated, so I
  read it as: a number given at merge time needs a bot of our own.

Where a check would have to run, if there is one. Each of two parallel pull requests is fine alone; the clash exists
only once both are together. The merge queue builds that: a pull request is "grouped into a `merge_group` with the
latest version of the `base_branch` as well as changes from pull requests ahead of it in the queue" (same page). This
repo's lint already runs on `merge_group` (`.github/workflows/check.yaml`). So a check in the lint group would see
both files before either lands. A check that runs only on the pull request's own branch would have missed the 0066
pair: the two landed 5 minutes apart, in pull requests
[1815](https://github.com/kamp-us/tea-fabrika/pull/1815) and
[1819](https://github.com/kamp-us/tea-fabrika/pull/1819).

## How others avoid the clash in the first place

| Way | Who | Their words |
|---|---|---|
| The pull request's number is the id | Rust RFCs | "Copy `0000-template.md` to `text/0000-my-feature.md` … Don't assign an RFC number yet; This is going to be the PR number", then "use the issue number of the PR to rename the file" ([README](https://github.com/rust-lang/rfcs/blob/master/README.md)) |
| The same | Ember RFCs | "An RFC's number is the number of it's original proposal PR." ([README](https://github.com/emberjs/rfcs/blob/master/README.md)) |
| The issue's number is the id | Go proposals | "`design/NNNN-shortname.md`, where `NNNN` is the GitHub issue number" ([README](https://github.com/golang/proposal/blob/master/README.md)) |
| The same | Kubernetes KEPs | "KEPs are now prefixed with their associated tracking issue number. This gives both the KEP a unique identifier and provides an easy breadcrumb" ([keps README](https://github.com/kubernetes/enhancements/blob/master/keps/README.md)) |
| Hand-picked number, number-only file name, editors check | Python PEPs | The file is "`pep-NNNN.rst`", where NNNN is "the next available PEP number not used by a published or in-PR PEP"; an editor must "Check that the author has selected a valid PEP number or assign them a number" ([PEP 1](https://peps.python.org/pep-0001/)) |
| A date and a slug, no number | log4brains | "`YYYYMMDD-adr-title.md`" (link above) |
| A time stamp, no count | Rails migrations | "`YYYYMMDDHHMMSS_create_products.rb`; it contains a UTC timestamp identifying the migration" ([guide](https://github.com/rails/rails/blob/main/guides/source/active_record_migrations.md)) |
| A random name | changesets, which this repo uses | "The file name uses random human readable names by default to avoid collisions" ([FAQ](https://github.com/changesets/changesets/blob/main/docs/faq.md)) |
| Let it clash, then detect and repair | Django migrations | "two migrations with the same number. Don't worry - the numbers are just there for developers' reference"; Django finds the two by their links to earlier ones and `makemigrations --merge` "Enables fixing of migration conflicts" ([topic](https://docs.djangoproject.com/en/dev/topics/migrations/#version-control), [command](https://docs.djangoproject.com/en/dev/ref/django-admin/#cmdoption-makemigrations-merge)) |

Why GitHub's numbers cannot clash: issues and pull requests draw from one count per repository. GitHub's own table
of short links calls `#26` an "issue or pull request number"
([autolinked references](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/autolinked-references-and-urls)),
and here pull request 3602 answers on the issues address too. Inferred from those two facts, not a quoted promise.

## What each way would cost here

Counts are from `rg` on main, with `.kalfa/quests/` left out.

- **Pull request number as the id (Rust).** No file moves: the 137 old records keep their numbers and new ones start
  near 3600. One more step for the author: open the pull request, rename `0000-slug.md` to its number, push. The
  adr skill and `ADR-FORMAT.md` in the domain-modeling skill change two lines ("Take the next free number").
  Weak points: a session can still pick a number by hand, and a file can land still named `0000-…`. Four digits last
  until number 9999; after that the folder no longer sorts by age unless names go to five digits.
- **Issue number as the id (Go, Kubernetes).** The same, and the number is known before the first commit. Weak
  point: one ticket can end in two decisions, and then one of them needs another number.
- **Number-only file name (PEP).** git and the merge queue then refuse a clash, with no check. Cost: 137 renames,
  and 90 links by file name in 38 files change. The slug leaves the file name, so a link reads `0098.md` and the
  title lives only in the heading. One regular expression in `kalfa/records/src/Markdown.ts` expects `NNNN-slug.md`.
  The race still happens; the second session finds out when its pull request leaves the queue, and renumbers.
- **A folder per number.** The same guarantee if the file inside has a fixed name (git), or with ls-lint's
  `exists:1` if it keeps its slug. More moves than the number-only name for no extra gain.
- **A date and a slug, no number.** The repo speaks in numbers: about 740 mentions of the form "ADR-0119" or
  "decision 0066" in Markdown. A date and slug is long to say in a sentence.
- **Adopt adrs or pyadr.** Each needs our records rewritten into its format first (137 files), and then most of its
  other rules switched off. pyadr cannot switch them off at all.
- **One line of shell in the lint group.**
  `git ls-files .kalfa/decisions | sed -E 's#.*/([0-9]{4})-.*#\1#' | sort | uniq -d` prints `0066` in 6 ms. It is
  made of standard programs, but the rule is ours, so by the map it is a custom piece. It would have to clear the
  bar in [issue 3450](https://github.com/kamp-us/tea-fabrika/issues/3450). The 0066 pair is its one real catch so
  far.

## The 0066 pair today

For the later ticket that picks which one keeps the number. Counted before this file was added; this file names both
in plain text, not as links.

| | `0066-agents-is-a-harness-session-and-a-summoned-agent-is-glue.md` | `0066-deliverys-defaults-follow-github-then-gerrit-and-each-is-a-setting.md` |
|---|---|---|
| Landed | 2026-11-21 22:09 UTC, pull request 1815 (first) | 2026-11-21 22:13 UTC, pull request 1819 |
| Files that name it by file name | 1: `.kalfa/research/fabrika-family-direction.md` (1 link) | 1: `.kalfa/research/review-and-merge-gates.md` (3 times, as a path in text) |
| Mentions as "decision 0066" with no file name | 2: `.kalfa/decisions/0113-people-and-agents-are-equal-callers.md` line 19, `.kalfa/glossary/GLOSSARY-MAP.md` line 315 | 3: `.kalfa/decisions/0093-….md` line 61, `.kalfa/research/review-and-merge-gates.md` lines 399 and 452 |
| In `.kalfa/quests/` by file name | 0 | 0 |

- The 5 bare mentions are the ones a reader cannot follow today. I sorted them by reading the sentence around each.
  Decision 0113 "Supersedes decision 0066's line", and only the text tells you which 0066.
- The other 11 files that contain `0066` are colors (`#00000066`) and file modes (`100664`), not decisions.
- The numbers 0021 and 0117 are not in use. That is why 137 files reach 0138 with one number used twice.

## What this cannot tell us

- **How often two sessions pick the same number.** Only one clash landed. Clashes that someone saw and fixed by hand
  before landing leave no trace I could count. That number is what decides between "prevent the race" and "let it
  happen and stop it at the queue".
- **Whether agents will follow a new numbering rule in the skill.** A rule in a skill is not a check. The pull
  request number way has no guard against a hand-picked number.
- **What GitHub's queue shows the author of the second pull request** in the number-only layout. I ran the merge in
  git, not in a real queue. The docs say the pull request is removed and the timeline says why; I did not see it.
- **The docs sites of ls-lint and the ADR group, and adrs' release binaries.** They would not load from this box.
  I read ls-lint's rules from its source and built adrs from crates.io, so a rule that exists only in a newer
  ls-lint doc, or a difference between the binary and the crate, would be missed.
- **Tools I did not open.** Structurizr, Backstage's ADR plugin and docToolchain read decision records too. I did
  not check whether any fails on a repeated number. For dotnet-adr, adr-manager, adr-log, adr-j and Talo I read the
  README only.
- **Swift's and React's way of giving numbers.** Their process pages did not say it in words I could quote, so they
  are not in the table.
- **Whether the owner wants the number to keep meaning "the Nth decision".** The pull request number way gives that
  up. That is a taste call, not a fact.
