# Plan: `wide` defaults to narrow in `@kalfa/markdown`'s law generators (ticket 2844)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2844, found in https://github.com/kamp-us/tea-fabrika/pull/2827
(its "Findings, not fixed here"). Package: `kalfa/markdown`, today's tooling. Tests and test support only: no product
code changes. Installed: Effect 4.1.3, `@effect/vitest` 4.1.3, yaml 2.9.1, as locked.

**No law loses wide coverage it needs.** Four laws stop seeing the long fixed pieces, and I judge none of them needs
them. The lead may overrule, so here they are first:

- **F5 and F6, no pinned run, 80% sure.** They put only a window of 0 to 5 data lines into each case, so today the
  long fixed pieces reach their check only when the window happens to land on them. Their claims are about line
  numbers and depth. `write` puts one value on one line at any length (`lineWidth: 0`, `Frontmatter.ts` line 14), so a
  text's length cannot move a line number. The one length that changes the written form, a key over 1,024 characters
  (written `? key`), is in every run's drawn (l) pieces (1,025 to 1,532 characters). If the lead wants them anyway,
  the way is in "F5 and F6, if the lead wants them".
- **F7, nothing changes.** It reads only variant 0, the drawn mix, whose pools never hold a fixed piece. The ticket and
  PR 2827 list it by mistake (`## Findings`, 2).
- **F8, no pinned run, 85% sure.** Each run takes one variant's pools only to fill the other fields of an S2 value.
  What it checks is that `write` refuses a fraction in `number`, a Date, NaN, undefined and a BigInt. The texts beside
  them are not part of the claim.

F2, F3 and F11 put every pool text into what they check, so each gets a pinned wide run, the way F1 already does.

## Lead's call

F5 and F6 get the pinned run in "F5 and F6, if the lead wants them", with its reached check. Today they reach the
long pieces only when the window lands on them, but keeping them costs one run each and keeps every input they saw.
F7 and F8 stay as planned. 85% sure.

## The answer

1. `wide` defaults to `false` on `TextGroup.pool` and on `dataVariants`, as the pool's doc comment says (it reads
   "Not `wide`, the fixed pieces over `SHORT` characters are left out ... so a law that takes the pool in each of its
   runs takes them once, in a run of its own").
2. Four places that use the full pool today without saying so now pass `true` by name. Their output stays the same,
   byte for byte.
3. F2, F3 and F11 each get one pinned run over the wide pieces, like `pinned: F1 write then read over the long fixed
   pieces of every group`. Each has a plant that only the 5,000-character pieces catch.
4. New law W1 pins the default itself: a pool with no `wide` argument is the narrow pool, and the wide pool adds only
   the pieces over 200 characters, two in (j) and three in (l). It is red on main today.
5. Before and after times per file go in the PR body ("Times for the PR body").

Out of scope, unchanged: `PARTS`, seeds, run counts and timeouts (owner question
https://github.com/kamp-us/tea-fabrika/issues/2820). The new pinned runs reuse F1's existing seed, 119120.

## How others do it

- **Fixed cases next to drawn ones.** Hypothesis has `@example(...)`, which always runs the given input next to the
  drawn ones. fast-check has an `examples` setting that does the same. elm-explorations/test writes a plain `test`
  beside a `fuzz` for an edge case. Erlang's PropEr and QuickCheck leave edge cases to plain EUnit tests. (From
  memory, not re-read this session.)
- **Effect 4.1.3 has no such setting.** `Arbitrary.CheckOptions` holds `runs`, `concurrency`, `size`, `maxDiscards`,
  `maxShrinks`, `seed` and `replay`, and nothing else (`node_modules/effect/dist/Arbitrary.d.ts` lines 177 to 185).
  So the fixed case is its own `it.effect`, as this package already does twice: `pinned: F1 ...` in
  `Frontmatter.test.ts` and `pinned: E2 and E3 over the wide cases ...` in `Frontmatter.set.test.ts`. Both sample one
  `run` with `Arbitrary.sampleEffect(..., { count: 1, seed: 119120 })`.
