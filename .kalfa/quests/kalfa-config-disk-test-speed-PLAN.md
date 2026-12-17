# Plan: split SettingGroup.disk.test.ts into four law groups (ticket 2811)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2811, part of https://github.com/kamp-us/tea-fabrika/issues/2507.
Package: `kalfa/config`. Vitest `@effect/vitest` 4.1.3 and Effect 4.1.3, as installed.

**The answer.** The file's time is spread over 14 law groups, none slow alone, so it is split by law group into four
test files of 16 to 21 s each (local), and the shared harness moves into the existing
`SettingGroup.disk.test-support.ts`. No law's title, body, run count, `PARTS` split or time limit changes. No product
code changes.

**One finding to read first** (see `## Findings`, 1): the three "parts" of each slow law draw the same inputs, because
every property run takes the one global seed. So the file runs each part's 9 draws three times, not 27 different
draws. This plan keeps the parts exactly as they are, as the brief says; fixing them is its own ticket.

## What is measured

Measured by the lead, locally, `pnpm exec vitest run src/SettingGroup.disk.test.ts --reporter=verbose` in `kalfa/config`:
the whole file takes 77 s, 34 tests, each 0.4 to 3.3 s. Per law, parts summed, in s:

| Law        |   s | Law           |   s | Law     |   s |
| ---------- | --: | ------------- | --: | ------- | --: |
| D1         | 8.3 | D4 lock-write | 7.7 | D9 read | 7.5 |
| D2         | 7.5 | D4 rename     | 8.1 | D9 lock | 7.1 |
| D3         | 3.0 | D5            | 5.6 | D10     | 0.7 |
| D4 success | 4.9 | D6            | 1.0 | D11     | 6.9 |
|            |     | D7            | 5.9 | D8      | 0.4 |

CI, from the ticket: 67.3 s median, 110.6 s max, over 30 runs. So CI's median is about 0.87 times this box, and CI's
max about 1.64 times its median.

Repeated work was looked for first (the lead's CPU profile of D1 part 1). One part makes about 1,350 disk calls at about
2 ms each, and the time is in the code under test, not in the harness. See `## Findings`, 2, for the product-code cache
that would save about 20 to 25 percent; it is not planned here.

## How others do it

- **A file is the unit a test runner spreads over workers.** Vitest runs the tests inside one file one after another in
  one worker, and runs files in parallel (`fileParallelism`, on by default); `--shard` splits by file too. Jest is the
  same. This was read for the QuotaRunner split, `.kalfa/quests/2462-quota-runner-split-PLAN.md` ("How others do it"),
  against the same Vitest. So splitting the file is the known way to make each file faster.
- **This repo did it already.** https://github.com/kamp-us/tea-fabrika/pull/2755 split `QuotaRunner.test.ts` into four
  group files (`next/packages/libfabrika/src/node/QuotaRunner.{charges,full,replay,timers}.test.ts`) over one
  `QuotaRunner.test-support.ts`. The ticket names it as the model.
- **This package's shape.** A law suite's shared parts live in a `*.test-support.ts` beside its tests (decision
  [2563](../decisions/2563-each-package-owns-its-own-parts.md): each module owns its own laws and test support, and a
  large file is split). The disk laws already have one, `SettingGroup.disk.test-support.ts` (517 lines), whose own head
  says it is "what the laws of the disk calls share". Sibling files show the plain shape: `Cli.places.test.ts` over
  `Cli.places.test-support.ts`, and `SettingGroup.disk.window.test.ts`.

I do not copy the QuotaRunner plan's "group from the file name" machine (a `groups` list, a `suite(group)` and a law that
lists the folder). There the laws lived in one exported suite object, so a group could be lost without a file noticing.
Here each law is a top-level `it.effect.prop` call in a plain test file, as every other file in this package is. A law
that is lost shows as a missing test name, which law S1 below catches. Call, 85% sure: plain files.

## The shape

Four test files, one per law group, named for what the group claims. Every law body moves byte for byte.

| File                                | Laws                | What they claim                                                                                                                     | Local s |
| ----------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------: |
| `SettingGroup.disk.write.test.ts`   | D1, D6, D7, D8      | what a call writes: the edit, nothing when nothing changed, through a link, and one span that never holds a secret                  |    15.6 |
| `SettingGroup.disk.rename.test.ts`  | D4 (all three laws) | the file sees one rename: on success, with the lock's write refused, with the rename refused                                        |    20.7 |
| `SettingGroup.disk.faults.test.ts`  | D3, D9 (both laws)  | a disk that refuses: a lock already held, a refused read, a refused lock create                                                     |    17.6 |
| `SettingGroup.disk.refused.test.ts` | D2, D5, D10, D11    | a call that cannot go as asked: a refused edit, a missing file or folder, no home, and the closing sentence every failure ends with |    20.7 |

