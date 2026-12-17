# Plan: list Ajv in the `@kalfa/config` archive law

[#3126](https://github.com/kamp-us/tea-fabrika/issues/3126) | Kalfa tooling | `origin/main` at `73f174f95`

P2's expected list is missing one real runtime dependency. Add `ajv` to the pinned list and correct the same stale dependency description in the test header and the package README. Do not change the shipped code or manifest.

```ts
// Sketch: the only assertion change, at the existing installed-manifest check.
expect(Object.keys(manifest.dependencies).sort()).toEqual([
  "@decimalturn/toml-patch",
  "@kalfa/diagnostics",
  "ajv",
  "toml-eslint-parser",
]);
```

## How others do it

- [Elm's package manifest](https://github.com/elm/compiler/blob/main/docs/elm.json/package.md#dependencies) separates package dependencies from test dependencies. [Rebar3's dependency docs](https://rebar3.org/docs/configuration/dependencies/) distinguish the dependencies a project declares from the resolved ones written to its lock. The same distinction matters here; there is no Elm or OTP machine to change.
- [npm's package manifest](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#dependencies) puts libraries needed by installed code in `dependencies`, not in `devDependencies`. A [peer](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#peerdependencies) declares compatibility with a host library; keep Effect as the existing peer. [Ajv's draft 2020-12 docs](https://ajv.js.org/json-schema.html#draft-2020-12) explain the separate validator class.
- Use the existing [pnpm pack](https://pnpm.io/cli/pack) path. pnpm applies the [manifest overrides](https://pnpm.io/package_json#publishconfig), resolves [catalog entries](https://pnpm.io/catalogs#publishing) and rewrites [workspace dependencies](https://pnpm.io/workspaces#publishing-workspace-packages) for the archive. Here `Pnpm.ts` guards the pack tool, and Rslib emits unbundled ESM and declarations. The test checks what an installed consumer receives, not the workspace manifest. This keeps the package usable alone ([0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md)), keeps the existing Diagnostics edge ([0084](../decisions/0084-diagnostics-is-its-own-package-below-configuration.md)), and leaves the law with its package ([0098](../decisions/0098-each-package-owns-its-own-parts.md)).

## What main ships

[Merged #3035](https://github.com/kamp-us/tea-fabrika/pull/3035), `5baff32ece196be9936943db06035de2ccea5e8a`, added `ajv: catalog:` to `dependencies` and the runtime import to [`JsonSchema.ts`](../../kalfa/config/src/JsonSchema.ts#L13). The P2 file is byte-identical before and after that merge, at `e4fe248d65c73abdcb6ed02e3eddefee85442486` and at this plan's base. In the [historical failed integration job](https://github.com/kamp-us/tea-fabrika/actions/runs/46664696876/job/142703484130#step:7:701), P2 failed at line 251 with only `+ ajv`. That run did not reach the remaining P2 checks or keep an archive. The lead also reproduced the same assertion failure at the plan base.

| Direct runtime dependency | Public path in the package                                                                                                                                                                         | Packed value at base |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| `@decimalturn/toml-patch` | `./TomlParser` → `internal/toml` → `stringify`, used when editing text                                                                                                                             | `3.3.2`              |
| `@kalfa/diagnostics`      | `./Snapshot` imports `Hidden`; `.` → `SettingGroup` → `internal/error` imports `Diagnostic` and `Hidden`                                                                                           | `0.0.0`              |
| `ajv`                     | `./JsonSchema` imports `Ajv2020` from `ajv/dist/2020.js` and constructs it at module load; `.` → `SettingGroup` → `internal/schema` → `JsonSchema`, and `./Cli` → `internal/schema` → `JsonSchema` | `8.20.0`             |
| `toml-eslint-parser`      | `./TomlParser` → `internal/toml` → `parseTOML`, `getStaticTOMLValue`, `ParseError`                                                                                                                 | `1.0.3`              |

The sorted `dependencies` keys in [`package.json`](../../kalfa/config/package.json) and in the disposable archive match. Compared to P2, the only addition is `ajv`; no keys are removed. `effect` is a public runtime import but is in `peerDependencies` only in the archive (`4.1.3`); workspace development use does not make it a second direct dependency. Neither transitive dependencies nor dev tools belong on this list. The [lockfile's config importer](../../pnpm-lock.yaml#L772) pins Ajv 8.20.0 and the existing Effect 4.1.3, Rslib 1.0.5, Vitest 5.1.2 and TypeScript 7.0.2; the root pins pnpm 12.16.1. The installed Ajv 8.20.0 `dist/2020.js` has the named `Ajv2020` export used by config. No new API, schema, type, helper, setting or glossary word is needed.

## One value traced

1. The lead packed the base into a disposable location and installed the archives into an offline consumer outside the checkout. The compiled `index.js`, `SettingGroup.js`, `Cli.js`, `internal/schema.js` and `JsonSchema.js` show the paths in the table. `JsonSchema.js` still imports `ajv/dist/2020.js`; Ajv is not bundled.
2. From the installed public `./JsonSchema` entry, a synthetic string rule with pattern `^demo$` accepted `demo` and refused `other`. `rule` calls `ajv.compile` when made and passes that validator to Effect's `Schema.makeFilter`. No real configuration was read.
3. With only installed Ajv withheld, three fresh Node processes failed to import `@kalfa/config`, `@kalfa/config/Cli` and `@kalfa/config/JsonSchema`, each with `Cannot find package 'ajv'`. This shows the import is needed at load, not only when someone calls `rule`.
4. P2 installs the real config and Diagnostics archives and decodes the installed config manifest. Its old three-key literal rejects the four-key set before the consumer runs. With the four-key literal, that comparison accepts the intended archive. The existing [`consumer.mjs`](../../kalfa/config/test/consumer.mjs) already imports all three entries; no new runtime smoke is needed in P2.

## Laws

| Law                                                                                       | Kind                                                                                                                | Inputs and plant                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P2: the installed archive's sorted direct `dependencies` keys equal the four pinned names | Integration test, existing [`Package.integration.test.ts`](../../kalfa/config/src/Package.integration.test.ts#L251) | Use the real archive for (a). Keep the old three-key expectation: (a) is red with only `+ ajv`, observed. For the exactness check, omit Ajv in (b) or add a fifth plain external dependency in (c): both must be red at equality. A subset check misses one of these faults. Review the literal for independence from the workspace manifest. |

Keep the installed manifest decoder, public exports and dist file checks, Diagnostics version and archive checks, exact Effect peer check, dependency name and version restrictions, runtime smoke and declaration check, all four installed-copy refusals and the restored positive, archive digest and receipt unchanged. Do not add a dependency version assertion, derive the list from the manifest, or change equality to containment. The test of the installed artifact belongs in integration: a fixture can show the equality fails, but only the real pack/install can show pnpm's rewrites and Node's installed resolution.

## Generators

Use fixed scenarios, not a property generator: the contract is one finite list of literal names, and the real pack/install is already a single integration lifecycle. For (b) and (c), use a disposable copy of (a)'s decoded installed manifest and the same equality, with every earlier field and file check unchanged. These are narrow comparison plants, not new permanent tests or a claim of a second full P2 run.

- (a) Intact base archive: all four dependency names, with the preceding export and dist checks passed.
- (b) Same manifest and installed files, but omit only `ajv` from the copy's `dependencies`. The record still decodes; the key check must refuse it.
- (c) Same manifest and installed files, but add only `demo-extra: "1.0.0"` to the copy's `dependencies`. It has a plain name and version; the key check must refuse it.

## Files

| File                                           | Product lines expected | Change                                                                                                                                                                                                                                                              |
| ---------------------------------------------- | ---------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.kalfa/quests/config-package-p2-PLAN.md`      |                      0 | Plan and evidence.                                                                                                                                                                                                                                                  |
| `kalfa/config/src/Package.integration.test.ts` |                      0 | One test line for `"ajv"`; rewrite the stale ticket 1310 C4 header count to say Diagnostics is a runtime dependency and the packed list is exact, keeping its existing plant.                                                                                       |
| `kalfa/config/README.md`                       |                      0 | In [Public modules](../../kalfa/config/README.md#L399), add Ajv for JSON Schema rules to the existing runtime dependency sentence. Keep the TOML and Diagnostics descriptions and Effect's peer role. The README ships inside the archive; only this prose changes. |

## Size

1. One complete slice: one existing test file and one README, about five test/comment/prose lines and zero product lines, plus this plan. Allow about 0.5 agent hour for the edit, comparison checks and independent review, excluding the regular CI wait. No new service or paid probe.

## Validation and limits

- Keep base red, disposable archive evidence, disposable comparison results and real CI results separate. For the implementation, show the exact comparison green on (a) and red on (b) and (c). If using a disposable P2 run later, use only the lead-approved offline environment, synthetic inputs and an isolated temp directory. Record the command, head and result. Do not report an unrun plant as observed.
- The checked-in `test:integration` script reaches P2 on the existing [main full integration route](../../.github/workflows/scheduled.yaml#L126-L155). It does not follow from ordinary PR checks being green. A receipt or archive claim needs the matching successful main run and its own proof. The offline probe is not that run, a full P2 pass, a live Job1 result, or evidence that the overall scheduled workflow is fixed.
- No manifest, lockfile, semantics, policy, workflow, real settings, secrets, `CI_CONFIG`, production or publishing changes. No work from [#3128](https://github.com/kamp-us/tea-fabrika/issues/3128) or [#2870](https://github.com/kamp-us/tea-fabrika/issues/2870); do not claim resolution of [#2389](https://github.com/kamp-us/tea-fabrika/issues/2389).

## Calls and owner decisions

- Keep the literal independent, 99% confidence: the import graph, the base reproduction and the disposable archive agree. Deriving expected keys from the workspace manifest would stop P2 from catching an unintended direct dependency added there.
- Correct only the two descriptions of the same set, 99% confidence: the test header still counts the old dependencies and the package README omits Ajv. Neither correction changes a contract.
- No owner decision is needed to fix the test and document what the package already ships. If new evidence calls for a different runtime dependency set or a change in package semantics or CI policy, stop and take that decision to the owner instead of widening this plan.

## Findings

No other defect was investigated for this plan. A P2 repair does not fix root reach or establish a green scheduled run.
