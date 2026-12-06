---
summary: How oxlint and oxfmt say to set up a monorepo (one root run, nearest config wins, packages extend a root baseline, ignorePatterns and options in the config, one oxfmt config), set next to this repo's one 609-line .oxlintrc.json, two hand-run package configs and the --disable-nested-config flag; 9 differences listed, 10 behaviors measured on the pinned oxlint 1.90.0 and oxfmt 0.75.0 (what extends carries, what it drops, how overrides and ignores resolve), and what the move costs in files
---

# How oxlint and oxfmt say to set up a monorepo, next to ours

Question (ticket https://github.com/kamp-us/tea-fabrika/issues/3443, on the map https://github.com/kamp-us/tea-fabrika/issues/3442): what layout do oxlint and oxfmt recommend for a pnpm monorepo, covering nested per-package configs, what the root config holds, how JS plugins load per package, and how overrides and ignores work? Where does this repo differ, and what would moving to their way take, in files?

Read on 2026-12-06 (Pacific). This repo pins oxlint 1.90.0 and oxfmt 0.75.0 (`pnpm-workspace.yaml`, catalog). The newest releases that day were oxlint 1.96.0 and oxfmt 0.81.0 (`npm view`).

How to read this file:

- **Docs** are the maker's pages. I read their Markdown source in `oxc-project/oxc-project.github.io` at commit
  `4724216feb0f420bca8a89fb9f465354c2e20b8b` (2026-12-06) and cite the oxc.rs address. Those pages describe about 1.96,
  not our pin.
- **Source** is the maker's Rust code at the `oxlint_v1.90.0` tag in `oxc-project/oxc`. Code is the truth for our pin.
- **Schema** is `configuration_schema.json` inside the npm packages `oxlint@1.90.0` and `oxfmt@0.75.0`.
- **Measured** means I ran the real 1.90.0 and 0.75.0 binaries (installed from npm into a scratch folder) on a small
  made-up monorepo, or on a copy of this repo's own files. Nothing was changed in the repo. "1.96.0 agrees" means I
  repeated the made-up monorepo run on 1.96.0 and got the same lines.
- **Our files** are read from this checkout: `.oxlintrc.json`, `kalfa/ledger/.oxlintrc.json`,
  `kalfa/telemetry/.oxlintrc.json`, `.oxfmtrc.json`, `package.json`, `turbo.json`.

## The short answer

1. **The documented layout is one run from the root, and the nearest config wins.** Oxlint finds `.oxlintrc.json` (or
   `oxlint.config.ts`) files by itself and gives each file the config closest to it. Packages that need their own
   settings `extend` a root baseline. Oxfmt does the same with `.oxfmtrc.json`, minus `extends`.
2. **We switch that off.** `lint:oxlint` is `oxlint --deny-warnings --disable-nested-config`, so oxlint reads only the
   root file. All 117 per-file line caps and 6 path-scoped blocks sit in that root file (lines 70 to 607 of 609), next
   to 2 repo-wide test blocks.
3. **The two package configs are not part of the lint.** `kalfa/ledger` and `kalfa/telemetry` each run
   `oxlint --deny-warnings -c .oxlintrc.json src` from a package `lint` script. I found nothing that calls those
   scripts: not `pnpm lint`, not `turbo.json` (it has no `lint` task), not CI.
4. **Dropping the flag is not enough.** On a copy of the real files, dropping it gives 1 new error. Adding `extends` to the
   two package configs gives a second one. Four behaviors of oxlint cause this (section "What 1.90.0 does"):
   `extends` does not carry `ignorePatterns`, root `overrides` are matched from the package folder, a rule named in the
   package replaces the root's options whole, and base overrides run before the package's own.
5. **The move is about 27 files.** 21 new package configs, edits to the 2 existing ones and their `package.json` files,
   the root `package.json`, and the root config shrinking from 609 to about 85 lines of repo-wide rules. Oxfmt needs no move: its setup already matches the
   docs, two flags aside.
6. **JS plugins are not a problem today.** The root config loads none (no `jsPlugins` key). Where they load later is
   covered in "JS plugins per package".

## What the makers say

### Oxlint

- **Nearest config wins, no automatic merge.** "For each file being linted, Oxlint uses the nearest config file."
  "Configuration files are not automatically merged." Names it looks for: `.oxlintrc.json`, `.oxlintrc.jsonc`,
  `oxlint.config.ts`, `oxlint.config.mts`. One per folder.
  [nested-config](https://oxc.rs/docs/guide/usage/linter/nested-config.html)
- **Opt-outs.** `-c` or `--config` "disables nested config lookup", and so does `--disable-nested-config`. Same page.
  Source: nested lookup is skipped when `--disable-nested-config` or `--config` is given
  ([lint.rs L246-L252](https://github.com/oxc-project/oxc/blob/oxlint_v1.90.0/apps/oxlint/src/lint.rs#L246-L252)).
- **The monorepo pattern is a root baseline plus small package configs that `extends` it.** "In a monorepo, you often
  want one shared baseline at the root, and small package specific adjustments." Example package config:
  `{ "extends": ["../.oxlintrc.json"], "rules": { "no-console": "off" } }`. In `.oxlintrc.json`, `extends` is a list of
  paths relative to the file that names them. Package imports need `oxlint.config.ts`. Same page.
- **The page says only `rules`, `plugins` and `overrides` extend.** "Only some properties can be extended." The source
  merges more than that: categories, `jsPlugins` and `options` too (see below).
- **Overrides** (`overrides[]`): `files` globs, optional `excludeFiles`, and per-override `rules`, `env`, `globals`,
  `plugins`, `jsPlugins`. Schema: `OxlintOverride` has exactly those keys.
  [config](https://oxc.rs/docs/guide/usage/linter/config.html)
- **Ignores belong in the config.** "It is strongly recommended to use `ignorePatterns` in your Oxlint config file ...
  rather than a separate ignore file." Patterns are "resolved relative to the configuration file". `.gitignore` is
  respected by default. `--no-ignore` does not turn off config `ignorePatterns` or `.gitignore`.
  [ignore-files](https://oxc.rs/docs/guide/usage/linter/ignore-files.html). Schema: patterns containing `..` are
  "rejected as a configuration error".
- **Options in the config.** `options` takes `denyWarnings`, `maxWarnings`, `reportUnusedDisableDirectives`, `typeAware`,
  `typeCheck` and more. `denyWarnings` is "equivalent to passing `--deny-warnings` on the CLI". Schema (1.90.0
  `OxlintOptions`). The docs say `typeAware` and `typeCheck` work only in the root config.
- **CI is one command.** The CI page's script is `"lint": "oxlint"`, run once.
  [ci](https://oxc.rs/docs/guide/usage/linter/ci.html)
- **JS plugins** are alpha and "not subject to semver". `jsPlugins` takes a specifier ("`./plugin.js`,
  `eslint-plugin-foo`, or `@foo/eslint-plugin`") or `{ name, specifier }`, "resolved relative to the config file itself".
  Native plugin names (`react`, `typescript`, and so on) are reserved, so a JS copy needs an alias.
  [js-plugins](https://oxc.rs/docs/guide/usage/linter/js-plugins.html)
- **TypeScript config is experimental at our pin.** `oxlint --help` on 1.90.0 says JS and TS config files are
  experimental. The docs for 1.96 present `oxlint.config.ts` as normal and say to use it when extending a config object
  imported from a shared package.

### Oxfmt

- **Same lookup, nearest wins.** "Oxfmt automatically looks for `.oxfmtrc.json` ... starting from the directory of the
  file being formatted and walking up the tree." "The nearest config file to each formatted file wins." `-c` also turns
  nested lookup off. [config](https://oxc.rs/docs/guide/usage/formatter/config.html)
- **No `extends`.** The oxfmt schema (0.75.0 and 0.81.0) has no `extends` key. A package config is a full config.
- **`overrides`** take `files`, `excludeFiles`, `options`; globs are relative to the config file. Same page.
- **Ignores.** `ignorePatterns` is "the recommended way", scoped to the config that holds it. `.gitignore` is read by
  default. `.prettierignore` and `--ignore-path` are global. Lock files and `node_modules` are always skipped.
  [ignore-files](https://oxc.rs/docs/guide/usage/formatter/ignore-files.html). `oxfmt --help` on 0.75.0: without
  `--ignore-path`, ".gitignore and .prettierignore in the current directory are used".
- **Formats everything it knows.** Oxfmt also formats Markdown, YAML, TOML, HTML and more unless told not to
  ([language-support](https://oxc.rs/docs/guide/usage/formatter/language-support.html) is the list;
  our `.oxfmtrc.json` header says the same).

### Turborepo

- The Turborepo page for oxlint and oxfmt says: "we recommend using Root Tasks rather than creating separate scripts in
  each of your packages", with `"lint": "oxlint ."` and `"//#lint": {}` in `turbo.json`. It warns that a root task
  misses the cache on any config or version change, and offers per-package scripts as the trade for "higher cache hit
  ratios". For oxfmt: `oxfmt --check` and `oxfmt .`.
  [turborepo.com/docs/guides/tools/oxc](https://turborepo.com/docs/guides/tools/oxc) (source file
  `apps/docs/content/docs/guides/tools/oxc.mdx` in `vercel/turborepo`, `main`, read 2026-12-06).
- So the two makers agree on one root run. They differ only on whether package settings live in nested configs (oxc) and
  whether a package gets its own `lint` task (Turborepo's optional route).

## What 1.90.0 does (measured, source-checked)

Made-up monorepo: a root config, `pkg/a` (extends the root), `pkg/b` (standalone), `pkg/c` (no config). Each file under
test breaks every rule. "1.96.0 agrees" on M1 to M6.

| # | What happens | How I know |
|---|---|---|
| M1 | A standalone package config replaces the root for its folder: `pkg/b` got none of the root's `max-lines`, plugin rule or ban. | Measured. Docs: "not automatically merged". |
| M2 | `extends` carries `rules`, `overrides`, `plugins`, `jsPlugins`, `categories` and `options`. It does not carry `ignorePatterns`, `env`, `globals` or `settings`. | Source: `Oxlintrc::merge` takes those four from the extending config only ([oxlintrc.rs L422-L482](https://github.com/oxc-project/oxc/blob/oxlint_v1.90.0/crates/oxc_linter/src/config/oxlintrc.rs#L422-L482)). Measured: a plugin rule from the root fired in `pkg/a`. |
| M3 | A rule named in both files keeps only the package's options. `pkg/a`'s ban list replaced the root's, so the root's banned import stopped firing in `pkg/a`. | Measured. Source: the merge keeps the first rule it sees by name, the package's. |
| M4 | A root `overrides` entry is matched from the package folder, not the root. The root's `files: ["pkg/a/src/big.ts"]` stopped matching under `pkg/a`; `files: ["src/big.ts"]` matched. | Measured. 1.96.0 agrees. |
| M5 | Order: the base's overrides run first, the package's after. A package's top-level rule loses to a base "tests off" override; a package override that names the rule beats it and turns the rule back on for tests. | Measured. Source: `overrides = other.overrides; overrides.extend(self.overrides)`. 1.96.0 agrees. |
| M6 | Root `ignorePatterns` apply only to files whose nearest config is the root. `**/fixtures/**` hid `pkg/c/fixtures` but not `pkg/a/fixtures` or `pkg/b/fixtures`. A root pattern naming `pkg/b/**` did not hide `pkg/b`. A package's own `ignorePatterns` are rooted at that package, and a `..` pattern is a config error. | Measured. 1.96.0 agrees. |
| M7 | Root discovery walks up: run from `pkg/c`, which has no config, oxlint found the root's. | Measured. |
| M8 | `options.denyWarnings: true` in the root config made a warning-only run exit 1, with nested configs on, including a standalone package config. Without it the run exits 0. | Measured. I did not look into why a package-only setting also took effect. |
| M9 | A package override glob such as `src/trip.ts` is matched from the package folder. | Measured. |
| M10 | Oxfmt 0.75.0: nested config works, the nearest config formats the file; `-c` turns it off; a package's `ignorePatterns` stay in that package; `.gitignore` is respected with no flag. | Measured. |

### On this repo's real files (oxlint 1.90.0, no JS plugins in the root)

- **As run today** (`--deny-warnings --disable-nested-config`): 3,186 files, 0 findings.
- **Flag dropped, files as they are:** 1 finding. `kalfa/telemetry/vitest.config.ts` imports `@kalfa/quality/vitest`,
  which the package's own ban refuses. The package script only linted `src`, so nobody saw it. The two package configs
  now also replace the root for their folders: the root's `max-lines`, memory-import bans and `fixtures` ignore stop
  applying there.
- **Copy of `kalfa/` and `fabrikalfa/` (1,252 files), both package configs given `extends`:** 2 findings. The second is
  `kalfa/ledger/src/Ledger.test-support.ts` (3,164 lines): its cap row in the root is written
  `kalfa/ledger/src/Ledger.test-support.ts`, which (M4) no longer matches.
- **Same copy, that row moved into the ledger config as `src/Ledger.test-support.ts`:** back to the 1 telemetry finding.
  `"options": { "denyWarnings": true }` in the root was accepted, so `--deny-warnings` can leave the command line.
- **Same copy, fixtures planted:** `kalfa/ledger/fixtures` and `kalfa/telemetry/fixtures` were linted, `kalfa/git/fixtures`
  (no package config) was ignored (M6).

## JS plugins per package

- **Loads once, from where it is named.** A specifier resolves relative to the config file that names it (docs, and the
  `config_dir` the source stores per plugin entry). `jsPlugins` also exists inside each `overrides` entry.
- **Inherited through `extends` in `.oxlintrc.json`.** Measured on 1.90.0: a plugin named in the root fired in an
  extending package, and not in a standalone one. The root's relative path resolved from the root.
- **Not inherited in `oxlint.config.ts` with a relative path.** The 1.90.0 source refuses it: "Relative JS plugin
  specifiers are not supported in configs provided via `extends` in `oxlint.config.ts`"
  ([config_builder.rs L843-L848](https://github.com/oxc-project/oxc/blob/oxlint_v1.90.0/crates/oxc_linter/src/config/config_builder.rs#L843-L848)).
  A package name works there.
- **Today:** no `jsPlugins` key in any of the three configs. `kalfa/quality/README.md` says to load
  `@kalfa/quality/oxlint` from a config by name and to link the package in `node_modules`. Nothing loads it yet. I did
  not test a package-name plugin from a package config under pnpm.

## Where we differ

| # | Their way | Ours | Move |
|---|---|---|---|
| D1 | Oxlint finds nested configs on its own. | `lint:oxlint` passes `--disable-nested-config` (`package.json:17`). A root comment says the caps live in the root because of that flag (`.oxlintrc.json:71`). | Drop the flag. 1 line. |
| D2 | Package configs `extends` the root baseline. | `kalfa/ledger` and `kalfa/telemetry` configs are standalone, so they replace the root for their folders. | Add `extends` to 2 files, then fix what M3 and M4 break. |
| D3 | The root run enforces every package's config. | The two package configs run only from package `lint` scripts, with `-c` and only on `src`. I found no caller. | Delete both package `lint` scripts. 2 files. |
| D4 | Package-specific settings live in the package. | Root holds 117 cap rows (about 180 lines) for 19 packages, and 6 path-scoped blocks for 4 more (about 350 lines, with the 2 repo-wide test blocks). 22 packages carry at least one row. Decision 0098 says a package owns its lint config. | 21 new package configs, plus the ledger's. |
| D5 | Each config's `ignorePatterns` are its own. | Root has 4 patterns. M6: packages with a config do not inherit them. | Each package config repeats the patterns it needs. 1 line each. |
| D6 | `denyWarnings` is a config option. | `--deny-warnings` is on the command line in the script and in both package scripts. | Add the option to the root config, then the flag goes. 2 files. |
| D7 | Turborepo: a root task `//#lint` with `oxlint .`. | `lint:*` runs through `pnpm run` with a regex (`package.json:11-13`), not through Turborepo. Only `//#lint:dead` is a turbo task. | Optional: add `"//#lint:oxlint"` to `turbo.json`, with the config files as inputs. |
| D8 | Oxfmt: `oxfmt --check` and `oxfmt .`. | `oxfmt -c .oxfmtrc.json --ignore-path .gitignore --check` and the same without `--check` (`package.json:18,28`). | Both flags do what the defaults do here: one root config, no `.prettierignore`. Delete them or leave them. 2 lines. |
| D9 | Versions: docs describe 1.96 and 0.81. | Pinned at 1.90.0 and 0.75.0 (exact on purpose). | None needed. M1 to M6 agree on 1.96.0. |

What already matches: one root `.oxlintrc.json` in JSON with comments and a `$schema` line; `ignorePatterns` in the
config, not an ignore file; `.gitignore` read by default; `.oxfmtrc.json` at the root with `overrides` (`files`,
`options`) and `ignorePatterns`; no oxfmt nesting, which suits a tool with no `extends`.

One thing in oxfmt's setup is worth saying plainly: `.oxfmtrc.json` lists 14 file kinds (`**/*.md`, `**/*.yaml`, ...) in
`ignorePatterns` because oxfmt formats them by default. That is the documented way to opt out, so it stays.

## What moving would take, in files

Moving oxlint to the documented layout, with decision 0098 as the guide for what goes where:

| Files | Change |
|---|---|
| `package.json` | `lint:oxlint` becomes `oxlint`. 1 line. |
| `.oxlintrc.json` (root) | Add `"options": { "denyWarnings": true }`. Delete the 117 cap rows and the 6 path-scoped blocks. Keep `ignorePatterns`, the repo-wide `max-lines` 1000, the `mapUnsafe` ban, the memory-import bans and the 2 repo-wide `**/*.test.*` overrides. About 609 lines down to about 85. |
| 21 new `.oxlintrc.json` | One per package that has rows today: `.github/ci`, `apps/fabrika`, `fabrikalfa`, `kalfa/ci`, `kalfa/config`, `kalfa/diagnostics`, `kalfa/git`, `kalfa/github`, `kalfa/identity`, `kalfa/markdown`, `kalfa/permissions`, `kalfa/secrets`, `kalfa/transport`, `next/apps/fabrika`, `next/packages/libfabrika`, `next/programs/pipeline`, `next/programs/tezgah`, `packages/fabrika`, `packages/pipeline`, `programs/trace`, `programs/tracker`. Each holds `extends`, the `ignorePatterns` it needs, and its cap rows with paths written from the package folder. |
| `kalfa/ledger/.oxlintrc.json`, `kalfa/telemetry/.oxlintrc.json` | Add `extends`, `ignorePatterns`, the ledger's cap row. Telemetry's `vitest.config.ts` finding needs a decision: an exception or a changed ban. |
| `kalfa/ledger/package.json`, `kalfa/telemetry/package.json` | Delete the `lint` script. |
| `turbo.json` (optional) | A `//#lint:oxlint` root task, if the owner wants the cache. |
| `.agents/skills/review/SKILL.md` line 29 | It says growth of `.oxlintrc.json` is a finding. Re-read it once the file is small. |

Total: 1 + 1 + 21 + 2 + 2 = 27 files, 28 with `turbo.json`. About 3 to 4 agent hours, 70% sure. Most of the
time goes to checking that a move changed no finding, which the copy runs above show is easy to get wrong.

Three traps the move has to handle, all from the measurements:

- **A package config that sets `no-restricted-imports` must restate the root's memory bans.** M3: options replace whole.
  The existing `fabrikalfa/src/**` block already does this by hand; each of the 4 packages with a ban block would too.
  A small shared module of bans (decision 0098 allows "shared settings or shared bans" a package imports) needs
  `oxlint.config.ts`, because JSON `extends` takes paths only.
- **Write each cap path from the package folder.** M4. A root-relative path silently stops matching, and the failure is a
  new `max-lines` error on a file nobody touched, not a config error.
- **Put a package ban at the top level, or exclude tests from it.** M5. A ban inside a package override re-enables the rule
  for tests that the root's "tests off" override had turned off. The root's present comments ("Must stay before the test
  override") are the same ordering rule, written by hand.

Frozen folders (`apps/`, `packages/`, `programs/`): 5 of the 21 new configs (`apps/fabrika`, `packages/fabrika`,
`packages/pipeline`, `programs/trace`, `programs/tracker`, 49 cap rows). The map's rule says their current rules move
unchanged, which is what these configs would hold.

## What I could not check

- **Not run: the repo's own `pnpm lint`.** The checkout has no `node_modules`. I ran the same oxlint and oxfmt versions
  from npm in a scratch folder. The real tree has no JS plugins loaded, so the results hold, but I did not run the other
  `lint:*` passes.
- **1.96.0 only on the made-up monorepo (M1 to M6),** not on this repo.
- **`oxlint.config.ts` not run.** Docs and schema say it works; our pin calls it experimental.
- **Not tested:** a package-name JS plugin resolved from a package config under pnpm; editor (language server) behavior
  with nested configs; Turborepo cache behavior of a `//#lint:oxlint` task; timing (single runs of about 0.2 s,
  too fast to compare).
- **"Nothing calls the package `lint` scripts"** is from a search of `package.json`, `turbo.json`, `.github/workflows`,
  `.github/ci` and `.agents`. A person may run them by hand, and I cannot see that.
- **M8** (a package-only `denyWarnings` also failing the run) is observed, not explained.
- **Counts** (117 caps, 22 packages, 6 path-scoped blocks, line ranges) come from parsing the root file in this checkout. The file
  changes often, so recount before building.

## Sources

- Oxlint docs, Markdown source at `oxc-project/oxc-project.github.io` commit
  `4724216feb0f420bca8a89fb9f465354c2e20b8b`: `src/docs/guide/usage/linter/{nested-config,config,ignore-files,js-plugins,ci}.md`,
  `src/docs/guide/usage/formatter/{config,ignore-files}.md`. Live pages under https://oxc.rs/docs/guide/usage/.
- Oxlint source at tag `oxlint_v1.90.0` in https://github.com/oxc-project/oxc:
  `crates/oxc_linter/src/config/oxlintrc.rs`, `crates/oxc_linter/src/config/config_builder.rs`,
  `apps/oxlint/src/lint.rs`, `apps/oxlint/src/config_loader.rs`.
- npm packages `oxlint@1.90.0`, `oxlint@1.96.0`, `oxfmt@0.75.0`, `oxfmt@0.81.0`: `configuration_schema.json` and
  `--help` output.
- Turborepo guide: https://turborepo.com/docs/guides/tools/oxc.
- This repo: `.oxlintrc.json`, `kalfa/ledger/.oxlintrc.json`, `kalfa/telemetry/.oxlintrc.json`, `.oxfmtrc.json`,
  `package.json`, `turbo.json`, `pnpm-workspace.yaml`, `.kalfa/decisions/0098-each-package-owns-its-own-parts.md`,
  `.kalfa/decisions/0099-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md`, `kalfa/quality/README.md`.
- An earlier read of the same docs, from the 1.95-era pages: `.kalfa/research/rtfm-monorepo-audit.md`, section
  "oxlint". It judged nested configs a net loss for the old 9,805-line file; this file measures the layout against
  today's 609-line one.