- **Settled notes.** `rg -il "pinned run|wide piece|fixed piece|pinned:"` and `rg -il "property|seed"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks` found nothing on generators or
  pinned runs. The rule lives in the doc comment (`Frontmatter.test-support.ts` lines 58 to 59) and in
  `.kalfa/quests/kalfa-markdown-test-speed-PLAN.md` `## Findings` 1, which this ticket comes from.

## The wide pieces

`group(...)` keeps a fixed piece in a narrow pool only when it is 200 characters or less (`SHORT`). Over every group,
only five fixed pieces are longer:

| Group         | Wide-only fixed pieces                                             | Longest drawn piece of the same group              |
| ------------- | ------------------------------------------------------------------ | -------------------------------------------------- |
| (j) long text | `"word ".repeat(1000)` (5,000), `"x".repeat(5000)`                 | 4,995 (`word`) and 4,999 (`x`)                     |
| (l) long key  | `"k".repeat(1025)`, `"k".repeat(2000)`, `"k ".repeat(600)` (1,200) | 1,025 to 1,532 (`k`s and up to 8 noise characters) |

So a narrow run still reaches (j) and (l) (`reached` holds: text of 200 or more, key over 1,024). What only the wide
pool holds is a text of exactly 5,000 characters, a 2,000-character key, and a long key made of spaces and letters.
Every plant below keys on "exactly 5,000 characters", which no drawn piece is.

## The shape

`Frontmatter.test-support.ts`, two defaults:

```ts
// group(...)
pool: (drawn, wide = false) => [
  ...(wide ? fixed : fixed.filter((piece) => piece.length <= SHORT)),
  ...drawn.map(make),
],

/** The variants that change the data ... Not `wide`, the pools leave out the fixed pieces over 200 characters; see `TextGroup.pool`. */
export const dataVariants = (drawn: ReadonlyArray<Seed>, wide = false): ReadonlyArray<Variant> => { ... }
```

Call: a default of `false`, not a required argument. The ticket's done-when names a default, and a required one would
make `mixedTexts` and `mixedKeys` pass an argument that changes nothing for them. W1 holds the default in place.
85% sure.

A shared pinned run, sketch, in `Frontmatter.checks.test-support.ts` beside `runs`:

```ts
/** The one run the pinned laws over the wide pieces take: F1's run, seed 119120. */
export const pinnedRun = Effect.map(
  Arbitrary.sampleEffect(Support.run, { count: 1, seed: 119120 }),
  ([run]) => run ?? expect.unreachable("no run"),
);
```

`pinned: F1 ...` moves to it, with the same seed and the same checks. Each of F2, F3 and F11 moves its property body
into a function of `(run, wide)`, as `dataS1` already is for F1. The property calls it with `false` and the pinned
run calls it with `true`.

## The callers that relied on the full pool

Every place that calls `pool` or `dataVariants` with no `wide` today, traced:

| Place                                                     | What it takes                                                                                                                                                         | Wide matters?                                                                                                    | Pass                                                                                                       |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `Frontmatter.test-support.ts` ~287, `mixedTexts`          | `chosen.pool([seed]).at(-1)`: the last piece, always the one drawn piece (group (m) has no drawn piece, and its `.at(-1)` is `"A B"` either way)                      | No                                                                                                               | nothing, no change                                                                                         |
| `Frontmatter.test-support.ts` ~295, `mixedKeys`           | the same, over text and key groups                                                                                                                                    | No                                                                                                               | nothing, no change                                                                                         |
| `Frontmatter.test-support.ts` ~725, `bareFiles` (z)       | every piece of every text group, unfenced, as a file with no frontmatter. Used by F3, F4 and E7 (`refusedSets`, `Frontmatter.set.test-support.ts` ~1426) in every run | Yes: (j)'s two 5,000-character pieces                                                                            | `g.pool(drawn, true)`. Keeps all three laws as they are; whether they should go narrow is `## Findings`, 1 |
| `Frontmatter.set.test-support.ts` ~267, `groupKeyMembers` | `pool[0]` when short or `wide`, and `pool.at(-1)`                                                                                                                     | Yes: narrow, (l)'s `pool[0]` would become a drawn key, so the pinned E2/E3 run would lose `"k".repeat(1025)`     | `group.pool(seeds, true)`. Its own `wide` already decides which first key goes in                          |
| `Frontmatter.set.test-support.ts` ~468, `COLLECTIONS`     | `dataVariants(run.seeds)[0]`, the drawn mix                                                                                                                           | No                                                                                                               | nothing, no change                                                                                         |
| `Frontmatter.set.test-support.ts` ~648, `scalarCase`      | `pool.slice(0, 8)` when its `wide`, `pool.slice(-6)` always                                                                                                           | Yes: narrow, (j)'s first 8 would be 2 fixed and 6 drawn, so the pinned run would lose both 5,000-character texts | `group.pool(run.seeds, true)`                                                                              |
| `Frontmatter.set.test-support.ts` ~691, `keyedMap`        | `pool.slice(0, 3)` of every group, in every run, in class (s)                                                                                                         | Yes: narrow, (j) would lose `"word ".repeat(1000)` and (l) would lose all three fixed keys                       | `.pool(seeds, true)`                                                                                       |

