# Lint audit, 2026-11-28/29

Read-only audit of `kamp-us/tea-fabrika`. Everything below is about **today's lint tooling** (`oxlint-plugins/`, `.oxlintrc.json`, `.github/ci/`, the `lint:*` scripts). It serves both versions; where a rule guards only `next/` or only today's frozen code, the row says so.

**Tree measured.** The checkout was 2 commits behind `origin/main` at `cb097b5d2` (2026-11-28), and those 2 commits touch no lint file. The timings come from that working tree, and every count of disables, ledgers and history comes from `origin/main` at `cb097b5d2`. History was deepened to 2026-10-16, which gives 2,378 commits.

While I worked, another session moved the shared checkout to `46f068de1`, 5 commits later. Those 5 commits make small lint changes: `.oxlintrc.json` gains 36 lines and still has 133 blocks, each ledger loses 5 entries, `config-blocks.test.ts` loses 5 lines, and the `commits` script leaves `package.json`. None of this changes a verdict below.

The brief's "146 blocks" matches the 146 `"files"` keys in the file, not the number of blocks.

**The box.** It has 4 cores and 16 GB, and several other sessions ran oxlint, tsgo, vitest and code-graph on it while I measured. Load average was between 15 and 47. Each part ran alone, one after another, so every time below is slower than on a quiet laptop or a CI runner. Compare the numbers with each other, not with CI. One full oxlint run was OOM-killed during a comparison and is not counted.

## Answer first

- **The time is in four places:** `lint:dead` (206 s), the oxlint step `lint.ts` (170 s), `lint:kind` (99 s) and `lint:promise-types` (51 s). Together they are about 87% of the 608 s that the 23 parts took one after another. `pnpm lint` runs the parts at once, so its wall time is set by `lint:dead` or `lint.ts`, and the other parts mostly add memory and CPU pressure. That pressure is what OOM-kills `lint:promise-types` in cloud boxes.
- **Inside the oxlint step, our JS plugin is the cost.** The same tree with only the upstream rules took 7.8 s. With the full config it took 64 s, and with only the vendored anti-slop rules 16 s. Four of our rules stand out: `runs-from-depth` (+33 s over baseline when run alone), `law-shape` (+29 s), `prefer-schema-arbitrary` (+19 s) and `no-effect-promise` (+9 s). Two of them police test titles and case counts, not code.
- **1,257 advice lines print on every whole run**, and they block nothing: `no-effect-promise` 506, `law-shape` 295, `jsdocs` 275, `JSON.parse` 84, `no-raw-try-catch` 73, `prefer-schema-arbitrary` 24. An agent reads them as noise or as work. Experiment 125 already found that the `no-effect-promise` and `no-raw-try-catch` fires kept their code (8 of 8 and 21 of 21), per `oxlint-plugins/README.md`.
- **Some rules duplicate tsc, Effect's checker or an upstream rule:** `no-context-tag` (tsc), `no-data-taggederror` (`preferSchemaTaggedError`), `no-bare-tell` (`floatingEffect`), `effect-functions` (`effectFnOpportunity`), `no-expect-in-if` (`vitest/no-conditional-expect`), `no-type-assertions` (`consistent-type-assertions` + `no-explicit-any` + vendored `no-chained-type-assertions`), `padding-line-between-statements` (vendored `require-readable-spacing`, which wraps the same eslint-stylistic code), and `no-hand-tag` (the two vendored `no-manual-tagged-*` rules).
- **The config is mostly import bans.** 53 of its 133 `overrides` blocks set `eslint/no-restricted-imports`, which is about 7,900 of 10,200 lines when printed with one key per line. The same playwright, radix, react, toml and `plant.ts` bans are repeated in 42 to 49 blocks, because a later block drops the bans of earlier ones (`oxlint-plugins/config-blocks.test.ts:1`). Issue 2425 is the fix, and `config-blocks.test.ts` plus `one-rule.test.ts` (1,236 lines) can go with it.
- **`lint:promise-types`: delete it, don't fix it** (70% sure; details below).

## Inventory sizes

| Piece | Code lines | Test lines |
|---|---|---|
| `oxlint-plugins/` rule files and scripts (with `tracked-scripts.ts`) | 15,257 | 23,706 |
| `oxlint-plugins/css/`, `test-helpers/` | 299 + 157 | |
| `.github/ci/workflow-lint.ts` + `workflow-lint/` | 3,696 | 7,446 |
| `.github/ci/shard-rows.ts` | 96 | 354 |
| `.oxlintrc.json` | 9,052 | |
| `layer-rules.json` (63 layers, 40 allowed sites) / `boundary-rules.json` / `node-kinds.json` | 827 / 123 / 24 | `layers.test.ts` 1,036 |
| ledgers: `agents-ledger.json` 91 entries, `next-ledger.json` 75, `unreachable-ledger.json` 3 | | |

The plugin registers 56 rules (`oxlint-plugins/index.ts:59`), and all 56 are on somewhere. `package-deps.ts`, `config-blocks.test.ts` and `layers.test.ts` live in `oxlint-plugins/`, not at the root.

## Run cost of each `pnpm lint` part, each run alone