The four sum to 74.6 s, the lead's per-law total. The largest, 20.7 s, would be about 18 s median and 30 s max on CI by
the ratios above. The ticket's bar is the median, so there is room. Three files would put one near 25 s local (about
22 s median, 36 s max on CI); five would cut a law group in two, as D4 or D9 split across files. Four is the even cut
that keeps every law group whole. Call, 90% sure.

D4 stays whole in one file and D9 whole in one file, though splitting them would even out the times a little more: a
reader looks for "D4" in one place.

`SettingGroup.disk.test-support.ts` gains the harness, moved from lines 72 to 201 of today's test file. Sketch, the
bodies as they are today:

```ts
// Added to SettingGroup.disk.test-support.ts. Every line below is moved, not changed, except `export`.
import { Recorder, runsFor } from "@kampus/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Logger, Path, References, Tracer } from "effect";
import { RemoveEmptyDir } from "./internal/removeEmptyDir.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts"; // today `import type`; `run` needs the value
import { type Draws, groupFor, type Position, positions, spliceFor, valued, valuesFor } from "./SettingGroup.edit.test-support.ts";

export const check = { arbitrary: { runs: runsFor({ fast: 25, full: 100 }), size: 100 } };
// The PARTS comment moves with it, word for word.
export const PARTS = [1, 2, 3] as const;
export const third = { arbitrary: { runs: runsFor({ fast: 9, full: 34 }), size: 100 } };

type Group = ReturnType<typeof groupFor>;
interface Scene { /* as today */ }
interface State { /* as today */ }

export const run = (scene: Scene) => { /* as today */ };
export type Seen = Effect.Success<ReturnType<typeof run>>;
type Call = Seen["calls"][number];

export const renames = (calls: ReadonlyArray<Call>) => /* as today */;
export const writes = (calls: ReadonlyArray<Call>, path: string) => /* as today */;
export const done = Answer.cases.done.make({});
export const asWas = (found: Seen, label: string) => { /* as today */ };
export const held = (draw: DiskDraw, text: string) => /* as today */;
export const place = (draw: DiskDraw, p: { readonly app: string }, file: Setting.File, n: number, site?: Site) => /* as today */;
export const label = (p: Position, at: Place, extra = "") => /* as today */;
export const cases = (draw: Draws) => /* as today */;
export const changing = (draw: Draws) => /* as today */;
export const USER_PLACES = ["u:demo-home", "u:home"] as const;
```

What stays in a test file, because only its own laws read it: `printed` (D8, write file), `renamedOnce` and
`refusedAtLock` (D4, rename file), `faulted` (D9, faults file), `closes` (D11, refused file). Each helper keeps its
doc comment and its "D4 is three laws..." or "D9 is two laws..." note.

`Scene`, `State`, `Group` and `Call` stay unexported: no test file names them. Every helper that moves is read by at
least two of the four files, so none is moved only to sit there.

Today's head comment (lines 1 to 24) splits in two:

- The paragraphs "What a disk call does" and "Every law is a property over generated typed files" move into the support
  file's head, under its own comment, since they describe all four files.
- Each test file opens with its own short head, sketch:

```ts
// Ticket 1843, slice 3, kalfa/config (new work): D4 of the approved plan (.kalfa/quests/kalfa-config-edit-PLAN.md,
// with its Amendment 1), for the disk calls `SettingGroup.set` and `SettingGroup.remove`, read through the root entry.
// The disk laws run in four files by law group, so each runs in its own worker (ticket 2811): write (D1, D6, D7, D8),
// rename (D4), faults (D3, D9) and refused (D2, D5, D10, D11). What a disk call does, as these laws hold it to, and the
// classes they draw are in SettingGroup.disk.test-support.ts. Each law names its plant.
```

`git mv SettingGroup.disk.test.ts SettingGroup.disk.write.test.ts` first, then cut the other groups out of it, as
`AGENTS.md` says files move. Git may not detect the rename, since the write file keeps about a third of the lines; the
command is still the one to use.

Two comments name the old file and change to the new names: `MemoryFiles.test-support.ts` line 375 and
`SettingGroup.disk.integration.test.ts` line 2 ("the disk laws in the `SettingGroup.disk.*.test.ts` files"). The old
name in `.kalfa/research/ci-shard-time-limits.md` is a record of a past measure and stays.

`.oxlintrc.json` line 75, the `max-lines` exception of 1075 for `SettingGroup.disk.test.ts`, goes. Expected sizes:
support about 670 lines, write about 330, rename about 160, faults about 170, refused about 400. All under the default
1,000.

## One value traced through

D4's lock-write law, part 2 of 3, from file to answer:

1. Vitest's include picks up `src/SettingGroup.disk.rename.test.ts` (the package's `test` script excludes only
   `integration`, `visual` and `repo` names) and gives it a worker. The other three disk files go to other workers.
