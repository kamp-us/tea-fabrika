Plancheck-Version: 3

# Plan for ticket 3659: decisions take their pull request's number

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3659. Spec: https://github.com/kamp-us/tea-fabrika/issues/3649,
section "Decision numbers". The settled rule: the Resolution comment on
https://github.com/kamp-us/tea-fabrika/issues/3604. Version: today's tooling and records (`.kalfa/`, `.agents/`), not
`fabrika/` work, though the text rewrite reaches every folder, `frozen/` included.

`<PR>` below is this pull request's number. The lead opens the draft pull request before the build, so the builder
knows it.

In this plan, `{ADR}` and `{decision}` stand for the words `ADR` and `decision` in front of an old number. That keeps
this file clean under law L6, which searches the whole repo for those forms. Old file names are written `0119-<slug>`
for the same reason (law L5).

## The answer in five lines

1. A one-time scratch script (`t3659-renumber.ts`, kept outside the repo) works out each decision's first pull request
   from full history, renames the 114 that were alone in theirs with `git mv`, and swaps old numbers for new ones in
   every tracked text file, in one pass per file.
2. The 48 batch decisions keep their numbers (0001 to 0096). The two files numbered 0066 become 1815 and 1819.
3. By hand: the adr skill and the ADR format page say the new rule, four old plans lose the old "take the next unused number" phrase, every bare
   0066 mention is resolved by reading it, and one new decision records the rule as `<PR>-...md`.
4. A rerun is safe: old numbers (0039 to 0165) and new numbers (1691 and up) never overlap, the map is always computed
   from `origin/main`, and a file already renamed is skipped. Catching up is `git merge origin/main`, take main's side
   on any file the script alone touched, then run the script again.
5. Fourteen shell laws, run after the script, prove each acceptance line, including the `uniq -d` listing.

## What is settled, and what changed since

Read: the ticket, the spec section, the Resolution comment on 3604 whole, the open ticket
https://github.com/kamp-us/tea-fabrika/issues/3434 (code comments cite no record), and the two lanes running now,
https://github.com/kamp-us/tea-fabrika/issues/3662 and https://github.com/kamp-us/tea-fabrika/issues/3667. Also read:
`.agents/skills/adr/SKILL.md`, `.agents/skills/domain-modeling/ADR-FORMAT.md`, the decisions kind's prompt in
`.kalfa/kalfa.toml`, `kalfa/records/src/Markdown.ts` (its `RECORD` regex wants four digits, still true for every new
number), and the designing guideline.

Settled, so not a question here:

- The rule itself: draft as `0000-<slug>.md`, `git mv` to the pull request's number once it is open, no extra zeros,
  one decision per docs pull request, no clash check (3604 Resolution).
- Every link by file name and every mention of a renamed number is rewritten, status lines included, code too, even
  while 3434 is open (3604 Resolution: "Each is rewritten").
- The number comes from `git log --follow --diff-filter=A --format='%H %s' -- <file> | tail -1`, the `(#n)` at the end
  of the subject, on full history.

Counted again on main at `7cd0ceb82` (2026-12-17, full history, not shallow):

| What                                     | At 3604 (`2cb2ca665`) | Today                                   |
| ---------------------------------------- | --------------------- | --------------------------------------- |
| Decision files                           | 138                   | 162                                     |
| Alone in their first pull request        | 88                    | 114 (26 added since, all alone)         |
| In a batch, keep their number            | 50                    | 48 (0036 and 0044 were deleted since)   |
| `uniq -d` listing                        | 0066                  | 0066                                    |
| Historic file names of the 114 (stems)   | not counted           | 117 (3 files were renamed once)         |
| Mentions by file name (stem)             | 51 in 23 files        | 342 in 151 files (plans included)       |
| `{decision} N` / `{ADR}-N` forms         | 223 in 116 files      | 835 lines in 303 files (plans included) |
| Any token that equals an old number      | not counted           | 2,363 lines (1,449 of them in plans)    |
| Links to a decision file, broken on main | not counted           | 34 of 443, none to a number in the map  |

The 3604 counts left out `.kalfa/quests/`; the ticket's acceptance search is repo-wide, so plans are in.

Batches (kept): pull request 1679 (0001 to 0038, without 0021 and 0036), 1694 (0040 to 0043, 0045, 0046), 1780 (0051,
0052), 2010 (0090, 0091), 2487 (0095, 0096). The `--follow` result was checked three ways: each of the 114 first-add
commits adds exactly one decision file; the three files whose first add was under another name (0065 was added as
0064 in 1811; 0148 was added with another slug in 3629; 0164 was added as 0161 in 3684) are traced to the right pull
request; and no first-add pull request number is below 1691 or equals a kept number.

