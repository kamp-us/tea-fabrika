# Plan: make `@kalfa/markdown`'s three slow test files fast (ticket 2813)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2813, part of https://github.com/kamp-us/tea-fabrika/issues/2507.
Package: `kalfa/markdown`, today's tooling. Installed: Vitest with `@effect/vitest` 4.1.3, Effect 4.1.3, yaml 2.9.1,
mdast-util-from-markdown as locked.

**The answer.** Two checks inside the tests redo work, and two of them are cut first. Then each file is split by law
group, as https://github.com/kamp-us/tea-fabrika/pull/2755 did. No law's claim, title, run count, `PARTS` split, seed
or time limit changes. No product code changes.

1. F2's `anchored` check reads the whole YAML text through yaml's `parseDocument` just to ask "is there an anchor or
   alias?". yaml's own lexer answers the same question at about a quarter of the cost. F2 goes from about 12.6 s to
   about 7 s. How sure I am that it finds every anchor and alias the old check finds: 97% (see "The anchor check").
2. M3's `withoutPosition` builds a new Schema decoder on every call. Building it once saves about 10% of M3, about 2 s.
   The answer is the same function: 99% sure.
3. The splits: `Frontmatter.test.ts` into five files, `Frontmatter.set.test.ts` into five, `Markdown.test.ts` into
   three. The largest file is about 14.5 s local, so about 21 s median on CI.

Every other slow law the brief names was checked for repeated work, and its time is the code under test. The table
under "Repeated work" has the numbers.

## What is measured

The lead's times, the three files run together with `--reporter=verbose`, in s. I ran `Frontmatter.set.test.ts` alone
once on this box (61.4 s) and got the same per-law times within 15%, so the numbers below take mine for the set file,
where they give each E3 law alone.

| File                      | Local sum s | CI median s | CI max s | CI median / local |
| ------------------------- | ----------: | ----------: | -------: | ----------------: |
| `Frontmatter.test.ts`     |        66.4 |        96.5 |    144.3 |              1.45 |
| `Frontmatter.set.test.ts` |        61.1 |        87.2 |    128.9 |              1.43 |
| `Markdown.test.ts`        |        41.6 |        50.8 |     74.8 |              1.22 |

CI's max is about 1.5 times its median in all three. So a file stays under 30 s at CI's max when it is under about 14 s
local, and under 30 s median when it is under about 20 s local. The plan aims at 15 s local or less for every file.

Per law, local s:

- `Frontmatter.test.ts`: F1 under S1 over the data 10.5, F1 under S1 over the bodies 8.0, F1 under S2 2.5, S3 0.9,
  S4 9.0, S5 0.9, F1 pinned 0.1; F2 12.6, F3 0.3, F4 1.8, F5 2.3, F6 9.4, F7 0.6, F11 7.3; F8, F9, F10, F12, F13 under 0.1.
- `Frontmatter.set.test.ts`: E1 0.03; E2 over classes a to l 4.7, 0.6, 0.5; m to p 1.0, 0.4, 0.3; q to v 2.5, 0.4, 0.4;
  E3 over a to l 1.9, 2.0, 1.6; m to p 0.4, 0.5, 0.5; q to v 1.4, 1.4, 1.5; E3 under S2, S3, S5 1.0; pinned 0.16;
  E4 3.6, 3.2, 3.4; E5 5.9; E6 3.8, 3.9, 3.6; E7 3.5; E8 0.2; E9 6.6.
- `Markdown.test.ts`: M1 5.5; M3 e 3.5, f 6.6, g 6.4, h 5.0; M4 1.3; M5 1.5; M6 11.8; M2 and M7 under 0.1.

## Repeated work

I looked at every slow law before planning a split. I measured with a scratch script outside the repo (not kept),
which imports the test support files and runs the same calls the laws make, over the first 20 or 30 runs of seed 119120.