Each `true` is one word on a line that exists, so `Frontmatter.set.test-support.ts` stays at 1,507 lines and its
max-lines exception does not grow. Run `pnpm format` and check it did not wrap a line.

## Each law

| Law                   | Takes                                                                              | Needs the wide pieces?                | How it asks                                                                    |
| --------------------- | ---------------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------------------------ |
| F1 (all parts)        | already says `false`, or `true` in its pinned run                                  | already done                          | unchanged, except the pinned run reads `pinnedRun`                             |
| F2 the file's form    | `jsonData` of every variant, which holds every pool text (`t:texts`) and every key | Its claim covers every text it writes | pinned run, `true`                                                             |
| F3 the one split      | every pool text as a frontmatter line, and the body                                | Same                                  | pinned run, `true`. Its `bareFiles` part stays wide in every run (table above) |
| F5 not YAML           | a window of 0 to 5 data lines per case                                             | No (top of the plan)                  | none                                                                           |
| F6 not data           | a window of 1 to 3 data lines beside each case                                     | No (top of the plan)                  | none                                                                           |
| F7 the Schema refuses | variant 0 only, the drawn mix                                                      | No, and its runs do not change        | none                                                                           |
| F8 write refuses      | one variant's pools, to fill S2's other fields                                     | No (top of the plan)                  | none                                                                           |
| F11 line ends         | `jsonData` of every variant, read back from CRLF                                   | Its claim covers every text it reads  | pinned run, `true`                                                             |

F5 to F8 keep `Support.dataVariants(run.seeds)`, which now means narrow. Add one comment line above F5 and above F6
that says why they have no pinned run, so the next reader does not add one by reflex.

### F5 and F6, if the lead wants them

A pinned run alone is not enough here: with seed 119120 the window may miss the long pieces. The pinned run would
take the sampled run with `picks` set by hand (`{ ...run, picks: [0, 0, 0, 0, 0, 0] }`), so F5's 5-line window starts
at entry 0. The first entries of the (j) and (l) variants are their fixed pieces, so the window holds them. It would
also check, as a reached check, that a 5,000-character text and the 2,000-character key are among the good lines.
About 40 more lines. Not planned.

## One value traced

The pinned F2 run, group (j):

1. `pinnedRun` samples one `run` with seed 119120.
2. `dataVariants(run.seeds, true)` builds the (j) variant. Its pool is the 4 fixed pieces (`"word ".repeat(40)`,
   `"word ".repeat(1000)`, `"x".repeat(200)`, `"x".repeat(5000)`) and 6 drawn ones. That pool is both its texts and its
   keys.
3. `jsonData` puts every one of them in as a key (`pools.keys.map(...)`) and again as a list under `t:texts`.
4. `writeOk(data, body, S1, "j")` writes it. With `lineWidth: 0`, `"x".repeat(5000)` is one line, and as a key it is
   written `? xxxx...` because it is over 1,024 characters.
5. F2 checks the text opens with `---\n`, ends with `---\n` and the body, has no fence line, and that `anchored(yaml)`
   is false.
