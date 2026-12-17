Plancheck-Version: 3

# Plan: CI stops selecting every test for a lockfile, package.json or tsconfig change it can narrow (ticket 2457)

This is today's CI tooling (`.github/ci/`, `vitest.changed.ts`), serving both versions. It is not `next/` product code.
The ticket is https://github.com/kamp-us/tea-fabrika/issues/2457. One pull request, about 25 product lines, and it
lands whole.

```ts
// The whole idea, a sketch. Nothing here was type-checked.
// 1. legs.ts and related.ts stop testing git's raw paths against forceRerunTriggers. They pass
//    `--changed=<base>` whenever the history is readable, and Vitest decides: it runs the provider
//    (vitest.changed.ts), then matches the provider's answer against the triggers
//    (node_modules/vitest/dist/chunks/cli-api.9v9AxcPO.js:11019-11034, Vitest 5.1.2).
const force = paths === null; // legs.ts: was `paths === null || paths.some(isTrigger)`
const narrowed = base !== null ? [`--changed=${base}`] : []; // related.ts: was gated on `triggers.length > 0`

// 2. vitest.changed.ts's text readers grow from "names the changed path" to "names the path, or
//    holds a glob that lists it", so a test that scans every manifest or tsconfig is never dropped.
const reads = (path: string): Reader => ({
  test: (text) => text.includes(path) || globs(text).some((glob) => lists(glob, path)),
});
```

## The answer first, and the doubt at the top

Removing the raw check alone, as the ticket asks, would drop real tests from the merge line. I measured it on the 30
commits on main from 2026-11-14 to 2026-11-28 that touched only a lockfile, a `package.json` or a `tsconfig*.json` (a
scratch script ran `narrow` from `vitest.changed.ts` on each commit's own before and after files):

| Rule                                                                          | Commits that still select every test | Commits that narrow |
| ----------------------------------------------------------------------------- | ------------------------------------ | ------------------- |
| Today's provider, bypass removed (the ticket's fix)                           | 24 of 30                             | 6 of 30             |
| Provider with glob readers, bypass removed (this plan)                        | 29 of 30                             | 1 of 30             |
| This plan, once `oxlint-plugins/**` leaves the triggers (ticket 2425, step 3) | 2 of 30                              | 28 of 30            |

- **The 6 commits the ticket's fix would narrow lose a real reader in 5 of them.** `kalfa/git/package.json` (twice),
  `kalfa/cli/package.json`, `kalfa/github/package.json` and `kalfa/config/package.json` narrow to 58, 58, 59, 102 and
  529 files, and none holds `oxlint-plugins/kalfa-manifests.test.ts`. That test lists `kalfa/*/package.json` with
  `git ls-files` and decodes every one (its lines 26-44). Today CI runs it on such a change, because the bypass selects
  everything. The same holds for tsconfigs: `oxlint-plugins/duplicate-packages.test.ts` (line 90) and
  `oxlint-plugins/vendored.test.ts` (line 260) read every tracked `tsconfig*.json`. By the same rule, the 30 files the
  ticket counts for pull request 2408 (`kalfa/identity`) leave out `kalfa-manifests.test.ts`. I did not run that branch.
- **Why most commits still select all:** the provider adds the tests that read a changed file, and many of those
  readers live under `oxlint-plugins/`, which is itself a rerun trigger (`vitest.config.ts:83`). Vitest then sees a
  trigger in the provider's answer and selects all. This is safe, and it is why the ticket's merge queue numbers will
  barely move until ticket 2425 takes `oxlint-plugins/**` out of the triggers.
- **So this pull request buys correctness now and speed later.** It is still the first step: ticket 2425 alone would
  leave the raw check in place, which still selects all for every lockfile, manifest or tsconfig change. With both, 28 of
  the 30 commits narrow, to between 12 and 606 files (the larger ones reach `kalfa/config` or `next/packages/vitest`,
  which most packages depend on).
- **Doubt (80%):** the glob rule counts a quoted string with a `*` in any test's text, comments included. It found the
  readers above and some false ones (`.github/ci/workflow-lint/caches.test.ts` names `'*tsconfig*.json'` inside workflow
  text). False ones cost a few files, never a miss. What settles it: the first pull request after ticket 2425, whose
  size step prints its `legs:` line.

The owner's targets of 2026-11-28 (push to green within 1 minute, push to merged within 2) are not reached by this pull
request alone. Its share is to stop running 3 `next` legs and 2 `related` legs where a change reaches a few packages,
once ticket 2425 lands.