| Law    | Where its time goes                                                                                                                                                                                | Repeated work?                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| F2     | Per 20 runs: `write` 0.45 s, the `anchored` check 0.90 s (yaml's `parseDocument`), everything else under 0.05 s.                                                                                   | Yes: the check composes a whole YAML document to look for one kind of token. Cut, see below. |
| F1     | A `write` then a `read` per variant: the round trip is the claim.                                                                                                                                  | No.                                                                                          |
| F6     | Per 20 runs: the 122 `read` calls 1.03 s (the alias bomb 0.15 s of it), building the cases 0.16 s.                                                                                                 | No.                                                                                          |
| F11    | Per 20 runs: `write` 0.45 s, the CRLF `read` 1.06 s. Both are the claim.                                                                                                                           | No.                                                                                          |
| M3     | Per 30 runs, four classes: `Markdown.parse` 2.77 s, `withoutPosition` 0.37 s, of which 0.22 s is building `Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))` again on each call. | Yes, small. Cut, see below.                                                                  |
| M6     | Per 30 runs: `Markdown.parse` 1.11 s, `locate` 0.05 s.                                                                                                                                             | No. A line table for `locate` would save nothing worth a change.                             |
| E5     | Its `set` calls, two per case; the cases differ in values, so `setOnce`'s answers from E2 do not apply.                                                                                            | No.                                                                                          |
| E9     | One `set` on a fixed grid file per run.                                                                                                                                                            | Not in the test code. See `## Findings`, 2.                                                  |
| E2, E3 | `setOnce` already shares each `set` answer between E2 and E3 within a file.                                                                                                                        | Already cut. The split must keep it working: see "The set file".                             |

The long fixed pieces (`wide`) cost 20% to 25% of F2's and F11's work (`dataVariants(run.seeds, false)` against the
default `true`). That is not cut here, since it changes which data a run draws. See `## Findings`, 1.

## How others do it

- **A file is the unit a test runner spreads over workers.** Vitest runs the tests in one file one after another in one
  worker, and runs files in parallel (`fileParallelism`, on by default). `--shard` also splits by file. Jest does the
  same. This was read for the QuotaRunner split (`.kalfa/quests/2462-quota-runner-split-PLAN.md`, "How others do it")
  against the same Vitest.
- **This repo did it already.** https://github.com/kamp-us/tea-fabrika/pull/2755 split `QuotaRunner.test.ts` into four
  group files over one shared `*.test-support.ts`. The sibling plan for `kalfa/config`
  (`.kalfa/quests/kalfa-config-disk-test-speed-PLAN.md` on branch `fabrikalfa/config-disk-test-speed`) does the same with
  plain files, one `it.effect.prop` per law, and no group machinery. I follow it: a lost law shows as a missing title,
  which law T1 catches.
- **This package's shape.** Shared test parts live in a `*.test-support.ts` beside the tests (decision
  [0098](../decisions/0098-each-package-owns-its-own-parts.md)). A file over 1,000 lines needs a lint exception, and
  `Frontmatter.set.test-support.ts` already has one at 1,507 that this plan must not grow.
- **yaml reads in three stages.** yaml's `parseDocument` runs its `Lexer`, then its `Parser` (a token tree, the "CST"),
  then its `Composer`, which builds the nodes. yaml exports each stage (`Lexer` and `CST` from `yaml`, read in
  `dist/index.d.ts` of 2.9.1). A question about which tokens a text holds is the lexer's to answer.
- **Build a decoder once.** `Schema.decodeUnknownSync(schema)` returns a function. Effect code builds it once, at module
  level, as this package's `Frontmatter.ts` does with `toJson`.

## The anchor check

F2 claims the written YAML holds no anchor and no alias. Today's check, in `Frontmatter.test.ts` near line 196:

