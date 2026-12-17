# Plan: every cached test read sits in its package

Ticket https://github.com/kamp-us/tea-fabrika/issues/2576, F1 only, as the triage comment of 2026-11-30 narrowed it.
Branch `fabrikalfa/declare-test-reads`. Version: tooling and `next/` config (both versions' packages were searched;
today's version has no cached `test` task, below). F2 and F3 are moot: https://github.com/kamp-us/tea-fabrika/pull/2639
deleted the `fabrika/declared-reads` rule and law DR1.

**Said plainly first.** Turbo replays a package's `test` result when that package's files, and its dependencies'
files, have not changed. A test that reads a file from somewhere else can then replay an old green. One search plus a
traced run of every cached `test` task found exactly two such reads still open, both in libfabrika: the SSH signature
vectors in root `fixtures/next/sshsig/` and the saved `git --version` lines in root `fixtures/next/hands/`. The fix
moves both folders into libfabrika with `git mv`. No `turbo.json` changes. Declaring them in a libfabrika `turbo.json`
would not be enough, because `next/apps/fabrika`'s tests read the same vectors through libfabrika's test support, and
a dependency's declared inputs do not reach a dependent's hash (proved below). A moved file does.

**No doubt above 15%.** The one call under 90% is "no new guard" (75%, under `## A guard?`).

```text
before                                              after
fixtures/next/sshsig/*          (root, unhashed)    next/packages/libfabrika/fixtures/sshsig/*
fixtures/next/hands/git-version.json                next/packages/libfabrika/fixtures/hands/git-version.json
libfabrika  Sshsig.test-support.ts:24   ../../../../../fixtures/next/sshsig        -> ../../fixtures/sshsig
libfabrika  SshsigWebauthn.test.ts:404  ../../../../../fixtures/next/sshsig/${f}   -> ../../fixtures/sshsig/${f}
libfabrika  Spawner.test-support.ts:104 ../../../../../../fixtures/next/hands/...  -> ../../../fixtures/hands/...
```

## What changed since the ticket

- The ticket's second hit, `.agents/skills/sev/scripts/AlertsGh.test.ts:51`, is gone: pull request
  https://github.com/kamp-us/tea-fabrika/pull/2625 deleted the sev scripts. No `.agents/skills/*/scripts` folder has a
  `package.json` today, so `.agents` has no cached `test` task.
- Today's version (`apps/`, `packages/`, `programs/`) has no `test` script in any package. Its tests run only in the
  root's `today` project, which no turbo task caches. Nothing to do there.
- Three packages already declare root reads, and they hold: `kalfa/program` and `kalfa/github` read
  `pnpm-workspace.yaml` (their `Package.test.ts`) and declare it; `scripts` declares root `package.json` and
  `tsconfig*.json`.

## How others do it

- **Turborepo (installed 2.11.13).** The schema that ships with it (`node_modules/turbo/schema.json`) says of a task's
  `inputs`: "Changes to files covered by these globs will cause a cache miss... If a file has been changed that is
  **not** included in the set of globs, it will not cause a cache miss. If omitted or empty, all files in the package
  are considered as inputs." `$TURBO_ROOT$/...` reaches outside the package; `$TURBO_DEFAULT$` keeps the default set.
  Turbo has no sandbox and does not detect an undeclared read. The repo's own audit,
  `.kalfa/research/rtfm-monorepo-audit.md` ("Declared `inputs`"), read the turbo docs at `64bf849` and set this
  exact precondition: "Every cross-package read is declared in `inputs` before the remote cache is trusted."
- **The transit node.** The root `turbo.json` uses turbo's documented transit-node pattern: `transit` has no script
  and `dependsOn: ["^transit"]`, and `test` depends on `transit`. Turbo folds a task's dependencies' hashes into its
  own, so every file of every workspace dependency reaches `test`'s hash. I could not re-read the turbo docs page here
  (turborepo.com is outside this box's network), so I proved it on the installed binary instead (next section).
- **Bazel** holds this line with a sandbox: a test sees only its declared files. That is the honest end state of
  "declare every read", and nobody here proposes Bazel. **Nx** has the same `inputs` model as turbo, with
  `{workspaceRoot}/...` for root files (from memory, not re-read here; marked as such).
- **The repo's own convention for saved vectors** is a `fixtures/` folder inside the package that reads them:
  `kalfa/git/src/fixtures/*-2.40.1.json` (saved git output, the closest kin of `git-version.json`),
  `.github/ci/fixtures/`, `kalfa/quality/src/vitest/fixtures/`.

## What turbo hashes: proved on the installed binary

A throwaway two-package pnpm workspace in the session's scratch folder, with this repo's `transit` and `test` shape and
`node_modules/.bin/turbo` (2.11.13), `turbo run test --dry=json`, reading `b#test`'s hash. `b` depends on `a`.

| Change                                                            | `b#test` hash                                | Means                                                            |
| ----------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------- |
| none                                                              | `5be0e102...`                                |                                                                  |
| edit `a/src.ts`                                                   | `3620ed89...` (moved)                        | a dependency's own file reaches the dependent, through `transit` |
| edit root `fx/data`, nothing declared                             | `5be0e102...` (same)                         | a root read is invisible: the stale-green risk                   |
| `b/turbo.json` declares `$TURBO_ROOT$/fx/**`, then edit `fx/data` | `e1acb141...` then `e99e57f1...`             | a declaration works                                              |
| `a/turbo.json` declares `$TURBO_ROOT$/fx/**`, then edit `fx/data` | `a#test` moves, `b#test` stays `2e75af1a...` | **a dependency's declared input does not reach its dependent**   |
| the file lives in `a/fixtures/`, then edit it                     | `a#test` and `b#test` both move              | a moved file reaches both                                        |
| root `package.json` gets a field                                  | `5be0e102...` (same)                         | root `package.json` is not in any task hash                      |

And with `futureFlags.affectedUsingTaskInputs` (on in the root `turbo.json`), `turbo run test --affected` against a
base where only root `fx/data` changed picks `b#test` once `b` declares it. So a declaration also feeds `--affected`.

The answer to the brief's question: **yes, a dependency's source change reaches the dependent's `test` hash**, through
`test -> transit -> ^transit`, provided the dependency is in `package.json` (pnpm's strict linking already makes an
undeclared package import fail to resolve). What does **not** travel is a dependency's own read of a root file. That
is why the plan moves the vectors instead of declaring them.

## The search

Two passes over the 30 workspace packages with a `test` script (`.github/ci`, `fabrikalfa`, the 16 `kalfa/*`,
`next/apps/fabrika`, `next/packages/{libfabrika,tuval,vitest}`, the 6 `next/programs/*`, `scripts`). Each runs
`vitest run --exclude '**/*.{integration,visual,repo}.test.*'` with the shared base config, whose `include` is Vitest's
default, so every other `*.test.*` file in the package is in scope, and so is everything those files import.

1. **Static.** `rg` over those files and everything beside them for `import.meta.{dirname,url,filename}`,
   `fileURLToPath`, `process.cwd()`, `../../..`, `join(..., "..", "..")`, `fixtures/next`, `pnpm-workspace`,
   `.kalfa`, root config names (`layer-rules`, `node-kinds`, `tsconfig.base`, `.oxlintrc`, `stryker.config`,
   `turbo.json`, `.github/workflows`), and `git` calls (`ls-files`, `rev-parse`). Then a script that resolves every
   relative path literal in those files and prints each one that leaves its package.
2. **Traced.** Each package's `test` command under `strace -f -e trace=openat`, keeping successful opens of repo files
   outside the package, `node_modules` and `.git`, then sorting each into: a declared workspace dependency (hashed
   through `transit`), a `globalDependencies` file, already declared, or undeclared.

What the passes found, each read sorted:

| Read                                                                 | Reader (cached)                                                                                                                              | Status                                                      | Plan                                             |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------ |
| `fixtures/next/sshsig/*`                                             | libfabrika `Sshsig.test-support.ts:24`, read at import; `SshsigWebauthn.test.ts:404`                                                         | undeclared                                                  | move into libfabrika                             |
| the same, through `@kampus/libfabrika/transport/Sshsig.test-support` | fabrika `door-spans.test.ts`, `door-waiting.laws.test.ts`, `runtime-quotas.laws.test.ts`                                                     | undeclared, and a libfabrika declaration would not reach it | the move covers it                               |
| `fixtures/next/hands/git-version.json`                               | libfabrika `Spawner.test-support.ts:104`, used by `CommandsNode.laws.test.ts`, `HandsSecrets.laws.test.ts`                                   | undeclared                                                  | move into libfabrika                             |
| `next/packages/libfabrika/src/**` by relative path                   | fabrika `exam/agent-may.test.ts`, `exam/agents.test.ts`, `exam/client-manager-contract.test.ts`                                              | libfabrika is a fabrika dependency                          | hashed through `transit`; nothing                |
| `pnpm-workspace.yaml`                                                | `kalfa/program`, `kalfa/github` `Package.test.ts`                                                                                            | declared                                                    | nothing                                          |
| `kalfa/quality/src/vitest/*` (the shared base and its setup file)    | every package's `vitest.config.ts`                                                                                                           | every package lists `@kalfa/quality`                        | nothing                                          |
| `tsconfig.base.json`                                                 | the TypeScript transform                                                                                                                     | `globalDependencies`                                        | nothing                                          |
| root `package.json`                                                  | Vitest itself, once per run, in every package                                                                                                | not hashed; read by the tool, not by a test                 | nothing (see `## What this plan cannot tell us`) |
| `next/**/*.tsx` globbed by fabrika `build.ts`                        | only `recordWire` and `childHome` call `build()` without `files`, and only integration files call them; `error-cause.test.ts` stubs the glob | not run by a cached test                                    | nothing                                          |

| root `tsconfig.json` | Vite's tsconfig lookup, in `next/apps/fabrika` and `scripts` only (right after it opens the package's own `tsconfig.json` and `tsconfig.base.json`) | `scripts` declares it; fabrika does not | nothing (a tool read, see `## What this plan cannot tell us`) |

**The traced sweep, run 2026-11-30 on main at `eee8df7`**, default depth, one package at a time: 28 of 30 packages
passed whole. The trace's undeclared repo files outside each package (after dependencies, `globalDependencies` and
declared files) were exactly these, and nothing else:

```text
next/packages/libfabrika   fixtures/next/hands/git-version.json
                           fixtures/next/sshsig/{changed.txt,ecdsa.pub,ecdsa.sig,good.sig,other-signer.sig,
                                                 other.pub,signer.pub,text.txt,wrong-namespace.sig}
next/apps/fabrika          fixtures/next/sshsig/{ecdsa.pub,good.sig,other.pub,signer.pub,text.txt}
                           tsconfig.json (root, the tool read above)
every package              package.json (root, Vitest's own read)
```

Two runs were not whole. libfabrika: 5 property laws in `QuotaRunner.{charges,full,replay,timers}.test.ts` hit the
60 s test limit under `strace`, which slows every system call; they ran, and their files were opened, before the limit.
`.github/ci`: `mutants.test.ts` failed to import `@stryker-mutator/instrumenter`, because this box's `node_modules`
predates https://github.com/kamp-us/tea-fabrika/pull/2761, which added it; the file's own reads are a stand-in file
system (`ROOT = "/memory/root"`), so the static pass covers it.

The other root fixtures, `fixtures/next/{p10,p19-launchd,packs,port-home}`, are read only by `*.integration.test.ts`,
`*.visual.test.ts` or by hand. Those tasks are `cache: false`, so they stay where they are.

## The shape

