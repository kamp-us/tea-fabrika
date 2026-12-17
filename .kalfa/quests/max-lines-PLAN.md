# Plan: oxlint's `max-lines` refuses a new file over 1,000 lines (ticket 2559, lint half)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2559. Version: neither `next/` nor today's code; the one file is
the root `.oxlintrc.json`. oxlint is `1.90.0` in `pnpm-lock.yaml`. Scope is the lint half only, as the 2026-11-30
triage comment narrowed it. The review-skill item stays on the ticket, so this pull request does not close it.

```jsonc
// The whole idea. One built-in rule with one limit, plus one entry per file that is already over it,
// capped at that file's size today. A new big file fails; a listed file may shrink, never grow.
{
  "rules": { "max-lines": ["error", 1000] },
  "overrides": [
    // Today's version (0002): frozen, nothing builds on it, it goes away job by job. Not split.
    { "files": ["apps/fabrika/e2e.ts"], "rules": { "max-lines": ["error", 3563] } },
    // next/, kalfa/ and CI tooling: split when next touched (0098).
    {
      "files": ["next/apps/fabrika/src/door.integration.test.ts"],
      "rules": { "max-lines": ["error", 6365] },
    },
  ],
}
```

**Doubt at the top (75%).** 0098 says a package's lint config lives in its own folder, "never listed in a root file",
and review sends back a diff that grows a central file. This list names 131 paths in the root config. My call: keep it
in the root. Each entry is a debt marker with a cap, not a setting a package owns, and it is deleted when its file is
split. The other way, a nested `.oxlintrc.json` per package, means dropping `--disable-nested-config` from
`lint:oxlint`, and each nested file must `extends` the root (oxlint uses the nearest config, it does not merge on its
own). That changes how every file is linted, for about 21 files whose only job is a list of debts, and the brief keeps
the lint command as it is. If the lead reads 0098 the other way, it is a design call for the owner, and the
reviewer should be told which reading the lead took so the pull request is not sent back on it.

## How others do it

- **ESLint `max-lines`** is the rule itself; oxlint ports it with the same options (`max`, `skipBlankLines`,
  `skipComments`) and also takes a bare number. ESLint's default is 300; a tool's default is not a source, so the
  limit below comes from our own sizes.
- **ESLint bulk suppressions** (v9.24, `eslint-suppressions.json`, `--suppress-all`, `--prune-suppressions`) are the
  industry's "turn on, keep today's hits" tool. They count hits per rule per file. `max-lines` hits once per file
  whatever its size, so a suppressed file could grow without bound. oxlint 1.90 has no such flag
  (`oxlint --help` lists none). A cap per file is the tighter form, from memory of the ESLint docs, not re-read here.
- **RuboCop `--auto-gen-config`** writes a todo file; for a size cop it raises one `Max` to the largest offender, so
  every listed file may grow to that size. Again a cap per file is tighter.
- Elm and Erlang/OTP have no lint-limit practice to borrow; this is plain tool config.

## The shape

Measured on main (eee8df7) with oxlint itself, 2,458 linted files: median 165 lines, p90 707, p95 1,060, p98 1,526,
p99 2,191. Largest `*.config.*` file: 109 lines.

- **Limit: 1,000.** My call, 80%. Why: it is about p95, a round number, and a planted 2,000-line file fails with
  room to spare. 131 entries: 49 in today's frozen version (apps 18, packages 27, programs 4), 82 living (next 46,
  kalfa 34, `.github/ci` 2); 103 of the 131 are tests or test support.
  Against 1,500: 52 entries, a list about 40% as long, but 79 files between 1,000 and 1,500 would be free to grow to
  1,500 unseen, and 0098 already wants shared test support split "past a few hundred lines". The rule's job is to
  stop growth, so the lower limit does more of it. Cost: about 210 config lines after `pnpm format` versus about 85. Lower than 1,000 (say 700, p90) lists about 250 files, more list than rule.
- **Count every line** (no `skipBlankLines`, no `skipComments`): the number then matches `wc -l` and the rule's own
  message, so a cap is easy to check by hand. One line, my call.
- **Rule name `max-lines`, bare.** oxlint resolves it to `eslint/max-lines`, and the shorter name keeps more rows on
  one line after `pnpm format`. Checked in a scratch run.
- **One entry per file, exact path, cap = size today.** Never a glob: a glob would free every sibling file. A later
  entry wins over the root rule for its file (checked in a scratch run: a file at its cap passes, cap plus one fails).
- **Two group comments**, not 131 reasons: today's frozen version under 0002 (`apps/`, `packages/`, `programs/`), and
  the rest (`next/`, `kalfa/`, `.github/`) to split when next touched under 0098. `.oxlintrc.json` already takes `//`
  comments the way `.oxfmtrc.json` does; checked in the scratch run.
- **Rows sorted by path** inside each group, so a regenerated list diffs cleanly.

### How the list is made (a one-off command, not a committed script)

Run from the repo root after any merge of main:

```sh
# 1. In .oxlintrc.json set "overrides": [] and keep the root rule at 1000.
# 2. Print one row per file over the limit, sorted by path:
pnpm exec oxlint --disable-nested-config -f unix \
  | sed -nE 's/^([^:]+):.*File has too many lines \(([0-9]+)\).*/\1 \2/p' | sort \
  | awk '{printf "{ \"files\": [\"%s\"], \"rules\": { \"max-lines\": [\"error\", %s] } },\n", $1, $2}'
# 3. Put rows whose path starts apps/, packages/ or programs/ under the first comment, the rest under the
#    second, drop the last comma, then `pnpm format`. Row count must equal oxlint's "N problems" line.
```