```ts
const anchored = (yaml: string): boolean => {
  let found = false;
  visit(parseDocument(yaml, { version: "1.2", schema: "core" }), {
    Node(_key, node) {
      if (isAlias(node) || ((isScalar(node) || isCollection(node)) && node.anchor !== undefined))
        found = true;
    },
  });
  return found;
};
```

The new check, sketch:

```ts
import { CST, Lexer } from "yaml";

// Whether YAML text holds an anchor or an alias, from yaml's own lexer. Every anchor and alias yaml's reading makes comes
// from a lexeme of that type; the lexeme right after a scalar mark is that scalar's own text, never one of them.
const anchored = (yaml: string): boolean => {
  let scalar = false;

  for (const lexeme of new Lexer().lex(yaml)) {
    if (scalar) {
      scalar = false;
      continue;
    }

    const type = CST.tokenType(lexeme);

    if (type === "scalar") {
      scalar = true;
    } else if (type === "anchor" || type === "alias") {
      return true;
    }
  }

  return false;
};
```

Why it finds every anchor and alias the old check finds, read from yaml 2.9.1's source:

1. The composer sets `node.anchor` in only three places (`dist/compose/compose-node.js` lines 28, 36 and 85), each
   from a props token of type `anchor` (`resolve-props.js` line 71). It makes an `Alias` in only one place (line 98),
   from a token of type `alias` (line 17). (`doc/anchors.js` and `doc/createNode.js` also make them, but only when a
   document is built from JS data, not when text is read.)
2. The parser gives each lexeme the type `CST.tokenType(lexeme)`, except the one lexeme after a scalar mark, which it
   takes as that scalar's text (`dist/parse/parser.js`, `next`, lines 176 to 198). It never makes a token type of its
   own for an anchor or an alias.
3. So every anchor or alias in the composed document comes from a lexeme the new check sees as one. The new check can
   only find more: an anchor in a second document, which `parseDocument` does not compose, or one the parser puts in an
   error token. For "no anchor was written", finding more is the stronger claim, and `write` makes one document
   (F2 already fails on any `...` line).

The skip after a scalar mark matters: `|\n&x\n` lexes as `["|", "\n", <scalar mark>, "&x\n"]`, a block scalar whose
text starts with `&`. Without the skip the check would call it anchored.

What I ran, in the scratch script: the old and new checks on all 720 texts F2 writes in its first 20 runs, plus 23
planted texts. They agree on all but one: `a: 1\n...\nb: &z 2\n`, where only the new check sees the anchor in the second
document. Cost on the 720 texts (8.2 MB): `parseDocument` 0.90 s, the lexer 0.24 s. A walk over the parser's token
tree, the other way I tried, took 0.48 s and gave the same answers.

How sure: 97%. The doubt is a yaml version whose lexer splits anchors differently; law T4 is there for that.

## The shape

### `Frontmatter.test.ts` into five files

Each law body moves byte for byte, but for `anchored`.

| File                          | Laws                                                                        | What they claim                                                                   | Local s |
| ----------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------: |
| `Frontmatter.test.ts` (stays) | F1 under S1 over the data variants, F1 pinned over the wide pieces, F9, F10 | write then read gives the data back under S1, and the readings this change states |    10.6 |
| `Frontmatter.split.test.ts`   | F1 under S1 over the bodies, F3, F4                                         | the body comes back byte for byte, the one split, and a file with no frontmatter  |    10.1 |
| `Frontmatter.shapes.test.ts`  | F1 under S2, S3 and S3 date, S4, S5                                         | write then read gives the data back under each other shape                        |    13.3 |
| `Frontmatter.form.test.ts`    | F2, F11, F12, T4 (new)                                                      | the file's form, line ends that do not change data, and the span                  |    14.3 |
| `Frontmatter.refused.test.ts` | F5, F6, F7, F8, F13                                                         | what read and write refuse, and that refusing prints nothing                      |    12.3 |

