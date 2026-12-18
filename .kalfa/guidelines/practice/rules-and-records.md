---
summary: Where a rule lives for code and for agents, so a stale, repeated or contradictory rule cannot grow back.
---

**Approved 2026-11-18.** By the owner.
This area has no screen, so it has no Design canvas.

Where a rule lives, for code and for agents: decisions, skills, `AGENTS.md`, pattern docs, the
glossary, checks and settings. It covers today's tooling and the records both versions read. The
aim: a stale, repeated or contradictory rule cannot grow back, because the shape and the checks
stop it, not a cleanup.

```text
a ruling   -> one edit to the rule's home, in the same pull request
           -> its why: a comment beside the check or setting that enforces it,
              or .kalfa/decisions/NNNN-slug.md only when the ADR tests pass
the home   -> a check or a config file, if code can hold the rule
           -> else the instruction read for that job: a skill, a folder's AGENTS.md,
              a pattern doc, a guideline page, a runbook
           -> else, while it is not built, a spec on the tracker, the ruling as its requirements
a reader   -> reads the home; git log is its history; the comment or the record says why
```

## R1: one home per rule, picked by what holds it

- **Kind:** taste.
- **Means:** A rule lives in exactly one place. If a check, a type or a config file can hold it,
  that is its home. Else it lives in the instruction already read for that job. Else, while
  nothing is built to hold it, it is a spec on the tracker, the ruling as its requirements. A
  record that is not a rule's home holds no copy of it, only why and a link.