Tried on main against a scratch config: 131 rows, 49 of them frozen.

## One value traced through

`next/apps/fabrika/src/door.integration.test.ts` is 6,365 lines. oxlint reads the root rule (`max` 1,000), then walks
`overrides` in order, finds the entry whose `files` matches the path exactly, and takes its `max` 6,365. 6,365 is not
over 6,365, so no hit. An agent adds one test: 6,366 lines, and oxlint reports "File has too many lines (6366).
Maximum allowed is 6365." with `--deny-warnings` on, so `pnpm lint:oxlint` exits non-zero. A new sibling
`door2.integration.test.ts` of 1,200 lines matches no entry, so the root `max` 1,000 applies and it fails.

## Laws

No test file: the lint rule is the line, and its proofs run by hand once, pasted into the pull request body.

| #   | Law                                                  | Kind | Plant (the wrong config that turns it red)                                        |
| --- | ---------------------------------------------------- | ---- | --------------------------------------------------------------------------------- |
| L1  | A new file over 1,000 lines fails `pnpm lint:oxlint` | lint | root `max` raised to 2000, or the rule left out: (b) and (c) pass                 |
| L2  | A listed file grown by one line fails                | lint | an entry capped at size plus one, or set `"off"`: (d) passes                      |
| L3  | A file beside a listed one, not listed, obeys 1,000  | lint | an entry written as a folder glob (`kalfa/git/src/*.ts`): (e) passes              |
| L4  | Main passes                                          | lint | a cap one below a file's size, or a missed file: `pnpm lint:oxlint` fails on main |

Not generated inputs: the classes below are few and fixed, and the rule's count is oxlint's own, so a handful of
planted files covers them.

## Generators

- (a) A new file of exactly 1,000 lines: passes (the edge, so the limit is "over 1,000").
- (b) A new file of 2,000 lines under `next/`, such as `next/packages/libfabrika/src/planted.ts`.
- (c) A new config file of 2,000 lines, `planted.config.ts` at the root: the ticket's own case.
- (d) `next/apps/fabrika/src/door.integration.test.ts` plus one line (6,366).
- (e) A new 1,200-line file in `kalfa/git/src/`, which holds seven listed files.

How the build agent proves each, by hand, pasting the command and the last lines of output:

```sh
seq 1 2000 | sed 's/.*/export const x& = &;/' > next/packages/libfabrika/src/planted.ts   # (b)
seq 1 2000 | sed 's/.*/export const x& = &;/' > planted.config.ts                           # (c)
seq 1 1200 | sed 's/.*/export const x& = &;/' > kalfa/git/src/planted.ts                    # (e)
seq 1 1000 | sed 's/.*/export const x& = &;/' > next/packages/libfabrika/src/edge.ts        # (a)
echo "// one more" >> next/apps/fabrika/src/door.integration.test.ts                       # (d)
pnpm lint:oxlint    # expect exactly 4 max-lines errors: (b), (c), (e), (d); none for (a)
git checkout -- next/apps/fabrika/src/door.integration.test.ts
rm next/packages/libfabrika/src/planted.ts planted.config.ts kalfa/git/src/planted.ts next/packages/libfabrika/src/edge.ts
pnpm lint:oxlint    # L4: passes
pnpm lint           # the whole lint, format check of .oxlintrc.json included
```

## Files

| File                              | Change                                           | Product lines expected     |
| --------------------------------- | ------------------------------------------------ | -------------------------- |
| `.oxlintrc.json`                  | root rule, two group comments, 131 override rows | 0 (about 210 config lines) |
| `.kalfa/quests/max-lines-PLAN.md` | this plan                                        | 0                          |

## Size

1. One slice, lands whole: the config change, regenerated after the last merge of main, with the proofs above in
   the pull request body. Under one agent hour.

## Words

None new. "Cap" in prose means an entry's `max`; no glossary entry, since no code names it.

## What this plan cannot tell us

- The list does not shrink by itself. A file that shrinks keeps its old cap as slack, and an entry for a deleted or
  moved file is ignored without a word (checked in the scratch run). Pruning is by hand, by rerunning the command;
  no tool holds "the list only shrinks". A moved file loses its entry and fails, which is the wanted push to split it.
- `max-lines` counts lines, not shape. A 900-line central file still passes; the review half of this ticket is what
  catches shape.
- A `/* oxlint-disable max-lines */` comment at the top of a file switches the rule off for it, and oxlint 1.90 has
  no setting that forbids that. Only `AGENTS.md` ("never by switching its rule off") and review hold that line.
- Files oxlint does not lint (JSON, CSS, Markdown) are not counted. The 7,109-line case was a `.ts` file, so it would
  have been caught.

## Findings

- `.kalfa/decisions/0098-each-package-owns-its-own-parts.md`, Consequences: "splits its own package's rows out of the
  root lint config ... onto the per-package mechanism ... (issues 2544 and 2501)". Issue 2544 closed as not planned on
  2026-11-30: #2639 made lint plain oxlint and #2684 deleted the per-package configs, so that mechanism is gone. The
  line, and "Until a lint rule enforces it (issue 2559)", read as if they still hold. Not fixed here.

## Open questions

- Root list vs per-package nested configs, given 0098? Lean root, 75%.