F1 is six laws and 31.9 s, so it cannot sit in one file. It splits by shape, and each file's head names which F1 laws
it holds. F2 at about 7 s is my estimate: 12.6 less the old check's 7.5 (the lead's profile) plus the lexer's quarter.

A new `Frontmatter.checks.test-support.ts` takes what two or more of these files read, moved from today's test file:
`runs`, `GROUPS`, `tagOrReason`, `at`, `missing`, `labeled`, `writeOk`, `roundTrip`, `Variant`, `BODY_ONLY`, `SHAPES`
and `inShape`. What only one file reads stays in it: `dataS1` (main), `bodiesS1` (split), `FENCES` and `anchored`
(form), `failed` (refused). About 120 lines. It does not go into `Frontmatter.test-support.ts`, which is 876 lines and
holds the generators.

### `Frontmatter.set.test.ts` into five files

| File                              | Laws                                                                               | What they claim                                                                               | Local s |
| --------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------: |
| `Frontmatter.set.test.ts` (stays) | E1, E2 and E3 over classes a to l (six laws), E2 and E3 pinned over the wide cases | the ticket's file, and every other byte kept and reading back, for the old forms              |    11.4 |
| `Frontmatter.set.values.test.ts`  | E2 and E3 over classes m to p and q to v (twelve laws), E3 under S2, S3 and S5     | the same two claims for the styled and side files and the new values, and under typed Schemas |    11.9 |
| `Frontmatter.set.body.test.ts`    | E4 (three parts), E7, E8                                                           | the body byte for byte, a refusal gives no text, and the span                                 |    14.0 |
| `Frontmatter.set.lines.test.ts`   | E6 (three parts)                                                                   | line breaks                                                                                   |    11.3 |
| `Frontmatter.set.written.test.ts` | E5, E9                                                                             | values that change nothing give the same text, and how a new value is written                 |    12.5 |

**E2 and E3 of one class group stay in one file, E2 first.** `setOnce` in `Frontmatter.set.test-support.ts` keeps each
`set` answer in a module-level map, and Vitest gives each file its own module (`isolate` is on by default). Today E3
reads E2's answers: E2's first part of a group pays for the `set` calls, and E3 pays only for its `read`. With E2 and E3
in different files, E3 would pay again, about 8 s more. Each file picks its groups from `Support.CASE_GROUPS` by
position: `.slice(0, 1)` in the main file, `.slice(1)` in the values file, so the titles stay as they are.

A new `Frontmatter.set.checks.test-support.ts` takes what two or more files read: `runs`, `PARTS` with its comment word
for word, `Failure`, `tagOrReason`, `labeled`, `answerFrontmatter`, `short`, `keepsBytes` and `readsBack`. About 110
lines. What one file reads stays in it: `OLD_AND_VALUES` (main), `hasLoneLineFeed` (lines), `nonEmptyCollection` and
`leading` (written). `Frontmatter.set.test-support.ts` does not change at all, so its 1,507-line exception stays as it is.

### `Markdown.test.ts` into three files

| File                       | Laws                   | What they claim                                                                                         | Local s |
| -------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------- | ------: |
| `Markdown.test.ts` (stays) | M1, M2, M3 e, M3 f, M7 | any text is a document, a body not a file, strong and emphasis and lists typed two ways, GitHub's parts |    14.5 |
| `Markdown.blocks.test.ts`  | M3 g, M3 h, M4, M5     | headings and code typed two ways, code is code, and the first title                                     |    13.0 |
| `Markdown.places.test.ts`  | M6                     | a part's place in the file                                                                              |    11.8 |

M3 is already one law per class ("Each class is a law of its own"), so its four laws can sit in two files; each file
loops over its own classes, `["e", "f"] as const` and `["g", "h"] as const`, typed as `Support.PairClass`. The M3 times
are after the decoder fix (about 10% off each).

`short`, `firstTitle` and `runs` move into `Markdown.test-support.ts` (956 lines, about 968 after). `partTypes` stays
in `Markdown.test.ts`; only M1 and M7 read it.

