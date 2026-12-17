# Plan: lint keeps every import out of `kalfa/ci/src/DocsOnly.ts` (ticket 2729)

Ticket https://github.com/kamp-us/tea-fabrika/issues/2729. Version: today's tooling, the root `.oxlintrc.json`, plus
prose in `kalfa/ci`. Branch `fabrikalfa/docs-only-no-imports`, read against main at `2f01934`. Installed: oxlint
1.90.0 (`pnpm-lock.yaml`). One pull request, one slice, about 30 changed lines.

```jsonc
// The whole idea: one block, last in the root .oxlintrc.json's "overrides".
{
  "files": ["kalfa/ci/src/DocsOnly.ts"],
  "rules": {
    "no-restricted-imports": ["error", { "patterns": [{ "regex": ".", "message": "..." }] }],
  },
}
```

## Calls under 80%, read these first

- **The law is a hand plant seen red, not a new test (65%).** The two blocks like this one held their law the same way:
  `.kalfa/quests/codehost-memory-lint-PLAN.md` (I1 to I4, "planted by hand") and PR
  https://github.com/kamp-us/tea-fabrika/pull/2857 (the suite-root block, "R5, the lint block. It goes red on every
  plant"). Decision 2602 says a tool holds the hard line, and here lint is that tool. The doubt: a hand plant does not
  stop a later block from replacing this one (oxlint gives a file the last block's options whole, see the tryout), and
  that is how imports bans were lost before (`.kalfa/quests/lint-block-gaps-PLAN.md`). If the lead wants a test, it
  fits, and the shape is under "If the law is a test". Cost: about 70 lines of test that pin one config row, and
  custom checking the repo just cut (issue https://github.com/kamp-us/tea-fabrika/issues/2610).
- **`require` and `process.getBuiltinModule` stay out of scope (75%).** `no-restricted-imports` does not see them (tryout
  below). `no-restricted-globals` for `require` and `process` would catch the plain forms, but
  `globalThis.process.getBuiltinModule("node:fs")` still passes, so it is a fence with a gap, for a mistake no one makes
  by hand in a path classifier. The file is ES module code (`kalfa/ci/package.json` has `"type": "module"`), where a
  bare `require` is not defined. Named under "What this cannot tell us".

## Calls above 80%

- **Keep `DocsOnly.ts` import-free:** the lead's call (80%), taken as given. Its docstring, `kalfa/ci/README.md`,
  `kalfa/ci/src/index.ts`, `kalfa/AGENTS.md` (line 22) and `kalfa/ci/package.json`'s description all promise it.
- **Ban every specifier with one `regex: "."` pattern (90%).** A list of `paths` (`effect`, `node:fs`) misses the next
  package. The catch-all also covers this repo's own modules, which the `kalfa-ci-docs-only` row of `layer-rules.json`
  already holds; two tools on one line is fine, and the oxlint one runs on every pull request, while `lint:layers` runs
  only in the merge queue (`package.json`, `lint-pr`).
- **Exact path, never a glob (95%).** The root config's own rule for its entries (comment above `overrides`).
  `kalfa/ci/src/**` would refuse `CI.ts`'s real imports, and `**/DocsOnly*` would refuse `DocsOnly.test.ts`'s.
- **The block goes last in `overrides` (90%).** No block today reaches this file with `no-restricted-imports` (the test
  override is `**/*.test.*` and the like; the fabrika blocks are under `next/apps/fabrika`), so order does not matter
  now. Last keeps it after any glob block added above it later. Its comment says so, as the suite-root blocks' do.
- **Fix the stale docstring in this pull request (90%).** Yes: the same file, about 4 lines, and the new lint
  message points at the reason. Two stale claims, not one: "CI can run it before any install" (its CI user,
  `.github/ci/changes.mjs`, was deleted in https://github.com/kamp-us/tea-fabrika/pull/2572) and "CI's changes job and
  the lead's tools share it" (no file outside `kalfa/ci` imports it; `rg "DocsOnly"` finds only `kalfa/ci` and
  `layer-rules.json`). The README already says the second part right (line 228).
- **The reason the promise keeps, in the new words (80%):** the classifier is a pure function of path strings, so any
  runtime, a browser tab included, runs it as it is, with nothing installed. That is the design reference's "could a
  browser tab be this client?" A lead who wants a different reason edits two sentences.

## How others do it

- **ESLint's `no-restricted-imports`** (https://eslint.org/docs/latest/rules/no-restricted-imports) is the standard way
  to keep chosen imports out of chosen files, with per-file `overrides`. Its `patterns[].regex` form takes a regular
  expression on the specifier. oxlint ports it under the same name
  (https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-restricted-imports.html). I did not re-fetch these pages;
  the tryout below shows what 1.90.0 does.
- **dependency-cruiser and `code-graph`** hold module-to-module rules from an import graph. This repo's `code-graph`
  sees only this repo's modules (the PR 2722 review proved it), so a package or Node import needs the per-file lint.
- **Erlang/OTP** checks calls between modules with `xref` after the fact; Elm has no per-module ban, since `elm.json`
  lists a package's dependencies and every module may import them. Neither gives a per-file "imports nothing" rule,
  so the lint rule is the known way here.

## What I checked by running it

Tryout, in a scratch folder outside the repo: a copy of main's root `.oxlintrc.json` with the block above appended, a
planted `kalfa/ci/src/DocsOnly.ts` at the same relative path, and `oxlint -c .oxlintrc.json --disable-nested-config`
(1.90.0) from that folder.

- Refused by `eslint(no-restricted-imports)`, one finding per line: `import "effect"`, `import "node:fs"`,
  `import type { Effect } from "effect"`, `import { readFileSync } from "node:fs"`, `import * as path from "path"`,
  `import x from "./Other.ts"`, `import { type Schema } from "effect/Schema"`, `export * from "node:os"`,
  `export { a } from "@kalfa/ledger"`, `export type { B } from "../../ledger/src/B.ts"`,
  `import fs = require("node:fs")`, and `await import("node:fs")`.
- Not refused: `require("node:fs")`, `process.getBuiltinModule("node:fs")`. With a `no-restricted-globals` entry for
  `require` and `process`, those two are refused, but `globalThis.process.getBuiltinModule(...)` passes.
- The same file planted at `kalfa/ci/src/other/DocsOnly.ts` gets no import finding: the exact path holds.
- `c.mapUnsafe` in the planted file is still refused by `no-restricted-properties`: the block touches no other rule.
- The planted unused imports also raise `no-unused-vars` warnings, and `pnpm lint:oxlint` runs `--deny-warnings`. So
  a red `pnpm lint` alone does not prove the new rule fired: each plant reads the findings by rule (below).

## The shape

`.oxlintrc.json`, appended as the last entry of `overrides`. Wording is the builder's, inside these lines:

```jsonc
// Not a max-lines entry. kalfa/ci/src/DocsOnly.ts imports nothing, not even a Node module or a type: it is a pure
// function of path strings that any runtime runs as it is (kalfa/ci/README.md, "The docs-only classifier").
// The layer rules hold it apart from this repo's modules; this block refuses every import, re-export and import().
// Its options replace the repo-wide bans for this file, which "." covers anyway. Keep it last: a later block whose
// files reach this file and that sets no-restricted-imports replaces this one whole.
{
  "files": ["kalfa/ci/src/DocsOnly.ts"],
  "rules": {
    "no-restricted-imports": [
      "error",
      {
        "patterns": [
          {
            "regex": ".",
            "message": "DocsOnly.ts imports nothing, not even a Node module or a type: it is a pure function of path strings (kalfa/ci/README.md).",
          },
        ],
      },
    ],
  },
}
```

`kalfa/ci/src/DocsOnly.ts`, the docstring's first two lines and last line (a sketch):

```ts
/**
 * The docs-only classifier: what kind of change a repo-relative path is. A tool that needs the answer imports it, so
 * every tool answers alike for the same paths (an instruction file takes a quick edit with no test first).
 * ...the three bullets as they are...
 *
 * This file imports nothing, not even a Node module or a type: it is a pure function of path strings, so any runtime,
 * a browser tab included, runs it as it is. A block in the root `.oxlintrc.json` holds that.
 */
```

`kalfa/ci/README.md` lines 230 to 231 become: "`DocsOnly.ts` imports nothing, not even a Node module or a type: it is
a pure function of path strings, so any runtime runs it as it is. The layer rules hold it apart from every other
module of this repository, and a block in the root `.oxlintrc.json` refuses every other import." The next sentence,
on its laws, stays.

No product logic changes. `kalfa/ci/package.json`, `index.ts` and `kalfa/AGENTS.md` already say "imports nothing"
and stay.

## One value traced

A builder adds `import { Effect } from "effect";` to `DocsOnly.ts` and uses it.

1. CI's pull request lint runs `pnpm run lint-pr`, which runs `lint:oxlint`: `oxlint --deny-warnings
   --disable-nested-config` from the root.
2. oxlint reads the root `.oxlintrc.json`. For `kalfa/ci/src/DocsOnly.ts`, the last block naming
   `no-restricted-imports` whose `files` match is the new one, so its options are the file's whole rule entry.
3. The specifier `effect` matches `.`. oxlint reports `eslint(no-restricted-imports)` at line 1 with the message.
4. The finding is an error, so `lint:oxlint` exits non-zero and the pull request's lint step is red.

The same line in `kalfa/ci/src/CI.ts` matches no block's exact path, keeps the repo-wide entry, and passes.

## Laws

All lint, planted by hand in the branch's real `DocsOnly.ts`, seen, then removed before any commit. Each is read
with `pnpm exec oxlint --disable-nested-config --format=json kalfa/ci` and counted by rule
(`eslint(no-restricted-imports)`, `eslint(no-restricted-properties)`), not by exit code, since the plants also raise
`no-unused-vars`. Why no generated inputs: the input is a lint config and a finite list of syntax forms. The classes
below are every ESTree node that carries a module specifier and that `no-restricted-imports` reads, so the list is the
whole input space, not a sample.

| Law                                                                                                                                | Kind                  | Inputs                                      | Plant (turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                     | File                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| D1. Every import form in `DocsOnly.ts` is refused: a package, a Node module, a type-only import, a re-export, a dynamic `import()` | lint, planted by hand | (a) to (h), one line each, all in one plant | Seen first on main with no block: 0 import findings (the gap). Then each wrong block, one at a time: delete the block, (a) to (h) pass; `paths` of `effect` and `node:fs` in place of the pattern, (c)'s `effect/Schema` line and (d) to (f) pass; `regex: "^node:"`, (a), (c), (d) and (f) pass; add `"allowTypeImports": true`, both (c) lines and (f)'s `export type` pass. Each of these was run in the tryout and gave exactly that | `.oxlintrc.json`                                  |
| D2. The block reaches `DocsOnly.ts` alone                                                                                          | lint                  | (i), the real imports of `kalfa/ci` today   | `files: ["kalfa/ci/src/**"]`: `CI.ts` and the others go red; `files: ["**/DocsOnly*"]`: `DocsOnly.test.ts` goes red                                                                                                                                                                                                                                                                                                                      | `.oxlintrc.json`                                  |
| D3. The block changes no other rule for the file                                                                                   | lint, planted by hand | (j)                                         | the block also sets `no-restricted-properties` with no `mapUnsafe` entry (a wrong build that copies the suite-root block's shape): (j) passes                                                                                                                                                                                                                                                                                            | `.oxlintrc.json`                                  |
| D4. The real `DocsOnly.ts` is clean, and its laws stay green                                                                       | lint and test         | the file as it is                           | not a plant: `pnpm lint` and `DocsOnly.test.ts` pass with the block in                                                                                                                                                                                                                                                                                                                                                                   | `.oxlintrc.json`, `kalfa/ci/src/DocsOnly.test.ts` |

## Generators

Hand-written plant lines, one per class. Each line uses what it imports where it names a binding, so the planted
file still type-checks only where that matters; the lint read does not need it.

- (a) a package, side effect only: `import "effect";`
- (b) a Node module, side effect only: `import "node:fs";`
- (c) type-only, both forms: `import type { Effect } from "effect";` and `import { type Schema } from "effect/Schema";`
- (d) a named value import of a Node module without the `node:` prefix: `import { join } from "path";`
- (e) a re-export of all: `export * from "node:os";`
- (f) a named re-export, value and type: `export { Ledger } from "@kalfa/ledger";` and
  `export type { Fact } from "./Fact.ts";`
- (g) a dynamic import: `const fs = await import("node:fs");`
- (h) TypeScript's import-equals: `import fs2 = require("node:fs");`
- (i) every real import in `kalfa/ci` today (`CI.ts`, `DocsOnly.test.ts` and the rest), which must stay clean
- (j) a context read, `declare const c: { mapUnsafe: unknown }; c.mapUnsafe;`, which the repo-wide
  `no-restricted-properties` must still refuse

## If the law is a test

Only if the lead takes the other side of the first call. `.github/ci/docs-only-lint.repo.test.ts` (the `repo` project,
which `pnpm check` runs; `.github/ci` already holds `lint.repo.test.ts`, which reads root files). It copies the root
`.oxlintrc.json` (comments and all; oxlint reads JSONC) into a fresh folder, writes the real `DocsOnly.ts` plus one
plant line per class at `kalfa/ci/src/DocsOnly.ts` inside it, runs the root's `node_modules/.bin/oxlint -c
.oxlintrc.json --disable-nested-config --format=json` there, and expects one `no-restricted-imports` finding on each
of (a) to (h)'s lines and none on the real file. The tryout above is that test, by hand. A copy at the same relative
path is needed because a block's `files` are read relative to the config, and the test must not write into the real
`DocsOnly.ts`. About 70 lines.

## Files

| File                       | Change                                            | Product lines expected     |
| -------------------------- | ------------------------------------------------- | -------------------------- |
| `.oxlintrc.json`           | the block and its comment, last in `overrides`    | about 20, config           |
| `kalfa/ci/src/DocsOnly.ts` | the docstring's first two lines and its last line | 0 logic, about 5 doc lines |
| `kalfa/ci/README.md`       | lines 230 to 231                                  | docs, about 3 lines        |

## Size

1. **One slice, about half an agent hour.** See the gap on main (plant (a) to (h), 0 import findings), add the block,
   see D1 to D3 red on each plant and green after, remove every plant, fix the docstring and README, then
   `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ci`. One commit (the law
   is the lint block itself, so there is no separate laws commit); its body lists each plant and what it showed.

## Glossary

No new words. "Docs-only classifier" is already the README's and `index.ts`'s word.

## What this cannot tell us

- `require(...)`, `process.getBuiltinModule(...)` and `globalThis.process.getBuiltinModule(...)` pass lint (tryout).
  A bare `require` throws in this ES module at run time; the others are held by review.
- With a hand plant, nothing stops a later block from replacing this one. Its comment says to keep it last; review
  holds that.
- I did not run the full `pnpm lint` on the branch; the tryout ran oxlint alone on a copy of the config.

## Findings

- **A today's-version test checks lint rules that no longer exist.** `packages/fabrika/src/redacted-lint.test.ts`
  expects `fabrika(no-secret-env)` and `fabrika(no-redacted-value)` findings, but those plugin rules went with the
  custom plugins (https://github.com/kamp-us/tea-fabrika/pull/2639; `rg no-secret-env` finds only this test and two
  old plans). `nice -n 15 pnpm exec vitest run packages/fabrika/src/redacted-lint.test.ts` on `2f01934`: 2 of 2 failed.
  It is in the `today` project, which runs only on the laptop, so CI never sees it. Not fixed here.
- **The tooling inventory names users the classifier no longer has.** `.kalfa/research/custom-tooling-inventory.md`
  line 73 lists "kalfa/cli; .github/ci; lead tools"; no file outside `kalfa/ci` imports it today. A research file is
  a dated record, so this is a note, not a fix.

## Open questions

None for the owner. For the lead: hand plant or a repo test (first call, 65%).