| Part | Time | Load | What it found |
|---|---|---|---|
| `skillscheck.sh` | 0.2 s | 27 | 33 skills OK |
| `kalfa check` / `kalfa check runbook` | 2.6 / 2.1 s | 28 | ok |
| `workflow-lint.ts` | 2.1 s | 28 | 0 errors |
| `tracked-scripts.ts` (already going) | 0.3 s | 28 | |
| `law-ids.ts` | 0.5 s | 28 | ok |
| `shard-rows.ts` | 2.2 s | 28 | ok |
| **`lint.ts` (oxlint, whole run)** | **170.1 s** | 33 | 0 blocking, 1,257 advice, 166 ledger waivers |
| `format.ts --check` | 2.7 s | 34 | |
| `lint:versions` / `lint:reach` | 1.0 / 1.3 s | 34 | |
| **`lint:kind`** | **98.6 s** | 43 | 0 |
| `lint:layers` | 32.0 s | 41 | 40 allowed sites, none new |
| `lint:boundaries` | 25.2 s | 40 | 0 |
| `lint:browser` | 1.9 s | 40 | 0 |
| **`lint:dead`** (6 GB heap) | **205.9 s** | 25 | 3 ledger entries, none new |
| `lint:compiler` / `lint:twin` | 2.4 / 3.0 s | 25 | 0 |
| **`lint:promise-types`** | **51.4 s** | 19 | 0 findings |
| `lint:node-kinds` / `lint:manifests` / tokens / stylelint | 0.8 / 0.6 / 0.6 / 0.9 s | 18 | 0 |

How the `lint.ts` time splits: one bare oxlint pass of the full config took 64.3 s at load 15. `--print-config` takes 0.9 s. A whole run also lints the anti-slop scope a second time for the zero lock (`oxlint-plugins/anti-slop.ts:12`), and the anti-slop rules took 16 s in a pass of their own. The rest of the 170 s is load. A pass of the tree with no JS plugin took 7.8 s, and with our plugin loaded but no rule of it on, 7 to 15 s.

**Per-rule cost.** I ran one oxlint pass per rule, with only the upstream rules and that one rule on (`perrule.txt`, `perrule2.txt` in the scratchpad). The baseline was 6.6 to 15 s. Most rules sit within noise of it. The four that stood out again in a second, quieter round, with baseline 7 to 10 s: `runs-from-depth` 43 s, `law-shape` 38 s, `prefer-schema-arbitrary` 29 s and `no-effect-promise` 18 s. I tried to measure the full pass without those four, but the box OOM-killed the run, so the saving in the full pass is my estimate: 25 to 40 s of the 64 s pass. I am under 80% sure of that range.

## The 56 plugin rules

How to read the columns:

- **Lines** count the rule's own file and its `.test.ts`. Shared files are not split across rules: `match.ts` 221, `starters.ts` 325, `error-class.ts` 183, `effect-jsdocs.ts` 975, `plant.ts` 123, `one-rule.test-support.ts` 132.
- **Commits** has two numbers. The first counts `origin/main` commits whose message names the rule id; ids like `modules` and `jsdocs` match ordinary words, so read it as an upper bound. The second counts commits whose message holds the diagnostic code (`fabrika/<id>` or `fabrika(<id>)`), which is the closest thing the history has to "it fired and a commit dealt with it". The commit that adds a rule counts too.
- **Disable lines** count `oxlint-disable` comments that name the rule on `origin/main`, outside `vendor/` and the plugin's own tests.
- **Fires now** is what the one-rule pass reported, advice and ledger-waived findings included.
- **One-rule pass** is the fastest time of that pass, in seconds; the baseline with no rule of ours on was 6.6 to 15 s.