2. The setup file (`kalfa/quality/src/vitest/Setup.ts`) gives the file a fresh home and the seed 119120, as before.
3. The file imports `run`, `place`, `label`, `held`, `writes`, `renames`, `changing`, `done`, `third`, `PARTS` and
   `USER_PLACES` from `./SettingGroup.disk.test-support.ts`, and `Reach`, `doSet`, `groupFor`, `mustText`,
   `targetSetting` from `./SettingGroup.edit.test-support.ts`, as today's file does.
4. It registers nine tests: three parts each of the success, lock-write and rename laws, with the same titles as today,
   for example "D4 the file sees one rename: with the lock's write refused the call fails `write`, the file is as it
   was and no lock is left (part 2 of 3)".
5. That test runs `refusedAtLock("w:lock-write")` with `third` (9 draws fast, 34 full). For each changing set, `run`
   builds the in-memory disk with the lock's write refused, calls `SettingGroup.set`, and the law checks the answer is
   `write`, the file is as it was and no lock is left. Nothing in this path changed but the file it lives in.
6. The file ends in about 20.7 s local, while write, faults and refused run beside it.

## Laws

No product code changes, so there is no new behavior to plant against. These laws hold the move itself.

| Id  | Kind                                      | Law                                                                                                                                                                                                                                                                                                                                                                                                                  | Generated inputs                              | Plant (what turns it red)                                                                                                                       |
| --- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | test, one-time, not committed             | The 34 test titles of today's `SettingGroup.disk.test.ts` on main equal the titles across the four new files, each once, all passing. Compare `vitest run --reporter=json` on main's file with the same on the four files: sorted title lists equal, 34 entries, every `status` `passed`.                                                                                                                            | No: a one-time comparison of two fixed lists. | Leave the D6 law out of the write file: 33 titles, red. Drop one `for (const part of PARTS)` loop and keep one copy of its law: 32 titles, red. |
| S2  | lint, `max-lines` (oxlint, default 1,000) | With the exception at `.oxlintrc.json` line 75 gone, every new or grown file is under 1,000 lines.                                                                                                                                                                                                                                                                                                                   | No: lint reads the files.                     | Put the whole harness and D2, D5, D10, D11 into the write file: over 1,000 lines, `pnpm lint` red.                                              |
| S3  | review, by eye                            | Every law body, plant comment, helper and the `check`, `third` and `PARTS` values move unchanged. `git diff -w --color-moved=dimmed-zebra origin/main` shows each as moved; the only changed lines are imports, `export` keywords, the file heads and the two comments that name the old file.                                                                                                                       | No: a diff check.                             | Change `third`'s fast runs from 9 to 8 while moving it: the line shows as changed, not moved; the review is red.                                |
| S4  | measure, in the done-when                 | Each of the four files takes under 25 s local when the four run together, `pnpm exec vitest run src/SettingGroup.disk.*.test.ts --reporter=verbose` (the `window` file runs too). Record each file's time for the PR body, beside today's 77 s.                                                                                                                                                                      | No: a time.                                   | Put D4 and D9 in one file: about 35 s, over the bar.                                                                                            |
| S5  | test, plants rerun once                   | The moved laws still reach the code: one plant per file, from the plant comments already written, each run once, seen red, undone. Write: D1's "find the user file from `HOME` before `$DEMO_HOME`". Rename: D4's "write the new text into the file in place". Faults: D3's "remove the lock on failure even when another writer made it". Refused: D2's "rename the lock over the file even when the edit refused". | The laws' own generators, unchanged.          | Each plant named is the plant.                                                                                                                  |

Why S1 is a one-time run and not a committed test: the loss it guards against is a law that was in the old file and is
in no new file. Once the PR lands, the old file is gone and nothing is left to compare against; the review keeps the
JSON lists in the PR body.

No `## Generators` section: no law here draws new inputs. The disk laws keep their classes (u), (v) and (w) and slice
2's typed files unchanged.

## Files

| File                                                                             | Change                                                                               | Product lines expected      |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | --------------------------- |
| `kalfa/config/src/SettingGroup.disk.test.ts` → `SettingGroup.disk.write.test.ts` | `git mv`; keep D1, D6, D7, D8 and `printed`; new head; imports from the support file | 0; about 330 lines          |
| `kalfa/config/src/SettingGroup.disk.rename.test.ts`                              | new: D4's three laws, `renamedOnce`, `refusedAtLock`                                 | 0; about 160                |
| `kalfa/config/src/SettingGroup.disk.faults.test.ts`                              | new: D3, D9's two laws, `faulted`                                                    | 0; about 170                |
| `kalfa/config/src/SettingGroup.disk.refused.test.ts`                             | new: D2, D5, D10, D11, `closes`                                                      | 0; about 400                |
| `kalfa/config/src/SettingGroup.disk.test-support.ts`                             | add the harness (moved), the old file's two describing paragraphs in its head        | 0; +about 150, to about 670 |
| `kalfa/config/src/MemoryFiles.test-support.ts`                                   | line 375's comment names the new files                                               | 0; 1                        |
| `kalfa/config/src/SettingGroup.disk.integration.test.ts`                         | line 2's comment names the new files                                                 | 0; 1                        |
| `.oxlintrc.json`                                                                 | drop line 75's exception                                                             | 0; -1                       |
| `.kalfa/quests/kalfa-config-disk-test-speed-PLAN.md`                             | this plan                                                                            | 0                           |