No types change. Two `git mv`s, three path literals, two comments that name the old place.

```sh
git mv fixtures/next/sshsig next/packages/libfabrika/fixtures/sshsig
git mv fixtures/next/hands  next/packages/libfabrika/fixtures/hands
```

```ts
// next/packages/libfabrika/src/transport/Sshsig.test-support.ts
// P1's saved vectors (../../fixtures/sshsig/README.md), made once by real `ssh-keygen -Y sign`.
const VECTORS = resolve(import.meta.dirname, "../../fixtures/sshsig");

// next/packages/libfabrika/src/transport/SshsigWebauthn.test.ts, line 404
readFileSync(new URL(`../../fixtures/sshsig/${file}`, import.meta.url), "utf8");

// next/packages/libfabrika/src/node/client/Spawner.test-support.ts, line 104 (and its line 4 comment)
readFileSync(resolve(import.meta.dirname, "../../../fixtures/hands/git-version.json"), "utf8"),
```

Calls made here, each in one line:

- **Package root `fixtures/`, not `src/fixtures/`** (85%). Every libfabrika `src/` folder is a module and a layer
  (`next/AGENTS.md`, "A folder of libfabrika is a module"); a data folder there would read as a module that is not one.
  The package root keeps the folder names `sshsig/` and `hands/` the old `fixtures/next/` used, so the READMEs and the
  plan notes that name them stay readable.
- **Move, not declare** (95%). Decision 2563: a package owns its own parts, and these two folders have one reader each.
  The move is also the only one of the two that reaches fabrika's hash (the table above).
- **No `next/packages/libfabrika/turbo.json`** (95%). After the move nothing is left to declare.
- **Fabrika keeps importing libfabrika's test support** as it does. Node resolves the pnpm link to its real path, so
  `import.meta.dirname` in `Sshsig.test-support.ts` is libfabrika's folder whichever package imports it.