| Rule | What it catches | Lines (rule+test) | Commits naming it / with its code | Disable lines | Fires now | One-rule pass (s) | Overlap | Verdict |
|---|---|---|---|---|---|---|---|---|
| `door-is-library` (`oxlint-plugins/door-is-library.ts:1`) | The 3 retired app door files only re-export the gateway's fronts | 41+56 | 0 / 0 | 0 | 0 | 10.9 | none; it guards 3 files of re-exports | **Delete** with the 3 files (move importers to `@kampus/libfabrika/gateway/*`). 80% |
| `edge-comment` (`oxlint-plugins/edge-comment.ts:1`) | A disable of no-promises / no-effect-run-outside-edge is `-next-line` and says `edge: <why>` | 86+111 | 10 / 2 | 0 | 0 | 21 | parses the same comments as no-bare-disable and reflect-disables | **Merge** into no-bare-disable as an option. 70% |
| `effect-functions` (`oxlint-plugins/effect-functions.ts:1`) | A named function's returned Effect gets a span via Effect.fn | 119+70 | 4 / 0 | 0 | 0 | 17.7 | Effect checker `effectFnOpportunity` is `error` in next/ and kalfa/ (tsconfig.base.json) | **Delete**, rely on the checker. 70%: check the checker sees the `.agents/` and scripts/typecheck scopes too |
| `hidden-cause` (`oxlint-plugins/hidden-cause.ts:1`) | A kalfa error's cause is `Hidden.Cause`, never a plain Redacted (secret leak through toCodecJson) | 191+527 | 5 / 3 | 0 | 0 | 15.9 | none | **Keep**: a real secret leak |
| `inner-cause` (`oxlint-plugins/inner-cause.ts:1`) | A kalfa error wrapper sets JS `cause`, so Effect's printer shows the inner failure | 177+425 | 1 / 1 | 1 | 0 | 16 | shares error-class.ts with hidden-cause | **Keep**: real lost-error-text bug |
| `integration-test-name` (`oxlint-plugins/integration-test-name.ts:1`) | A next/ or kalfa/ test that starts a real thing is named `.integration.` | 57+382 | 11 / 5 | 0 | 0 | 13.4 | test-kind checks the reverse | **Keep**: a slow or flaky test in the PR run |
| `law-shape` (`oxlint-plugins/law-shape.ts:1`) | Each test title is a property or starts with `vector:`, `format:`, `pinned:`, `scenario:`, `type:` | 372+453 | 12 / 6 | 4 | 295 | 38.2 | none; polices test titles (process) | **Delete**. 295 advice fires print on every run and nobody fixes them; second most costly rule. 75% |
| `isolate-boundary` (`oxlint-plugins/isolate-boundary.ts:1`) | `TraceItem`, `Fetcher`, `ctx.exports` stay in libfabrika's cloudflare/ | 58+103 | 1 / 0 | 0 | 0 | 11.9 | `typescript/no-restricted-types` + `eslint/no-restricted-properties` cover the names | **Replace** with those two upstream rules. 65%: aliases differ |
| `jsdocs` (`oxlint-plugins/jsdocs.ts:1`) | Every public next/ library export has an Effect-shaped doc block | 520+566 | 18 / 14 | 0 | 275 | 13.8 | none upstream with Effect's grammar | **Keep, shrink** (2,061 lines with effect-jsdocs.ts). Its 275 advice fires keep the whole advice machinery alive. 60% |
| `modules` (`oxlint-plugins/modules.ts:1`) | libfabrika folder rules: no re-export of another module, allowed folders and top files | 308+549 | 84 / 3 | 0 | 0 | 13 | partly lint:layers (who imports whom) and `no-restricted-imports` (internal/) | **Keep**. 60%: could fold into layer-rules.json |
| `no-bare-disable` (`oxlint-plugins/no-bare-disable.ts:1`) | A disable names its rules and gives a reason; `eslint-disable` refused | 139+0 | 3 / 0 | 0 | 0 | 23.9 | oxlint `reportUnusedDisableDirectives` only checks unused, not bare | **Keep**, and take in edge-comment and reflect-disables |
| `no-bare-tell` (`oxlint-plugins/no-bare-tell.ts:1`) | A `tell`/`offer` Effect made and dropped | 113+0 | 2 / 0 | 0 | 0 | 25.1 | Effect checker `floatingEffect` (error everywhere) catches the statement form; the rule itself says so | **Delete**. 80%: loses the callback form and untyped experiments/ |
| `no-cause-squash` (`oxlint-plugins/no-cause-squash.ts:1`) | Any use of `Cause.squash` | 118+212 | 4 / 0 | 4 | 0 | 14.7 | `eslint/no-restricted-properties` {Cause, squash} | **Replace** with the upstream rule. 70%: misses renamed imports |
| `no-clock-in-view` (`oxlint-plugins/no-clock-in-view.ts:1`) | A view reads no clock or randomness, render or handler | 44+31 | 6 / 1 | 0 | 0 | 13.5 | `react/purity` covers render only | **Keep** (small) |
| `no-context-tag` (`oxlint-plugins/no-context-tag.ts:1`) | v3 `Context.Tag`, `Context.GenericTag`, `Effect.Service` | 30+0 | 1 / 1 | 2 | 0 | 19.2 | **tsc**: Effect 4.1.3 exports none of the three | **Delete**. 95% |
| `no-data-taggederror` (`oxlint-plugins/no-data-taggederror.ts:1`) | `Data.TaggedError` classes | 23+0 | 5 / 1 | 2 | 0 | 15.5 | Effect checker `preferSchemaTaggedError` at error, held by effect-checks-held.test.ts | **Delete**. 85% |
| `no-declare-in-tests` (`oxlint-plugins/no-declare-in-tests.ts:1`) | `declare const` in tests (ReferenceError at run time) | 28+0 | 2 / 1 | 0 | 0 | 27.2 | none; tsc passes it | **Keep**: real, 28 lines |
| `no-effect-promise` (`oxlint-plugins/no-effect-promise.ts:1`) | `Effect.promise` and one-arg `Effect.tryPromise` | 61+0 | 7 / 2 | 9 | 506 | 18.4 | none, but experiment 125 found 8 of 8 fires kept their code | **Delete**. 506 advice fires per run. 80% |
| `no-effect-run-outside-edge` (`oxlint-plugins/no-effect-run-outside-edge.ts:1`) | `Effect.run*` in next/ outside a marked edge | 62+134 | 6 / 4 | 206 | 0 | 23.4 | none | **Keep**, but 206 disable lines: the edge comment is its real API |
| `no-expect-in-if` (`oxlint-plugins/no-expect-in-if.ts:1`) | A test whose only expects sit in an `if` | 96+0 | 0 / 0 | 2 | 0 | 11.1 | `vitest/no-conditional-expect` (oxlint built-in) | **Replace**. 85% |
| `no-hand-tag` (`oxlint-plugins/no-hand-tag.ts:1`) | A hand-written `_tag` key, field or type member | 109+115 | 14 / 7 | 60 | 1 | 19.2 | anti-slop-effect `no-manual-tagged-construction` + `no-manual-tagged-type`, already on, but still excluded in 32 and 22 folders | **Replace** once those folders reach zero. 65% |
| `no-implicit-effect-concurrency` (`oxlint-plugins/no-implicit-effect-concurrency.ts:1`) | `Effect.all`/`forEach`/`validate` without `concurrency` | 65+0 | 2 / 0 | 2 | 0 | 11.7 | none | **Keep**. 60%: style, 2 disables |
| `no-ledger-sql` (`oxlint-plugins/no-ledger-sql.ts:1`) | SQL on ledger tables outside the ledger service | 53+76 | 2 / 0 | 6 | 0 | 18 | none | **Keep**: architecture rule, real |
| `no-node-imports` (`oxlint-plugins/no-node-imports.ts:1`) | A native Node import in next/ needs a reason | 120+266 | 5 / 3 | 3 | 18 | 15.4 | kalfa packages repeat it with `no-restricted-imports` node:* blocks (9 blocks) | **Keep**; drop the repeated kalfa node:* blocks (issue 2425) |
| `no-numeric-duration` (`oxlint-plugins/no-numeric-duration.ts:1`) | A bare number to a duration API (Effect reads it as millis) | 72+0 | 0 / 0 | 2 | 0 | 28.2 | none | **Delete**. 65%: 0 commits name it, 2 disables |
| `no-of` (`oxlint-plugins/no-of.ts:1`) | No `of` name or `xOf` name in next/ | 273+469 | 7 / 4 | 1 | 18 | 24.2 | `eslint/id-denylist` covers plain `of` | **Keep** for now. 60%: terminology, 742 lines |
| `no-project-settings` (`oxlint-plugins/no-project-settings.ts:1`) | `settingSources: ["project"]` only through `ownRules` | 228+0 | 1 / 0 | 3 | 0 | 23.4 | none; guards today's frozen `packages/fabrika` | **Delete** with the freeze. 75% |
| `no-promises` (`oxlint-plugins/no-promises.ts:1`) | `async`, `await`, `Promise.x`, `.then` in next/, kalfa/, .agents/ | 109+110 | 15 / 6 | 259 | 43 | 23.4 | promise-types holds its typed half | **Keep**: the core Effect rule |
| `no-question-word-key` (`oxlint-plugins/no-question-word-key.ts:1`) | Question words as quoted, computed or template keys | 46+330 | 6 / 2 | 0 | 0 | 25.6 | `eslint/id-denylist` holds identifiers | **Keep**. 60% |
| `no-raw-try-catch` (`oxlint-plugins/no-raw-try-catch.ts:1`) | `try/catch` in a file that imports effect | 58+0 | 7 / 3 | 9 | 73 | 29.5 | Effect checker `tryCatchInEffectGen` (error) covers the in-gen case; experiment 125: 21 of 21 fires kept their code | **Delete**. 80% |
| `no-redacted-value` (`oxlint-plugins/no-redacted-value.ts:1`) | `Redacted.value` outside the edge files | 30+0 | 3 / 0 | 19 | 0 | 28.4 | none | **Keep**: secrets |
| `no-secret-env` (`oxlint-plugins/no-secret-env.ts:1`) | A secret read from `process.env` as a string | 137+0 | 4 / 1 | 0 | 0 | 24.6 | none | **Keep**: secrets |
| `no-sleep-on-test-clock` (`oxlint-plugins/no-sleep-on-test-clock.ts:1`) | A sleep on TestClock with no `adjust` (hangs to timeout) | 462+537 | 1 / 1 | 0 | 0 | 13.6 | none | **Keep**: real, PR 2311 lost two proof runs |
| `no-stability-tag` (`oxlint-plugins/no-stability-tag.ts:1`) | `@stability` lines in doc blocks | 82+164 | 4 / 1 | 0 | 0 | 21.1 | one-time sweep, now 0; `jsdoc/check-tag-names` would hold it | **Delete**. 85% |
| `no-stage-word` (`oxlint-plugins/no-stage-word.ts:1`) | The word stage in next/ | 141+390 | 0 / 0 | 11 | 0 | 21 | none | **Keep**. 60%: 11 disable lines for one word |
| `no-static-layer` (`oxlint-plugins/no-static-layer.ts:1`) | Static members on a `Context.Service` class | 142+274 | 5 / 2 | 0 | 0 | 18.1 | same idea as written-service-type and service-contract | **Merge** the three. 60% |
| `no-throw-in-effect-gen` (`oxlint-plugins/no-throw-in-effect-gen.ts:1`) | A bare `throw` in `Effect.gen`/`Effect.fn` | 50+0 | 1 / 0 | 17 | 0 | 26 | none in the checker list | **Keep** (50 lines) |
| `no-type-assertions` (`oxlint-plugins/no-type-assertions.ts:1`) | `as any`, `as unknown as T`, `<T>x` | 77+0 | 4 / 2 | 82 | 0 | 19.5 | `typescript/consistent-type-assertions` (on) bans `<T>x`; `typescript/no-explicit-any`; vendored `anti-slop/no-chained-type-assertions` | **Replace** with those three. 75%: 82 disable lines need renaming |
| `no-wall-clock` (`oxlint-plugins/no-wall-clock.ts:1`) | `Date.now()`, `new Date()` in next/ product code | 15+75 | 4 / 1 | 0 | 0 | 18.3 | Effect checker `globalDateInEffect` only inside Effect; reuses no-clock-in-view code | **Keep** (15 lines) |
| `one-store-hook` (`oxlint-plugins/one-store-hook.ts:1`) | One store hook; `useSyncExternalStore` nowhere in next/ | 104+270 | 7 / 2 | 0 | 0 | 15.5 | partly `no-restricted-imports` | **Keep**. 60% |
| `one-machine-per-file` (`oxlint-plugins/one-machine-per-file.ts:1`) | One exported tea machine per file | 285+736 | 4 / 2 | 0 | 0 | 27.5 | none | **Keep**. 60% |
| `one-page-runtime` (`oxlint-plugins/one-page-runtime.ts:1`) | The page entry starts one runtime once | 192+317 | 1 / 1 | 0 | 0 | 11.8 | none; on for one file | **Delete** or turn into one plant test. 70% |
| `program-package-layout` (`oxlint-plugins/program-package-layout.ts:1`) | Program packages export pure code at `.` and `./window`; no Worker code reachable | 772+1469 | 2 / 0 | 0 | 0 | 11.5 | manifest half could live in next-manifests | **Keep, shrink** (2,241 lines for 6 packages). 60% |
| `reflect-disables` (`oxlint-plugins/reflect-disables.ts:1`) | No disable lets a `Reflect.get/set/has` through | 171+132 | 4 / 2 | 0 | 0 | 15 | same comment parsing as no-bare-disable | **Merge** into no-bare-disable. 70% |
| `outside-input-constructor` (`oxlint-plugins/outside-input-constructor.ts:1`) | P17's decode paths, by a hard-coded list of 10 files | 302+151 | 2 / 1 | 0 | 0 | 9.1 | none; 2 of its 10 paths no longer exist | **Delete**. 85% |
| `package-deps` (`oxlint-plugins/package-deps.ts:1`) | A next/ import must be listed in its package.json, and in the target's exports | 296+336 | 4 / 4 | 0 | 0 | 11 | tsc (NodeNext) already refuses a subpath an `exports` map does not hold | **Keep** the unlisted part, drop the exports part. 65% |
| `package-imports` (`oxlint-plugins/package-imports.ts:1`) | Which of our packages each part of next/ may import by name (161 config lines) | 179+441 | 6 / 4 | 0 | 0 | 28 | lint:boundaries (package graph) and lint:layers | **Merge** into boundary-rules.json. 65% |
| `padding-line-between-statements` (`oxlint-plugins/padding-line-between-statements.ts:1`) | Blank lines between top-level statements, class members, around control statements | 183+305 | 5 / 3 | 0 | 0 | 20.7 | vendored `anti-slop/require-readable-spacing` runs the same eslint-stylistic engine | **Replace** with require-readable-spacing. 70%: loses class-member and control-statement blanks |
| `prefer-namespace-import` (`oxlint-plugins/prefer-namespace-import.ts:1`) | Effect imported by module path in libraries, with a fixer | 99+224 | 2 / 1 | 0 | 0 | 9.7 | Effect checker's `preferNamespaceImport` (not on at error here) | **Keep** (fixer, 99 lines). 70% |
| `prefer-schema-arbitrary` (`oxlint-plugins/prefer-schema-arbitrary.ts:1`) | fast-check data where a schema's Arbitrary exists | 562+379 | 5 / 2 | 0 | 24 | 29 | none | **Delete**. 24 advice fires, third most costly rule. 70% |
| `runs-from-depth` (`oxlint-plugins/runs-from-depth.ts:1`) | A law over real IO reads its numRuns from the test depth | 390+216 | 5 / 4 | 0 | 0 | 43.4 | none; polices CI case counts (process) | **Delete**. Most costly rule, 0 fires. 70% |
| `service-id` (`oxlint-plugins/service-id.ts:1`) | A service ID is package + file path (+ .Name) | 243+255 | 10 / 2 | 1 | 0 | 11 | Effect checker `deterministicKeys` does this with a key pattern, not enabled | **Keep**. 60%: try `deterministicKeys` first |
| `service-contract` (`oxlint-plugins/service-contract.ts:1`) | P19: the three desktop contracts hold no implementation | 112+120 | 1 / 1 | 0 | 0 | 12.8 | no-static-layer / written-service-type | **Merge** the three. 60% |
| `test-database` (`oxlint-plugins/test-database.ts:1`) | Tests open SQLite only through `TestDatabase` | 127+191 | 4 / 2 | 1 | 0 | 13.3 | `no-restricted-imports` could ban `node:sqlite` in tests | **Keep**. 60% |
| `use-import-extensions` (`oxlint-plugins/use-import-extensions.ts:1`) | A relative import names its file whole (`.ts`) | 85+0 | 1 / 0 | 1 | 0 | 13.8 | tsc NodeNext refuses an extensionless import (TS2835); not `./x.js` for `x.ts` | **Keep** (85 lines). 70% |
| `written-service-type` (`oxlint-plugins/written-service-type.ts:1`) | A service type is written out, not taken from the implementation | 265+411 | 4 / 1 | 1 | 0 | 9.6 | see no-static-layer | **Merge** the three. 60% |