6. Under the F2 plant, `write` puts `&w ` before any text of exactly 5,000 characters. Step 5's `anchored` is true and
   the pinned run is red. The property's (j) pool holds no text of exactly 5,000 characters, so it stays green.

## Laws

All are tests. All but W1 take generated inputs. W1 is pinned, because it states fixed facts about fixed lists (which
fixed pieces are long). Each plant is run once and never kept. A plant in test support counts here, since the
change is to test support.

| Law                       | Kind                    | Title                                                                                                | Plant (red)                                                                                                                                                                                                      | File                        |
| ------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| W1                        | test, pinned            | `pinned: W1 a pool that is not wide leaves out the fixed pieces over 200 characters, and only those` | `wide = true` as either default back: red. `SHORT` raised to 5,000: (j)'s count of 2 is now 0, red. `SHORT` lowered to 199: (j) gives 4, red                                                                     | `Frontmatter.test.ts`       |
| F2 pinned                 | test, one generated run | `pinned: F2 the file's form over the long fixed pieces of every group`                               | in `Frontmatter.ts`, `write` puts `&w ` before a text of exactly 5,000 characters: pinned red, F2's property green                                                                                               | `Frontmatter.form.test.ts`  |
| F3 pinned                 | test, one generated run | `pinned: F3 the one split over the long fixed pieces of every group`                                 | `split` takes a line of exactly 5,000 characters as a fence: pinned red, F3's property green                                                                                                                     | `Frontmatter.split.test.ts` |
| F11 pinned                | test, one generated run | `pinned: F11 line ends over the long fixed pieces of every group`                                    | `read` keeps the `\r` on a line of exactly 5,000 characters plus `\r` (or drops the data when the CRLF frontmatter holds one): pinned red, F11's property green                                                  | `Frontmatter.form.test.ts`  |
| F2, F3, F5 to F8, F11, F1 | test, generated         | titles unchanged                                                                                     | their plants in the file comments, run once each for F2, F3 and F11 after the change, to show the narrow property still bites                                                                                    | as today                    |
| E2 to E9                  | test, generated         | titles unchanged                                                                                     | none new: the set support's output does not change. Plant: drop the `true` at `scalarCase`, and the `pinned: E2 and E3` run loses the 5,000-character texts (shown by a one-off log of its text count, not kept) | as today                    |

W1 checks, for one sampled run's seeds:

- `g.pool(seeds)` equals `g.pool(seeds, false)` for every group in `TEXT_GROUPS` and `KEY_GROUPS`.
- `dataVariants(seeds)` equals `dataVariants(seeds, false)`.
- `g.pool(seeds, true)` minus `g.pool(seeds)` holds 2 pieces for (j), 3 for (l) and 0 for every other group. Each of
  them is over 200 characters long.

## Generators

No new generator. The classes are the five wide-only fixed pieces of existing groups:

- (j) wide: a text of exactly 5,000 characters, of words and of one letter. Named in the F2, F3 and F11 pinned plants.
- (l) wide: the keys `"k".repeat(2000)` and `"k ".repeat(600)`. Named in W1's plant (count 3), and held in the F2 and
  F11 pinned runs as keys.

## Files

| File                                                    | Change                                                                                                                               | Product lines expected |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/markdown/src/Frontmatter.test-support.ts`        | two defaults to `false`; `bareFiles` passes `true`; doc comment on `dataVariants`                                                    | 0                      |
| `kalfa/markdown/src/Frontmatter.set.test-support.ts`    | `true` at lines ~267, ~648, ~691; same line count (1,507). Also fix the "up to 19,000 characters" comment at ~263 (`## Findings`, 3) | 0                      |
| `kalfa/markdown/src/Frontmatter.checks.test-support.ts` | `pinnedRun`, about 8 lines                                                                                                           | 0                      |
| `kalfa/markdown/src/Frontmatter.test.ts`                | F1's pinned run reads `pinnedRun`; W1, about 30 lines; the file head lists W1                                                        | 0                      |
| `kalfa/markdown/src/Frontmatter.form.test.ts`           | F2 and F11 bodies become functions of `(run, wide)`; two pinned runs; the head lists them                                            | 0                      |
| `kalfa/markdown/src/Frontmatter.split.test.ts`          | F3 body becomes a function of `(run, wide)`; one pinned run; the head lists it                                                       | 0                      |
| `kalfa/markdown/src/Frontmatter.refused.test.ts`        | one comment line above F5 and above F6                                                                                               | 0                      |