- **Lint and format already skip the new folders.** `.oxlintrc.json` and `.oxfmtrc.json` ignore `**/fixtures/**`;
  `.gitattributes`' `* text=auto eol=lf` holds the bytes. Its comment names `fixtures/next/sshsig`: reword it to the new
  path.

## One value traced through

`good.sig`, one byte changed by a later pull request.

1. Today: the change is under root `fixtures/next/sshsig/`, which no package owns. `--affected` picks no package.
   `@kampus/libfabrika#test` and `@kampus/fabrika#test` keep their hashes, CI replays both greens from the remote
   cache, and the broken vector merges.
2. After: the change is under `next/packages/libfabrika/fixtures/sshsig/`. `$TURBO_DEFAULT$` for libfabrika takes it,
   so `libfabrika#test` and `libfabrika#transit` get new hashes.
3. `@kampus/fabrika` lists `@kampus/libfabrika`, so `fabrika#transit` depends on `libfabrika#transit`, and
   `fabrika#test` gets a new hash too.
4. Both miss the cache and run. `Sshsig.test.ts` and fabrika's `door-spans.test.ts` read the changed byte and turn red.

## Laws

No new test file. The move is held by the tests that already read the vectors: they fail at import if the path is
wrong, and they are the only readers. A committed test that runs `turbo --dry=json` to check hashes would be custom
tooling for something the move makes true by construction (decision 2602), so the hash proof is a by-hand check
recorded in the pull request body.

| #   | Law                                                                                                                                  | Kind                                                                                       | Inputs                                                                                | Plant (the wrong code that turns it red)                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | libfabrika's `Sshsig.test.ts` and `SshsigWebauthn.test.ts` pass, reading the vectors from `fixtures/sshsig/`                         | test (existing)                                                                            | the saved vectors; not generated: the bytes a real `ssh-keygen` wrote are the subject | leave `VECTORS` at `../../../../../fixtures/next/sshsig` after the move: `readFileSync` throws `ENOENT` at import and the whole file is red                |
| L2  | libfabrika's `CommandsNode.laws.test.ts` and `HandsSecrets.laws.test.ts` pass, reading `fixtures/hands/git-version.json`             | test (existing)                                                                            | the saved git lines (the same reason)                                                 | leave the old six-`..` path in `Spawner.test-support.ts`: `ENOENT` at import                                                                               |
| L3  | fabrika's `door-spans.test.ts`, `door-waiting.laws.test.ts` and `runtime-quotas.laws.test.ts` pass through libfabrika's test support | test (existing)                                                                            | as L1                                                                                 | the same L1 plant turns these red too, which shows fabrika really reads the moved files                                                                    |
| L4  | editing one vector byte changes the `test` hash of both `@kampus/libfabrika` and `@kampus/fabrika`                                   | by hand, in the pull request body                                                          | one byte of `good.sig` in a scratch edit, reverted                                    | do the move but leave a copy of the vectors at the root with the old path in `Sshsig.test-support.ts`: the libfabrika edit leaves both hashes as they were |
| L5  | no tracked file still names `fixtures/next/sshsig` or `fixtures/next/hands`, outside `.kalfa/quests/` (old plans keep their history) | by hand: `rg -n 'fixtures/next/(sshsig\|hands)' --glob '!.kalfa/quests/**'` prints nothing |                                                                                       | skip the `.gitattributes` comment                                                                                                                          |

L4, by hand: `turbo run test --filter=@kampus/fabrika... --dry=json | jq '.tasks[] | select(.task=="test") | {taskId, hash}'`
before and after the byte edit, then `git checkout` the file.

## A guard?

The brief asks whether a law should hold this line for reads added later. No standard tool does: turbo does not
sandbox, and the custom lint rule that tried (`fabrika/declared-reads`) was deleted on purpose in
https://github.com/kamp-us/tea-fabrika/pull/2639, so a new custom check would walk that back (decision 2602).