## Other custom lint pieces

| Piece | What it catches | Lines (code+test) | Time | Overlap | Verdict |
|---|---|---|---|---|---|
| `oxlint-plugins/lint.ts:1` | Runs oxlint once. Advice level, ledgers, script-reads, `.gitignore` hiding, warn-line staleness, anti-slop zero lock | 269 + tests in `decode-guards.test.ts` | 170 s whole | none | **Keep**, and shrink it as the advice rules go |
| `oxlint-plugins/advice.ts:1` | The third level: a warn fire prints and does not fail | 113 + 1,009 | in lint.ts | none | **Delete** once no-effect-promise, no-raw-try-catch, law-shape and prefer-schema-arbitrary are gone and jsdocs blocks or is off. 75% |
| `oxlint-plugins/ledger.ts:1` + 2 ledgers | Waives the findings a folder had on the day a rule joined | 81 + 132 | in lint.ts | none | **Keep**: it lets a rule block from day one |
| `oxlint-plugins/anti-slop.ts:1` zero lock | A vendored-rule exclude list only shrinks, by a second oxlint pass | 457 + 688 | about 10 to 16 s per whole run | none | **Keep**, but make it advise. 60%: it polices config, not code |
| `oxlint-plugins/vendored.ts:1` | vendor/anti-slop matches its pinned tree | 57 + 285 | <1 s | none | **Keep** |
| `oxlint-plugins/script-reads.mjs:1` | A lead-script test declares no read by hand; every script is reached | 180 + 471 | in lint.ts | none | **Keep**. 60%: process |
| `oxlint-plugins/gitignore.mjs:1`, `format.ts:1`, `parallel.ts:1` | Tooling that pins the config and runs parts at once | 31 / 23 / 196 + 203 | | | **Keep** |
| `oxlint-plugins/builtin-plants.ts:1` + `plants.test.ts:1` | Plants a line for 65 **upstream** oxlint rules and checks each fires; also 9 of our rules | 1,441 + 2,023 | test time | upstream oxlint's own tests | **Delete** the upstream plants and keep the 9 fabrika plants. About 2,500 lines. 75% |
| `oxlint-plugins/config-blocks.test.ts:1`, `one-rule.test.ts:1` + support | That later `no-restricted-imports` blocks do not drop earlier bans | 985 + 119 + 132 | test time | | **Delete** with issue 2425 |
| `oxlint-plugins/effect-checks*.test.ts`, `duplicate-packages.test.ts` | Effect checker levels in the tsconfigs stay at `error` | 591 + 99 | test time | | **Keep** (they guard lines a merge can drop) |
| `after-hooks`, `decode-guards`, `no-default-export`, `terminology`, `settings-imports`, `ledger-imports`, `schema-names`, `kalfa-manifests` tests | Configs of upstream rules, planted at real paths | 57 to 218 each, 1,004 in all | test time | the upstream rules' own tests | **Keep** `schema-names` and `kalfa-manifests`; fold the rest into one config test. 60% |
| `lint:versions`, `oxlint-plugins/exact-versions.ts:1` | No ranged npm version | 160 + 368 | 1.0 s | none (pnpm saves exact but checks nothing) | **Keep** |
| `lint:reach`, `oxlint-plugins/workspace-reach.ts:1` | Every package of **today's version** is used | 147 + 125 | 1.3 s | none | **Delete**: today's version is frozen and nothing new lands there. 75% |
| `lint:kind`, `oxlint-plugins/test-kind.ts:1` | An `.integration.` file that reaches no real thing | 301 + 263 | **98.6 s** | integration-test-name holds the side that matters | **Delete**. The worst it misses is a test that runs on main when it could run on PRs. 75% |
| `lint:layers`, `layer-rules.json` + `layers.test.ts` | Who may import whom, by layer | 827 JSON + 1,036 test | 32.0 s | package-imports, modules and the import bans | **Keep**, and make it the one home for import rules. 70% |
| `lint:boundaries`, `boundary-rules.json` | The package-type graph | 123 JSON | 25.2 s | package-imports; every package.json already lists its deps | **Keep**, take in package-imports. 65% |
| `lint:browser`, `packages/fabrika/browser-check.ts:1` | Today's `fabrika-old` browser bundle pulls in no Node | 135 | 1.9 s | | **Delete** with the freeze. 75% |
| `lint:dead` (code-graph) + `node-kinds.json` + `oxlint-plugins/node-kinds.ts:1` | Dead exports; the names in node-kinds.json are real | 24 JSON; 133 + 102 | **205.9 s**, 6 GB heap | none | **Keep**: it is the long pole, so look at code-graph's speed, not at cutting it. node-kinds: keep (0.8 s) |
| `lint:compiler`, `lint:twin` (`next/apps/fabrika/src/exam/`) | next/'s exam commands | 56; 720 | 2.4 / 3.0 s | | **Keep** (next/'s own, out of scope here) |
| `lint:manifests`, `oxlint-plugins/next-manifests.ts:1` | next/ package.json shape | 118 + 114 | 0.6 s | | **Keep** |
| `oxlint-plugins/law-ids.ts:1` | Two laws in one kalfa package do not share an id | 116 + 100 | 0.5 s | none | **Delete**. 65%: process, test names |
| `oxlint-plugins/tracked-scripts.ts:1` | (already being deleted) | 292 + 311 | 0.3 s | | **Delete** (owner decision) |
| `oxlint-plugins/stylelint.ts:1` + `css/*` + tokens `--check` | Design-token CSS rules | 134 + 653; 299 | 0.9 + 0.6 s | | **Keep** |
| `.github/ci/workflow-lint.ts:1` + `workflow-lint/` | The shape of 9 workflows (2,491 YAML lines), e.g. `scheduled.ts` holds SC1 to SC22 in 1,084 lines | 3,696 + 7,446 | 2.1 s | `actionlint` (upstream) for syntax and expressions; not used here | **Shrink**: keep the cross-file laws (ci-required needs every job, fail fast, tokens), drop laws that restate one YAML line. 66 of the 106 commits that touched a workflow also had to touch workflow-lint. Maybe 5,000 lines. 60% |
| `.github/ci/shard-rows.ts:1` | Shard table rows match test files | 96 + 354 | 2.2 s | | **Keep** |
| `skillscheck.sh`, `kalfa check`, `kalfa check runbook` | Skill links; record shape | | 0.2 to 2.6 s | | **Keep** (cheap; records, not code) |