No `layer-rules.json` change: every file is in `kalfa/config/src`, the `kalfa-config` layer, and the new names do not
start with `Cli`, so the `kalfa-config-cli` row does not reach them. Three other files import the support file
(`SettingGroup.disk.integration.test.ts`, `SettingGroup.cleanup.test-support.ts`, `Cli.test-support.ts`); they load the
harness's imports too, which costs them nothing they would see, and none of their imports change.

## Checks

From `kalfa/config`: `pnpm format`, then the four files and the window file together with `--reporter=verbose` (S4,
times), once with `--reporter=json` beside main's file for S1, the four plants of S5, then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm lint` and `pnpm check` from the root. The PR body
carries before (77 s local, 67.3 s CI median) and after, per file.

## Size

About 1 agent hour, one pull request.

1. The whole split as one slice: the `git mv`, the harness into the support file, the three new files, the two comment
   fixes and the lint exception's removal. It lands whole: half a split leaves the old file's exception in place, or a
   law in two files at once.

## Words

No new domain words. "Law group" is a test word, for the laws that run in one file, and no caller of `@kalfa/config`
sees it. "Part" keeps today's meaning in this file, one of the three `PARTS` of a law.

## What this plan cannot tell us

- How long each file takes on CI. The 15.6 to 20.7 s numbers are sums of the lead's per-law times, on one box, alone.
  Run together, the four files share the box's cores, so each may run slower than its sum; S4 measures that locally.
  The ticket's done-when, a median under 30 s over 5 CI runs where the package's tests ran, is only known after landing.
- Whether CI gives `kalfa/config` enough Vitest workers to run the four files at once. That depends on
  `VITEST_MAX_WORKERS` (`.github/workflows/check.yaml`, line 123) and the runner's cores. With fewer workers the files
  queue: each file still passes the per-file bar, but the package's whole test task does not get faster.

## Findings

1. **The three parts of each slow law draw the same inputs.** `kalfa/quality/src/vitest/Setup.ts` sets one seed,
   119120, for both property engines with `Arbitrary.configureGlobal({ check: { seed: SEED } })`. `@effect/vitest`
   4.1.3's `it.effect.prop` hands the law's options to `Arbitrary.checkEffect` (`registerProp` and `runCheck` in its
   `src/internal/internal.ts`), and Effect's `configureGlobal` says options resolve as "explicit non-`undefined`
   values, then configured defaults" (`effect/src/Arbitrary.ts`, near line 225). `third` sets only `runs` and `size`,
   so each part runs with seed 119120 over the same `DiskDraw.fields`, and draws the same 9 inputs (34 at full depth).
   So the comment above `PARTS` ("The parts together run the full count, and each draws every class") is not true:
   the file runs each slow law's draws three times over, which is about 46 s of its 77 s (two thirds of the 69.5 s the parted laws take). This is read from the
   source, not run; to confirm, print `draw.app` in each part of D1 and compare. The same `PARTS = [1, 2, 3]` shape is
   in `kalfa/config/src/SettingGroup.edit.test.ts`, `SettingGroup.live.test.ts`, `kalfa/markdown/src/Frontmatter.set.test.ts`,
   `next/packages/libfabrika/src/mcp/Tools.test.ts` and `next/apps/fabrika/src/exam/client-manager-contract.test.ts`;
   each needs the same check. A follow-up ticket picks the fix: give each part its own seed (the setup file says "a law
   never sets the seed itself", so that rule would need a way for a part to shift it), or run one law at the full count
   with a larger time limit. Either way the ticket's "no count of generated cases lowered" needs a reading, since today
   two thirds of the count is repeats.
2. **The disk calls redo work the edit already did** (the lead's CPU profile of D1 part 1, `kalfa/config` today):
   `format.set` in `src/internal/toml.ts`, line 299, parses again the text that `src/internal/change.ts` already
   parsed, and `fields` in `src/internal/check.ts` builds the decode schema again on each `whole` check. A cache would
   save about 20 to 25 percent of each disk law's time. It is product code, outside this ticket: a follow-up ticket.

## Open questions

- Finding 1: parts repeat draws. Own ticket now, or fold into this one?
