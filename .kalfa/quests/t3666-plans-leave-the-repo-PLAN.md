# Plan: plans leave the repo (ticket 3666)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3666. Ruling: the "Resolution" comment on
https://github.com/kamp-us/tea-fabrika/issues/3461. Spec: https://github.com/kamp-us/tea-fabrika/issues/3649, section
"Plans leave the repo". Today's tooling: skills, `.kalfa/` records, `kalfa/records`, the CI workflow. No `fabrika/`
code and no `frozen/` file changes.

This plan is itself a committed plan, because today's skill still commits them. The pull request deletes it with the
rest of the folder. The build and the review read it at the branch's first commit, by its permanent link.

## Doubts, at the top

- None under 80%. The one owner question is at the end: are any of the 32 plans that name no ticket still wanted?
  It holds only the queue, not the build.

## The answer in one block

```text
before                                         after
plan step   writes .kalfa/quests/<q>-PLAN.md   posts one comment on the ticket, reports its link
brief       Plan: .kalfa/quests/<q>-PLAN.md    Plan: <comment link>[, <comment link> ...]  (a later one wins)
build       reads the file                     gh api repos/{owner}/{repo}/issues/comments/<id> --jq .body
review      reads the file                     same, and checks each plan comment's updated_at == created_at
guidelines  build plan saved as a quests record  build plan is a spec issue, cut into build tickets
.kalfa/quests/   420 files, 166,044 lines      gone; the quests kind leaves .kalfa/kalfa.toml
```

## How others do it

The ruling read ten sources; this plan follows its result and adds nothing new.

