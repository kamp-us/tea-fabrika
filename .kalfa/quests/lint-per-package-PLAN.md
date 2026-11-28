
Plancheck-Version: 3

# Plan: lint blocks per package, and a lint change that stops running every test (ticket 2425)

This is today's tooling and CI, read by both versions: the lint config, `oxlint-plugins/`, the Vitest config and its
`--changed` provider, two lead scripts and one CI script. No product code in `next/` or `kalfa/` changes; only the
lint blocks that judge it move to a file beside it. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2425.

```ts
// The whole idea, a sketch. Nothing here was type-checked.

// 1. CI reach (pull request 1). A lint file stops being a rerun trigger. vitest.changed.ts swaps it for
//    the code files that name it, and Vitest walks their importers, as it already does for a tsconfig.
//      .oxlintrc.json, any oxlint-blocks.json      -> every code file whose text names one of the two
//      oxlint-plugins/<src>, vendor/<src>          -> itself (the import graph), plus those same readers
//      layer-rules.json                            -> every code file whose text names it
//    About 85 of the repo's 1261 test files read the lint config, 3 of them in next/. Today all of them run.

// 2. Blocks per package (pull request 2). The root config keeps the base and lists, in order, the files
//    that hold every override block. oxlint's own `extends` reads them; nested lookup stays off.
// .oxlintrc.json
{
  "plugins": [...], "jsPlugins": [...], "categories": {...}, "options": {...}, "ignorePatterns": [...],
  "rules": { /* the base, as today */ },
  "extends": [
    "./oxlint-blocks.json",                   // the 75 blocks shared by more than one package, and today's version's
    "./kalfa/cli/oxlint-blocks.json",         // then one file per package, sorted by path: 16 files, 59 blocks
    // ...
    "./next/programs/inbox/oxlint-blocks.json"
  ]
  // no "overrides" of its own
}
// kalfa/git/oxlint-blocks.json: only "overrides", every `files` glob starting with "kalfa/git/"
{ "overrides": [ { "files": ["kalfa/git/src/**"], "excludeFiles": [...], "rules": { ... } } ] }

// 3. The law that no file loses a rule: for every tracked file, the rule table oxlint gives it, read from
//    `oxlint --print-config` (oxlint's own resolution of `extends`), is the same on the branch as on main.
effective(printed, file)  // each rule's entry from the last block that reaches the file, root rules first
differences(before, after, files)  // the files whose table changed, and how; [] for this move
```

## Calls under 80%, read these first

