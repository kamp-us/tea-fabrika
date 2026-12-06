---
summary: Whether oxlint's React Compiler rules, eslint-plugin-react-hooks, or the oxc port's own lint mode report what `pnpm lint:compiler` reports without Babel, tested on 22 planted `.tsx` files, and what the check does that no standard tool does (the `"use no memo"` ledger, stale rows, the silent-skip canary, the build's own gate); every claim cited
---

# Can a standard lint rule replace `pnpm lint:compiler`?

Question (map https://github.com/kamp-us/tea-fabrika/issues/3442, ticket https://github.com/kamp-us/tea-fabrika/issues/3446):
`pnpm lint:compiler` runs the React Compiler (oxc's Rust port, decision `.kalfa/decisions/0038-react-compiler-without-babel.md`)
on every `.tsx` in `next/`. It fails on a function the Compiler skipped, a purity finding, or a `"use no memo"` with no row
in `compiler-ledger.json` (empty today). Does oxlint, React's own lint rules, or the oxc port itself report the same things
through a standard tool, without Babel? What would be lost?

Read on 2026-12-06. Versions in this repo: `oxlint` 1.90.0, `oxc-transform-react` 0.157.0, `oxc-parser` 0.157.0
(`pnpm-workspace.yaml`). I also ran `oxlint` 1.96.0 (the newest) and `eslint-plugin-react-hooks` 7.1.1 with ESLint 10.16.0,
both in a scratch folder outside the repo.

## The short answer

- **Yes, for what the Compiler reports.** oxlint ships the React Compiler's lint rules as native Rust rules, built on the
  same Rust port. On 22 planted files, every function the check flagged, oxlint flagged too, with the same message
  and the same line. oxlint also flagged more. No Babel anywhere.
- **No, for the check's own rules.** Three things are the check's own code, not the Compiler's, and no standard rule does
  them: the `"use no memo"`-needs-a-ledger-row rule, the stale-row rule, and the "draws JSX, did not compile, said nothing"
  canary.
- **No, for the build.** The build calls the same `check` in process and fails on the same findings
  (`next/packages/libfabrika/src/node/build/build.ts`). A lint pass cannot stand in for that gate.

So the standard tool covers the Compiler's findings as an addition. It does not replace the check. See "What would be
lost" and "Options" below.

How to read this file: **Tested** means I ran it and saw the output. **Source** means a claim taken from a maker's code or
page, with a link. **Not tested** means I did not run it.

## 1. What the check does today

Source: `next/packages/libfabrika/src/node/build/compiler.ts` (header comment and `checkFile`), run by
`next/apps/fabrika/src/exam/compiler.ts` as `pnpm lint:compiler` (root `package.json`).

| # | What it fails | Whose logic |
|---|---|---|
| a | A function the Compiler skipped, with reason and line | The Compiler (`reportDiagnostics: true`) |
| b | A purity finding, such as a clock read in render | The Compiler (`validateNoImpureFunctionsInRender: true`) |
| c | `"use no memo"` in a function with no row in `compiler-ledger.json` | The check's own code |
| d | A ledger row whose function no longer carries `"use no memo"`, or whose file is gone | The check's own code |
| e | A capitalized top-level function that draws JSX, did not compile, and got no word from the Compiler | The check's own code |

Today: 5 `.tsx` files in `next/`, 0 findings, 0 ledger rows (**tested**: `pnpm lint:compiler` prints
`lint:compiler: 5 files, 0 findings, 0 ledger rows`).

The build also runs `check` and fails the whole build on one finding (`build.ts`, "Nothing is published until every bundle
and the React Compiler check pass").

## 2. The three candidates

### 2.1 oxlint's `react/*` Compiler rules (no Babel): the match

- **Source.** oxlint has native rules that run the Rust port of the Compiler once per file, in its lint mode, and route each
  finding by category to a rule: `purity`, `refs`, `immutability`, `globals`, `set-state-in-render`,
  `set-state-in-effect`, `static-components`, `preserve-manual-memoization`, `memo-dependencies`,
  `incompatible-library`, `error-boundaries`, `use-memo`, `void-use-memo`, `hooks`, `unsupported-syntax`, `syntax`, `todo`,
  `invariant`, `rule-suppression`, `exhaustive-effect-dependencies`. The shared runner:
  https://github.com/oxc-project/oxc/blob/main/crates/oxc_linter/src/utils/react_compiler.rs. Its comment says the options
  "mirror `COMPILER_OPTIONS` in `eslint-plugin-react-hooks`'s `src/shared/RunReactCompiler.ts`". Rule page for one of them:
  https://oxc.rs/docs/guide/usage/linter/rules/react/purity.html ("Powered by the React Compiler ... Port of
  react-hooks/purity").
- **Source.** The crate is the same one `oxc-transform-react` wraps. Its README: "oxc integration for the Rust port of the
  React Compiler ... `lint` — report diagnostics only, without emitting code; each finding is tagged with its
  `ErrorCategory`":
  https://github.com/oxc-project/oxc/blob/main/crates/oxc_react_compiler/README.md. The same README and the npm package
  README call the port experimental.
- **Tested.** The installed 1.90.0 lists the rules in its config schema (`node_modules/oxlint/configuration_schema.json`).
  Results in section 3.
- **Not on by default.** The `react` plugin is off until `"plugins": ["react"]`. Once on, the `correctness` rules fire as
  warnings (tested), and this repo's `lint:oxlint` runs `--deny-warnings`, so they would fail it. Five rules that matter
  for "the Compiler skipped this" are in other categories and must be named: `react/todo`, `react/invariant`,
  `react/rule-suppression`, `react/unsupported-syntax` (all `restriction`), and `react/hooks` (`suspicious`). Source: the
  rule files under https://github.com/oxc-project/oxc/tree/main/crates/oxc_linter/src/rules/react. Tested: with only the
  plugin on, the `this`-in-object-method file and the `eval` file were not reported by any `react/*` rule.
- **Why `react/todo` and `react/invariant` matter.** Source (`react_compiler.rs`): the lint run skips the Compiler's later
  passes unless one of these two rules is on (`lint_skip_reactive_scope_passes`). Without them, a bail-out found late is
  missed. Tested: `this` in an object method is reported only by `react/todo`.

### 2.2 `eslint-plugin-react-hooks` (React's own): same findings, but it brings Babel

- **Source.** React's docs say the plugin surfaces the Compiler's findings: "React Compiler diagnostics are automatically
  surfaced by this ESLint plugin, and can be used even if your app hasn't adopted the compiler yet":
  https://react.dev/reference/eslint-plugin-react-hooks. The install page: "When the ESLint rule reports an error, it means
  the compiler will skip optimizing that specific component or hook": https://react.dev/learn/react-compiler/installation.
  Rule source: https://github.com/facebook/react/blob/main/packages/eslint-plugin-react-hooks/src/shared/RunReactCompiler.ts
  (`outputMode: 'lint'`, `panicThreshold: 'none'`).
- **Source and tested.** Version 7.1.1's `package.json` depends on `@babel/core`, `@babel/parser`, `hermes-parser` and
  `zod`. It bundles the Babel-based Compiler. It also needs ESLint, which this repo does not use (oxlint does the job).
  That is Babel inside lint, which the spirit of decision 0038 ("no Babel") avoids, and a second linter.
- **Tested.** Its findings matched oxlint's on the planted files (section 3), except one: the object method that uses
  `this`. The Babel Compiler accepts it, the Rust port does not. That is a gap in the port, not in either linter.

### 2.3 The oxc port itself (`oxc-transform-react`): what the check already uses

- **Source.** The installed `index.d.ts` has `outputMode: 'client' | 'ssr' | 'lint'`, `reportDiagnostics`,
  `ignoreUseNoForget` (default false), `customOptOutDirectives`, `eslintSuppressionRules`, and the `validate*` switches.
  The check already uses this package. There is nothing more to adopt: it is the same engine oxlint calls. It would
  only matter if we wanted the check to turn on the extra validations that oxlint runs (the two extra files in section 3).

## 3. Test: 22 planted files, three tools

Each file is a few lines of `.tsx`. "Check" is the repo's own `check()` from
`next/packages/libfabrika/src/node/build/compiler.ts`, called on the file with an empty ledger. "oxlint" is 1.90.0 with
every rule from section 2.1 set to `error` (plus `react/rules-of-hooks`, `react/exhaustive-deps`, `react/use-memo`,
`react/void-use-memo`, `react/syntax` and `react/no-unstable-nested-components`). "ESLint" is `eslint-plugin-react-hooks` 7.1.1 with every rule set to `error`.
oxlint 1.96.0 gave the same 19 reports as 1.90.0.

| File (what it does) | Check | oxlint 1.90.0 | ESLint + Babel |
|---|---|---|---|
| `Date.now()` in render | yes, line 1 | yes, `react/purity`, line 1 | yes |
| `Math.random()` in render | yes | yes, `react/purity` | yes |
| `useRef` value read in render | yes, line 4 | yes, `react/refs`, line 4 | yes |
| `setState` in render | yes | yes, `react/set-state-in-render` | yes |
| hook called under `if` | yes | yes, `react/hooks` and `react-hooks/rules-of-hooks` | yes |
| hook called in a callback | yes | yes, same two | yes |
| write to a module variable in render | yes | yes, `react/globals` | yes |
| `eval` in render | yes | yes, `react/unsupported-syntax` | yes |
| `useMemo` missing a dependency | yes | yes, `react/memo-dependencies` and `exhaustive-deps` | yes |
| `props.style.color = "red"` then used in JSX | yes | yes, `react/immutability` | yes |
| `@tanstack/react-table` hook | yes | yes, `react/incompatible-library` | yes |
| `this` in an object method | yes | yes, `react/todo` only | no |
| component defined inside a component | **no** | yes, `react/static-components` | yes |
| `setState` called synchronously in an effect | **no** | yes, `react/set-state-in-effect` | yes |
| `props.items.push(1)` in render | no | no | no |
| `list.push(1)` on state in render | no | no | no |
| array mutated after JSX uses it | no | no | no |
| `try`/`catch` around `?.` and `??` | no | no | no |
| a hook result dropped (`useModel(store)`) | no | no | no |
| `"use no memo"` on a ref read in render | yes, plus the no-row finding | yes, the ref finding still shows | yes, still shows |
| a clean component | no | no | no |
| a ref written in a click handler (allowed) | no | no | no |

What the table says:

- The check flagged 13 of the 22 files (12 compiler findings, and the `"use no memo"` file). oxlint flagged all 13, with
  the same message text and line. (Tested. The messages are the Compiler's own, passed through.)
- oxlint (and ESLint) flagged 2 files the check did not: a component defined in render, and `setState` in an effect. The
  check's compile call only turns on the impure-call validation (`compile` in `compiler.ts`); oxlint's lint mode turns on
  all of the validations (`react_compiler.rs`).
- The five "no, no, no" files that mutate or drop values are silent in all three tools. They are not a gap that lint
  closes. (Not investigated why: I did not read the port's mutation validation.)
- `"use no memo"` does not hide a finding from lint. The Compiler still reports inside such a function in all three
  tools. This matters for the ledger (section 4.1).

### On the repo today

- oxlint 1.90.0 with all rules from 2.1 on the 5 `.tsx` files under `next/`: **1 finding**, which the check does not make:
  `next/packages/tuval/src/window/main.tsx:327`, `react/exhaustive-effect-dependencies`, "Found extra effect
  dependencies" (the rule is in the `suspicious` category).
- Scoping the rules to `.tsx` matters. With the plugin on for every file, `react/rules-of-hooks` reported about 190 times on
  `.ts` files that call Effect's `use` (for example `next/packages/libfabrika/src/processes/ProgramMailTest.ts`). A scratch
  config with the rules in an `overrides` entry for `"files": ["**/*.tsx"]` and `"plugins": ["react"]` gave no report on
  any `.ts` file under `next/` (tested).
- Time: oxlint over all of `next/` (`.ts` and `.tsx`) took 0.28 s; `pnpm lint:compiler` took 0.8 s. Speed is not a factor.

## 4. What would be lost next to today's check

### 4.1 The `"use no memo"` ledger (rows a to d)

The way out of a finding today is `"use no memo"` plus a row the owner adds in a change of its own. With lint alone:

- **Tested.** `"use no memo"` stops being a way out: lint still reports the finding inside it. The way out becomes either an
  inline comment (`// oxlint-disable-next-line react/refs`, tested: it silences the finding) or a per-file `overrides`
  entry that turns the rule off (tested: it works, and `.oxlintrc.json` already carries per-file overrides for `max-lines`).
- **Tested.** Stale ways out are caught: `--report-unused-disable-directives` flagged an unused `oxlint-disable` comment.
  A stale `overrides` entry is not caught.
- **Not found.** I found no oxlint rule or flag that restricts who may add a disable comment, or that bans the directive
  `"use no memo"` (the schema has no `no-restricted-syntax`, and a directive is not a comment). `--no-inline-config` is not
  accepted by 1.90.0 (tested: "not expected in this context"). So "the owner's call, in a change of its own" would hold only
  for the per-file `overrides` route (a config file, which review can guard) and not for inline comments.
- **Also tested.** A suppression comment for React's own rules (`// eslint-disable-next-line react-hooks/exhaustive-deps`)
  is reported by `react/rule-suppression`, so the Compiler's own "suppression makes me skip this" signal survives.
  Source: oxlint 1.95.0's notes say suppressions are now ignored when the hooks and memo validations are on
  (https://github.com/oxc-project/oxc/releases/tag/oxlint_v1.95.0), so behavior here moves between versions.

### 4.2 The silent-skip canary (row e)

The check fails a capitalized top-level function that draws JSX, did not compile, and got no word. That guards against a
port version that prints its cache differently. Lint mode does not emit code (`lint` "report diagnostics only, without
emitting code"), so it cannot see whether a component compiled. Nothing standard replaces this.

### 4.3 The build's own gate

`build.ts` calls `check` in process and fails the build with reason `compiler`. Its input is the `.tsx` files a bundle reaches plus
`options.files`, not `next/`'s glob. A lint command cannot fail a build from inside it. So
`compiler.ts` and `compiler-ledger.json` stay as long as the build keeps that gate. What lint could replace is only the
stand-alone `lint:compiler` script and its exam wrapper. That is a small saving.

### 4.4 Two versions of an experimental port

oxlint 1.90.0 (2026-10-27) most likely carries oxc crates 0.156 (released the same day; my inference from the dates, not
stated in a note); the repo's `oxc-transform-react` is
0.157.0 (2026-11-02). Source: https://github.com/oxc-project/oxc/releases. The port changes in almost every oxlint release:
`react-compiler:` entries appear in the notes of 1.86.0, 1.90.0, 1.91.0, 1.92.0, 1.94.0 and 1.95.0. A finding could
appear in lint and not in the build, or the other way round, until both are bumped together. Today they are pinned apart
(`pnpm-workspace.yaml` holds both "exact").

### 4.5 What we would gain

- Rules the check does not turn on: static components, `setState` in effects, memo dependencies, rule suppression, hooks
  order, extra effect dependencies.
- Findings in the editor and in the one lint pass (`pnpm lint:oxlint`) the repo already runs.
- Findings in the same shape as other lint findings, with a rule name and a disable comment people know.

## 5. Options

1. **Add, do not swap.** Turn on the oxlint `react/*` Compiler rules for `next/**/*.tsx` in `.oxlintrc.json` (an
   `overrides` entry with `plugins: ["react"]`), including `react/todo`, `react/invariant`, `react/hooks`,
   `react/rule-suppression` and `react/unsupported-syntax`. Keep `pnpm lint:compiler` and the build gate. Cost: about 25
   lines of config, under 1 agent hour, one new finding to settle (`tuval/src/window/main.tsx:327`). Why: it gives
   editor feedback and more rules and keeps the ledger policy intact. Cost: two engines that can disagree
   (4.4). Confidence 75%.
2. **Swap the stand-alone script for oxlint, keep the build gate.** Delete `lint:compiler` and rely on oxlint plus the
   build. Why not: it loses the ledger policy for the pull-request gate (4.1), the canary only runs in a build, and the
   saving is one script. Confidence 70% that it is not worth it.
3. **Add ESLint with `eslint-plugin-react-hooks`.** Same findings, but it adds ESLint and Babel to the repo. Not
   recommended. Confidence 85%.

## 6. What this cannot tell us

- The 22 files are small and planted by me, not a sample of real windows. Five real `.tsx` files in `next/` are all that
  exist today, so the equivalence is shown on the planted ones and has no real-code test yet.
- I did not find out why props mutation and state mutation in render go unreported by all three tools. I did not read the
  port's mutation analysis. It may be correct, or a gap shared with Babel's plugin 1.0.0.
- I did not test a `.tsx` that the check's silent-skip rule would flag, because no input I tried triggered it with this port
  version. The rule's behavior is read from the code only.
- I did not run the oxlint rules through the repo's real `.oxlintrc.json` (I used scratch configs, one in the same
  `overrides` form), so interactions with its other overrides are untested. Nor did I run the full `pnpm lint`.
- I did not read the Rust port's source beyond `oxc_linter`'s runner and the crate README. How the port's validations
  differ from Babel's plugin is not checked.
- oxlint 1.96.0 was run only on the planted files, not the repo.

## Reproduce

All of it ran outside the repo, in a scratch folder. Planted files: the 22 behaviors in the table, each a small component.
Config for oxlint 1.90.0 (also valid in `overrides`):

```json
{
  "plugins": ["react"],
  "rules": {
    "react/purity": "error", "react/refs": "error", "react/immutability": "error", "react/globals": "error",
    "react/hooks": "error", "react/set-state-in-render": "error", "react/set-state-in-effect": "error",
    "react/static-components": "error", "react/preserve-manual-memoization": "error",
    "react/memo-dependencies": "error", "react/incompatible-library": "error",
    "react/unsupported-syntax": "error", "react/todo": "error", "react/invariant": "error",
    "react/rule-suppression": "error", "react/error-boundaries": "error", "react/exhaustive-effect-dependencies": "error",
    "react/rules-of-hooks": "error", "react/exhaustive-deps": "error", "react/use-memo": "error",
    "react/void-use-memo": "error", "react/syntax": "error", "react/no-unstable-nested-components": "error"
  }
}
```

Run: `pnpm exec oxlint -c <config> --disable-nested-config -f unix <files>`. The check was called as
`check(new Map([[path, text]]), [])` from `next/packages/libfabrika/src/node/build/compiler.ts` under Node. ESLint ran with a
flat config that sets every rule in `eslint-plugin-react-hooks`' `rules` to `error`, parsed by `typescript-eslint`.