## `lint:promise-types` and its EPIPE

**Verdict: delete it, and do not fix the EPIPE (70% sure).**

- **What it holds** (`oxlint-plugins/promise-types.ts:1`, 612 + 649 lines): the typed half of `no-promises`, `secret-types` (a secret enters `Redacted` at its source) and `tsconfig-scope` (every TypeScript file of a `next/` package is in its typecheck program).
- **What it costs:** 51.4 s alone, and it opens every `next/` project in TypeScript 7's API at the same moment `lint:dead` holds a 6 GB heap. Commit messages on main report it OOM-killed or dying with EPIPE in more than ten pull requests, with finding files `2026-11-16-promise-types-epipe-in-full-lint.json` and `2026-11-18-parallel-lint-oom-kills-promise-types.json`. Each time it passed alone with 0 findings. It also panicked on `Schema.Tuple([])`, and product code was changed to work around the checker (`2026-11-16-promise-types-empty-tuple-panic.json`).
- **What it found:** every run quoted in the log says 0 findings, and I found no commit that fixed a promise-types finding.
- **Overlap:** syntactic `no-promises` already refuses `async`, `await`, `new Promise`, `Promise.x` and `.then`. Effect's checker holds `promiseInEffectSuccess`, `lazyPromiseInEffectSync` and `floatingEffect` at error.
- **What to keep:** move `tsconfig-scope` into the typecheck step, which already loads these projects; a `tsc --listFilesOnly` diff against `git ls-files` is about 30 lines. Drop `secret-types`, or move it beside `no-secret-env` as a syntax rule.
- **What would change my mind:** a real secret read that only `secret-types` would catch. I found none in history.
- **If it is kept anyway:** the fix is not EPIPE handling. Run it inside the typecheck job, not in parallel with `lint:dead`.