- **Why:** the Rust RFC process says "once accepted, RFCs should not be substantially changed",
  and a feature lands only with "a complete PR to the Reference describing the feature"
  ([RFCs](https://github.com/rust-lang/rfcs/blob/master/README.md),
  [stabilization](https://rustc-dev-guide.rust-lang.org/stabilization-guide.html)): the proposal is
  history, the Reference is the rule.
- **Example:** which jobs run where lives in `.github/ci/changes.mjs`, `.github/workflows/scheduled.yaml`
  and `.github/ci/workflow-lint/issues.ts`
  keeps why the merge line never runs the full suite.
- **Held by:** the review. No check can tell a rule's best home.
- **Breaks today:** `next follows effects code style:90-91` type the indent as
  "tabs"; `kalfa/quality/src/oxfmt/index.ts:7-18` sets no `useTabs`, so oxfmt's default, spaces, holds.

## R2: a rule changes where it lives, and no record patches another

- **Kind:** taste.
- **Means:** A change to a rule edits its home, in the same pull request as its why. A record
  gets no `## Amendments` section, no "the rest still holds" line and no "carried forward" copy.
  A record that is partly out of date is edited in place. A record whose why was reversed is
  deleted in the pull request that adds the record replacing it (R4).
- **Why:** consolidated law keeps "The latest available revised version of the legislation
  incorporating changes", and the amending act stays as enacted
  ([legislation.gov.uk](https://www.legislation.gov.uk/help)).
- **Example:** changed when
  the full run starts by editing `.github/workflows/scheduled.yaml` (`cron: "17 * * * *"`).
- **Held by:** the review. The records check that failed those headings is no longer in
  `pnpm lint`.
- **Breaks today:** `the merge line runs changed tests a schedule runs all:89`,
  an `## Amendments` section, while its title at `:3` still says "every 3 hours";
  `next follows effects code style:40`, "the rest of this file still holds".

## R3: code holds what it can, and prose points at it

- **Kind:** taste.
- **Means:** Prose keeps only judgment.
  A fact a config file or the lockfile owns (a version, an interval, a cap, a width, a list of
  paths) is named by file and key, never typed. A check's own message teaches its rule. An example
  an agent copies is code that runs or typechecks.
- **Why:** Claude Code treats instruction files "as context, not enforced configuration"
  ([memory docs](https://code.claude.com/docs/en/memory)); Effect's repo says "Do not edit
  generated output directly" and generates `LLMS.md` from compiled examples in `ai-docs/src`
  ([Effect's AGENTS.md](https://github.com/Effect-TS/effect/blob/main/.agents/AGENTS.md)).
- **Example:** `.github/ci/workflow-lint/issues.ts:16`, a check whose message says the rule and its
  why: `"only scheduled.yaml's report job and mutation-heartbeat.yaml's heartbeat job may touch issues"`.
- **Held by:** and the review.
- **Breaks today:** `next follows effects code style:12` names `effect@4.1.2`;
  the lockfile pins `effect@4.1.3`.

## R4: a record in the folder is in force, and a replaced one is deleted

- **Kind:** taste.
- **Means:** Every record in `.kalfa/decisions/` is in force. A record that a new one replaces is
  deleted in the pull request that adds the new one, and the new one says what it replaces. A
  record that is partly out of date is edited in place, in the pull request that changes what it
  explains. A record says only what holds now: it carries no status, and Git keeps what it said
  before. A decision whose work is only planned is not in the folder: it lives on its ticket
  ([3731](../../decisions/3731-while-work-is-planned-a-decision-lives-on-its-ticket.md)),
  and it changes no record until the pull request that builds it.
- **Why:** the ADR format this repo copies says to "write a new ADR for the new decision, list the
  old approach in its Considered Options" and to "delete the old ADR. Git keeps it"
  ([ADR format](../../../.agents/skills/domain-modeling/ADR-FORMAT.md)).
- **Example:** `kalfa has no fixed bottom:11` says it "replaces the four-bottom-layers decision",
  and that older record is deleted.
- **Held by:** the review, which says when a change leaves a decision file out of date.
  `pnpm kalfa records search` lists a deleted record whose file name holds a searched word, with
  the `git show` command that prints it.
- **Breaks today:** four records carry a status: `amended by` on
  `one rebac permission system:2`, `a review verdict is a record on the reviewed head:2` and
  `one top folder per domain:2`, and `proposed` on
  `secrets core may import the ledgers error classes:2`. Others hold a pointer from the earlier
  rule, such as "since decision 0095" at `a review verdict is a record on the reviewed head:21`.
  None was swept when this rule landed.

## R5: every link lands on a live home

- **Kind:** lint.
- **Means:** No instruction file, plan file, pattern doc, glossary row or code comment links a
  record that was replaced. A link meant to state a rule goes to the rule's home, not to a record that
  once held it.
- **Why:** "if two instructions contradict each other, Claude may pick one arbitrarily"
  ([memory docs](https://code.claude.com/docs/en/memory)).
- **Example:** a Markdown link to `.kalfa/decisions/0002-next-grows-beside-today.md`, a record
  that was deleted, fails `lint:links`.
- **Held by:** lychee (`lint:links` in `pnpm lint` and `pnpm lint-prose`, options in `lychee.toml`)
  holds that the target exists: each link in a tracked Markdown file lands on a file and a heading
  that exist. Nothing holds that the target is still in force; the review reads that.
- **Breaks today:** `AGENTS.md:210` says 0023 "lists the differences", and that list
  is stale.

## R6: the map every agent reads fits its readers' limits

- **Kind:** lint.
- **Means:** The files every agent reads (the root `AGENTS.md`, and a folder's `AGENTS.md` read
  with it) stay under the smallest documented limit of the agents that read them. The number is a
  setting with its source beside it, never one picked by hand.
- **Why:** Codex "stops adding files once the combined size reaches the `project_doc_max_bytes`
  limit", "(32 KiB by default)" ([Codex](https://developers.openai.com/codex/guides/agents-md));
  Claude Code's advice is "target under 200 lines per CLAUDE.md file"
  ([memory docs](https://code.claude.com/docs/en/memory)).
- **Example:** Effect's repo `AGENTS.md` is about 55 lines: layout, the narrowest check for each
  kind of change, and generated files.
- **Held by:**: `AGENTS.md` follows
  Claude Code's memory guide and stays under 200 lines. Built by [the build plan](https://github.com/kamp-us/tea-fabrika/blob/54247f2a0abdc0151f1dd08df926632a4e0811f8/.kalfa/quests/rules-and-records-build-PLAN.md).
- **Breaks today:** `AGENTS.md` is 39,103 bytes; at 32 KiB a reader stops at line 389, before
  "How to write here" (`AGENTS.md:396`). With `fabrika/AGENTS.md` it is 49,516 bytes.

## R7: a byte check is only for text that must not change

- **Kind:** taste.
- **Means:** A check that compares exact bytes or a hash is only for text that must not change
  between two moments, and it is there to notice that something happened to it: a signature, a
  copy checked after it moved between systems, a file code made compared with what its maker makes
  now. A file a person writes is meant to change, so no check demands an exact sentence in one,
  and none hashes it to prove a yes. What code must understand in such a file is data with a
  shape, such as a record's frontmatter, and a yes names a thing that cannot change, such as a
  changeset.
- **Why:** a Google compiler check should "produce no effective false positives (the analysis
  should never stop the build for correct code)" ([CACM 2018](https://6826.csail.mit.edu/2020/papers/google-analysis-cacm.pdf)).
  A hash of text a person keeps editing stops the build for a blank line. Reading Markdown and
  writing it back does not give the same bytes either: "complete roundtripping is impossible"
  ([mdast-util-to-markdown](https://github.com/syntax-tree/mdast-util-to-markdown#security)).
- **Example:** Delivery's approval is "A yes given on one changeset" (`kalfa/delivery/GLOSSARY.md`),
  so the yes names a commit and no text is hashed; `pnpm lint:format` compares a file with what the
  formatter makes now.
- **Held by:** the review.
- **Breaks today:** the skills' exact-sentence table and the plan's approval hash were deleted. The full list is
  `.kalfa/research/byte-for-byte-checks.md` on branch `research/byte-for-byte-checks`.

## R8: a finding seen twice becomes a check, measured before it blocks

- **Kind:** taste.
- **Means:** When a review or a finding row names the same kind of fault a second time, the fix is a
  check, not another sentence: a trusted tool's rule first, else ours. It advises until
  its false alarms are measured and blocks only at about zero.
- **Why:** "Developers, not tool authors, will determine and act on a tool's perceived
  false-positive rate", and a review check should "Produce less than 10% effective false positives"
  ([CACM 2018](https://6826.csail.mit.edu/2020/papers/google-analysis-cacm.pdf)).
- **Example:** who may open GitHub issues was a line in 0534; it is now
  `.github/ci/workflow-lint/issues.ts`.
- **Held by:** the review, and AGENTS.md's "seen a second time" rule.
- **Breaks today:** nothing. The guidelines skill used to ask for an index row that this folder
  forbids; that step is gone.