## Searched first

- The ticket body whole, and tickets 2425 and 2458 whole (https://github.com/kamp-us/tea-fabrika/issues/2425,
  https://github.com/kamp-us/tea-fabrika/issues/2458). Pull request 2414 (shard balancing) and branch
  `fabrikalfa/delete-guards` were not read: GitHub's GraphQL is closed to this session, and neither touches the lines
  below by the brief's account.
- The code on main at f336b76a4: `.github/ci/legs.ts` whole, `.github/ci/related.ts` lines 1-80 and 585-660,
  `.github/ci/proof.ts` lines 1-60 and 480-510, `.github/ci/changes.mjs`'s `readers` and `readPaths`,
  `vitest.changed.ts` whole, `vitest.config.ts` lines 60-200 and 350-356, and `.github/workflows/check.yaml` lines
  170-190 and 430-480. Its comment at line 440 already says what this plan makes true: Vitest's `--changed` picks
  everything only when a trigger survives `vitest.changed.ts`.
- The tests that pin today's check: `.github/ci/legs.test.ts` (the stand-in for `vitest list`, lines 620-810),
  `.github/ci/related-selection.test.ts` (D1, lines 575-860), `.github/ci/related.test.ts` (lines 120-150),
  `.github/ci/proof.test.ts` (lines 60-135, 390-470), and `vitest.changed.test.ts` (L1 to L10).
- Installed Vitest 5.1.2 (`node_modules/vitest/package.json`). Read in its
  `dist/chunks/cli-api.9v9AxcPO.js`: `filterTestsBySource` (lines 11019-11054) calls the provider, then returns every
  spec when any returned file matches `forceRerunTriggers`; `getAffectedSpecifications` (lines 5684-5700 and 7092-7100)
  matches the config's own imports against the same returned list. So the provider's answer, not git's raw paths, is what
  both checks read.
- `rg -il "forceRerunTriggers|vitest.changed|rerun trigger"` and `rg -il "changed tests|narrow"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks`: no hit names this rule. Decision 0002
  (today's version is frozen) does not hold CI tooling back: the brief names this as CI tooling work, and `next/` runs
  on it.

## How others do it

- **Vitest** (read in 5.1.2, above): the provider gives the changed files, and Vitest alone decides whether a trigger
  is left. A caller that checks triggers first, as legs.ts does, can only select more, never less.
- **Nx** (from memory, not fetched): `nx affected` with `projectsAffectedByDependencyUpdates: "auto"` reads which
  projects a lockfile change touches, and a project that reads files outside its folder declares them as `inputs`, often
  as globs (`{workspaceRoot}/**/package.json`). The glob is the declaration. Here a test's own glob in its text plays
  that part.
- **Turborepo** (from memory, not fetched): a lockfile diff picks the packages whose resolved versions changed, and a
  task's `inputs` globs say what else it reads.
- **Bazel** (from memory): a test runs again when any declared input changes, and a `glob()` in a BUILD file is how a
  rule reads many files. No undeclared read is seen, which is the same limit this plan names under "cannot tell".

## The shape

### Files

| File                                                                                                                                                                                    | Owner | Product lines expected | Change                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `.github/ci/legs.ts`                                                                                                                                                                    | tests | 4                      | `force` is `paths === null`; the comment above `changed` says Vitest decides the triggers                       |
| `.github/ci/related.ts`                                                                                                                                                                 | tests | 6                      | drop `triggers` and the `isTrigger` import; `full` is `changed === null`; `need` is `wantsConsumerLaw(changed)` |
| `vitest.changed.ts`                                                                                                                                                                     | build | 15                     | text readers match a named path or a glob that lists it                                                         |
| `.github/ci/legs.test.ts`                                                                                                                                                               | tests | tests                  | LG1                                                                                                             |
| `.github/ci/related-selection.test.ts`                                                                                                                                                  | tests | tests                  | D1's model: a trigger no longer means full, and keeps no P1 by itself                                           |
| `.github/ci/related.test.ts`                                                                                                                                                            | tests | tests                  | read; change only if a law there pins the raw check                                                             |
| `vitest.changed.test.ts`                                                                                                                                                                | tests | tests                  | L11, L12                                                                                                        |
| `.github/ci/proof.ts` `.github/ci/proof.test.ts` `.github/ci/changes.mjs` `.github/ci/workflow-lint/caches.test.ts` `.github/workflows/check.yaml`                                      | tests | 0                      | read, unchanged                                                                                                 |
| `vitest.config.ts` `package.json` `pnpm-lock.yaml` `pnpm-workspace.yaml` `.oxlintrc.json` `.oxfmtrc.json` `layer-rules.json` `kalfa/git/tsconfig.json`                                  | tests | 0                      | read, unchanged: named as triggers or examples                                                                  |
| `oxlint-plugins/kalfa-manifests.test.ts` `oxlint-plugins/duplicate-packages.test.ts` `oxlint-plugins/vendored.test.ts` `oxlint-plugins/script-reads.mjs` `scripts/kalfa-config.test.ts` | tests | 0                      | read, unchanged: the readers L12 names                                                                          |
| `.github/` `.github/ci/` `.github/ci` `oxlint-plugins/` `oxlint-plugins/**`                                                                                                             | tests | 0                      | folders named in prose                                                                                          |
| `.agents/skills/lead/scripts/mutbox.test.ts` `.agents/skills/mutation/scripts/survivors.test.ts` `next/apps/fabrika/src/settings-generated.test.ts`                                     | tests | 0                      | read, unchanged: cited as evidence                                                                              |

Every file under `.github/` is an exam path, so the tests step writes the legs.ts and related.ts changes beside their
laws, and the build step writes `vitest.changed.ts` alone. `.github/ci/proof.ts` and `.github/ci/proof.test.ts` stay as
they are (the first open question). `isTrigger` stays in
`legs.ts`, because `proof.ts` and `related-selection.test.ts` import it.

### legs.ts

```ts
// legs.ts main, after. A sketch.
const paths = head.status === 0 ? readPaths(run.base, head.stdout.trim(), run.event) : null;
// Unreadable history lists everything. A readable one always passes `--changed`: Vitest runs
// vitest.changed.ts, then selects all only when a rerun trigger is left in its answer.
const force = paths === null;
const changed = validSha(run.base) && !force ? [`--changed=${run.base}`] : [];
// `picked`, `outputs(run, legs, selected, force)` and the note are unchanged.
```

`outputs`'s `full` argument keeps its meaning, "this run listed every file without a base", now only for unreadable
history. With it false, a sized run with an end-to-end leg prints `base=`, and those legs run `--changed` from the same
commit (check.yaml line 476), so they get the same narrowing.

### related.ts

```ts
// related.ts run, after. A sketch.
const full = changed === null; // history unreadable: list every file
const narrowed = base !== null ? [`--changed=${base}`] : [];
const need = wantsConsumerLaw(changed); // wantsConsumerLaw(null) is already true
// next-integration's readers: `!full && changed?.some(...)` becomes `changed?.some(...)`.
// record: { event, base, head, at, changed, full, ...selected }  -- `triggers` leaves the record
```

P1 (`scripts/kalfa-config.test.ts`) was added on every trigger change because the run was full. Now a lockfile change
that reaches `kalfa/config` reaches the root package too (the root links to it), so Vitest's own `--changed` lists P1 in
`tooling`, and a change Vitest cannot narrow lists every `tooling` file, P1 among them. So P1 needs no add-on for a
trigger.

### vitest.changed.ts

```ts
// A sketch. `Reach.readers` widens from RegExp[] to Reader[]; a RegExp is a Reader, so `script`'s
// readers for the root manifest stay as they are.
type Reader = { readonly test: (text: string) => boolean };

// Vitest's installed picomatch, as legs.ts and vitest.config.ts load it.
const match = createRequire(import.meta.resolve("vitest/package.json"))("picomatch");

/** The quoted globs in a text: strings with a `*` whose last part holds a letter, so `*` and `**` alone are none. */
const globs = (text: string): string[] =>
  [...text.matchAll(/["'`]([^"'`\s]*\*[^"'`\s]*)["'`]/g)]
    .map((found) => found[1] ?? "")
    .filter((glob) => /[A-Za-z]/.test(glob.split("/").at(-1) ?? ""));

/**
 * Whether a glob may list `path`. `basename: true` lets a glob with no `/` match at any depth, as
 * a git pathspec's `*` crosses `/` (`git ls-files "*tsconfig*.json"` lists nested ones), so this
 * matches at least what `git ls-files` and `globSync` match.
 */
const lists = (glob: string, path: string) =>
  match.isMatch(path, glob, { dot: true, basename: true });

/** A test reads a changed file when its text names the file's path from the top, or holds a glob that lists it. */
const reads = (path: string): Reader => ({
  test: (text) => text.includes(path) || globs(text).some((glob) => lists(glob, path)),
});
// `names(LOCKFILE)`, `names(path)` in tsconfigReach and manifestReach become `reads(...)`.
```

The header comment's "a test that names the changed file by its path reads it as text" grows "or holds a glob that
lists it". Its line "A reader on a rerun trigger's path, such as oxlint-plugins/, makes Vitest select all, so it is never
missed" stays true, and the plan's table above is what that costs today.

### One change traced through

A pull request changes `kalfa/git/package.json` (a new export) and nothing else, on a readable base.

1. The size step: `readPaths` gives `["kalfa/git/package.json"]`. `force` is false, so legs.ts calls
   `vitest list --project next --changed=<base>`.
2. Vitest calls `changedFiles.findChangedFiles`. `narrow` sees one manifest inside the workspace package `kalfa/git`,
   with no unnamed script changed, so its reach is `kalfa/git` and its readers `reads("kalfa/git/package.json")`.
3. `spread` adds every package that links to `kalfa/git`, the root among them. The tests of those packages join, and so
   does every test whose text reads the path: `oxlint-plugins/kalfa-manifests.test.ts` holds `"kalfa/*/package.json"`,
   which lists it.
4. Vitest matches the answer against the triggers. `oxlint-plugins/kalfa-manifests.test.ts` matches
   `**/oxlint-plugins/**`, so Vitest lists every `next` file: 381 today, as before. After ticket 2425, the same answer
   has no trigger, and Vitest lists the `next` files among about 71 (the scratch run's count over all projects), plus the
   reader tests legs.ts always adds.
5. The related step does the same for `tooling` with `--project tooling --changed=<base>`. P1 is not added by path:
   `wantsConsumerLaw` is false for this path.

## Generators

`vitest.changed.test.ts`'s L11 draws a workspace with the existing `shapes` generator, one changed file, and up to six
extra test files, each from one reader class. The changed file is a lockfile change to one package's dependency (as
L1), that package's `package.json` (as L5's `own`), or its `tsconfig.json` (as L4's `own`).

- (a) a test outside every reached package whose text names the changed path from the top
- (b) a test whose text holds a glob with a `/` that lists the path: `packages/*/package.json`, `packages/*/tsconfig.json`
- (c) a test whose text holds a glob with no `/` that lists it only at depth, as a git pathspec does: `*tsconfig*.json`
- (d) a test whose text holds a `**/` glob: `**/package.json`, `**/tsconfig*.json`, `**/pnpm-lock.yaml`
- (e) a test whose only glob is stars: `"*"`, `"**"`, `"**/*"`
- (f) a test whose glob lists other paths only: `next/*/package.json`, `packages/*/README.md`
- (g) a test that names only the bare file name, as a fixture writer does: `writeFileSync("package.json", "{}")`
- (h) a reader of class (a) to (d) that sits under `oxlint-plugins/`, a rerun trigger's folder

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Kind | Generator                                                                                                                                                        | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LG1 the size step, run as CI runs it, passes `--changed=<base>` on a readable change that touches a lockfile, a `package.json` or a `tsconfig*.json`, so it lists only what the stand-in reaches and the reader tests; unreadable history still lists everything. The existing `expectOrdinary` law in `.github/ci/legs.test.ts` gains a `trigger` input: the change commit also writes one of those files. 12 runs, as the law has today (2 parts of 6, each a process) | test | Effect Arbitrary: OrdinaryFiles                                                                                                                                  | put `paths.some(isTrigger)` back in `force` (red: the whole universe listed on a trigger change); `force` drops `paths === null` (red: an unreadable base lists the reach only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| LG2 on a push to main whose readable change touches a trigger, the size step prints `base=` for the end-to-end legs. Extends the "prints the base only on a sized run with an end-to-end leg" law at line 575 with that change                                                                                                                                                                                                                                           | test | scenario: a push to main whose change is `pnpm-lock.yaml` and one `next/` file, with the stand-in                                                                | pass `force` true for a trigger again in `outputs` (red: no `base=`, so the visual legs run every file)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| D1 the related selector, run as CI runs it, on a readable change with or without a trigger, lists `tooling`'s reach from `--changed`, adds P1 exactly when `wantsConsumerLaw` holds, and adds the integration readers for a `next/` or `kalfa/` change. The model in `.github/ci/related-selection.test.ts` drops `full = given.trigger`: a trigger is a changed file like any other. 12 runs, as today                                                                  | test | Effect Arbitrary: Selected                                                                                                                                       | put `triggers.length > 0` back into `full` (red: every `tooling` file listed); `need` keeps its `full` term with `full` true on a trigger (red: P1 listed for a lockfile change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| D1 scenario "a rerun trigger, which runs everything and so P1" becomes "a rerun trigger on a readable change, which Vitest narrows and which keeps no P1"                                                                                                                                                                                                                                                                                                                | test | scenario: `chosen("docs", { trigger: true })`                                                                                                                    | the same two plants as D1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| L11 a narrowed change selects every test that names its path or holds a glob listing it, and no test whose globs list other paths or are only stars. Over the whole class: classes (a) to (h). 100 runs, the file's `options`                                                                                                                                                                                                                                            | test | fc.property: shapes, the changed kind, and a subarray of the reader classes                                                                                      | `reads` checks only the glob branch (red on (a): a test naming the full path is dropped); drop the glob branch from `reads` (red on (b), (c) and (d): the scanners are dropped); `lists` without `basename: true` (red on (c): a pathspec glob lists nothing nested); drop the letter check in `globs` (red on (e): every test selected); match a glob against the file name alone, ignoring its folders (red on (f): a glob of other folders selects the test); count a bare file name as a reader (red on (g): every fixture writer is selected); filter readers under a trigger folder out of the answer (red on (h): the answer lacks the reader, so Vitest would not select all) |
| L12 on this repo's own files, `narrow(["kalfa/git/package.json"])` holds `oxlint-plugins/kalfa-manifests.test.ts`, and `narrow(["kalfa/git/tsconfig.json"])` holds `oxlint-plugins/duplicate-packages.test.ts` and `oxlint-plugins/vendored.test.ts`                                                                                                                                                                                                                     | test | vector: this repo's tracked files at the test's head, read with `git ls-files` and `readFileSync`; the three readers were found by the scratch run of 2026-11-28 | the same as L11's first plant (red: none of the three is in the answer)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| L1 to L10 in `vitest.changed.test.ts` stay green: the readers' shape widens from RegExp to Reader, and every law there that says "one that names package.json only is not" still holds (class (g))                                                                                                                                                                                                                                                                       | test | scenario: the existing laws, unchanged                                                                                                                           | count a bare file name as a reader (L4 and L5 red on `tools/generic.test.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

No law here is host-only: each runs on a stand-in (`legs.test.ts` and `related-selection.test.ts` start the script over a
stand-in `pnpm`, in a temporary git repository) or on files alone. None is an `.integration.` law. Lint or type: none of
these is a shape of code, so each is a test.

## What still selects every test after this

Each of these is unchanged, and each runs every test on the merge line, as today.

- **Unreadable history:** legs.ts when `readPaths` gives `null` (no base, a base Git does not have); related.ts when
  `BASE` is missing or not a commit; the provider when `git show` of the base fails, so the lockfile's start cannot be
  read (L3).
- **The root's tsconfig,** any tsconfig outside a workspace package, and one another package's tsconfig extends (L4).
- **The lockfile's own parts:** pnpm's first document, `settings`, `catalogs`, `overrides`, `patchedDependencies`, a
  package no importer resolves, the root importer's entry, and a lockfile that is not format 9.0 or does not parse (L2).
- **The root `package.json`:** any key but `scripts` and the dependency fields, a dependency change with no lockfile
  change, and a changed script pnpm runs unnamed (L5, L6, L8). A manifest outside every package.
- **Test setup and the config:** `scripts/vitest.setup.ts` (Vitest runs all when a setup file changed) and every file
  `vitest.config.ts` imports (ticket 2458).
- **The other triggers:** `pnpm-workspace.yaml`, `.oxlintrc.json`, `.oxfmtrc.json`, `oxlint-plugins/**`,
  `layer-rules.json`, `fixtures/**`, `.gitattributes`, and Vitest's own defaults.
- **Any reader under a trigger folder,** which today is most kalfa manifests and every tsconfig, until ticket 2425.
- **A branch's proof run** (`proof.ts`), which keeps its raw check (the first open question).

## Existing tools

- Glob matching in `vitest.changed.ts`: searched the repo for a matcher already loaded beside Vitest. legs.ts and
  `vitest.config.ts` load Vitest's installed picomatch with `createRequire`; the new `lists` uses the same one, with
  `basename: true` for git's pathspec reach. No new dependency.
- Finding globs in a text: searched `vitest.changed.ts` (its `strings` reads quoted strings in a tsconfig) and
  `oxlint-plugins/script-reads.mjs` (it reads script names, not globs). `strings` reads double quotes only, and tests use
  all three quote marks, so `globs` is a new function of 4 lines in the same file. No npm package extracts globs from
  source text in a way that beats one regex here.
- No new code file.

## New names

None. `Reader` is a type local to `vitest.changed.ts`, and `reads`, `globs` and `lists` are local functions: no domain
word, so no glossary entry.

## Is this a setting?

No. Which files select every test is the config's `forceRerunTriggers`, already declared once in `vitest.config.ts`.
This plan adds no choice a person would tune: the glob rule is how a test's reads are found, and a looser or tighter
rule would be a bug, not a preference.

## Records

- The related step's record (`related.ts`, written beside its output) loses its `triggers` key. Lost fact: which of
  git's changed files matched a trigger. It is not lost: the record keeps `changed`, git's full list, and the triggers
  are those of `vitest.config.ts` at the record's `head`. `full` stays and now means "history unreadable, every file
  listed".
- The size step's summary line already gives the count of listed files (`legs: <n> vitest files ...`), so the
  ticket's "the step summary line shows the count" needs no change.
- Fact to keep now: the measurement in this plan's first table, from main's commits of 2026-11-14 to 2026-11-28. The
  narrowing rule and the triggers both change in the next two tickets, so the same numbers cannot be read again later.
  This plan file is that record.

## Size

1. This pull request: 25 lines of product code in three files, and laws in four test files. It lands whole.

About 85% sure of the 25 lines: the three sketches above are most of them. The test steps are larger: LG1 and D1
extend two process-starting laws, and L11 and L12 are new. 2 to 3 agent hours in all.

Estimate: 4 steps, $20

## What this cannot tell

- **A test that finds a file by folders it computes,** with neither the path nor a glob in its text, is not a reader by
  this rule. I searched the tests of `next`, `tooling` and `next-integration` for `readdirSync`, `globSync` and
  `git ls-files` near `package.json` or `tsconfig`, and every hit held a glob. A future test may not. Main's full run,
  on every push to main and hourly, is the net.
- **A test that imports another package's manifest as JSON** by a relative path (`../../kalfa/git/package.json`) is not
  a reader by this rule either, since `reads` sees text, not the reader's own folder. I found none outside a package's
  own folder; `.agents/skills/lead/scripts/mutbox.test.ts` imports the root `package.json`, which the root's own rules
  cover.
- **The selection sizes in the first table** come from a scratch run over every tracked test file, today's frozen
  `packages/` and `apps/` among them, which CI does not run. They are upper bounds for the merge line's projects.
- **The merge queue time this saves** is not measured: it needs ticket 2425, and then the queue's own runs.
- Pull request 2414 and branch `fabrikalfa/delete-guards` were not read, so a clash with them is not ruled out. Both, by
  the brief, touch other lines.

## Open questions

1. May a branch's proof run (`proof.ts`) use the narrowed set too? It is started by hand before merge, off the merge
   line, and its full set is pinned by its own laws P6 and P7 in `.github/ci/proof.test.ts`, so changing it is its own
   piece of work. My lean: keep it as it is in this pull request, and file it as a follow-up only if a proof run's time
   matters to the owner's targets, 85% sure, because the targets are about push to green and push to merged, which the
   proof run is not part of.

## Calls taken

- Close the reader gap in this pull request rather than a later one (90%): without it, the ticket's fix drops
  `oxlint-plugins/kalfa-manifests.test.ts` and the tsconfig scanners from kalfa package changes, which the owner's
  "quality must not drop" rules out.
- Leave `oxlint-plugins/**` in the triggers here (90%): taking it out is ticket 2425's step 3, and tests outside that
  folder read its test files as text (`.agents/skills/mutation/scripts/survivors.test.ts`,
  `next/apps/fabrika/src/settings-generated.test.ts` and others), which that ticket must weigh.
- Count a glob in a comment as a reader, as `names` already counts a path in a comment (85%): an upper bound costs a few
  files, a lower one costs a miss.

## Findings

- `vitest.changed.ts`'s readers miss tests that scan many manifests or tsconfigs by glob, today, on every laptop
  `--changed` run: `narrow(["kalfa/git/package.json"])` on main at f336b76a4 gives 58 files without
  `oxlint-plugins/kalfa-manifests.test.ts`. This plan fixes it, so it needs no ticket of its own.
- The ticket's premise that `narrow` "reduces PR 2408's change to 30 test files" counts a selection that leaves out a
  real reader. Ticket 2425's expected gain depends on this plan's glob rule landing first, or its narrowed runs miss the
  same tests.
