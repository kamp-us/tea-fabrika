Plancheck-Version: 3

# Plan for ticket 3658: the workspace, the tools' way

The root `package.json` drops `@kalfa/cli` and `@kalfa/records`, and `pnpm kalfa ...` runs the copy fabrikalfa's app
already links. The tsconfig base and the oxfmt config move into `@kalfa/quality` as `./tsconfig` and `./oxfmt`, and leave
turbo's global inputs. The Effect language service and oxfmt go to their own defaults. Then one reformat of the whole
repo lands last. Today's tooling only: repo root, `kalfa/`, `fabrikalfa/`, root configs. Read on main at `bce0835c9`.
[Ticket 3658](https://github.com/kamp-us/tea-fabrika/issues/3658) ·
[Spec 3649](https://github.com/kamp-us/tea-fabrika/issues/3649) ·
[Detail 3456](https://github.com/kamp-us/tea-fabrika/issues/3456) (Workspace, oxfmt, "Fewer mechanical conflicts")

```jsonc
// kalfa/quality/package.json, the whole idea
"exports": {
  "./tsconfig": "./tsconfig.base.json",   // every package: "extends": "@kalfa/quality/tsconfig"
  "./oxfmt": "./src/oxfmt/index.ts",      // the root's oxfmt.config.ts re-exports it, by path
  "./oxlint": "./src/oxlint/index.ts",    // unchanged here; ticket 3660 owns it
  "./vitest": "./src/vitest/index.ts"
}
// turbo.json: "globalDependencies" is gone. kalfa/quality/turbo.json keeps the oxfmt file out of its transit hash.
```

## Doubts to settle first (each under 80%)

1. **A squash merge queue cannot keep "the reformat as its own commit".** The merge queue's `merge_method` is `SQUASH`
   (repo ruleset "Main only through a pull request"), so the pull request lands as one commit and its last commit's SHA
   never reaches main. Lean, 70%: land it as one pull request. Then a one-line follow-up pull request lists the squash
   commit in `.git-blame-ignore-revs`. That is what #226 and #232 did for the first oxfmt pass (`e7d709b59`). The cost:
   `git blame` also skips this pull request's config lines (about 60 small config files). The other way: two pull
   requests. The first moves the configs and keeps today's settings in `@kalfa/quality`'s oxfmt config (120 columns,
   Markdown skipped). The second switches to the defaults and reformats, and then a one-liner lists that one. The lead
   picks. Every slice below works either way.
2. **The root's two kalfa packages already sit outside turbo's hash.** Since #3584 (2026-12-14) the root installs the
   published `@kalfa/cli` and `@kalfa/records` 0.1.0 from npm, and decision 3519's last bullet says so on purpose. A dry
   run today shows `hashOfInternalDependencies: ""`, and an edit to `kalfa/records/src/Listing.ts` reruns 17 command
   tasks, not 79. The ticket and spec still say both leave the root. Lean, 70%: do as the ticket says. What we gain:
   `pnpm kalfa records` runs the branch's own records code, so `kalfa records search` (a later ticket in this spec)
   works the day it merges, with no npm release first. What it costs: the command people type at the root becomes
   `pnpm kalfa ...`. If the lead keeps the npm copies instead, slice 1 shrinks to the `lint:boundaries` move, and
   N1 and N3 already prove the first acceptance criterion.
3. **Settled: `frozen/` is formatted** (the owner's call). Spec story 66 puts frozen on the same root baseline, and
   the ticket's skip list does not name it. No config names `frozen/**`, so the root's oxfmt config is the one-line
   re-export (see "The shape"). The reformat then runs `pnpm --dir frozen install --frozen-lockfile` and
   `pnpm --dir frozen exec tsc --noEmit -p .` to show it is safe. (The draft's lean, 70%, was to keep frozen out.)

## Lead's answers to the doubts (lead's calls, not the owner's)

1. **One pull request, separate commits, then a one-liner** (the owner's change to the lead's first answer). Pull
   request 3673 carries slices 1 to 3 first, with `@kalfa/quality`'s oxfmt config still on today's settings (120
   columns, Markdown skipped), so those commits change no formatting. After review and the final rebase on main, its
   last commits flip the config to the defaults plus `sortImports` and run the reformat, `frozen/` included. After the
   merge, a one-line follow-up pull request lists the squash commit in `.git-blame-ignore-revs`.
2. **Drop the root's kalfa packages,** as the ticket says. Spec 3649 is newer than 3519 and says so outright; slice 1
   rewords 3519's last bullet. 90% sure.
3. **Format `frozen/` too,** the owner's call. Spec story 66 puts frozen on the same root baseline, the ticket's skip
   list does not name it, and the root config is the one-line re-export. Nothing names `frozen/**`. The reformat then
   runs `pnpm --dir frozen install --frozen-lockfile` and frozen's typecheck to show it is safe.

## How others do it

- **Turborepo.** Root dependencies feed the global hash: "Turborepo includes the source files of every internal
  workspace package that the root `package.json` depends on ... in the global hash" (`docs/crafting-your-repository/caching.mdx`,
  shipped inside `turbo@2.11.14`). `globalDependencies` is "rarely needed". A shared config belongs in a package
  (research [3444](https://github.com/kamp-us/tea-fabrika/issues/3444), `.kalfa/research/monorepo-tool-defaults.md` on
  branch `research/monorepo-tool-defaults`). Transit nodes are the documented way for a package to pass its file hash
  to its dependents. Turborepo's oxc guide asks for root tasks for oxlint and oxfmt.
- **TypeScript.** A shared `tsconfig` in a workspace package that others name in `extends` through the package's
  `exports` is Turborepo's "TypeScript" guide shape (`@repo/typescript-config`).
- **Effect language service** (`@effect/tsgo@0.74.2`, read from its npm tarball: `README.md`, `schema.json`). The
  defaults are 13 rules at error, 20 at warning, 67 at suggestion and 55 off. `ignoreEffectWarningsInTscExitCode` is
  false by default, so **a warning fails `tsc`**. `allowedUnstableApis` is an allow list, not a severity. The default
  `overrides` is `[{ include: ["src/**/*.ts"], options: { diagnosticSeverity: { floatingEffect: "error" } } }]`, which
  does nothing, since `floatingEffect` is already error by default.
- **oxfmt 0.81.0** (`configuration_schema.json` in its tarball; research
  [3443](https://github.com/kamp-us/tea-fabrika/issues/3443)). Its defaults are 100 columns, 2 spaces, semicolons,
  trailing commas `all`, LF, `sortPackageJson: true`, `embeddedLanguageFormatting: "auto"` and `proseWrap: "preserve"`.
  `sortImports` is off. It reads `.oxfmtrc.json`, `.oxfmtrc.jsonc` or `oxfmt.config.ts`, and the nearest one wins.
  It has no `extends`. It reads `.gitignore` by default. Its `ignorePatterns` are rooted at the folder of the config
  file it found. With no ignore list it formats Markdown, YAML, TOML and CSS too.
- **pnpm.** On a lockfile conflict, "just run `pnpm install` and commit the changes": pnpm rewrites the file (pnpm
  docs, "Working with Git").
- **git.** `rerere.enabled` records how you resolved a conflict and replays it. `rerere.autoupdate` stages the replay.
  A worktree shares its main repo's config, so set it `--global` once per machine.

## Settled notes this builds on

- [2563](../decisions/2563-each-package-owns-its-own-parts.md): a shared module holds settings, "never a list of
  packages or paths".
- [2523](../decisions/2523-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md): each tool configured the way its
  docs say.
- [3519](../decisions/3519-one-top-folder-per-domain-frozen-in-its-own-workspace-kalfa-a-thin-host.md): frozen is out of
  the root's checks. Its last bullet ("installs published `@kalfa/cli` ... from npm") is reworded here (see the
  "Calls" section).
- [0042](../decisions/0042-oxlint-and-oxfmt.md): oxfmt formats. It sets no width, so it stays as it is.
- The decisions that set 120 columns, `0029-format-and-names-follow-effect` and `0039-keep-semicolons-and-es5-commas`,
  were deleted in #1679 (`3edd6e81f`). Today's 0029 and 1691 are about other things. The only live homes of "120" are
  `.oxfmtrc.json`'s header, `kalfa/config/src/JsonSchema.ts:218` and the R1 example in
  `.kalfa/guidelines/practice/rules-and-records.md:40-42`. See the "Calls" section.
- The `kalfa` command finds a subcommand only among the direct dependencies of the nearest `package.json`
  (`kalfa/cli/docs/reference/the-kalfa-command.md`). Records prints paths from the repo root, wherever it runs
  (`kalfa/records/src/Records.ts:99`, ticket 3505's nested laws).

## The shape

**Root `package.json`** (sketch):

```jsonc
"scripts": {
  // fabrikalfa's app names @kalfa/cli and @kalfa/records as workspace:*, so this runs the branch's own copies.
  "kalfa": "pnpm --dir fabrikalfa/app exec kalfa",
  "lint-prose": "pnpm run --no-bail \"/^lint:(records|format)$/\"",   // Markdown is formatted now
  "lint:format": "oxfmt --check",
  "lint:boundaries": "turbo run lint:boundaries --filter=@kalfa/quality",
  "format": "oxfmt"
  // "reach" goes (see slice 2)
},
"devDependencies": { /* no @kalfa/cli, no @kalfa/records */ }
```

**`oxfmt.config.ts`** at the root (one line, since frozen is formatted, doubt 3):

```ts
export { default } from "./kalfa/quality/src/oxfmt/index.ts";
```

**`kalfa/quality/src/oxfmt/index.ts`** (sketch):

```ts
// oxfmt on its own defaults (spec 3649): 100 columns, 2 spaces, semicolons, trailing commas, LF, sorted package.json.
// Added: sorted imports, and what to skip by convention, never by a package's path (0098).
import { defineConfig } from "oxfmt";

export default defineConfig({
  sortImports: true,
  ignorePatterns: [
    "**/vendor/**", // vendored code
    "**/fixtures/**", // inputs a test reads as they are
    "**/experiments/results/**", // field rows from experiment runs
    "*-ledger.json", // rows a tool writes (code-graph's ledgers)
  ],
});
```

**`kalfa/quality/turbo.json`** (new):

```json
{
  "extends": ["//"],
  "tasks": { "transit": { "inputs": ["$TURBO_DEFAULT$", "!src/oxfmt/**"] } }
}
```

Its own `typecheck` and `test` still read `src/oxfmt/**` (their inputs stay the default), so an oxfmt edit reruns
quality's two tasks and no dependent. `tsconfig.base.json` stays a transit input on purpose: every package's
`typecheck` must rerun when the base changes.

**`kalfa/quality/tsconfig.base.json`** (moved with `git mv`; the plugin block shrinks from about 280 lines to this):

```jsonc
"plugins": [
  {
    "name": "@effect/language-service",
    // Effect's own default severities. A warning fails tsc. A new finding is fixed, never turned off.
    "includeSuggestionsInTsc": false,
    // The unstable Effect modules we use on purpose. unstableApiUsage is a warning by default, so a module that is
    // not named here fails the typecheck until someone names it, with the reason in the pull request.
    "allowedUnstableApis": [ /* today's 33 entries, plus any the build proves it needs */ ]
  }
]
```

No `include`, no `exclude` and no `overrides` are left in the base, so no glob has to resolve from its new folder. The
per-package tsconfigs lose their whole `@effect/language-service` block. All 44 tracked tsconfigs outside `frozen/`
that extend the base move to `"extends": "@kalfa/quality/tsconfig"`. The root `tsconfig.json` (editors only) uses
`./kalfa/quality/tsconfig.base.json` by path, since the root names no workspace package. Quality's own uses
`./tsconfig.base.json`.

## One value traced: an edit to the shared oxfmt config

1. Someone adds a line to `kalfa/quality/src/oxfmt/index.ts`.
2. `turbo run typecheck test --affected` hashes `@kalfa/quality#transit` without `src/oxfmt/**`, so its hash does not
   change. The 30-odd packages whose `transit` depends on it keep their hashes.
3. `@kalfa/quality#typecheck` and `#test` read the file through their default inputs, so they rerun: 2 command tasks.
4. `turbo.json` has no `globalDependencies`, and the root names no workspace package, so the global hash does not move.
5. `pnpm lint` runs `oxfmt --check` without turbo. oxfmt finds `oxfmt.config.ts`, which imports the edited file, and
   checks every file under the new rule.

Today the same edit to `.oxfmtrc.json` reruns 79 command tasks of 79, as does an edit to `tsconfig.base.json`
(measured below).

## Measuring method (shown in the pull request, never committed)

Run it from a clean worktree after `pnpm install --frozen-lockfile`. Run it once on main and once on the branch head
before the reformat commit. Plant one line, then undo it with `git checkout -- <file>`:

```sh
count() {  # command tasks only: transit nodes have no script
  TURBO_SCM_BASE=HEAD pnpm exec turbo run typecheck test --affected --dry=json \
    | jq '[.tasks[] | select(.command != "<NONEXISTENT>") | .taskId]'
}
echo '// plant' >> kalfa/quality/src/oxfmt/index.ts && count && git checkout -- kalfa/quality/src/oxfmt/index.ts
echo '// plant' >> kalfa/records/src/Listing.ts && count && git checkout -- kalfa/records/src/Listing.ts
pnpm exec turbo run typecheck test --dry=json | jq '.globalCacheInputs | {files, hashOfInternalDependencies}'
```

What I saw on main with turbo 2.11.14 from npm, run against a scratch clone: `.oxfmtrc.json` gave 79 command tasks,
`tsconfig.base.json` gave 79, `kalfa/records/src/Listing.ts` gave 17. `globalCacheInputs.files` held `.gitattributes`,
`.oxfmtrc.json` and `tsconfig.base.json`, with `hashOfInternalDependencies: ""`. Expected on the branch: 2 to 3 for the
oxfmt plant (quality's `typecheck` and `test`, maybe one effect-peers low-end task). 17 or fewer for records.
`files` holds `.gitattributes` alone. For speed, time `pnpm lint` 3 times on each side
(`/usr/bin/time -f %e pnpm lint`) and give both medians.

## Laws

Almost every law here is a run of a standard tool, such as a typecheck, `oxfmt --check` or a turbo dry run, against a
planted break, shown in the pull request and not committed. That is what spec 3649's "Testing Decisions" asks for: "No
new test code". A unit test would be ceremony, since it would only re-read config files the tools already read. The
two whole-repo tests that already guard this (N1 and N3 in `.github/ci/workspace.repo.test.ts`) stay until ticket 3614
deletes them. N2 goes, because its subject goes. No law uses generated inputs. The inputs are the real repo, and each
class of input is a planted file named below.

| #   | Law                                                                                              | Kind                                       | How it runs                                                                                                       | Plant that turns it red                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------ | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | The root names no workspace package by any spec                                                  | repo test (N1, kept) and a shown `jq`      | `pnpm check`, and `jq '.devDependencies,.dependencies' package.json` lists no `@kalfa/*`                          | Put `"@kalfa/records": "catalog:"` back in the root: the `jq` output shows it. Put back `"workspace:*"`: N1 fails                                                                                                                                                                            |
| L2  | turbo's global hash holds no internal package and no config file but `.gitattributes`            | repo test (N3, kept) and the dry run above | `turbo run ... --dry=json`                                                                                        | Put `"globalDependencies": ["kalfa/quality/tsconfig.base.json"]` back in: `files` lists it                                                                                                                                                                                                   |
| L3  | `pnpm kalfa records` at the root prints what `pnpm exec kalfa records` printed on main           | shown diff                                 | `diff <(main's output) <(pnpm -s kalfa records)`, and the same for `decisions` and `patterns`                     | Point the script at `kalfa/markdown` (no records dependency): the run stops with no `records` subcommand                                                                                                                                                                                     |
| L4  | An oxfmt config edit reruns at most 3 command tasks; a records edit reruns 17 or fewer           | turbo dry run                              | the measuring method                                                                                              | Delete `kalfa/quality/turbo.json`: the oxfmt plant reruns about 79                                                                                                                                                                                                                           |
| L5  | The Effect checks reach every package through the moved base                                     | type                                       | `turbo run typecheck`                                                                                             | A floating `Effect.succeed(1);` statement in one file each of `kalfa/config/src`, `fabrika/packages/libfabrika/src`, `.github/ci` and `.agents/skills/*/scripts` fails each package (`floatingEffect`, error by default). If `extends` by package name lost the plugin, the plant would pass |
| L6  | Effect runs on its defaults                                                                      | lint-like grep and type                    | `git grep -n diagnosticSeverity -- '*tsconfig*.json' ':!frozen'` prints nothing; `turbo run typecheck` is green   | An `import { Prompt } from "effect/cli"` in a file, with `effect/cli/Prompt` left off the allow list, fails typecheck (`unstableApiUsage` warning)                                                                                                                                           |
| L7  | oxfmt is on its defaults plus sorted imports, in code and in Markdown                            | lint                                       | `pnpm lint:format`                                                                                                | A 101-column TS line, an unsorted import pair, a Markdown list written with `*`, and a `package.json` with `scripts` above `name` each fail. The same 101-column line under `fabrika/apps/fabrika/fixtures/` passes                                                                          |
| L8  | `pnpm lint-prose` now catches badly formatted Markdown                                           | lint                                       | `pnpm lint-prose`                                                                                                 | The `*` list plant from L7 fails it                                                                                                                                                                                                                                                          |
| L9  | `kalfa/config` writes JSON the way the formatter prints it                                       | test (existing)                            | `turbo run test --filter=@kalfa/config`                                                                           | Leave `WIDTH = 120`: a schema array that is 101 to 120 columns wide prints on one line, and `oxfmt --check` on the written file fails (show it once in a scratch file)                                                                                                                       |
| L10 | frozen is formatted and its typecheck passes after `pnpm --dir frozen install --frozen-lockfile` | shown                                      | `pnpm lint:format` reads frozen's files, and `pnpm --dir frozen exec tsc --noEmit -p .` passes after the reformat | Put `"frozen/**"` back in the root config: oxfmt reads about 1,000 fewer files                                                                                                                                                                                                               |
| L11 | `git blame` skips the reformat                                                                   | shown, after the follow-up                 | `git blame --ignore-revs-file .git-blame-ignore-revs kalfa/cli/src/bin.ts` names the earlier authors              | Leave the SHA out: the reformat commit shows on every changed line                                                                                                                                                                                                                           |
| L12 | `pnpm lint` is no slower                                                                         | shown                                      | the median of 3, before and after                                                                                 | none: a measurement                                                                                                                                                                                                                                                                          |

## Slices (in order, each lands whole as one commit)

1. **The root names no kalfa package.** Remove `@kalfa/cli` and `@kalfa/records` from the root `devDependencies`, and
   their two catalog entries and comment in `pnpm-workspace.yaml`. Run `pnpm install` to rewrite the lockfile. Add the
   root `kalfa` script. Move `lint:boundaries` to `@kalfa/quality`: add the package script
   `node src/boundaries/bin.ts` and a `lint:boundaries` task with `cache: false` in its `turbo.json`, since it reads
   files no package owns. That is the same shape as fabrikalfa's `lint:records`. The root runs it through turbo. Delete
   N2 and reword the header of `.github/ci/workspace.repo.test.ts`. Change the commands people type, `kalfa records` to
   `pnpm kalfa records`, in `AGENTS.md`, `.kalfa/kalfa.toml` (header and the patterns prompt) and the skills that name
   it (`guidelines/SKILL.md`, `guidelines/references/guideline-page.md`, `laws-and-build/SKILL.md`,
   `write-pattern/SKILL.md`). Reword 3519's last bullet, with a pointer to spec 3649. Leave `kalfa/cli`'s and
   `kalfa/records`' own docs alone: they describe the package for any repo.
2. **The tsconfig base moves and Effect goes to its defaults.** `git mv tsconfig.base.json
   kalfa/quality/tsconfig.base.json`. Add the `./tsconfig` export. Repoint 44 `extends`. Add `@kalfa/quality:
   workspace:*` to `.agents` and `fabrika/apps/turbo-cache`, the two packages that lack it. Delete every hand-set
   severity: the base's top block and its `overrides`, and each package's plugin block. Move `allowedUnstableApis` to
   the base's top level. Run `turbo run typecheck` and fix every new finding in the code. If there are more than about
   100 findings, or one needs a design choice, stop and tell the lead with the count per rule. Remove
   `tsconfig.base.json` from `globalDependencies`. Fallout this has to carry:
   - Delete `.github/ci/reach.repo.test.ts`, the root `reach` script and `//#reach`: their subject, the base's globs, is
     gone.
   - Drop the `tsconfig.include` and `tsconfig.exclude` rows in `.github/ci/folders.test-support.ts`.
   - Take `.agents/tsconfig.json` out of the exam ratchet's `LISTS` (`fabrika/apps/fabrika/src/exam/ratchet.ts:144`),
     with its `LEAD_EXTENDS` and `excludeKeys` code and the comment block in `.agents/tsconfig.json`. Its exclude list
     is already empty, and changing `extends` would make the ratchet's base read fail (`BaseUnreadable`) in CI.
   - Fix the three pattern docs that cite `tsconfig.base.json` lines and rules "on at error" that are now off or
     suggestions: `effect-crypto-through-services.md`, `effect-errors-keep-their-cause.md` and
     `effect-reach-for-what-ships.md`. Each says which rule tsc no longer holds.
3. **oxfmt moves into `@kalfa/quality` and goes to its defaults.** Add `src/oxfmt/index.ts`, the `./oxfmt` export,
   `oxfmt` as an optional peer and a dev dependency (as `oxlint` is), and `kalfa/quality/turbo.json`. Write the root
   `oxfmt.config.ts` and `git rm .oxfmtrc.json`. Remove `globalDependencies` from `turbo.json`. Update the `format`,
   `lint:format` and `lint-prose` scripts, and `.fabrika/fabrika.toml`'s `[format] run` (drop `-c` and
   `--ignore-path`, and fix its comment: Markdown is formatted now). Drop the `oxfmt` row in
   `folders.test-support.ts`. Set `JsonSchema.ts`'s `WIDTH` to 100 and its two comments. Rerun `kalfa/config`'s tests.
   Check that `fabrika-design`'s token build still writes what oxfmt prints. Update `kalfa/quality`'s `package.json`
   description and README for the two new entries. Fix the R1 example in `rules-and-records.md`, which cites
   `.oxfmtrc.json:7` and `:9`. Add the two `AGENTS.md` lines:
   - "On a `pnpm-lock.yaml` conflict, take either side and run `pnpm install`; pnpm rewrites the file."
   - "Turn on `git rerere` once per machine: `git config --global rerere.enabled true` and `git config --global
     rerere.autoupdate true`. Worktrees share it."

   Also fix the "Checks" note that says the other passes never read Markdown. Show L4 and L12 here, before the
   reformat.

4. **The flip, then the reformat, last, after the final rebase on main.** The flip commit puts `@kalfa/quality/oxfmt`
   on oxfmt's defaults plus `sortImports`, skipping only vendored code, fixtures and field rows, and carries its
   wording: `JsonSchema.ts`'s `WIDTH` at 100 with its release note, `lint-prose`, the `AGENTS.md` Checks note,
   `.fabrika/fabrika.toml`, the R1 example and the quality README. The reformat commit holds only what `pnpm format`
   wrote, `frozen/` included. Run `pnpm format` once, alone in its commit, then
   `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. If CI turns red, fix it in
   a commit before this one: rebase, then format again. Never a commit after it. After the squash lands, open the
   one-line follow-up that adds main's commit to `.git-blame-ignore-revs` under a comment in the file's style (doubt 1).

## Files

| File                                                                                                                                     | Change                                                                                  | Product lines expected                      |
| ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------- |
| `package.json`                                                                                                                           | 2 deps out; `kalfa` and `lint:boundaries` scripts; format and lint scripts; `reach` out | about 10                                    |
| `pnpm-workspace.yaml`, `pnpm-lock.yaml`                                                                                                  | 2 catalog entries and comment out; lockfile rewritten by pnpm                           | about 6 by hand                             |
| `turbo.json`                                                                                                                             | `globalDependencies` and `//#reach` out                                                 | about 12 out                                |
| `kalfa/quality/package.json`, `turbo.json` (new), `src/oxfmt/index.ts` (new), `tsconfig.base.json` (moved), `tsconfig.json`, `README.md` | the entries; transit narrowing; the base, about 280 lines out                           | about 40 in, 280 out                        |
| `oxfmt.config.ts` (new), `.oxfmtrc.json` (deleted)                                                                                       | the root config                                                                         | 3 in, 47 out                                |
| 43 other tsconfigs, plus root `tsconfig.json`                                                                                            | `extends`; plugin blocks out                                                            | about 44 changed, about 500 out             |
| `.agents/package.json`, `fabrika/apps/turbo-cache/package.json`                                                                          | quality dev dependency                                                                  | 2                                           |
| `.github/ci/workspace.repo.test.ts`, `folders.test-support.ts`, `reach.repo.test.ts` (deleted)                                           | N2 out; 3 rows out                                                                      | about 140 out                               |
| `fabrika/apps/fabrika/src/exam/ratchet.ts` and its test and test support                                                                 | the `.agents` list out                                                                  | about 50 out                                |
| `kalfa/config/src/JsonSchema.ts`                                                                                                         | `WIDTH` 100                                                                             | 2                                           |
| Code with new Effect findings                                                                                                            | fixes                                                                                   | unknown until slice 2 runs, likely 0 to 100 |
| `.fabrika/fabrika.toml`                                                                                                                  | the format command                                                                      | 2                                           |
| `AGENTS.md`, `.kalfa/kalfa.toml`, 4 skill files, 3 pattern docs, `rules-and-records.md`, 3519                                            | wording                                                                                 | about 25                                    |
| `.git-blame-ignore-revs`                                                                                                                 | the follow-up pull request                                                              | 2                                           |
| Every other tracked file, `frozen/` included                                                                                             | the reformat                                                                            | mechanical                                  |

## Size

About 75 hand-edited files, plus the reformat. Slices 1 and 3 take about 1 agent hour each. Slice 2 takes 1 hour plus
the new findings, which are unknown: 1 to 4 hours. Slice 4 and the measurements take about 1 hour. In all, 4 to 7
agent hours, 65% sure. The doubt is the count of new Effect findings at the defaults: `unstableApiUsage`,
`multipleEffectProvide`, `promiseInEffectSuccess`, and `globalErrorInEffectCatch`/`Failure` in tests, which are off
today and warnings by default.

## Calls I made (one line each)

- `pnpm kalfa` runs `fabrikalfa/app`'s copy, because that package already names `@kalfa/cli` and `@kalfa/records` as
  `workspace:*` and runs this repo's own work (2626). The ticket that deletes `kalfa records check` must keep those two
  dev dependencies. 75%.
- `includeSuggestionsInTsc: false` stays, since it is an output option, not a severity: otherwise 67 suggestion rules
  print into every typecheck log and never fail it. 70%.
- Import-style options (`namespaceImportPackages`, `barrelImportPackages`) go with their severities, since without a
  check they only steer auto-import. 65%.
- Naming a module in `allowedUnstableApis` counts as using it on purpose, as Effect's docs intend, not as turning a rule
  off. Each addition is listed in the pull request. 75%.
- "Field rows" is read as experiment result rows and tool-written ledger rows. No tracked file sits under
  `experiments/results/` today. 60%.
- No decision gets the "oxfmt defaults" line, because the two 120-column decisions no longer exist. By the decisions
  prompt in `.kalfa/kalfa.toml`, a tool setting's why is a comment beside it, so the oxfmt config's header comment
  holds it. 80%.
- The R1 example edit in `rules-and-records.md` changes an example, not a rule. Still, a guideline page changes in a
  pull request the owner says yes to, so the pull request body names it. 70%.
- 3519's bullet is reworded with a pointer to the spec, and no new ADR is written: the spec is the owner's decision,
  and the change is easy to reverse. 70%.
- Root `vitest.config.ts` and `stylelint.config.ts` still import kalfa and fabrika files by path. They are not
  dependencies and do not touch turbo's hash. `vitest.config.ts` goes with ticket 3614's `repo` project; stylelint
  stays. 80%.

## Glossary

No new domain word. The `kalfa/quality` glossary gets no entry for "shared config", which is the tools' everyday word.

## Findings (outside the ticket, not fixed here)

- Spec 3649's "Further Notes" say `ratchet.ts` is already gone. `fabrika/apps/fabrika/src/exam/ratchet.ts` is on main
  and runs in `.github/workflows/check.yaml:262`. Slice 2 only takes out its `.agents` list.
- The ticket's acceptance criterion "an edit to `@kalfa/records` no longer reruns every task" already holds on main:
  17 of 79 command tasks since #3584.
- `.kalfa/guidelines/practice/rules-and-records.md:40` cites "`next follows effects code style:90-91`", a record
  deleted in #1679.
- The merge queue squashes, so "its own commit" in any ticket only holds for a whole pull request. Specs that ask for a
  blame-ignored commit should plan the follow-up.

## What this plan cannot tell us

- How many new Effect findings the defaults bring. No `node_modules` was installed, so no typecheck ran.
- Whether `"extends": "@kalfa/quality/tsconfig"` resolves through `exports` in TypeScript 7.0.2's tsgo. L5 proves it
  or not.
- Whether pnpm 12's `run` writes its header lines to standard output. If it does, AGENTS.md says `pnpm -s kalfa`.
- Whether oxfmt treats `turbo.json` or tsconfigs as JSONC and adds trailing commas. The repo tests' comment-stripping
  `JSON.parse` would break. The builder checks after the reformat.
- The turbo counts come from turbo 2.11.14 run against a scratch clone with no install, not from the repo's own turbo.

## Unresolved questions

- Squash queue: one PR plus blame follow-up, or two PRs? Settled: one PR, separate commits, then the follow-up.
- Root kalfa deps: drop (ticket) or keep npm copies (3519)? Settled: drop.
- frozen: skip oxfmt or format it? Settled: formatted.