The five file heads list each file's laws. Add the new pinned laws to every head, since all five carry the same list.

## Times for the PR body

Take the "before" times first, on the branch before any edit (it sits at main a571ed6), on the same box as "after",
with nothing else heavy running. From `kalfa/markdown`, each file alone, three times, keeping the middle one:

```sh
cd kalfa/markdown
for f in src/Frontmatter.form.test.ts src/Frontmatter.split.test.ts src/Frontmatter.refused.test.ts \
         src/Frontmatter.test.ts src/Frontmatter.shapes.test.ts; do
  for i in 1 2 3; do nice -n 15 pnpm exec vitest run "$f" --reporter=verbose; done
done
```

Read each run's `Duration` line for the file time, and the verbose lines for each law's ms. Then run the set files
together once as a control, since their output must not change:
`nice -n 15 pnpm exec vitest run src/Frontmatter.set*.test.ts`. Do the same after the change. The PR body gets one
table: file, before s, after s, plus per-law rows for F2, F3, F5, F6, F8, F11 and the new pinned runs. Say the box
(cores, local or cloud), the depth, and that the numbers are a middle of three. Expect F2 and F11 about 20 to 25%
faster (PR 2827's measure), F5 and F6 somewhat faster, F3 and F8 about the same, and set files unchanged. If the set
files move by more than noise (about 10%), something changed what they draw: stop and look.

## Checks

From the repo root: `pnpm format`, `pnpm lint`,
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/markdown`. Same laws: main's titles plus W1 and the
three new pinned titles, each once, all passing (`--reporter=verbose` lists them).

## Size

One pull request, about 100 test lines, 0 product lines, about 1 agent hour plus the timing runs.

1. Laws: W1 (red on main, since the default is `true`), `pinnedRun`, and the F2, F3 and F11 pinned runs (green on
   main, since the wide pieces are already there). Commit.
2. Build: the two defaults, the four `true`s, the comments. W1 goes green. Run the plants once each, take the "after"
   times. Commit.

## Glossary

No new word for `kalfa/markdown/GLOSSARY.md`. `wide` is a test-support word that no caller of the Markdown context sees.

## Findings

1. **`bareFiles` takes the long pieces in every run, for F3, F4 and E7.** `Frontmatter.test-support.ts` line 725 maps
   `TEXT_GROUPS` through `g.pool(drawn)` into (z) files. This plan keeps that as it is (`true` by name), since the
   ticket names only the `dataVariants` laws. A follow-up could give `bareFiles` the same narrow-plus-pinned split.
   Its cost is not measured.
2. **F7 never took the long pieces.** It reads `dataVariants(run.seeds).at(0)`, the `drawn` variant, whose pools come
   from `mixedTexts` and `mixedKeys`, which take only drawn pieces (`.at(-1)`). The ticket and PR 2827 list it among
   the laws that draw the 5,000-character pieces.
3. **`groupKeyMembers`'s doc comment says "up to 19,000 characters".** `Frontmatter.set.test-support.ts` line 263.
   The first piece of every group is at most 1,025 characters (`"k".repeat(1025)` in (l); (j)'s first is
   `"word ".repeat(40)`, 200). The fix is one comment word, in this PR's files table.

## What this plan cannot tell us

- The after times are a guess from PR 2827's scratch measure (20 to 25% of F2 and F11). Only the runs above tell.
- F5, F6 and F8's "no need" is a reading of their claims, not a proof. The plants above cannot show it, since a plant
  keyed on exactly 5,000 characters would only show the long pieces are gone, which we already know.

## Open questions

None for the owner. Calls the lead may overrule: F5, F6 and F8 get no pinned run (80%, 80%, 85%); a default of `false`
rather than a required argument (85%).