The map, old to new (the script computes it again on the day; this is today's):

```text
0039→1691 0047→1712 0048→1715 0049→1724 0050→1746 0053→1786 0054→1787 0055→1788 0056→1793 0057→1796 0058→1797
0059→1798 0060→1799 0061→1802 0062→1805 0063→1807 0064→1808 0065→1811 0066a→1815 0066d→1819 0067→1816 0068→1825
0069→1827 0070→1830 0071→1833 0072→1853 0073→1857 0074→1873 0075→1874 0076→1878 0077→1879 0078→1881 0079→1882
0080→1883 0081→1885 0082→1888 0083→1889 0084→1906 0085→1911 0086→1912 0087→1914 0088→1931 0089→1981 0092→2039
0093→2350 0094→2412 0097→2486 0098→2563 0099→2523 0100→2602 0101→2626 0102→2638 0103→2655 0104→2731 0105→2775
0106→2892 0107→2924 0108→3154 0109→3173 0110→3196 0111→3195 0112→3423 0113→3427 0114→3430 0115→3431 0116→3460
0118→3480 0119→3519 0120→3549 0121→3557 0122→3577 0123→3578 0124→3579 0125→3580 0126→3581 0127→3582 0128→3583
0129→3584 0130→3585 0131→3588 0132→3589 0133→3590 0134→3591 0135→3592 0136→3593 0137→3594 0138→3595 0139→3606
0140→3609 0141→3610 0142→3616 0143→3617 0144→3618 0145→3625 0146→3627 0147→3628 0148→3629 0149→3630 0150→3631
0151→3635 0152→3646 0153→3647 0154→3652 0155→3653 0156→3654 0157→3674 0158→3676 0159→3678 0160→3681 0161→3682
0162→3688 0163→3689 0164→3684 0165→3694
```

`0066a` is the agents-words file, `0066d` the delivery-defaults file. Note the order is not kept: 0098 becomes 2563 and
0099 becomes 2523, 0110 and 0111 swap order, and 0164 (3684) now sorts before 0162 (3688). That is the rule working,
not a bug.

## How others do it

- **Rust RFCs**: the author opens the pull request with `0000-my-feature.md`, then renames it to the pull request's
  number ("use the issue number of the PR to rename the file"). Padded to four digits; Rust is still under 10000.
  Source: rust-lang/rfcs README, as read by the research in https://github.com/kamp-us/tea-fabrika/issues/3603.
- **Go proposals**: design docs are named by their tracking issue's number with no padding, so `4238-go12nil.md` sits
  beside `43651-type-parameters.md` in golang/proposal's `design/` folder (same research).
- **Kubernetes KEPs** name each folder by its tracking issue number (`keps/sig-x/NNNN-name`). From memory, not re-read
  for this plan; it only backs "the industry takes a number from the tracker".
- **The rename itself** is the standard way: `git mv`, then a scripted rewrite. No npm package does "renumber records
  and rewrite their mentions"; `git grep` plus one small script is the known way. A Perl one-liner can do the number
  swap but not the Markdown-aware skips below, so the script is TypeScript run by Node (v26 here, which runs `.ts`
  files with no build step).

## Calls I made

1. **The script is scratch, not kept** (85% sure). It lives outside the repo, at `../t3659-scratch/t3659-renumber.ts`
   beside the worktree, and its full text goes in the pull request body in a collapsed block, so any agent that must
   rerun it has it. Why: it runs for this one pull request and its catch-ups, then never again. AGENTS.md allows custom
   tooling only as a kalfa package and only where no tool holds the line
   (0100, which this pull request renames to 2602), and the spec
   is deleting custom checks, not adding them. Cost: a rerun by a later agent copies it from the pull request body.
   If the owner wants it kept, it would go in `@kalfa/records` as a command, about 250 lines plus tests.
2. **Old-log citations are rewritten like any other** (85%). Before pull request 1679 (2026-11-18) the log had other
   numbers, up to about 0280 (`.decisions/0061-resources-are-acquired-in-a-scope.md` and so on). About 380 of the
   2,363 matching lines were written before 1679 (by `git blame`), most of them in `fabrika/` code comments, and they
   already point at the wrong decision. The settled rule says each mention is rewritten, so they move with the number:
   still wrong, and wrong in the same way. 3434 removes the code ones. See Findings.
3. **Lowercase `adr-0110` stays** (85%). It appears only in old branch names in plans (`.../adr-0110-plain-...`). A
   branch name is a fact about history, not a pointer to a file; rewriting it would name a branch that never existed.
   The keyword tier and law L6 are case sensitive for `ADR` for this reason; `decision` matches with either case of
   its first letter.
4. **Plans are rewritten** (90%). They are deleted later by the plans ticket, but the acceptance search is repo-wide
   and runs on this pull request's main.
5. **Merge, never rebase, to catch up** (90%). Merging keeps the three kinds of commit (renames, script, hand) apart,
   so "take main's side and rerun" works file by file.
6. **No new glossary word** (85%). "Kept number" and "batch decision" are words of this plan and the new decision
   only; no code or caller sees them.
7. **`.kalfa/kalfa.toml`'s `ADR-NNNN` placeholder stays.** It is a placeholder, every new number has four digits until
   9999, and lane 3667 edits that file now.

## The shape

The product is a set of file renames and text swaps, plus four hand-written texts. The script is the tool that makes
them. Sketch of the script (scratch, not committed):

```ts
// ../t3659-scratch/t3659-renumber.ts (sketch)
// node t3659-renumber.ts --base origin/main [--dry] [--selftest]

/** One decision file on the base ref that was alone in its first pull request. */
interface Entry {
  readonly old: string; // "0119", the number in its name on the base ref
  readonly next: string; // "3519", its first pull request's number, no padding
  readonly path: string; // its path on the base ref
  readonly stems: ReadonlyArray<string>; // every name it has had, without ".md", from `git log --follow --name-only`
}

interface Map {
  readonly entries: ReadonlyArray<Entry>; // old !== next only
  readonly kept: ReadonlySet<string>; // batch numbers, never touched
  readonly ambiguous: ReadonlySet<string>; // old numbers held by two entries: today only "0066"
}

/** Why the bare tier left a token alone; printed to t3659-skipped.txt for review. */
type Skip =
  | {
      readonly _tag: "Ambiguous";
      readonly path: string;
      readonly line: number;
      readonly text: string;
    }
  | {
      readonly _tag: "CodeSpan" | "Fence";
      readonly path: string;
      readonly line: number;
      readonly text: string;
    }
  | {
      readonly _tag: "ForeignLink";
      readonly path: string;
      readonly line: number;
      readonly text: string;
    }
  | {
      readonly _tag: "DenyPath";
      readonly path: string;
      readonly line: number;
      readonly text: string;
    };
```

Steps, each one safe to run again:

1. **Map.** List `git ls-tree --name-only <base> .kalfa/decisions/`. For each file, run
   `git log --follow --diff-filter=A --format='%H %s' <base> -- <path> | tail -1` and read `(#n)` off the subject. Group
   by `n`. A group of one is an entry; a bigger group is kept. A file with no `(#n)` stops the script with its name.
   `0000-` files on the base are entries too (a draft that landed by mistake is renamed by the same rule). An entry
   whose `old` equals `next` (a file already on the new rule) is dropped.
2. **Assert.** Stop on any of: a `next` below 1000; a `next` that is also an `old` or a kept number; two entries with
   the same `next`; a new stem that equals an old stem. Put plainly: the old set and the new set share no token. Today
   old numbers are 0039 to 0165, all starting with `0`, and new numbers are 1691 to 3694, none starting with `0`, so no
   new number equals, begins with or ends with an old one, and with the token edges below no swap can be matched
   again by a later swap or a rerun.
3. **Rename.** For each entry: old path present and new path absent: `git mv`. Old absent, new present: skip (already
   done). Both present or both absent: stop and print the pair (a merge put content in two places; fix by hand).
4. **Rewrite.** For every tracked text file (`git ls-files -z`, skip a file with a NUL byte), except the keep list and
   the deny list, run one combined regex pass with a callback. Tiers, tried left to right at each position, never
   rescanning replaced text:
   - **Stem tier**, every file type: any stem in the map, longest first,
     `(?<![0-9A-Za-z])(<stems>)(?![0-9A-Za-z-])`, becomes the entry's new stem (`3519-<slug>`). Historic stems map to
     today's new name, so old links to a former slug get fixed too.
   - **Keyword tier**, every file type, code spans and fences included (so frontmatter `status:` lines and backticked
     status lines change): `(?<![0-9A-Za-z/])(ADRs?|[Dd]ecisions?)([ -]+)(N(?:(?:, and |, | and | or |/)N)*)(?![0-9])`
     with `N` = `[0-9]{4}`. Each `N` in the list that is an `old` becomes its `next`; kept and unknown numbers stay.
     `0066` is never swapped here; it goes to the ambiguous report.
   - **Bare tier**: a token `N` that is an `old`, with `(?<![0-9A-Za-z_+.#/\\-])` before it and
     `(?![0-9A-Za-z_-]|\.[0-9])` after it. In Markdown files it skips inline code spans, fenced blocks, and the text of
     a link whose target is a `NNNN-slug` stem not in the map. `0066` goes to the ambiguous report.
5. **Report.** Print `renamed R, swapped S tokens in F files, skipped K`, write `t3659-skipped.txt` (every bare old
   token left, with its reason) and `t3659-0066.txt` (every `0066` token outside a stem), both in the scratch folder.

The lists:

- **Keep list** (never rewritten): `.kalfa/quests/3659-decision-numbers-PLAN.md` (this plan) and
  `.kalfa/decisions/<PR>-*.md` (the new decision).
- **Deny list** (bare tier off; stem and keyword tiers still on): `pnpm-lock.yaml`, `frozen/pnpm-lock.yaml`,
  `kalfa/markdown/**`, `kalfa/records/src/Frontmatter.ts`. In those, `0146` and `0147` are YAML test data (`id: 0146`
  reads as the number 146), and a swap would turn the Frontmatter laws red.

Why the bare tier's edges are what they are, each from a real line in the repo:

| Before the token | Real line it protects                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| `+`              | `U+0085` in `kalfa/codehost` comments                                                                 |
| `#`              | `#0099ff`-style colors, `#NNNN` issue numbers                                                         |
| `-`              | `bip-0039` in a research link; `0001-0107` ranges                                                     |
| `/`              | branch and folder names                                                                               |
| `.`              | version-like `1.0110`                                                                                 |
| After: `-`       | `port-scripts-0113-PLAN.md` (a plan's own file name), ranges, truncated stems such as `0066-agents-…` |

## One value traced: 0119

1. Map: `.kalfa/decisions/0119-<slug>.md` on `origin/main`; its `--follow` first add is "... (#3519)"; no other
   decision came from 3519, so the entry is `0119 → 3519`, stems `[0119-<slug>]`.
2. Assert: 3519 is not an old number, not kept, not taken.
3. Rename: `git mv .kalfa/decisions/0119-<slug>.md .kalfa/decisions/3519-<slug>.md`.
4. Rewrite, `AGENTS.md` line 17: `([0119](./.kalfa/decisions/0119-<slug>.md))`. The stem tier swaps the target to
   `3519-<slug>`; then the bare tier meets `0119` in the link text, whose target is now a known decision, and swaps it.
   Result: `([3519](./.kalfa/decisions/3519-<slug>.md))`.
5. `pnpm-workspace.yaml` line 1, a YAML comment `... workspace ({ADR}-0119).`: keyword tier, becomes `({ADR}-3519)`.
6. `.kalfa/decisions/0002-next-grows-beside-today.md` frontmatter `status: superseded by {ADR}-0119`: keyword tier,
   becomes `{ADR}-3519`. 0002 itself is kept and is not renamed.
7. `stylelint.config.ts` line 2, `... is not read here (0119).`: bare tier, becomes `(3519)`.
8. Rerun: the map comes from `origin/main`, which still says 0119; the old path is gone and the new one is there, so
   the rename is skipped; no `0119` token is left to match; the file is unchanged. `git status` stays clean.

## Laws

Every law is a shell check run after the script, in the worktree, with its output pasted in the pull request. They
are not committed: the product is data (names and text), the script is scratch, and nothing in CI would ever rerun
them. `$OLD` is the `|`-joined list of old numbers from the map minus 0066, `$STEMS` the `|`-joined historic stems,
`$BASE` the `origin/main` commit the script ran against. Kind: "shell" is a check over the repo; "test" is the script's
`--selftest` corpus.

| Id  | Law (prints nothing unless noted)                                                                                                                                                                                                                                                                                                                          | Proves (acceptance line)                                        | Kind  | Plant (wrong rule in the script that turns it red)                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L0  | `node t3659-renumber.ts --selftest` passes: each corpus line in `## Generators` gives its expected output.                                                                                                                                                                                                                                                 | all the text lines below, early                                 | test  | each generator's own plant, below                                                                                                                                                         |
| L1  | `git ls-files .kalfa/decisions \| sed -E 's#.*/([0-9]+)-.*#\1#' \| sort \| uniq -d`                                                                                                                                                                                                                                                                        | the `uniq -d` line; today prints `0066`                         | shell | group by number instead of by pull request, so the two 0066 files stay a batch and keep 0066 (d)                                                                                          |
| L2  | For every file under `.kalfa/decisions/`, `git log --follow --diff-filter=A` gives `(#n)`; group by `n`: each group of one is named `n-...`, each larger group keeps a number at most 0096. The new decision, with no `(#n)` yet, is the one file named `<PR>-`.                                                                                           | alone ones renamed; batches kept                                | shell | read the first add without `--follow`, so 0065 maps to 1812 and 0164 to 3692 (c)                                                                                                          |
| L3  | `git diff --name-status -M $BASE -- .kalfa/decisions` shows only `R100` lines for the 114 entries plus one `A` for `<PR>-...md` before the hand commits, and no line touches a kept file's name                                                                                                                                                            | batches kept; renames are pure                                  | shell | map built over all files, not only groups of one, so 0001 to 0038 get renamed to 1679 (h)                                                                                                 |
| L4  | `git grep -il "next free numbe[r]"`                                                                                                                                                                                                                                                                                                                        | no file says the old phrase                                     | shell | none in the script; it guards the hand edits (the four plans and the two skill texts)                                                                                                     |
| L5  | `git grep -nE "(^\|[^0-9A-Za-z])($STEMS)([^0-9A-Za-z-]\|$)"`                                                                                                                                                                                                                                                                                               | every link by file name is rewritten                            | shell | stem tier knows only today's names, not historic ones, so links to the old 0148 slug stay (c); or the tier runs on `.md` only, so code comments that name a path stay (b)                 |
| L6  | For each `N` in `$OLD` and `0066`: `git grep -nE "([Dd]ecisions?\|ADRs?)[ -]+(([0-9]{4})(, \| and \| or \|, and \|/))*N([^0-9]\|$)"`                                                                                                                                                                                                                       | no `{decision} N` / `{ADR}-N` left, status lines included       | shell | keyword tier swaps only the first number of a list (e); or skips frontmatter and code spans (g)                                                                                           |
| L7  | `git grep -nP "(?<![0-9A-Za-z_+.#/\\\\-])($OLD\|0066)(?![0-9A-Za-z_-]\|\.[0-9])" -- . ':!.kalfa/quests/3659-decision-numbers-PLAN.md' ':!.kalfa/decisions/<PR>-*'` prints the same lines as `t3659-skipped.txt`, and the builder reads every one and marks it a non-decision token, a range, a link to an old-log file, or a fixture (reviewed, not empty) | the rest of "every mention rewritten"                           | shell | bare tier off, so hundreds of `(0162)`-style mentions are left (f); or code spans not skipped, so `resolve 0146` in an old-log example changes (i)                                        |
| L8  | `node t3659-links.mjs` (every Markdown link whose target is `NNNN-slug.md` under a `decisions/` folder resolves to a file) prints exactly the 34 broken links it prints on `$BASE`, and none of them names a number or stem in the map                                                                                                                     | every link points at the renamed file                           | shell | stem tier rewrites the target but a relative link into another folder is matched by `.md$` only (a)                                                                                       |
| L9  | For each kept number `K`, `git grep -cP "(?<![0-9])K(?![0-9])"` summed over the repo is the same on `$BASE` and on HEAD, the keep list left out                                                                                                                                                                                                            | batches keep their numbers in text too                          | shell | keyword tier swaps every number in a list, kept ones too, so `0040 and 0047` becomes `1694 and 1712` (e, h)                                                                               |
| L10 | Swap-only: `git diff -U0 --word-diff=porcelain --word-diff-regex='[0-9A-Za-z_-]+' $BASE` over every file not on the hand list shows only removed words that are an old number or stem and added words that are its own new number or stem                                                                                                                  | the script changed nothing but numbers                          | shell | callback returns a wrong entry for a stem (maps by position, not by name), so 0098's slug gets 0099's number (a)                                                                          |
| L11 | Canaries equal on `$BASE` and HEAD: `git grep -c` of `U+0085`, `bip-0039`, `"0146"`, `id: 0146`, `0001-0107`, `adr-0110`, `port-scripts-0113-PLAN`                                                                                                                                                                                                         | non-decision tokens untouched                                   | shell | drop `+`, `-` or `/` from the bare tier's left edge, or drop the deny list (i)                                                                                                            |
| L12 | Rerun: run the script a second time; it prints `renamed 0, swapped 0` and `git status --porcelain` is empty. Then plant: append the line `See {decision} 0099 and (0162).` (with the real word) to a scratch copy of `AGENTS.md`, rerun, and only that line changes, to 2523 and 3688                                                                      | the rerun after catch-up is correct                             | shell | rename step `git mv`s without checking the new path, so a rerun fails; or the map is read from the worktree, not `origin/main`, so a rerun finds no entries and leaves fresh mentions (m) |
| L13 | No clash check: `git diff $BASE -- .github package.json turbo.json kalfa/quality '**/oxlint*' '**/package.json'` passes L10 (number swaps only) and adds no file                                                                                                                                                                                           | "no clash check is added"                                       | shell | none in the script; it guards the hand commits                                                                                                                                            |
| L14 | `git ls-files .kalfa/decisions \| grep '/0000-'` prints nothing; the new decision's name starts with `<PR>-`; `git grep -n "0000-<slug>.md"` finds the rule in both `.agents/skills/adr/SKILL.md` and `.agents/skills/domain-modeling/ADR-FORMAT.md`                                                                                                       | the rule is stated; the record takes this pull request's number | shell | none in the script; it guards the hand edits                                                                                                                                              |

Then the repo's own checks: `pnpm format` (should change nothing: every swap keeps four digits, so no line moves),
`pnpm lint` (code files changed), `nice -n 15 pnpm exec turbo run test typecheck --affected`, and `pnpm check`. Code
comments change in about 270 files, so `--affected` reaches nearly every package: expect a near-full run.

L10 also hands the builder the list of changed lines in code files that are not comments: `git diff -U0 $BASE -- '*.ts'
'*.tsx' '*.mjs' '*.yaml' | rg '^\+' | rg -v '^\+\s*(//|\*|/\*|#)'`. Each line in it is read by hand. Today it holds
test titles such as `"0140 bound: ..."` in `fabrika/apps/fabrika/src/door.integration.test.ts`, which are decision
citations and may change.

## Generators

Not generated at random: the script runs once over the real repo, which is the input. Each class gets real lines from
the repo in the `--selftest` corpus (L0), so a plant shows up before the script touches the repo, and the shell laws
then check the whole repo.

- **(a)** A Markdown link by file name, relative, from another folder: `[0098](../../../.kalfa/decisions/0098-<slug>.md)`
  in `.agents/skills/review/SKILL.md`; and from inside `decisions/`: `[0144](0144-<slug>.md)`.
- **(b)** A repo-relative path outside link syntax, in a code comment or backticks: `.kalfa/decisions/0099-<slug>.md`.
- **(c)** A historic stem: the old 0148 slug (`0148-a-run-names-...`), the 0064 name of today's 0065
  (`0064-program-processes-...`), the 0161 name of today's 0164 (`0161-a-script-must-...`).
- **(d)** The two 0066 files: each stem maps exactly (1815, 1819); bare and keyword `0066` land in `t3659-0066.txt`.
- **(e)** A keyword list mixing kept and alone numbers: `{decision}s 0040 and 0047`, `{decision}s 0098, 0099 and 0100`,
  `{decision} 0099's`.
- **(f)** Bare citations: `(0162)`, `(0145, 0157)`, `[0119](...)` link text, `0161 changed.`, test title `"0140 bound:`.
- **(g)** A frontmatter status line, `status: amended by {ADR}-0120`, and the same inside backticks.
- **(h)** Kept numbers next to alone ones: `(0052, 0065)`, `0040 and 0047`; and the kept files' own names.
- **(i)** Tokens that are not decisions: `U+0085`, `#0099ff`, `bip-0039`, `id: 0146` and `"0146"` under the deny list,
  `0001-0107` ranges, `.../adr-0110-plain-...` branch names, `port-scripts-0113-PLAN.md`, and the old-log example
  `resolve 0146` inside a code span in `.kalfa/guidelines/practice/rules-and-records.md`, and its
  `[0162](0162-<old-log slug>.md)` link to a file that never existed under that name in this log.
- **(k)** Numbers of deleted decisions: 0021, 0036, 0044, 0117 stay as written.
- **(l)** The keep list: this plan and the new decision are byte-for-byte unchanged.
- **(m)** A rerun: text already swapped, plus one fresh old mention, plus a decision file on `origin/main` that is not
  yet renamed. Only the fresh parts change.

## The hand edits

### `.agents/skills/adr/SKILL.md`

Replace the first paragraph's naming and the last line. Draft:

```md
Decisions live in `.kalfa/decisions/`, one file each, named by the number of the pull request that adds it:
`3712-slug.md`. Numbers 0001 to 0096 are older; they came in batches and keep their numbers. ...

Draft a new decision as `.kalfa/decisions/0000-<slug>.md`. Once its pull request is open, rename it with `git mv` to
the pull request's number, written as GitHub gives it, with no extra zeros, and push again. If the pull request is
already open when you write the file, use its number from the start. One decision per docs pull request: a pull
request that would add two is split, so no two decisions share a number.
```

### `.agents/skills/domain-modeling/ADR-FORMAT.md`

First line becomes "ADRs live in `.kalfa/decisions/`, each named by the number of the pull request that adds it:
`3712-slug.md`." The `## Numbering` section becomes:

```md
## Numbering

Draft the file as `0000-slug.md`. Once its pull request is open, rename it with `git mv` to the pull request's number,
with no extra zeros: `3712-slug.md`, not `03712-slug.md`. One ADR per docs pull request, so two ADRs never share a
number, and nothing checks for a clash.
```

### The new decision

Commit it as `.kalfa/decisions/0000-a-decision-takes-the-number-of-the-pull-request-that-adds-it.md`, then `git mv` it
to `<PR>-...` in the next commit, so the rule is shown working. It must not name an old number in the `{decision} N` or
`{ADR}-N` form, nor hold the phrase L4 searches for. Draft:

```md
# A decision takes the number of the pull request that adds it

Two branches each took the next unused number and landed decisions with the same one: two files were numbered 0066,
and clashes at 0064 and 0161 were fixed by hand. We decided that a decision's number is its pull request's number,
taken from GitHub once the pull request is open: draft as `0000-slug.md`, then `git mv` to the number, with no extra
zeros. One decision per docs pull request keeps numbers apart, so nothing checks for a clash. The 114 older decisions
that were alone in their first pull request took that number too; the 48 that came in batches keep 0001 to 0096,
since one pull request number cannot name several. This is why numbers jump from 0096 into the thousands.

## Considered Options

- A check on the merge queue over hand-picked numbers: keeps "the Nth decision" but adds a custom check and leaves the
  race.
- The number alone as the file name (`0139.md`), so git refuses a clash: a name stops saying what the decision is.
- Five digits with zeros in front: nobody does it, and "03613" reads oddly.
- Made-up numbers for the batch decisions.

## Consequences

- Rust names RFCs the same way; Go's proposals show what comes past 9999: no padding, and a plain listing is no longer
  in age order.
- Issues, pull requests and commit messages keep the old numbers and cannot be rewritten. `kalfa records search`
  shows a renamed file's old path among deleted records, so an old number still leads to its file.
- When we leave GitHub, the number comes from whatever numbers a pull request then.
```

The last two Consequences lines depend on 3667 (search) and 0101 (leaving GitHub); keep them as they are true of the
rule, whichever lands first.

### The old phrase in four plans

`.kalfa/quests/2913-lister-stop-law-PLAN.md` line 267, `.kalfa/quests/kalfa-ledger-2900-PLAN.md` line 294,
`.kalfa/quests/t2530-config-unknown-key-PLAN.md` line 57, `.kalfa/quests/3502-PLAN.md` line 233. Reword each to say
the same fact without the phrase ("takes a number of its own", "Numbers then: ..."). The two skill texts lose it with
their rewrite.

### The 0066 mentions

21 tokens today, listed by `t3659-0066.txt`: 5 outside plans (0093's and 0113's decision files, the glossary map, and
two in `.kalfa/research/review-and-merge-gates.md`), 16 in plans. Read each and write 1815 (agents words: harness
session, summoned agent is glue) or 1819 (delivery defaults follow GitHub then Gerrit), in the keyword form. One that
cannot be told apart is written "1815 or 1819" and listed in the pull request.

## Catching up while two lanes edit Markdown

Lanes 3662 and 3667 change `AGENTS.md`, skills, the designing guideline and plans right now. This branch touches about
760 files, so conflicts are likely. Do not merge by hand. Each time, and once more right before `gh pr merge --auto`:

1. `git config --global rerere.enabled true` and `rerere.autoupdate true` (once per machine).
2. `git fetch origin && git merge origin/main`. Never rebase.
3. For each conflicted path:
   - on the hand list (the two skill files, the new decision, the four plans, the files with 0066 fixes, this plan):
     merge by hand;
   - a renamed decision that main also edited (a rename/modify conflict): put main's text at the new path,
     `git show origin/main:<old path> > <new path>`, and `git rm --cached <old path>` if it came back;
   - anything else: `git checkout --theirs -- <path>` (main's side), since every change this branch made there is a
     function of the text and the map.
4. Run the script again with `--base origin/main`. It renames any decision that landed on main with an old-style
   number since the last run (the 3604 rule: "a decision that lands with a hand-picked number before the build is
   renamed by the same rule"), swaps the fresh mentions, and lists fresh 0066 tokens. A decision that landed already
   named by its pull request has `old` equal to `next` and is left alone.
5. Run L1 to L14 again, and commit as "Rerun the renumbering after main".

Why a rerun is correct: the map only grows from main's history, the rename step skips done work, no new number is an
old one, and the rewrite is a pure function of a file's text, so running it on main's version gives what a perfect
hand merge would.

After merge, the lead runs L1 and L6 once on main. A pull request that raced this one and landed an old-style mention
or number gets a follow-up pull request with the same script; no check is added, by the rule.

## Files

| Files                                                                                   | Change                                          | Product lines expected                 |
| --------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------- |
| 114 files in `.kalfa/decisions/`                                                        | `git mv` to the new number (pure renames)       | 0 (names only)                         |
| about 760 tracked text files, `frozen/` and plans included                              | number and stem swaps by the script             | about 2,400 lines changed, same width  |
| `.agents/skills/adr/SKILL.md`                                                           | the rule                                        | about 8                                |
| `.agents/skills/domain-modeling/ADR-FORMAT.md`                                          | first line and `## Numbering`                   | about 6                                |
| `.kalfa/decisions/<PR>-a-decision-takes-the-number-of-the-pull-request-that-adds-it.md` | new decision                                    | about 30                               |
| four plans in `.kalfa/quests/`                                                          | the old phrase reworded                         | 4                                      |
| files holding a `0066` token                                                            | hand-resolved                                   | about 21                               |
| `../t3659-scratch/` (outside the repo)                                                  | `t3659-renumber.ts`, `t3659-links.mjs`, reports | 0 committed (about 250 lines, scratch) |

## Size

One pull request. It cannot be split: renames without the rewrite break links, and a rewrite without renames points at
files that do not exist. The commits, in order:

1. Renames only (`git mv`, every one `R100`), so git and `--follow` see clean renames.
2. The script's rewrite, after L0 and L1 to L11 pass.
3. Hand edits: the two skill texts, the four plans, the 0066 tokens. Then L4, L6, L7 again.
4. The new decision as `0000-...`, then its `git mv` to `<PR>-...`. L14.
5. One "Rerun the renumbering after main" commit per catch-up, the last one right before queueing.

About 4 to 5 agent hours: 1.5 for the script and its selftest, 1.5 to read the L7 list and the non-comment code lines,
0.5 for hand edits, the rest for checks and CI. CI on this pull request is close to a full run, since comments change
in almost every package.

## What this cannot tell us

- Whether the bare tier's skip list catches every non-decision token. L11 covers the kinds found today; L7's reviewed
  list is the backstop, and it is only as good as the read.
- Old-log citations (before pull request 1679) stay wrong after the swap, as they are now. Only 3434 fixes those, and
  only in code.
- Anything landed after the last catch-up and before the merge queue builds this pull request. The post-merge L1 and
  L6 run on main is the only catch.
- Old issues, pull requests and commit messages keep the old numbers.

## Findings

Outside this ticket, with proof; not fixed here.

1. **Clashes happened three times, not once.** Besides the 0066 pair, a second 0064 was fixed by hand in pull request
   1812 (commit `95d7b776f`, "two files held 0064"), and a second 0161 in 3692 (commit `8aa76278b`). The research in
   3603 counted one landed clash; the rule still covers all three.
2. **Code and plans cite the pre-1679 log.** About 380 of the 2,363 lines with an old-number token were last written
   before pull request 1679 (`git blame` over every hit), 216 of them in `fabrika/`. Example:
   `fabrika/apps/fabrika/e2e/reload.test-support.ts` line 5 cites 0061 for "acquired in a scope", which was
   `.decisions/0061-resources-are-acquired-in-a-scope.md` in the old log; today's 0061 is CI keeping builds on the
   Ledger. 3434 names the same rot for 0083. The swap keeps them equally wrong.
3. **34 links to decision files are broken on main**, none to a renamed number: plans that link
   `../../../.kalfa/decisions/...` one folder too deep (for example `.kalfa/quests/t953-PLAN.md`), and old-log examples
   in `.kalfa/guidelines/practice/rules-and-records.md` line 89 and `.kalfa/quests/rules-and-records-build-PLAN.md`.
   The lychee ticket finds these.
4. `.kalfa/patterns/effect-differences-say-why.md` line 49 reads "A decision number such as `` (as": an empty code
   span, left by an earlier cleanup.
5. `.agents/skills/lead/SKILL.md` line 62 says a decision is written "in the pull request of the work it belongs to",
   while the adr skill says "one decision, one docs pull request". The two read as different rules.

## Unresolved questions

None for the owner. For the lead:

- Script kept as a `@kalfa/records` command instead of scratch? Lean no.
- OK that plans get rewritten though the plans ticket deletes them later? Lean yes.