- **The proof's glob matcher is ours, not oxlint's, 80% that it is enough.** The per-file law reads which block reaches
  which file with `node:path`'s `matchesGlob` (plus oxlint's no-slash reading), as `config-blocks.test.ts` does. It
  judges main and the branch alike, and this move rewrites no glob, so a matcher gap could only hide a change in which
  block wins where the two matchers disagree. Two more checks cover that: `pnpm lint`'s JSON findings, main against
  the branch, must be equal (the ticket's own done-when), and every plant test runs on the new layout. What would
  settle it: a glob form the matcher cannot read showing up in a block; L22 refuses those forms.
- **The laptop keeps refusing a local `--changed` run after a lint file change, 80%.** CI stops treating lint files as
  triggers, but a local `--changed` run would now start about 85 heavy tooling tests that spawn oxlint. The local
  refusal keeps the old list (`vitest.config.ts` passes it to `broadRefusal`), so the laptop behaves as today and
  `vitest.hostrun.ts`'s message stays true. Doubt: the lead may prefer the laptop to run them; the cost is one list.

## What the ticket's fix missed: the tryouts

Run on oxlint 1.90.0 (the lockfile's version) in a scratch folder, 2026-11-28. The ticket proposed nested lookup: each
package keeps an `.oxlintrc.json` that `extends` the root, and `lint.ts` drops `--config` and `--disable-nested-config`.
That fails this ticket's main rule, that no file loses a rule:

- **The root's blocks stop reaching a package.** When `pkg/a/.oxlintrc.json` extends the root, the root's override
  globs are read from `pkg/a/`. A root block for `pkg/**` no longer reached `pkg/a/src/x.ts`; a root block for `src/**`
  did. Today 75 blocks name folders from the top (every kalfa test file, all of next/), so every package would lose them
  or need its own copy of each.
- **`env`, `globals`, `settings` and `ignorePatterns` do not pass through `extends`.** In the package, `window` and a
  declared global were undefined, and a file under the root's ignored `**/skip/**` was linted. The root sets no `env`,
  `globals` or `settings` today (ticket doubt D1 answered), but `**/fixtures/**` would start being linted inside a
  package.
- **A nested config with no `extends` silently drops every rule** for its folder: a file there had no findings at all.
  This is the risk `lint.ts` names when it turns nested lookup off.
- **Order in nested lookup:** root rules, then the package's rules, then the root's overrides, then the package's.

The root `extends` an ordered list of files instead. The same tryouts:

- Blocks from extended files apply in the list's order, then the root's own overrides. A later block's entry replaces
  an earlier one whole, as today.
- Their globs are read from the root, the config that holds the `extends`: `pkg/a/src/**` reached, `src/**` did not.
  So a package file writes full paths, the same strings as today, and no glob is rewritten.
- A JS plugin rule set in an extended file fires (the root loads `jsPlugins`), `ignorePatterns` holds, comments are
  allowed, and `--config` with `--disable-nested-config` still follows `extends`.
- `--print-config` prints the resolved `overrides` in order, so `lint.ts`'s warn-line check and the anti-slop lock,
  which read the printed config, see every block unchanged.
- A missing extended file fails loudly: oxlint prints "Failed to parse oxlint configuration file" and `--print-config`
  exits 1, so `lint.ts` stops with "oxlint did not finish".
- An extended file's top-level `rules` reach every file in the repo (the root's own `rules` still win). So a blocks
  file may hold only `overrides` (L18).
- `extends` takes no glob (`./**/lint.json` is read as a file name), so the root lists each file.

## Grouping the blocks: what changes order, measured

A scratch script read main's `--print-config` (`cb097b5d2`), took each of the 133 override blocks whose every `files`
glob lies in one package (`kalfa/<name>/` or `next/<group>/<name>/`), and moved each package's blocks after all the
others, keeping their order. Over the 2717 tracked files oxlint lints, it compared each file's rule table before and
after, rule by rule.

| Grouping | Changed tables |
|---|---|
| Package blocks after the shared ones, as is | 1 rule, 24 files: block 49 spans libfabrika and kalfa/config, so it stayed shared and libfabrika's block 48 moved past it |
| The same, with block 49 split into its libfabrika part and its kalfa/config part | 0 |
| Package blocks before the shared ones (the root keeping the shared blocks as its own overrides) | 56 rules, hundreds of files |

So the shared blocks go first, in a root `oxlint-blocks.json`, and the root keeps no overrides. 59 blocks move to 16
package files, and 75 stay shared, today's version's included (it is frozen, and nothing builds on it). Splitting
other blocks that span packages added a conflict (block 91 after libfabrika's part of block 90), so only block 49 splits.

## How others do it

- **oxlint** (read from the installed `node_modules/oxlint/configuration_schema.json`): `extends` is "a path to a
  configuration file, resolved relative to the location of the configuration file that contains the `extends`
  property", and "configurations are merged from the first to the last, with the last configuration overriding the
  previous ones". Its nested lookup is the other way it offers; the tryouts above show why it does not fit here. The
  oxlint docs pages on nested configs were not fetched: `oxc.rs` is outside this session's network.
- **ESLint** moved from nested `.eslintrc` files that cascade to one flat `eslint.config.js` at the root, whose globs
  are read from the root, and which imports config objects from other files (ESLint's "Configuration Files" page; not
  fetched here, `eslint.org` is outside this session's network). This plan is that shape in oxlint's JSON: one root,
  pieces in their own files, one order.
- **Nx and Turborepo** narrow a change to the projects it reaches; `vitest.changed.ts` already cites them for the
  lockfile. A lint file change reaching only the files that read it is the same move.

## The shape

### Pull request 1: CI reach

```ts
// vitest.changed.ts, a sketch. Today `narrowed` takes the lockfile, tsconfigs and manifests.
const CONFIG = /(?:^|\/)(?:\.oxlintrc\.json|oxlint-blocks\.json)$/;
// The modules the config's `jsPlugins` load: a change to one changes what every lint run reports.
const LOADED = /^(?:oxlint-plugins|vendor)\/(?!.*\.test\.)/;
const LAYERS = "layer-rules.json";

/** A code file outside fixtures/, node_modules/ and dist/: a test, or a module a test imports. */
const code = (path: string) => /\.(?:[cm]?[jt]sx?)$/.test(path) && !/(?:^|\/)(?:fixtures|node_modules|dist)\//.test(path);

// What a lint file reaches: every code file that names it. A module that names it (plant.ts,
// one-rule.test-support.ts) comes back as a changed file, so Vitest's graph walk picks every test that
// imports it. A name in a comment counts: that over-matches, which reruns a test and never misses one.
type Reach =
  | { readonly _tag: "all" }
  | {
      readonly _tag: "some";
      readonly packages: readonly string[];
      readonly readers: readonly RegExp[]; // tests whose text matches, as today
      readonly sources: readonly RegExp[]; // new: any code file whose text matches
    };

// CONFIG path  -> { packages: [], readers: [], sources: [/\.oxlintrc\.json|oxlint-blocks\.json/] }
// LOADED path  -> the path stays in the list as it is, and adds the same `sources`
// layer-rules.json -> { packages: [], readers: [], sources: [/layer-rules\.json/] }
```

- `vitest.config.ts`: the three globs for the lint config, the plugin folder and the layer table leave
  `forceRerunTriggers`. The local refusal reads `[...forceRerunTriggers, ...WIDE]`, where `WIDE` holds those three
  globs and `**/oxlint-blocks.json`, so the laptop refuses as before (call above).
- The modules `vitest.config.ts` itself imports from `oxlint-plugins/` (`script-reads.mjs`, and `test-kind.ts`
  through `vitest.hostrun.ts`) are not kept as triggers, 80%: `vitest.changed.ts` and `vitest.hostrun.ts` are no
  triggers today, and a change to them runs the tests that import them. Main's full run is the net, as for those.
- CI's own scripts read the trigger list from `vitest.config.ts`, so the legs, the related job and the proof run all
  follow with no change of their own.

### Pull request 2: blocks per package

```ts
// oxlint-plugins/config-files.ts, a sketch. The one reader of the lint config's files.

/** One file of the lint config: its path from the top, and its text, comments included. */
interface ConfigFile { readonly path: string; readonly text: string }

/** The root config, then each file its `extends` lists, in order; `null` when one cannot be read or parsed. */
export const configFiles = (read: (path: string) => string | null): ReadonlyArray<ConfigFile> | null;
// read = from the working tree (fs), or from a commit (`git show <sha>:<path>`, for anti-slop's merge base)

/** Copy every config file to the same path under `at`, for a test that lints in a scratch folder. */
export const copyConfig = (root: string, at: string): void;

/** What is wrong with the layout, one line each; [] when it holds. lint.ts prints them on a whole run. */
export const layout = (files: ReadonlyArray<ConfigFile>, tracked: ReadonlyArray<string>, packages: ReadonlyArray<string>): ReadonlyArray<string>;
// - the root holds no `overrides`
// - the root's `extends` is "./oxlint-blocks.json", then every tracked `<package>/oxlint-blocks.json`, sorted
// - a blocks file holds only `overrides`
// - in a package's file, every `files` glob starts with "<package>/"
// - in the root blocks file, no block whose every `files` glob lies in one package
//   (it belongs in that package's file: "No package edits the root config to add its own rules")
// - no `files` or `excludeFiles` glob that starts with "./", which neither oxlint's reading nor the proof's matcher shares
// A package is a folder `kalfa/<name>` or `next/{packages,programs,apps}/<name>` that holds a tracked manifest.
```

```ts
// oxlint-plugins/same-rules.ts, a sketch. A tool and two pure functions.

/** `oxlint --print-config`'s output, decoded with anti-slop.ts's `Printed` schema, widened to every key. */
type Printed = { readonly rules: Record<string, unknown>; readonly overrides: ReadonlyArray<Block>; /* and the top-level keys */ };

/** A file's table: each rule's entry from the last block that reaches it, root rules first; and the
 *  `plugins`, `env` and `globals` of every block that reaches it, in order. */
export const effective = (printed: Printed, file: string): Readonly<Record<string, unknown>>;

/** Each file whose table differs, with the rules that differ; and each top-level key that differs. */
export const differences = (before: Printed, after: Printed, files: ReadonlyArray<string>): ReadonlyArray<Difference>;

type Difference =
  | { readonly _tag: "file"; readonly file: string; readonly rules: ReadonlyArray<string> }
  | { readonly _tag: "top"; readonly key: string };

// node oxlint-plugins/same-rules.ts <commit>
//   prints `--print-config` of <commit>'s config (its files laid in a scratch folder with the plugin folders
//   linked) against the working tree's, over the tracked files oxlint lints; exits 1 on any difference.
```

Each reader of the lint config's text reads every file through `configFiles`, and each test that lints in a scratch
folder copies them with `copyConfig`. The readers found by `rg oxlintrc` on main:

| Reader | Today | After |
|---|---|---|
| `one-rule.test-support.ts` `ruleBlocks`, `plant.ts` | the root's text; `plant.ts` copies the root | every file's blocks, in order; `copyConfig` |
| `config-blocks.test.ts` | the root's text | every file's blocks; its first exemption (block 49) becomes two, one per part |
| `anti-slop.ts` `baseConfig`, `baseLists` | the root at the merge base | every file at the merge base (main's single file reads the same) |
| `edge-config.test.ts` (next/'s exam) | the root's text | every file: an edge rule turned off in a package file must turn it red |
| `advice.test.ts`, `anti-slop.test.ts`, `no-stability-tag.test.ts`, `no-static-layer.test.ts`, `plants.test.ts`, `schema-names.test.ts` | the root's text | every file |
| `one-rule.test.ts`, `one-store-hook.test.ts`, `plants.test.ts`, `prefer-schema-arbitrary.test.ts`, `program-package-layout.test.ts`, `advice.test.ts` | copy the root to a scratch folder | `copyConfig` |
| `lint.ts`, `jsdocs.test.ts`, `decode-guards.test.ts`, `service-id.test.ts` | spawn oxlint with the root, or read `--print-config` | no change: oxlint follows `extends` |

The lead's tools and CI's path filter also name the config:

- `loosening.sh` lists "removed override" per `.oxlintrc.json` file. It reads every lint config file of each tree as
  one set of blocks, so a block moved between files is no removal, and a block gone from all of them still is. This
  move then shows two hand checks, the two parts of block 49, which the lead should read anyway.
- `replay.ts`'s oxlint replay matches every lint config file, and lays every one of that version's files over the
  tree, not only `.oxlintrc.json`.
- `changes.mjs`'s `lint` takes `oxlint-blocks.json` files too, so a package's blocks change runs next/'s reader tests
  alone, as a root change does today, and not all of next/.
- `exam-paths.json` gets a row `**/oxlint-blocks.json`, "the lint rules of one package", so only the tests step writes
  a package's lint rules, as it writes the root's. `commits.test.ts` holds that list as an inline snapshot.

## One value traced through

A pull request adds one ban to `kalfa/git`'s blocks, after both pull requests land.

1. It edits `kalfa/git/oxlint-blocks.json` alone. The root and every other package's file stay as they are, so a
   second package's pull request the same day touches other files.
2. CI's changes job: the path is a lint file, so next/'s scope is its reader tests (`changes.mjs`).
3. The legs list Vitest's `--changed` files. The path is no rerun trigger now. `vitest.changed.ts` swaps it for the
   code files that name `oxlint-blocks.json` or `.oxlintrc.json`: `config-files.ts`, `plant.ts`,
   `one-rule.test-support.ts`, the tests that read the config, and the 3 next/ readers. Vitest adds the tests that
   import those modules: about 85 files, almost all tooling, where today all 376 of CI's run.
4. The lint job runs `pnpm lint`: `lint.ts` reads the layout (L17 to L22), oxlint reads the root, follows `extends`,
   and the new ban fires where it should. `config-blocks.test.ts` plants the new ban beside the base bans.
5. Before review the lead runs `node oxlint-plugins/same-rules.ts origin/main` and reads which files' tables changed:
   the `kalfa/git` files, and only in `eslint/no-restricted-imports`.

## Generators

- (a) a changed lint config path: the root `.oxlintrc.json`, the root `oxlint-blocks.json`, or a package's.
- (b) a changed module the config loads, under `oxlint-plugins/` or `vendor/`, that is no test.
- (c) a changed `layer-rules.json`.
- (d) a module, no test, whose text names the changed file, which must come back so Vitest walks its importers.
- (e) a test that names no lint file, which must not be picked.
- (f) a test that names the file only in a comment.
- (g) a block moved later past a block that shares no rule with it.
- (h) a block moved later past one that shares a rule and reaches a common file.
- (i) a block whose `excludeFiles` leaves the common file out.
- (j) a glob with no `/`, which oxlint reads at any depth.
- (k) a change to a top-level key only (`categories`, `ignorePatterns`, `jsPlugins`).
- (l) a block with block-level `plugins`.
- (m) a tracked package blocks file that the root's `extends` does not list.
- (n) a blocks file that holds a top-level key besides `overrides`.
- (o) a package file with a `files` glob outside its folder.
- (p) a root blocks file block whose every glob lies in one package.
- (q) a root config that keeps an `overrides` list.
- (r) an `extends` list out of order, or naming a file twice.

## Laws

| Law | Kind | Generator | Plant |
|---|---|---|---|
| L1 a change to a lint config file alone picks the code files that name a lint config, and never every test; 100 runs | test, `vitest.changed.test.ts` | fc.record: tracked files with and without a name, (a) | `narrow` hands back the changed list for (a), so the trigger reading picks all: red |
| L2 a module that names the changed lint file comes back in the list, a test that names none does not, and a name in a comment counts; 100 runs | test | fc.record: files of kinds (d), (e), (f) | drop the non-test files from the match, (d) red; match every test, (e) red; strip comments before matching, (f) red |
| L3 a changed module the config loads stays in the list and adds the config's readers; 100 runs | test | fc.record: a path of (b) with readers | return only the readers, so the graph walk from the module is lost, (b) red; return only the path, readers lost, red |
| L4 a changed `layer-rules.json` picks the code files that name it, and no lint config reader that does not; 100 runs | test | fc.record: (c) with readers of each file | reuse the lint config's pattern for it, (c) red |
| L5 scenario: real Vitest's `--changed` with this provider, on a repo where a test imports a module that names `.oxlintrc.json`, picks that test and not a test beside it, after a change to `.oxlintrc.json` alone | test, beside L10 in `vitest.changed.test.ts` | scenario: a scratch repo of three files and real Vitest | keep `**/.oxlintrc.json` in the triggers: every test is picked, red |
| L6 no lint file, plugin module or `layer-rules.json` is a rerun trigger, and every remaining trigger still is | test, `proof.test.ts` | pinned: its TRIGGERS and PLAIN lists, the lint paths moved to PLAIN | put the plugin folder's glob back in the triggers: red |
| L7 the laptop still refuses a local `--changed` run after a lint file change, with the same message | test, `caps.test.ts` | pinned: its existing trigger cases, `.oxlintrc.json` and `oxlint-plugins/index.ts` | drop `WIDE` from the local predicate: the run is not refused, red |
| L8 `effective` gives each rule the entry of the last block that reaches the file, root rules first; 100 runs | test, `same-rules.test.ts` | fc.record: printed configs of 1 to 6 blocks over 1 to 4 files | take the first block instead of the last: red |
| L9 moving a block past one that shares no rule changes no file's table; 100 runs | test | fc.record: (g) | compare blocks by position instead of by entry, (g) red |
| L10 moving a block past one that shares a rule and a file reports that file and that rule, unless `excludeFiles` leaves the file out; 100 runs | test | fc.record: (h), (i) | ignore `excludeFiles`, (i) red; compare rule names only, not entries, (h) red |
| L11 a glob with no `/` reaches a file at any depth, as oxlint reads it; 100 runs | test | fc.record: (j) | match the glob against the whole path only, (j) red |
| L12 a top-level key that differs is reported, even when no file's rules do; 100 runs | test | fc.record: (k) | compare only `rules` and `overrides`, (k) red |
| L13 a block's own `plugins` is part of each file's table it reaches; 100 runs | test | fc.record: (l) | drop block-level keys from the table, (l) red |
| L14 scenario: every tracked file gets the same rules on the branch as on its merge base: `node oxlint-plugins/same-rules.ts origin/main` prints no difference, for every rule, including where no code fires | scenario, run by the tests step and again by the lead before review | scenario: the real repo, main at the merge base against the branch | move libfabrika's block 48 after block 49's libfabrika part's place, or skip the split: 24 files differ, red |
| L15 scenario: `pnpm lint`'s JSON findings on the branch equal main's, compared as a sorted diff of file, line, rule and message | scenario, run by the tests step and the lead | scenario: `oxlint-plugins/lint.ts --format=json` on both trees | leave one package file out of `extends`: its findings vanish, red |
| L16 every reader of the config's text reads every config file: a package blocks file that turns an edge rule off for a source file turns `edge-config.test.ts` red, and one that drops a base ban turns `config-blocks.test.ts` red | test, pinned in each file | pinned: one planted block in `kalfa/git/oxlint-blocks.json`, run once and restored | read only the root, as today: the planted blocks pass, red |
| L17 a tracked package blocks file the root's `extends` does not list is refused by name; 100 runs | test, `config-files.test.ts`; `lint.ts` prints it on a whole run | fc.record: layouts with (m) | drop the tracked-files check, (m) red |
| L18 a blocks file with any top-level key but `overrides` is refused; 100 runs | test | fc.record: layouts with (n) | allow `rules` beside `overrides`, (n) red |
| L19 a package file's `files` glob outside its folder is refused; an `excludeFiles` glob anywhere is allowed; 100 runs | test | fc.record: layouts with (o) | check `excludeFiles` instead of `files`, (o) red |
| L20 a root blocks file block whose every glob lies in one package is refused, and a block that spans two packages is allowed; 100 runs | test | fc.record: layouts with (p) | refuse any block that names a package, (p) red on the spanning case |
| L21 a root config that keeps overrides, or whose `extends` is out of order or names a file twice, is refused; 100 runs | test | fc.record: layouts with (q), (r) | skip the order check, (r) red; skip the overrides check, (q) red |
| L22 scenario: the real layout passes `layout`, and a glob starting `./` anywhere in it is refused | test | scenario: the repo's own config files | delete the `./` check: a planted `./kalfa/git/src/**` passes, red |
| L23 `loosening.sh` reports no removed override for a block moved between lint config files, and still reports one gone from all of them | test, `loosening.test.ts` | pinned: two trees, one block moved, one block deleted | compare file by file, as today: the moved block is reported, red |
| L24 `anti-slop.ts` reads the exclude lists at the merge base from every config file, and from main's single file alike | test, `anti-slop.test.ts` | pinned: a one-file config and a split config with the same lists | read the root only: the split config's lists are unread, red |
| L25 `changes.mjs` gives a change to a package's `oxlint-blocks.json` next/'s reader scope, not all of next/; 100 runs | test, `changes.test.ts` | fc.constantFrom: the root config, the root blocks file and a package's | match `.oxlintrc.json` only: a package file lands on all, red |
| L26 the exam list holds every lint config file: `kalfa/git/oxlint-blocks.json` is an exam path | test, `commits.test.ts` snapshot | pinned: the exam list | drop the new row: the snapshot is red |

None of these runs only on a real machine: every law runs on a scratch folder or on the repo's own files, and none is
an `.integration.` file.

## Files

| File | Owner | What changes | Product lines expected |
|---|---|---|---|
| `oxlint-plugins/` | tests | named only: the folder whose files are listed below | tests |
| `oxlint-plugins/index.ts` | tests | no change: named as a module the config loads | tests |
| `oxlint-plugins/layers.test.ts` | tests | no change: named in Findings | tests |
| `vendor/` | tests | no change: named as the other folder the config loads | tests |
| `layer-rules.json` | tests | no change: named by L4 | tests |
| `vitest.changed.ts` | build | PR 1: the lint, plugin and layer-rules reach (`sources`), and its header | 55 |
| `vitest.changed.test.ts` | tests | PR 1: L1 to L5 | tests |
| `vitest.config.ts` | tests | PR 1: three globs leave `forceRerunTriggers`; `WIDE` for the local refusal | tests |
| `.github/ci/proof.test.ts` | tests | PR 1: L6, the lint paths move to PLAIN | tests |
| `scripts/caps.test.ts` | tests | PR 1: L7; `.oxlintrc.json` leaves the forced-trigger cases | tests |
| `.oxlintrc.json` | tests | PR 2: the base stays; `extends` lists the blocks files; no overrides | tests |
| `oxlint-blocks.json` | tests | PR 2: new, the 75 shared blocks in today's order | tests |
| `kalfa/cli/oxlint-blocks.json` | tests | PR 2: new, its blocks moved whole | tests |
| `kalfa/codehost/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/config/oxlint-blocks.json` | tests | PR 2: new, with block 49's kalfa/config part first | tests |
| `kalfa/diagnostics/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/git/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/github/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/ledger/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/markdown/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/permissions/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/quality/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/secrets/oxlint-blocks.json` | tests | PR 2: new | tests |
| `kalfa/transport/oxlint-blocks.json` | tests | PR 2: new | tests |
| `next/apps/fabrika/oxlint-blocks.json` | tests | PR 2: new | tests |
| `next/packages/libfabrika/oxlint-blocks.json` | tests | PR 2: new, with block 49's libfabrika part in block 49's place | tests |
| `next/packages/tuval/oxlint-blocks.json` | tests | PR 2: new | tests |
| `next/programs/inbox/oxlint-blocks.json` | tests | PR 2: new | tests |
| `exam-paths.json` | tests | PR 2: the `**/oxlint-blocks.json` row | tests |
| `next/apps/fabrika/src/exam/commits.test.ts` | tests | PR 2: L26, the exam list's snapshot | tests |
| `next/apps/fabrika/src/exam/edge-config.test.ts` | tests | PR 2: reads every config file; L16 | tests |
| `oxlint-plugins/config-files.ts` | tests | PR 2: new, `configFiles`, `copyConfig`, `layout` | tests |
| `oxlint-plugins/config-files.test.ts` | tests | PR 2: new, L17 to L22 | tests |
| `oxlint-plugins/same-rules.ts` | tests | PR 2: new, `effective`, `differences`, the command | tests |
| `oxlint-plugins/same-rules.test.ts` | tests | PR 2: new, L8 to L13 | tests |
| `oxlint-plugins/lint.ts` | tests | PR 2: prints `layout`'s lines on a whole run; its messages name "the lint config" | tests |
| `oxlint-plugins/one-rule.test-support.ts` | tests | PR 2: `ruleBlocks` over every file | tests |
| `oxlint-plugins/plant.ts` | tests | PR 2: `copyConfig`, and blocks from every file | tests |
| `oxlint-plugins/anti-slop.ts` | tests | PR 2: `baseConfig` and `baseLists` over every file at the merge base | tests |
| `oxlint-plugins/anti-slop.test.ts` | tests | PR 2: L24; reads every file | tests |
| `oxlint-plugins/config-blocks.test.ts` | tests | PR 2: reads every file; block 49's exemption split in two; L16 | tests |
| `oxlint-plugins/advice.test.ts` | tests | PR 2: reads and copies every file | tests |
| `oxlint-plugins/no-stability-tag.test.ts` | tests | PR 2: reads every file | tests |
| `oxlint-plugins/no-static-layer.test.ts` | tests | PR 2: reads every file | tests |
| `oxlint-plugins/plants.test.ts` | tests | PR 2: reads and copies every file | tests |
| `oxlint-plugins/schema-names.test.ts` | tests | PR 2: every config file's strings | tests |
| `oxlint-plugins/one-rule.test.ts` | tests | PR 2: `copyConfig` | tests |
| `oxlint-plugins/one-store-hook.test.ts` | tests | PR 2: `copyConfig` | tests |
| `oxlint-plugins/prefer-schema-arbitrary.test.ts` | tests | PR 2: `copyConfig` | tests |
| `oxlint-plugins/program-package-layout.test.ts` | tests | PR 2: `copyConfig` | tests |
| `oxlint-plugins/README.md` | tests | PR 2: where blocks live, and the layout rules | docs |
| `.agents/skills/lead/scripts/loosening.sh` | tests | PR 2: one set of blocks over every config file | tests |
| `.agents/skills/lead/scripts/loosening.test.ts` | tests | PR 2: L23 | tests |
| `.agents/skills/lead/scripts/replay.ts` | build | PR 2: the oxlint replay matches and lays every config file | 8 |
| `.github/ci/changes.mjs` | tests | PR 2: `lint` takes `oxlint-blocks.json` files | tests |
| `.github/ci/changes.test.ts` | tests | PR 2: L25 | tests |

Almost every file is an exam path (the lint rules, `oxlint-plugins/`, the Vitest config, CI, the lead's loosening
check), so the tests step writes nearly all of it, and the build writes only the `--changed` provider and the replay.
The move itself is mechanical: the tests step does it with a scratch script from main's text, keeping every comment
with its block, and L14 and L15 prove it.

## Existing tools

- `oxlint-plugins/config-files.ts`: searched the repo for a reader of every lint config file (`rg oxlintrc`): none;
  each reader opens the root itself. It reuses `anti-slop.ts`'s `uncommented` (oxc-parser) to read the root's
  `extends`, rather than a third comment stripper beside `one-rule.test-support.ts`'s `withoutComments`. npm's
  `jsonc-parser` is not installed and is not needed. `copyConfig` replaces the copy that 7 tests and `plant.ts` each
  write by hand.
- `oxlint-plugins/same-rules.ts`: searched the repo and oxlint's command line for a per-file rule table. oxlint 1.90
  has none: `--print-config` prints the config, not a file's rules, and takes no file. ESLint's `--print-config <file>`
  is the tool it copies. It takes `matched` and `reaches` from `config-blocks.test.ts` into itself, and that test
  imports them back, so one matcher judges both; it decodes with `anti-slop.ts`'s `Printed` schema.
- `vitest.changed.ts`'s new reach: it extends the file's own `names` reader and `Reach` type, so it is no new helper.

## New names

No new domain word. `oxlint-blocks.json` is a file name for oxlint's own word, an override block, already used in
`config-blocks.test.ts` ("a block of `.oxlintrc.json`"). Tooling, so no glossary entry.

## Is this a setting?

- The package folders (`kalfa/<name>`, `next/<group>/<name>`) are not a setting: they are the workspace's own folders,
  and `layout` reads which ones hold a manifest. A list in a setting could drift from the folders.
- The file name is not a setting: `exam-paths.json`, `changes.mjs` and `vitest.changed.ts` name it, and a second name
  would need all three to agree.

## What fact is lost if not recorded now

The tryout results above: that oxlint 1.90 reads an extended config's globs from the config that holds the `extends`,
drops `env`, `globals`, `settings` and `ignorePatterns` through nested lookup, and silently empties a folder whose
config has no `extends`. Nothing in the repo says it, and the ticket's fix assumed otherwise. `config-files.ts`'s
header keeps it, beside the check it explains.

## Records

No decision: the choice is undone by moving blocks back into one file, and the code holds the rules (`layout`, the
exam row). The plan and `config-files.ts`'s header hold the why. `oxlint-plugins/README.md` says where a package's
blocks go.

## Validation

- The tests step runs its own test files by path, `pnpm format` and `pnpm lint`, and L14 and L15 on its worktree.
- The lead runs the end check, the typecheck, L14 and L15 again before review. In CI, pull request 1's own run is the
  measure: its lint-config readers run, not every next/ shard; the pull request body gives the count.

## Size

70% sure of these sizes.

1. Pull request 1, CI reach: 55 lines of build code in `vitest.changed.ts`, and about 250 lines of tests and config
   in the tests step. The owner sees it first: a lint change stops running every next/ shard.
2. Pull request 2, blocks per package: 8 lines of build code in `replay.ts`. The tests step moves about 6,900 lines
   out of the root into 16 package files and about 2,200 into the root blocks file (moved, not written), and writes
   about 500 lines: `config-files.ts`, `same-rules.ts`, their tests, the readers and the lead's two scripts. The root
   `.oxlintrc.json` goes from 9,052 lines to about 450.

Per slice the steps are tests, build and review; pull request 2 likely takes one send-back for a reader missed, and
pull request 1 one for the real-Vitest scenario. Priced at about $10 a step, the mean of the last 15 plans' estimates
per step (their Estimate lines), not from list prices, which this session could not fetch.

Estimate: 8 steps, $80

## What this plan cannot tell us

- Whether oxlint's lint run resolves `extends` exactly as `--print-config` prints it. L15 compares real findings, but
  only where code fires; a rule that fires nowhere today could still differ unseen.
- How many test files CI really picks after pull request 1: about 85 is a count of files that name the config or
  import a module that does, by `rg`, not a Vitest run.
- Whether a later oxlint changes how `extends` reads globs. A bump would show it in L14, since it runs on the real
  config, but only when someone runs it; the exact version stays pinned.
- The per-package cost of repeating the base bans is not touched (Findings, 1).

## Open questions

None.

## Findings

1. **Each package's import-ban block repeats every earlier ban, about 300 to 860 lines a package.** Measured on main:
   `eslint/no-restricted-imports` takes 4,600 of the 5,100 lines of the kalfa package blocks (kalfa/transport 864 of
   912, kalfa/codehost 608 of 716), because a later block replaces a rule's entry whole and `config-blocks.test.ts`
   requires each block to write the earlier bans again. This plan moves those lines into each package's own file and
   does not remove them. Removing them is its own design: the package bans could move to a rule that reads per-package
   data (`package-deps.ts` already judges each import against its package's manifest, but for `next/` only), so no
   package block names `eslint/no-restricted-imports` at all. Proposed ticket: "One package's import bans without
   repeating the base bans", with that measure and the two branches (extend `package-deps.ts` to `kalfa/`, or a
   ban-adding rule).
2. **`oxlint-plugins/layers.test.ts`'s pin of every `layer-rules.json` row does not serve this ticket.** Pull request 1
   makes a `layer-rules.json` change run the files that name it, the pin among them, so its cost on CI falls anyway.
   Whether to drop it for `package-deps.ts` and `layer-rules.json` alone is a separate question; no ticket text here.
3. **The format config stays a rerun trigger.** The same reach would serve it (the files that name it), at a few lines;
   it is outside this ticket. Seen in `vitest.config.ts`'s `forceRerunTriggers`.
4. **`vendor/` was never a trigger,** though the config loads two plugins from it: a change there ran only the tests
   that import it. Pull request 1's L3 closes it, since `vendor/` is in the loaded set.