The decoder fix, in `Markdown.test-support.ts`:

```ts
const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

export const withoutPosition = (document: Root): typeof Schema.JsonObject.Type =>
  fromJson(
    JSON.stringify(document, (key, value: Base.Json) => (key === "position" ? undefined : value)),
  );
```

The scratch run compared the old function with this one on every M3 document of 30 runs: no difference.

### File heads

Each test file opens with a short head: the ticket the laws came from (1926, 1927 or 1928), that the laws run in several
files by law group so each runs in its own worker (ticket 2813), which file holds which laws, and, where today's head
says it, that each plant is one wrong rule run once by hand and never kept. Today's head paragraphs that describe all
files of a group ("Every property law takes one `run`...") move into the new checks support files' heads.

**No head may name the repo, its home folder or a plan path.** Law P2 in `Package.test.ts` fails when any file in the
package holds `fabrika`, `kampus`, `kamp-us` or `.kalfa/`. So a head cites ticket numbers only, not
`.kalfa/quests/...`, unlike the sibling plan's sketch.

## One value traced through

E3 over classes q to v, part 2 of 3:

1. Vitest picks up `src/Frontmatter.set.values.test.ts` (the `test` script excludes only `integration`, `visual` and
   `repo` names) and gives it a worker of its own.
2. The setup file gives it a fresh home and the seed 119120, as before.
3. The file registers, in order, E2 for m to p (three parts), E2 for q to v (three parts), E3 for m to p, E3 for q to v,
   then E3 under S2, S3 and S5: thirteen tests, with today's titles.
4. E2 for q to v, part 1, runs 100 runs. For each case, `setOnce` calls `Frontmatter.set` and keeps the answer in this
   file's `answered` map.
5. E3 for q to v, part 2, runs the same 100 runs (the seed is the same). `readsBack` asks `setOnce` for each case: the
   answer is in the map, so it only reads it back with `Frontmatter.read` and compares, as today.
6. The file ends in about 12 s local, while the other twelve files of the package run beside it.

## Laws

No product code changes, so no new behavior needs a plant. These laws hold the move and the two check swaps.