## Ranking

Ranked by code + run time + agent confusion removed, against the value lost. Items marked with a confidence below 80% are guesses with a named doubt.

1. **Delete the four advice rules and the advice level**: `no-effect-promise`, `no-raw-try-catch`, `law-shape`, `prefer-schema-arbitrary`, then `advice.ts`. This removes about 1,000 printed lines per run and 25 to 40 s of the oxlint pass (estimated), and about 3,000 lines of code and tests. The first two are proven wrong-by-default (experiment 125); the last two police tests. Confidence: 75 to 80%.
2. **Delete `lint:kind` (`test-kind.ts`).** About 99 s per run and 564 lines. Its one job is the reverse of `integration-test-name`. Confidence: 75%.
3. **Delete `lint:promise-types`**, keeping a 30-line tsconfig-scope check. About 51 s, the OOM failures in cloud boxes, and about 1,160 lines. Confidence: 70%.
4. **Delete `runs-from-depth`.** The most costly single rule, about 33 s alone and 0 fires; it polices case counts. 606 lines. Confidence: 70%.
5. **Delete the duplicates of tsc and Effect's checker**: `no-context-tag`, `no-data-taggederror`, `no-bare-tell`, `effect-functions`. 355 lines, and one fewer place an agent is told the same thing twice. Confidence: 80 to 95%, except `effect-functions` at 70%.
6. **Replace with upstream or vendored rules**: `no-expect-in-if`, `no-type-assertions`, `padding-line-between-statements`, `no-cause-squash`, `isolate-boundary`, and later `no-hand-tag`. About 1,370 lines. Confidence: 65 to 85%, and the 82 `no-type-assertions` and 60 `no-hand-tag` disable lines need renaming.
7. **Delete the migration-scoped rules**: `outside-input-constructor` (hard-coded list, 2 of 10 paths gone), `door-is-library`, `one-page-runtime`, `no-stability-tag`, `no-project-settings`, `no-numeric-duration`. 1,605 lines. Confidence: 65 to 85%.
8. **Shrink the import config** (issue 2425) and fold `package-imports` into `boundary-rules.json`. About 7,000 config lines and 1,856 test and rule lines. Confidence: 65%.
9. **Cut the upstream-rule plants** (`builtin-plants.ts`, most of `plants.test.ts`). About 2,500 lines of test. Confidence: 75%.
10. **Shrink `workflow-lint`.** Maybe 5,000 lines, and fewer pull requests that must edit a test to change one YAML line. Confidence: 60%.
11. **Delete today's-version checks**: `lint:reach`, `lint:browser`, plus `tracked-scripts` as decided. 1,010 lines, 3.5 s. Confidence: 75%.
12. **Merge the disable-comment rules** (`edge-comment` and `reflect-disables` into `no-bare-disable`) and the three service-file rules. About 600 lines saved. Confidence: 60 to 70%.