- Keeping the plan for one change outside the repo's files is the common way: Claude Code keeps plans in
  `~/.claude/plans` by default ([settings](https://code.claude.com/docs/en/settings-reference#plansdirectory)), Matt
  Pocock's skills say "Issues and specs for this repo live as GitHub issues"
  ([issue-tracker-github](https://github.com/mattpocock/skills/blob/main/skills/engineering/setup-matt-pocock-skills/issue-tracker-github.md)),
  and Spec Kit calls a plan a "disposable derivation" and its own repo ignores `specs/`
  ([persisting specs](https://github.com/github/spec-kit/blob/main/docs/how-to/persisting-specs.md)).
- None of the ten keeps a one-change plan up to date after the code lands. Python's PEP 1 freezes an accepted PEP as
  "a historical document rather than a living specification" ([PEP 1](https://peps.python.org/pep-0001/#pep-maintenance)).
  That is why a change to a plan is a new comment, never an edit.
- A comment body holds at most 65,536 characters (the ruling's number). A longer plan goes in marked parts.
- The repo already has the spec route: `.kalfa/kalfa.toml`'s decisions prompt says "A ruling not built yet is a spec on
  the tracker", and the `to-spec` and `to-tickets` skills publish a spec and cut it into tickets. The guidelines skill's
  step 12 uses those two skills instead of a `quests` record.

## What is settled, and what I checked

- Read: ticket 3666, the 3461 resolution, spec 3649 whole, `AGENTS.md`, the designing guideline, the lead, plan,
  laws-and-build, review, guidelines and skills README files, the three step agents in `.claude/agents/`,
  `.kalfa/kalfa.toml`, `.github/workflows/check.yaml`, and `kalfa/records/src`.
- `rg -il` over decisions, glossary, patterns and runbooks for "quests", "plan file", "PLAN.md": no decision says plans
  must be committed (the ruling says so too). "Quest" keeps its meaning from
  `.kalfa/guidelines/practice/pipeline.md` line 17: one ticket's way through the steps. Only the record kind goes.
- The Pipeline glossary (`fabrika/programs/pipeline/GLOSSARY.md`) is not written yet, so the word **Plan** waits for
  it, as the ruling says. No glossary file changes here.
- No decision record: the ruling says the rule lives in the skills and is easy to reverse.

### What reads `.kalfa/quests/` on main at 54247f2a

Found with
`git grep -n -E '\.kalfa/quests|(\.\./)+quests/' -- ':!.kalfa/quests' ':!frozen' ':!*.ts' ':!*.tsx' ':!*.mjs' ':!*.js'`
plus a read of `kalfa/records/src`.

| Where                                                           | What it says today                                                            |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `.agents/skills/lead/SKILL.md:27,47,94`                         | step 1 writes the plan file; the brief's `Plan:` line; cloud lanes push plans |
| `.agents/skills/plan/SKILL.md:8,51,53`                          | "only the plan file"; "Write only the plan file"; report "the plan's path"    |
| `.agents/skills/laws-and-build/SKILL.md:12-13`                  | reads "the plan whole (an amendment overrides the body)"                      |
| `.agents/skills/review/SKILL.md:13,18`                          | reads "the plan whole"                                                        |
| `.agents/skills/guidelines/SKILL.md:17,24,220-221,230`          | the build plan is saved as a `quests` record                                  |
| `.agents/skills/README.md:10`                                   | plan row: "with an owner step per file" (stale already)                       |
| `.kalfa/kalfa.toml:33-36`                                       | the `quests` kind                                                             |
| `.github/workflows/check.yaml:19-24`                            | `paths-ignore: .kalfa/quests/*.md` and its two comment lines                  |
| `kalfa/records/src/Records.files.test-support.ts:241-250`       | `REPO_KINDS`, "This repo's eight kind names", with `quests`                   |
| `kalfa/records/src/RecordKind.cost.test.ts:2`                   | comment: "the quests are 13 MB in all"                                        |
| decision 0092 line 10, decision 0093 line 14                    | cite a plan path                                                              |
| `.kalfa/guidelines/practice/rules-and-records.md:56,91,107,124` | 4 links to `rules-and-records-build-PLAN.md`                                  |
| `.kalfa/research/fabrika-programs-and-pipes.md:220`             | `.kalfa/quests/pipe-PLAN.md:1-17`                                             |
| `.kalfa/research/one-line-from-window-to-brain.md:31,365`       | `.kalfa/quests/fabsh-v1-PLAN.md:229` (new since the ruling)                   |
| `.kalfa/research/review-and-merge-gates.md:70,400,627`          | `.kalfa/quests/kalfa-git-diff-PLAN.md`                                        |
| `.oxlintrc.json:400`                                            | comment cites `records-service-2268-PLAN.md`                                  |

So the ruling's "8 live files" is 7 today: the two tsconfig files no longer cite a plan, and
`one-line-from-window-to-brain.md` now does. `.kalfa/research/fabrika-family-direction.md` already links old plans at
a fixed commit, which is the shape the others take.

- **No records test reads the real folder.** Ticket 3662 (landed as 54247f2a) deleted the two repo tests that did.
  What is left is a name in a generator list (`REPO_KINDS`) and a code comment. No `turbo.json` input names
  `.kalfa/quests`.
- **The step agents** (`.claude/agents/step-*.md`) say "the quest", meaning the ticket's way through the steps. They
  stay as they are.
- **Out of scope**, as the brief says: about 135 code files cite a plan path in a comment (ticket 3434), and the plan
  review step (ticket 3677).

### Open pull requests that touch the same files (checked 2026-12-17)

| Pull request                                                                     | Overlap                                                                                                                                                                                                                       | What happens                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| https://github.com/kamp-us/tea-fabrika/pull/3699 (decision numbers, ticket 3659) | edits about 200 plan files, renames decisions 0092 to 2039 and 0093 to 2350, adds `3659-decision-numbers-PLAN.md`, edits `rules-and-records.md`, two research files, `check.yaml`'s top comment and `review/SKILL.md` line 27 | whoever lands second meets modify/delete conflicts on plan files and resolves each with `git rm`; git carries our line edits through the two renames; our `check.yaml` and `review` hunks are other lines |
| https://github.com/kamp-us/tea-fabrika/pull/3698 (records search, ticket 3667)   | adds `records-search-PLAN.md`, edits the plan and guidelines skills' settled-check lines, appends `[search] left-out = ["docs/plan/", ".kalfa/quests/"]` to `kalfa.toml`                                                      | other hunks than ours; the `left-out` line is what the ruling asked for and stays right after the delete                                                                                                  |
| https://github.com/kamp-us/tea-fabrika/pull/3640 (fabsh screen plan)             | adds `.kalfa/quests/fabsh-screen-PLAN.md`, a guideline study's build plan                                                                                                                                                     | if it lands first, our redo deletes it and its ticket gets a link; if it lands after, it puts a plan back (see "After it lands")                                                                          |
| ticket 3665's lane (mutation testing)                                            | a plan file may land any time                                                                                                                                                                                                 | same redo                                                                                                                                                                                                 |

## The shape

No product code. Each change below is prose in a skill, one config block, one workflow block, or a test list.

### The plan comment

```text
# The plan writer drafts in the shared scratch folder, named for the ticket:
$SCRATCH/t<n>-plan.md

# posts it, and reports the link this prints:
gh api repos/kamp-us/tea-fabrika/issues/<n>/comments -F body=@$SCRATCH/t<n>-plan.md --jq .html_url
# -> https://github.com/kamp-us/tea-fabrika/issues/<n>#issuecomment-<id>

# Over 65,536 characters (wc -m): split at `## ` headings into parts, each under the limit, each opening with
# "Plan, part 1 of 2" and so on, posted in order. The report gives every part's link, in order.
```

The `-F body=@file` form reads the file as the body. `Bash(gh api:*)` is already allowed in `.claude/settings.json`,
so the plan agent needs no new permission.

### The brief's `Plan:` line (lead skill)

```text
Use the <plan | laws-and-build | review> skill for ticket <full URL>, <today's tooling or fabrika/>.
Branch: fabrikalfa/<name>  PR: <full URL>  Plan: <comment link>[, <comment link> ...]
This quest:
- <one fact a bullet ...>
```

The plan brief has no `Plan:` links yet; the build and review briefs list every plan comment, oldest first. A later
comment overrides an earlier one.

### Reading and checking a plan comment

```sh
# build and review: read each one, in order
gh api 'repos/kamp-us/tea-fabrika/issues/comments/<id>' --jq .body
# review only: each must print nothing
gh api 'repos/kamp-us/tea-fabrika/issues/comments/<id>' --jq 'select(.updated_at != .created_at) | .html_url'
```

Call (80%): an edited plan comment is a blocking finding that ends in `answer: send plan`. The lead then posts the
current text as a new comment and lists both links. Why: the review checks the diff against a contract it can name,
and the REST API does not show what an edit changed. Cost: one more round in a rare case.

### The skill edits, as new text (sketch; the builder fits the wording to each file)

- **lead, step 1:** "A fresh agent with the plan skill posts the plan as a comment on the ticket and reports its link."
- **lead, the brief block:** the `Plan:` line above, and one sentence under it: "A change to a plan is a new comment
  on the ticket, never an edit; the brief lists every plan comment, oldest first, and a later one overrides an earlier
  one."
- **lead, step 2:** "Read the plan" stays; it reads the comment. Answers still go in the build brief.
- **lead, cloud sessions, line 94:** "A cloud lane reads only GitHub. Its plan is already a comment on the ticket;
  push any other file it needs to a branch first."
- **plan, line 8:** "You write one pull request's plan, and only the plan: one comment on the ticket."
- **plan, Rules:** "Write only the plan. Draft it in the shared scratch folder as `t<n>-plan.md`, then post it as one
  comment on the ticket (`gh api repos/{owner}/{repo}/issues/<n>/comments -F body=@<file> --jq .html_url`). Over
  65,536 characters, post it in parts at `## ` headings, each opening with `Plan, part i of k`. Never edit a posted
  plan comment: a change is a new comment. No code, no test, no commit, no install, no subagents."
- **plan, report:** "the plan's path" becomes "the plan comment's link (each part's, in order)".
- **laws-and-build, lines 12-13:** "The brief gives ... and the plan's comment links. Read each with
  `gh api 'repos/{owner}/{repo}/issues/comments/<id>' --jq .body`, in order and whole: a later comment overrides an
  earlier one."
- **review, lines 13 and 18:** the plan comes from the brief's links, read the same way; step 1 adds the edit check
  above and the call on what an edit means.
- **guidelines, the opening list and the records line:** "on a yes, the build plan the same day, as a spec on the
  tracker"; "A study writes a `research` and a `guidelines` record, and a spec on the tracker."
- **guidelines, step 12:** "The same day as the merge, write the build as a spec on the tracker with the to-spec
  skill: the ruling as requirements, a codified principle as user stories, naming the prototype branch and the page's
  pull request. Cut it into build tickets with the to-tickets skill, each with `from` set to the page's pull request.
  Each build ticket takes the lead skill's steps, so its plan is a comment on that ticket. The study writes no plan
  record." The "Bring it to the owner as one yes or no" line stays, on the spec. Done when: "the spec is filed and the
  owner answered it, or the study's map holds the plan."
- **skills README, plan row:** "write one pull request's plan, read-only, as one comment on its ticket".

### Config and workflow

```toml
# .kalfa/kalfa.toml: this block goes, nothing else in the file changes
[[records.kinds]]
name = "quests"
path = ".kalfa/quests/"
prompt = "One plan per ticket, approved before its laws are written. The laws-and-build agent and the review read it as the contract."
```

```yaml
# .github/workflows/check.yaml: these lines go; `pull_request:` keeps only `types`
# A pull request that changes only signed plans starts no run (ticket 988). GitHub compares the whole pull request
# with its base, so a later push of any other path starts the run.
paths-ignore:
  - .kalfa/quests/*.md
```

The whole `paths-ignore` key goes, not only its one entry: an empty key is invalid. That is also spec story 54 (the
filter off the required workflow), done here for free.

### Records test list

```ts
/** This repo's seven kind names, so a law runs on the names we use, with random settings around them. */
const REPO_KINDS = [
  "decisions",
  "glossary",
  "guidelines",
  "patterns",
  "runbooks",
  "research",
  "retro",
] as const;
```

Call (75%): drop `quests` from the list. Its comment says "this repo's kind names", which turns false. It feeds a
name generator, so the laws draw other names; they must stay green. `RecordKind.cost.test.ts` line 2's "the quests are
13 MB in all" becomes "a plan, when plans were records, ran to 115 KB". A two-line change; the review can ask for it
out.

### Live files that point into a plan

Each says its fact in plain words, or links the plan at a fixed commit. The commit is the branch's base,
`54247f2a0abdc0151f1dd08df926632a4e0811f8`: every one of these files exists there. Link form:
`https://github.com/kamp-us/tea-fabrika/blob/54247f2a0abdc0151f1dd08df926632a4e0811f8/.kalfa/quests/<file>`, with
`#L<a>-L<b>` where the old text named lines.

| File                                      | Change                                                                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| decision 0092, line 10                    | the path becomes a link at the fixed commit, keeping "Doubts, at the top"                                                                      |
| decision 0093, line 14                    | the path becomes a link at the fixed commit                                                                                                    |
| `rules-and-records.md`, 4 links           | "Built by [the build plan](<fixed link>)"                                                                                                      |
| `fabrika-programs-and-pipes.md:220`       | link with `#L1-L17`                                                                                                                            |
| `one-line-from-window-to-brain.md:31,365` | link with `#L229`                                                                                                                              |
| `review-and-merge-gates.md:70,400,627`    | link at the fixed commit                                                                                                                       |
| `.oxlintrc.json:400`                      | drop the citation; the comment already says the rule in plain words ("the Records service's three files import no file of today's checks ...") |

A decision's lines change here only to swap a path for a link: no choice changes, so the decisions prompt's "write a
new decision first" does not apply. The guideline page's rules do not change either. Lychee is not on yet (ticket
3452), and it will not check web links, so the fixed links need no lychee setting.

### The delete

`git rm -r -q .kalfa/quests` in its own commit, after the edits above. 420 files today (418 plans and two state
files, `merge-line-slots-0598-STATE.md` and `t1148-caps-STATUS.md`), 166,044 lines, 18 MB.

## One plan traced through, after this lands

Ticket 3677 (the plan review step) is the likely first real run.

1. The lead briefs the plan writer: `Use the plan skill for ticket https://github.com/kamp-us/tea-fabrika/issues/3677`.
   No `Plan:` link yet.
2. The writer drafts `$SCRATCH/t3677-plan.md`, checks `wc -m` is under 65,536, and posts it:
   `gh api repos/kamp-us/tea-fabrika/issues/3677/comments -F body=@$SCRATCH/t3677-plan.md --jq .html_url` prints
   `https://github.com/kamp-us/tea-fabrika/issues/3677#issuecomment-111`. Its report leads with that link. No commit.
3. The lead reads comment 111, answers what it can, and finds one change. It posts the change as comment 222 on the
   ticket. It does not edit 111.
4. The build brief says `Plan: ...#issuecomment-111, ...#issuecomment-222`. The builder reads both bodies with
   `gh api 'repos/kamp-us/tea-fabrika/issues/comments/<id>' --jq .body`; where 222 differs, 222 wins.
5. The reviewer reads both the same way, and runs the edit check on 111 and 222: both print nothing.
6. The pull request lands with no file under `.kalfa/quests/`: `git ls-tree -r --name-only origin/main .kalfa/quests`
   prints nothing.

## The GitHub-side steps

Each runs from a scratch script named with t3666 in the shared scratch folder. None is committed.

### 1. A permanent link on each open ticket that has a plan

When: at queue time, after the last merge of main, so plans other lanes landed are counted. The script reads main,
not the branch, since the branch has already deleted the files.

```sh
# t3666-plan-links.sh  (sketch)  usage: t3666-plan-links.sh [--post]
git fetch origin main
sha=$(git rev-parse origin/main)          # every listed plan exists at this commit: "the last commit that held it"
git ls-tree --name-only origin/main .kalfa/quests/ > t3666-files.txt
gh api --paginate 'repos/kamp-us/tea-fabrika/issues?state=open&per_page=100' \
  --jq '.[] | select(.pull_request | not) | [.number, .title] | @tsv' > t3666-open.tsv
# for each file:
#   name ids:   numbers of 3 to 5 digits in the file name (2223-PLAN, t2055-PLAN, kalfa-ci-3005-PLAN)
#   header ids: in `git show origin/main:<file> | head -10`, the numbers after "#", "issues/", "ticket " or "Ticket "
# keep the ids that are open tickets, then sort each (file, ticket) pair:
#   own        the id is in the file name                            -> link it
#   candidate  the id is only in the header                          -> sorted by hand, below
# drop any ticket whose title starts with "Spec:" or "Map:", and the lead log 2411: a plan that cites its spec,
# map or the log is not that ticket's own plan.
```

- **Sorting a candidate by hand.** Read the plan's title line and the ticket's title. Keep the pair when the plan
  says it builds that ticket ("builds ticket 2076 slice 3", "# Plan: ... (#2223)"). Drop it when the ticket is only
  cited (a parent, a neighbor, a finding). Each kept or dropped candidate goes in `t3666-plan-links-sorted.tsv` with
  a few words of why.
- **What today's tree gives** (a first count, for scale): 56 plans name an open ticket; 28 of those carry it in the
  file name. The ruling counted about 50 and about 25.
- **One comment per ticket**, listing each of its plans (2221 and 2891 have several):

  ```markdown
  This ticket's plan left the repo in <pull request URL>: plans are comments on their tickets now
  (https://github.com/kamp-us/tea-fabrika/issues/3666). The file, as it was on main:

  - [`.kalfa/quests/2223-PLAN.md`](https://github.com/kamp-us/tea-fabrika/blob/<sha>/.kalfa/quests/2223-PLAN.md)

  <!-- t3666-plan-links -->
  ```

- **Rerun safe.** Before it posts on a ticket, the script reads that ticket's comments and skips it when one holds
  `t3666-plan-links`. A second run after a queue failure then posts only for plans that landed since.
- **Dry run first.** With no `--post`, it prints the pairs and each body. With `--post`, it posts each with
  `gh api repos/kamp-us/tea-fabrika/issues/<n>/comments -F body=@<file> --jq .html_url`, two seconds apart (GitHub
  limits how fast content is created), and appends each URL to `t3666-posted.txt`. The pull request body lists them.
- The comments go out before the delete merges, as the ticket asks. The links stay good after the merge, since the
  commit is on main.

### 2. The 32 plans that name no ticket

The ruling listed them by name on 2026-12-14 and the owner ruled: "A plan with no open ticket is just deleted. The
tracker says what is still wanted." Today's first count finds 30 with no ticket number at all; the gap is in how
"first lines" is read, and does not change the step.

- Post one comment on ticket 3666 before the queue: the 32 names, each linked at the fixed commit, and one link to
  the whole folder at that commit
  (`https://github.com/kamp-us/tea-fabrika/tree/<sha>/.kalfa/quests`).
- The lead asks the owner the one question at the end of this plan. A plan the owner still wants gets a ticket, and
  that ticket gets its link comment from step 1. The build does not wait for the answer; the queue does.

### 3. Redo the delete at queue time

Other lanes are adding plan files now (3698, 3699, 3640, and ticket 3665's lane). So right before the pull request is
queued, and again after any queue failure:

1. `git fetch origin main && git merge origin/main`. A modify/delete conflict on a plan file resolves with `git rm`.
   No force push.
2. `git rm -r -q --ignore-unmatch .kalfa/quests` and commit, if anything was left.
3. Run laws L1, L2, L3 and L7 again.
4. Run `t3666-plan-links.sh`, then with `--post`.
5. Push, then queue.

### 4. After it lands

- Tell the lanes of 3698, 3699 and 3640, and ticket 3665's lane, that the folder is gone: a plan file in their pull
  request is deleted before they queue, and posted as a comment on their ticket instead.
- If a plan file lands on main anyway, a one-line follow-up removes it (a fix command: no plan, no laws). Check with
  `git ls-tree -r --name-only origin/main .kalfa/quests` until those pull requests have merged or closed.
- **Shown after it lands:** the next real ticket (likely 3677) runs plan, laws and build, and review with plan comments
  only. Its links go on ticket 3666 as a comment. The pull request says `Part of #3666`, not `Closes`, and 3666 closes
  after that run. Call (85%): this is an acceptance item that can only happen after the merge.

## Laws

No product code changes, so no law is a committed test. Each law is a command the builder runs and pastes into the
pull request body, as spec 3649's "Seam 1" asks: a repo command on a planted break, shown in the pull request and not
committed. Fixed inputs, not generated ones: the inputs are this repo's own files on one commit, and the property is
"the same as before" over all of them.

| Id  | Law                                                                                                  | Kind    | Command                                                                                                                                       | Plant that turns it red                                                                                                                                                                                                                                                |
| --- | ---------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | `kalfa records` prints the same lines as before for every kind left, and only the `quests` line goes | command | the records diff below                                                                                                                        | (a) edit the first heading of decision 0092 while fixing its link: `decisions.out` differs. (b) keep the `quests` block in `kalfa.toml` with the folder gone: `_kinds` shows no removed line and `quests` turns into a missing-folder error instead of an unknown kind |
| L2  | no live file outside code comments points into `.kalfa/quests/`                                      | command | `git grep -n -E '\.kalfa/quests\|(\.\./)+quests/' -- ':!frozen' ':!*.ts' ':!*.tsx' ':!*.mjs' ':!*.js'` prints nothing                         | leave one of the four `rules-and-records.md` links                                                                                                                                                                                                                     |
| L3  | the folder is gone                                                                                   | command | `git ls-tree -r --name-only HEAD .kalfa/quests \| wc -l` prints 0                                                                             | merge a main that holds a new plan and skip the redo's step 2                                                                                                                                                                                                          |
| L4  | the records package's laws pass with the seven-name list                                             | test    | `nice -n 15 pnpm exec turbo run test --filter=@kalfa/records`                                                                                 | none new: no product line changes; the list only feeds a generator                                                                                                                                                                                                     |
| L5  | the workflow is valid with `paths-ignore` gone                                                       | lint    | CI's actionlint and zizmor job on the pull request                                                                                            | delete only the `- .kalfa/quests/*.md` entry and keep an empty `paths-ignore:`                                                                                                                                                                                         |
| L6  | the Markdown passes                                                                                  | lint    | `pnpm lint-prose`, then `pnpm lint` once (the change touches a `.ts` test file and `.oxlintrc.json`)                                          | a long line in a skill edit, left unformatted                                                                                                                                                                                                                          |
| L7  | no skill, step agent or AGENTS.md tells an agent to write or read a plan file                        | command | `git grep -n -E 'kalfa/quests\|-PLAN\.md\|quests. record' -- .agents .claude AGENTS.md` prints nothing                                        | leave the lead skill's old `Plan:` line                                                                                                                                                                                                                                |
| L8  | the plan-comment read and edit check work on a real comment                                          | command | on this ticket's own link comment from step 1 (or the first real run's plan comment): the read prints the body, the edit check prints nothing | run the edit check on a comment that was edited: it prints the URL                                                                                                                                                                                                     |
| L9  | the link script is rerun safe                                                                        | command | run `t3666-plan-links.sh --post` twice: the second run posts nothing                                                                          | drop the marker check: the second run's dry output lists tickets again                                                                                                                                                                                                 |

### The records diff (L1)

The "before" side runs on a checkout of the branch's base, so plans that land on main meanwhile do not show as a
difference.

```sh
S=<the shared scratch folder>
base=$(git merge-base HEAD origin/main)
git worktree add --detach "$S/t3666-before" "$base"
(cd "$S/t3666-before" && pnpm install --frozen-lockfile)

records() {                     # $1: checkout, $2: output folder
  mkdir -p "$2"
  ( cd "$1" && pnpm --silent kalfa records ) >"$2/_kinds.out" 2>"$2/_kinds.err"; echo "exit $?" >>"$2/_kinds.err"
  for kind in decisions glossary guidelines patterns runbooks quests research retro; do
    ( cd "$1" && pnpm --silent kalfa records "$kind" ) >"$2/$kind.out" 2>"$2/$kind.err"; echo "exit $?" >>"$2/$kind.err"
  done
  sed -i "s|$1|<root>|g" "$2"/*      # in case a message names the checkout
}
records "$S/t3666-before" "$S/t3666-records-before"
records "$PWD"            "$S/t3666-records-after"
diff -r "$S/t3666-records-before" "$S/t3666-records-after"
git worktree remove "$S/t3666-before"
```

Expected output, and nothing else:

- `_kinds.out`: one removed line, the `quests` line (`quests<TAB>.kalfa/quests/<TAB>One plan per ticket, ...`).
- `quests.out` and `quests.err`: before, 420 record lines and `exit 0` (or the old no-summary errors, whatever main
  prints); after, no record lines, an unknown-kind error and `exit 1`.
- The seven other kinds: no difference in stdout, stderr or exit code.

Run it once before the first edit, and again at queue time against that day's base.

## Files

| File                                                                                                             | Change                               | Product lines expected  |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------- |
| `.agents/skills/lead/SKILL.md`                                                                                   | step 1, the brief block, cloud line  | 0 (about 6 prose lines) |
| `.agents/skills/plan/SKILL.md`                                                                                   | line 8, Rules, report                | 0 (about 8)             |
| `.agents/skills/laws-and-build/SKILL.md`                                                                         | how to read the plan                 | 0 (about 3)             |
| `.agents/skills/review/SKILL.md`                                                                                 | how to read the plan, the edit check | 0 (about 5)             |
| `.agents/skills/guidelines/SKILL.md`                                                                             | the spec route, step 12              | 0 (about 12)            |
| `.agents/skills/README.md`                                                                                       | plan row                             | 0 (1)                   |
| `.kalfa/kalfa.toml`                                                                                              | the `quests` block goes              | 0 (-5)                  |
| `.github/workflows/check.yaml`                                                                                   | `paths-ignore` and its comment go    | 0 (-5)                  |
| `kalfa/records/src/Records.files.test-support.ts`                                                                | seven names                          | 0 (2, test support)     |
| `kalfa/records/src/RecordKind.cost.test.ts`                                                                      | comment fact                         | 0 (1, test comment)     |
| decisions 0092, 0093                                                                                             | path to fixed link                   | 0 (2)                   |
| `.kalfa/guidelines/practice/rules-and-records.md`                                                                | 4 fixed links                        | 0 (4)                   |
| `.kalfa/research/fabrika-programs-and-pipes.md`, `one-line-from-window-to-brain.md`, `review-and-merge-gates.md` | fixed links                          | 0 (6)                   |
| `.oxlintrc.json`                                                                                                 | drop a citation                      | 0 (1)                   |
| `.kalfa/quests/`                                                                                                 | deleted whole, this plan with it     | 0 (-166,044)            |

## Size

About 60 changed lines by hand plus the delete, and 2 to 3 agent hours, most of it the GitHub-side steps and the
records diff. One pull request, as the ruling says; the slices are commits on it.

1. Run the records diff's "before" side. Then the skill edits (lead, plan, laws-and-build, review, guidelines,
   README). Lands whole: the skills say the new way while the folder still exists, which is harmless.
2. `kalfa.toml`, `check.yaml`, the records test list and comment. L4 and L5.
3. The seven live files' links. L2.
4. The delete, its own commit. L1, L3, L6, L7.
5. GitHub side, at queue time: the redo, the link comments (L9), the no-ticket comment on 3666, L8.

## Words

No new glossary entry in this pull request. **Plan** goes in the Pipeline glossary when that file is written, with
the ruling's text: the plan step's answer for one pull request, the contract the laws-and-build step and the review
read; a comment on the ticket, not a record. _Avoid_: quest (one ticket's whole way through the steps), spec (a ruling
not built yet).

## What this cannot tell us

- Whether agents work as well from a comment as from a file. The first real run is the test.
- Whether a reaction or a hide changes a comment's `updated_at`. If one does, the edit check sees an unedited plan as
  edited; L8 and the first real run will show it.
- How many of the candidate plans are their ticket's own, until the hand sort runs.
- This clone is shallow (50 commits). Nothing here needs full history: the fixed links use main's head or the
  branch's base, both of which hold every plan.

## Findings

- `.agents/skills/README.md:10` already describes the plan skill wrongly ("with an owner step per file"); this pull
  request fixes it since it rewrites the row anyway.
- `.kalfa/guidelines/practice/designing.md` ("Judge an idea against the plan") says "A plan file that is behind a
  decision is fixed the same turn". After this change no plan is a file. Which plan it means (one pull request's, or
  a bigger one) is not clear from the page; I left it, since the settled-check rewrite (ticket 3615, pull request 3698) is changing that page's neighbors.
- Pull request 3640 is a guideline study's build plan, committed as a `quests` file by the old step 12. Under the new
  step 12 it would be a spec issue. That is the owner's pull request, so it is the lead's to raise.

## Question for the owner

- Any of the 32 no-ticket plans still wanted? (names in https://github.com/kamp-us/tea-fabrika/issues/3461 Resolution)
  Lean: none, 85%: three days passed with no ticket filed, git keeps them, and the records search will find deleted
  files.