| Id  | Kind                                                   | Law                                                                                                                                                                                                                                                                                                                                                                                                                        | Generated inputs                                                                                                                                                                         | Plant (what turns it red)                                                                                                                                   |
| --- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | test, one-time, not committed                          | The 60 titles of today's three files on main (19 + 31 + 10) equal the titles across the 13 new files less T4, each once, all passing. `vitest run --reporter=json` on main's three files and on the new ones; sorted lists equal.                                                                                                                                                                                          | No: two fixed lists.                                                                                                                                                                     | Leave F1 under S4 out of the shapes file: 59, red. Loop M3 over `["e"]` in the main file: 59, red. Put E3 for m to p in both set files: a title twice, red. |
| T2  | lint, `max-lines` (oxlint, 1,000)                      | Every new or changed file is under 1,000 lines, with no new exception, and `Frontmatter.set.test-support.ts` has no changed line.                                                                                                                                                                                                                                                                                          | No: lint reads the files.                                                                                                                                                                | Move the set checks into `Frontmatter.set.test-support.ts`: over 1,507, `pnpm lint` red.                                                                    |
| T3  | review, by eye                                         | Every law body, plant comment, helper, `runs(...)` count and `PARTS` moves unchanged. `git diff -w --color-moved=dimmed-zebra origin/main` shows each as moved. The only changed lines: imports, `export`, file heads, the group lists in the E2, E3 and M3 loops, `anchored`'s body, `withoutPosition`'s decoder, and T4.                                                                                                 | No: a diff check.                                                                                                                                                                        | Change F6's `runs(200)` to `runs(150)` while moving it: shows as changed, review red.                                                                       |
| T4  | test, committed, pinned, in `Frontmatter.form.test.ts` | "pinned: F2's anchor check finds every anchor and alias yaml's reading makes, and none in text": for each planted text, `anchored` equals whether `parseDocument`'s nodes hold an anchor or alias (today's check, kept here as the reference).                                                                                                                                                                             | No: fixed texts, one per place an anchor, an alias or a look-alike can sit, since each is a kind of token, not a range of values. F2's own 200 runs drive the check over generated data. | Look only for `alias`: `a: &x 1` red. Drop the skip after a scalar mark: `\|\n&x\n` red. Use `yaml.includes("&")`: `a: '&x'` red.                           |
| T5  | test, plants rerun once                                | F2 still goes red under its own plant: leave `aliasDuplicateObjects` at yaml's default, so class (s) writes `&a1` and `*a1`. M3 g still goes red under its plant: an exit handler on headings that keeps the typed mark.                                                                                                                                                                                                   | The laws' own generators.                                                                                                                                                                | Each named plant is the plant.                                                                                                                              |
| T6  | test, plants rerun once                                | One plant per new file, from the plant comments already written, each run once, seen red, undone: split, F3's `line.trim()`; shapes, F1's "write under failsafe"; refused, F5's `logLevel: "silent"`; set values, E3's "put new keys at column 0" (m); set body, E4's "last fence"; set lines, E6's "write `\n`"; set written, E5's "edit every key"; blocks, M4's `codeFenced` off; places, M6's "turn `\r\n` into `\n`". | The laws' own generators.                                                                                                                                                                | Each named plant is the plant.                                                                                                                              |
| T7  | measure, in the done-when                              | Each file's time, local, all package files run together (`nice -n 15 pnpm exec vitest run --reporter=verbose` in `kalfa/markdown`, the `test` script's excludes). Each is under 17 s; the PR body has before and after per file.                                                                                                                                                                                           | No: a time.                                                                                                                                                                              | Keep E2 and E3 for q to v in different files: E3 for q to v grows by about 3 s, and so does its file.                                                       |

T4's planted texts, sketch: with an anchor or alias, `a: &x 1\nb: *x\n`, `a: &x\n`, `&k key: 1\n`,
`? &k [a]\n: 1\n`, `a: [&x 1, *x]\n`, `a: {&k b: 1}\n`, `a: !!str &x b\n`, `a: &x !!str b\n`, `- &x a\n- *x\n`,
`a: &x |\n  text\n`, `&top\na: 1\n`, and the alias bomb from `Support.UNREAD`; with none, `a: '&x'\n`, `a: "*x"\n`,
`a: x&y\n`, `a: x*y\n`, `a: |\n  &x\n  *y\n`, `|\n&x\n`, `'&k': 1\n`, `# &x\na: 1\n`. The second-document case is left
out: there the two checks differ on purpose.

Why T1 is one-time: what it guards is a law in an old file that is in no new file. Once the PR lands the old files are
gone, and the PR body keeps the two title lists.

No `## Generators` section: no law draws new inputs.

## Files