| Option                                                                                                             | What it catches                                                                                                                                                                    | Cost                                                                                                                                                                                                                   | Lean         |
| ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| A. Nothing new; review and this sweep                                                                              | the reads that exist today                                                                                                                                                         | none                                                                                                                                                                                                                   | **yes, 75%** |
| B. The scheduled full run's `test` leg passes turbo's own `--force` (`.github/workflows/scheduled.yaml`, one flag) | a stale green from an undeclared read, as a red `ci-scheduled` issue within about an hour of the main push that caused it, but only once the read's file changes and breaks a test | that leg reruns every package's plain tests at full depth each run, with no cache hits; not measured (a `fast-times` labeled pull request's "whole-repo times" step runs the same forced command and would measure it) | maybe later  |
| C. A custom check (a lint rule, a traced run, a Vitest file-system guard)                                          | new reads as they are written                                                                                                                                                      | a custom tool, against 2602 and pull request 2639                                                                                                                                                                      | no           |

Why A: the risk is narrow. Every cached test read today is inside its package, a declared dependency, or declared, and
the two that were not had one reader each. The trace method above can be rerun by hand (about 45 minutes on a 4-core box,
one package at a time, most of it libfabrika) if a future ticket suspects a stale green. B is a real standard-tool option, but it changes
CI time and the scheduled workflow, which is outside F1; I would ticket it only if a stale green is ever seen.

## Files

| File                                                                                                 | Change                                     | Product lines expected |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------- |
| `fixtures/next/sshsig/` (11 files) to `next/packages/libfabrika/fixtures/sshsig/`                    | `git mv`, bytes unchanged                  | 0                      |
| `fixtures/next/hands/git-version.json` to `next/packages/libfabrika/fixtures/hands/git-version.json` | `git mv`                                   | 0                      |
| `next/packages/libfabrika/src/transport/Sshsig.test-support.ts`                                      | path at line 24 and the comment at line 23 | 2 (test support)       |
| `next/packages/libfabrika/src/transport/SshsigWebauthn.test.ts`                                      | path at line 404                           | 1 (test)               |
| `next/packages/libfabrika/src/node/client/Spawner.test-support.ts`                                   | path at line 104 and the comment at line 4 | 2 (test support)       |
| `next/packages/libfabrika/src/node/client/CommandsNode.integration.test.ts`                          | comment at line 4 names the new path       | 1 (test)               |
| `.gitattributes`                                                                                     | comment at line 1 names the new path       | 1 (config comment)     |

No product code changes. No `turbo.json` changes.

## Size

1. **One slice, one commit**: both moves, the three paths, the three comments. Lands whole. About 0.5 agent hours,
   most of it running libfabrika's and fabrika's `test` tasks and the L4 check.

Checks for the build: `pnpm format`, `pnpm lint`, then
`nice -n 15 pnpm exec turbo run test --filter=@kampus/libfabrika --filter=@kampus/fabrika`, then
`nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check` at the end.

## Words

None new. "Transit node" is turbo's own word for the `transit` task: a task with no script whose only job is to pass
its dependencies' hashes on.

## What this plan cannot tell us

- **The trace sees one run.** A test that reads a file only on a rare branch (a property run's unusual draw, a
  `FABRIKA_TEST_DEPTH=full` case) can be missed by the trace; the static pass covers literal paths, not paths built at
  run time from data. The sweep ran at the default depth.
- **Tool reads are not test reads.** Vitest opens root `package.json` in every package, and root `package.json` is in
  no task's hash (proved above). I judged it out of scope: what in it can change a test's result (dependencies)
  reaches the hash through the lockfile. Its `volta` Node version is part of the machine, like the Node binary itself,
  which turbo also does not hash. Vite also opens root `tsconfig.json` in fabrika and `scripts`; that file only extends
  `tsconfig.base.json` (hashed for every task) and lists three root fixture folders, and each package file is compiled
  by its own package's `tsconfig.json`. 85% that no edit to it can change a cached test's result.
- **The sweep ran on this box's install**, which is one commit behind on dependencies (see `## Findings`).
- **Network and environment** are not file reads. `globalEnv` holds `FABRIKA_TEST_DEPTH`; anything else a test reads
  from the environment is outside this ticket.

## Findings

- **`.github/ci/turbo.json` declares only `["$TURBO_DEFAULT$"]`**, which is turbo's default when `inputs` is left out
  (schema text quoted above). The file changes nothing. Not touched here; it goes when `.github/ci` empties, as
  `.kalfa/research/custom-tooling-inventory.md` already plans for the package's files.
- **The two kinds of tool read are handled two ways.** `scripts/turbo.json` declares root `package.json` and
  `tsconfig*.json`, which the trace shows only Vitest and Vite opening in its plain tests; `next/apps/fabrika` has the
  same root `tsconfig.json` read and declares nothing, and every other package has the root `package.json` read and
  declares nothing. Either is safe. Not changed here; one rule for it is a later tidy-up, not a risk.
- **This box's `node_modules` is behind main** (`.github/ci` cannot import `@stryker-mutator/instrumenter`, added by
  https://github.com/kamp-us/tea-fabrika/pull/2761). Not a repo bug: `pnpm install` fixes it. Noted so the build agent
  installs first.

## Open questions

None for the owner. One call for the lead: option B under `## A guard?` (a forced scheduled `test` leg) is left out of
this pull request; say so if you want it ticketed.