**Keep, with the real mistake each prevents:**

- `no-promises` and `no-effect-run-outside-edge`: Effect all the way down.
- `no-secret-env`, `no-redacted-value`, `hidden-cause`: secret leaks in a public repo.
- `inner-cause`: an error printed as its bare tag.
- `no-sleep-on-test-clock`: a test that hangs to its timeout.
- `no-declare-in-tests`: a ReferenceError when the file loads.
- `integration-test-name`: a slow test in the PR run.
- `no-bare-disable`: a bare disable silences every rule.
- `no-ledger-sql`, `test-database`, `no-node-imports`, `package-deps` (its unlisted part), `modules`, `no-throw-in-effect-gen`, `no-clock-in-view`, `no-wall-clock`, `use-import-extensions`, `service-id`, `jsdocs` (shrunk), `lint:dead`, `lint:layers`, `lint:boundaries`, `exact-versions`, `vendored`, `stylelint`.

## Totals

| Set | Lines removable | Seconds saved, parts run one after another |
|---|---|---|
| Sure, 80% or more (tracked-scripts, no-context-tag, no-data-taggederror, no-bare-tell, no-expect-in-if, no-stability-tag, no-effect-promise, no-raw-try-catch, door-is-library, outside-input-constructor) | about 1,780 | about 10 (no-effect-promise) |
| Likely, 65 to 79% (the rest of ranks 1 to 9 and 11, without 2425's config lines) | about 12,900 | about 180 to 195: test-kind 99, promise-types 51, the oxlint rules 25 to 40 (estimate), today's checks 3.5 |
| Needs a design call (workflow-lint shrink, issue 2425's config blocks) | about 5,000 + about 7,000 config lines | about 0 |

In all, about 14,700 lines of code and tests, plus 12,000 of workflow-lint and config. That is roughly a third of the 39,000 lines in `oxlint-plugins/`. The time saved is about 190 to 205 s of the 608 s the parts took one after another on this box, about 30%.

`pnpm lint`'s wall time drops less than that, because `lint:dead` (206 s) stays the long pole. What changes most is memory: `lint:promise-types` and `lint:kind` running beside `lint:dead` is what OOM-kills parts in cloud boxes.

## What this audit cannot tell us

- **The times are from a shared, overloaded box** (load 15 to 47), not from CI. The per-rule numbers are single passes with noise of about ±5 s. Only the four slow rules repeated clearly. The saving in the full oxlint pass from dropping them is an estimate, because the one comparison run was OOM-killed.
- **"How often it fired" comes from commit messages and live disable lines.** Neither is a fire log. A rule with 0 disables may be preventing mistakes silently, or may never meet one. I could not tell those apart without CI logs of failed `pnpm lint` runs on pull request heads, and I did not read those.
- **The overlap claims for Effect's checker come from the checker names** in `tsconfig.base.json`, not from planting each case. Before deleting a rule, plant its test cases under `pnpm typecheck` (for example `effectFnOpportunity` against `effect-functions.test.ts`).
- **The `no-hand-tag` replacement is only partial today**, because the vendored rules are still excluded in 32 and 22 folders.
- **The history only reaches back to 2026-10-16.**

## Summary in 10 lines

1. The 23 lint parts took 608 s one after another on this loaded box. `lint:dead` (206 s), `lint.ts` (170 s), `lint:kind` (99 s) and `lint:promise-types` (51 s) are 87% of that.
2. In the oxlint pass, upstream rules take 8 s, and our 56-rule JS plugin takes most of the other 56 s.
3. The four costly rules are `runs-from-depth`, `law-shape`, `prefer-schema-arbitrary` and `no-effect-promise`. Two police test titles and case counts, and all four advise, with 1,000+ printed lines per run.
4. Delete those four, plus `no-raw-try-catch` and the advice level (`advice.ts`). Experiment 125 found the old advice rules' fires kept their code.
5. Delete the duplicates: `no-context-tag` (tsc), `no-data-taggederror`, `no-bare-tell` and `effect-functions` (Effect's checker, already at error).
6. Replace these with upstream or vendored rules: `no-expect-in-if`, `no-type-assertions`, `padding-line-between-statements`, `no-cause-squash`, `isolate-boundary`, and later `no-hand-tag`.
7. Delete the migration leftovers (`outside-input-constructor`, `door-is-library`, `one-page-runtime`, `no-stability-tag`, `no-project-settings`, `no-numeric-duration`) and today's-version checks (`lint:reach`, `lint:browser`, `tracked-scripts`).
8. Delete `lint:kind` (99 s) and `lint:promise-types` (51 s, 0 findings ever, OOM in cloud). Keep tsconfig-scope as a 30-line check in typecheck; do not fix the EPIPE.
9. Issue 2425 removes most of `.oxlintrc.json`: 53 of 133 blocks are repeated import bans. Delete `config-blocks.test.ts` and the 65 upstream-rule plants with it.
10. About 14,700 lines and 190 to 205 s go, at 65 to 95% confidence per item. `lint:dead` stays the wall-time pole, and the secret, Promise, test-clock and error-cause rules stay.