| File                                                        | Change                                                                                           | Product lines expected     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------- |
| `kalfa/markdown/src/Frontmatter.test.ts`                    | keep F1 under S1 over data, F1 pinned, F9, F10, `dataS1`; new head; imports from the checks file | 0; about 140 lines         |
| `kalfa/markdown/src/Frontmatter.split.test.ts`              | new: F1 under S1 over bodies, F3, F4, `bodiesS1`                                                 | 0; about 110               |
| `kalfa/markdown/src/Frontmatter.shapes.test.ts`             | new: the F1 loop over `SHAPES`                                                                   | 0; about 30                |
| `kalfa/markdown/src/Frontmatter.form.test.ts`               | new: F2, F11, F12, `FENCES`, the new `anchored`, T4                                              | 0; about 190               |
| `kalfa/markdown/src/Frontmatter.refused.test.ts`            | new: F5, F6, F7, F8, F13, `failed`                                                               | 0; about 250               |
| `kalfa/markdown/src/Frontmatter.checks.test-support.ts`     | new: the shared helpers, moved                                                                   | 0; about 120               |
| `kalfa/markdown/src/Frontmatter.set.test.ts`                | keep E1, E2 and E3 for a to l, the pinned law, `OLD_AND_VALUES`; new head                        | 0; about 110               |
| `kalfa/markdown/src/Frontmatter.set.values.test.ts`         | new: E2 and E3 for m to v, E3 under typed Schemas                                                | 0; about 60                |
| `kalfa/markdown/src/Frontmatter.set.body.test.ts`           | new: E4, E7, E8                                                                                  | 0; about 130               |
| `kalfa/markdown/src/Frontmatter.set.lines.test.ts`          | new: E6, `hasLoneLineFeed`                                                                       | 0; about 50                |
| `kalfa/markdown/src/Frontmatter.set.written.test.ts`        | new: E5, E9, `nonEmptyCollection`, `leading`                                                     | 0; about 120               |
| `kalfa/markdown/src/Frontmatter.set.checks.test-support.ts` | new: the shared helpers, moved                                                                   | 0; about 110               |
| `kalfa/markdown/src/Markdown.test.ts`                       | keep M1, M2, M3 e and f, M7, `partTypes`; new head                                               | 0; about 130               |
| `kalfa/markdown/src/Markdown.blocks.test.ts`                | new: M3 g and h, M4, M5                                                                          | 0; about 100               |
| `kalfa/markdown/src/Markdown.places.test.ts`                | new: M6                                                                                          | 0; about 60                |
| `kalfa/markdown/src/Markdown.test-support.ts`               | the decoder built once; `short`, `firstTitle`, `runs` moved in                                   | 0; +about 12, to about 968 |
| `.kalfa/quests/kalfa-markdown-test-speed-PLAN.md`           | this plan                                                                                        | 0                          |

No change to `Frontmatter.set.test-support.ts`, `Frontmatter.test-support.ts`, `.oxlintrc.json` or
`layer-rules.json`: every new file is in `kalfa/markdown/src`, which the layer rules already cover. No `git mv`: each
old file keeps its name and its first law group.

## Expected times

| File                              | Before, local s | After, local s | After, CI median s (by the file's ratio) |
| --------------------------------- | --------------: | -------------: | ---------------------------------------: |
| `Frontmatter.test.ts`             |            66.4 |           10.6 |                                       15 |
| `Frontmatter.split.test.ts`       |                 |           10.1 |                                       15 |
| `Frontmatter.shapes.test.ts`      |                 |           13.3 |                                       19 |
| `Frontmatter.form.test.ts`        |                 |           14.3 |                                       21 |
| `Frontmatter.refused.test.ts`     |                 |           12.3 |                                       18 |
| `Frontmatter.set.test.ts`         |            61.1 |           11.4 |                                       16 |
| `Frontmatter.set.values.test.ts`  |                 |           11.9 |                                       17 |
| `Frontmatter.set.body.test.ts`    |                 |           14.0 |                                       20 |
| `Frontmatter.set.lines.test.ts`   |                 |           11.3 |                                       16 |
| `Frontmatter.set.written.test.ts` |                 |           12.5 |                                       18 |
| `Markdown.test.ts`                |            41.6 |           14.5 |                                       18 |
| `Markdown.blocks.test.ts`         |                 |           13.0 |                                       16 |
| `Markdown.places.test.ts`         |                 |           11.8 |                                       14 |

The package's test work falls from about 169 s to about 161 s; the rest of the gain is the files running side by side.
Fewer files would put one near 18 to 19 s local, about 27 s median and 40 s max on CI. Call: these cuts, 75% sure; a
reviewer could fairly merge `Frontmatter.split` into `Frontmatter.test.ts` (20.7 s) if fewer files matter more.

## Checks

From `kalfa/markdown`: `pnpm format`, then the package's files together with `--reporter=verbose` (T7), once with
`--reporter=json` beside main's three files for T1, the plants of T5 and T6, then
`nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm lint` and `pnpm check` from the root. The PR body
carries before and after per file.

## Size

About 2 agent hours, one pull request.

1. The anchor check and T4. Lands whole: F2 passes, T4 passes, and F2's plant still goes red.
2. The decoder built once in `withoutPosition`. Lands whole alone.
3. The split of `Frontmatter.test.ts` with `Frontmatter.checks.test-support.ts`.
4. The split of `Frontmatter.set.test.ts` with `Frontmatter.set.checks.test-support.ts`.
5. The split of `Markdown.test.ts`, with the helpers moved into `Markdown.test-support.ts`.

Each of 3, 4 and 5 lands whole: half a split leaves a law in two files or in none.

## Words

No new domain words. "Law group" is a test word for the laws that run in one file; no caller of `@kalfa/markdown` sees
it. "Part" keeps its meaning, one of the three `PARTS` of a law.

## What this plan cannot tell us

- How long each file takes on CI. The after times are sums of per-law times on one box, alone. Run together, 13 files
  share the box's cores, so each may run slower than its sum; T7 measures that locally. The ticket's done-when, a
  median under 30 s over 5 CI runs where the package's tests ran, is only known after landing.
- Whether CI gives `kalfa/markdown` enough workers to run the files at once (`VITEST_MAX_WORKERS` in
  `.github/workflows/check.yaml`, line 123). With fewer workers the files queue: each still passes the per-file bar, but
  the package's whole test task gets little faster. Each new file also pays its own imports (Effect, yaml, the support
  modules), about 0.5 to 1 s, which the per-file measure does not count.
- What the seed question with the chief of staff does to the set files. Today E2's parts 2 and 3 cost about 0.4 s each
  because they draw the same runs as part 1, and `setOnce` answers them. If each part gets its own draws, E2's and E3's
  parts each pay for their own `set` calls, and both E2/E3 files grow by several seconds. The cuts above would then need
  a second look.
- The F2 and M3 savings are measured in a scratch script, not in Vitest. T7 measures them for real.

## Findings

1. **Most of `Frontmatter.test.ts`'s laws take the long fixed pieces in every run.** `TextGroup.pool`'s own doc comment in
   `Frontmatter.test-support.ts` (line 58) says a law that takes the pool in each of its runs leaves out the fixed pieces
   over 200 characters, "so a law that takes the pool in each of its runs takes them once, in a run of its own". F1 does
   that (`dataVariants(run.seeds, false)` and its pinned law). F2, F3, F5, F6, F7, F8 and F11 call
   `dataVariants(run.seeds)`, whose default is `wide = true`, so they take the 5,000-character pieces in all 100 to 300
   runs. Measured in the scratch run: the wide variants cost 20% to 25% more in F2's and F11's work. A follow-up could
   follow the doc comment, at the price of changing which data each run draws; not planned here.
2. **E9 draws only the body.** `placedSets` in `Frontmatter.set.test-support.ts` (line 1110) builds its file and values
   from `grid(...)` over fixed lists; only `bodyAt(run, 0)` reads the run, and it picks one of about 22 bodies. So E9's
   200 runs set the same frontmatter about 22 different ways, at about 33 ms a run. Making it cheaper would lower its
   runs, which the ticket rules out; making it draw more would change the law. A follow-up for whoever owns E9.

## Open questions

None for the owner. Two calls the lead may overrule:

- T4 as a committed test rather than a one-time check: lean commit, 80% sure. It guards the check against a yaml bump that
  lexes anchors differently, and costs nothing at run time.
- Five, five and three files rather than fewer: lean as planned, 75% sure, for the reason under "Expected times".
