// The repo's custom lint rules, one per file, loaded by `.oxlintrc.json`. README.md says where each
// came from and what it was measured against.
import type { Plugin } from "@oxlint/plugins";
import { declaredReads } from "./declared-reads.ts";
import { doorIsLibrary } from "./door-is-library.ts";
import { edgeComment } from "./edge-comment.ts";
import { effectFunctions } from "./effect-functions.ts";
import { hiddenCause } from "./hidden-cause.ts";
import { innerCause } from "./inner-cause.ts";
import { integrationTestName } from "./integration-test-name.ts";
import { isolateBoundary } from "./isolate-boundary.ts";
import { jsdocs } from "./jsdocs.ts";
import { lawShape } from "./law-shape.ts";
import { modules } from "./modules.ts";
import { noBareDisable } from "./no-bare-disable.ts";
import { noBareTell } from "./no-bare-tell.ts";
import { noCauseSquash } from "./no-cause-squash.ts";
import { noClockInView } from "./no-clock-in-view.ts";
import { noContextTag } from "./no-context-tag.ts";
import { noDataTaggederror } from "./no-data-taggederror.ts";
import { noDeclareInTests } from "./no-declare-in-tests.ts";
import { noEffectPromise } from "./no-effect-promise.ts";
import { noEffectRunOutsideEdge } from "./no-effect-run-outside-edge.ts";
import { noEmDash } from "./no-em-dash.ts";
import { noExpectInIf } from "./no-expect-in-if.ts";
import { noHandTag } from "./no-hand-tag.ts";
import { noHomePath } from "./no-home-path.ts";
import { noImplicitEffectConcurrency } from "./no-implicit-effect-concurrency.ts";
import { noLedgerSql } from "./no-ledger-sql.ts";
import { noNodeImports } from "./no-node-imports.ts";
import { noNumericDuration } from "./no-numeric-duration.ts";
import { noOf } from "./no-of.ts";
import { noProjectSettings } from "./no-project-settings.ts";
import { noPromises } from "./no-promises.ts";
import { noQuestionWordKey } from "./no-question-word-key.ts";
import { noRawTryCatch } from "./no-raw-try-catch.ts";
import { noRedactedValue } from "./no-redacted-value.ts";
import { noSecretEnv } from "./no-secret-env.ts";
import { noSleepOnTestClock } from "./no-sleep-on-test-clock.ts";
import { noStabilityTag } from "./no-stability-tag.ts";
import { noStageWord } from "./no-stage-word.ts";
import { noStaticLayer } from "./no-static-layer.ts";
import { noThrowInEffectGen } from "./no-throw-in-effect-gen.ts";
import { noTypeAssertions } from "./no-type-assertions.ts";
import { noWallClock } from "./no-wall-clock.ts";
import { oneMachinePerFile } from "./one-machine-per-file.ts";
import { onePageRuntime } from "./one-page-runtime.ts";
import { oneStoreHook } from "./one-store-hook.ts";
import { outsideInputConstructor } from "./outside-input-constructor.ts";
import { packageDeps } from "./package-deps.ts";
import { packageImports } from "./package-imports.ts";
import { paddingLineBetweenStatements } from "./padding-line-between-statements.ts";
import { preferNamespaceImport } from "./prefer-namespace-import.ts";
import { preferSchemaArbitrary } from "./prefer-schema-arbitrary.ts";
import { programPackageLayout } from "./program-package-layout.ts";
import { reflectDisables } from "./reflect-disables.ts";
import { runsFromDepth } from "./runs-from-depth.ts";
import { serviceContract } from "./service-contract.ts";
import { serviceId } from "./service-id.ts";
import { testDatabase } from "./test-database.ts";
import { useImportExtensions } from "./use-import-extensions.ts";
import { writtenServiceType } from "./written-service-type.ts";

const plugin: Plugin = {
  meta: { name: "fabrika" },
  rules: {
    "declared-reads": declaredReads,
    "door-is-library": doorIsLibrary,
    "edge-comment": edgeComment,
    "effect-functions": effectFunctions,
    "hidden-cause": hiddenCause,
    "inner-cause": innerCause,
    "integration-test-name": integrationTestName,
    "law-shape": lawShape,
    "isolate-boundary": isolateBoundary,
    jsdocs,
    modules,
    "no-bare-disable": noBareDisable,
    "no-bare-tell": noBareTell,
    "no-cause-squash": noCauseSquash,
    "no-clock-in-view": noClockInView,
    "no-context-tag": noContextTag,
    "no-data-taggederror": noDataTaggederror,
    "no-declare-in-tests": noDeclareInTests,
    "no-effect-promise": noEffectPromise,
    "no-em-dash": noEmDash,
    "no-effect-run-outside-edge": noEffectRunOutsideEdge,
    "no-expect-in-if": noExpectInIf,
    "no-hand-tag": noHandTag,
    "no-home-path": noHomePath,
    "no-implicit-effect-concurrency": noImplicitEffectConcurrency,
    "no-ledger-sql": noLedgerSql,
    "no-node-imports": noNodeImports,
    "no-numeric-duration": noNumericDuration,
    "no-of": noOf,
    "no-project-settings": noProjectSettings,
    "no-promises": noPromises,
    "no-question-word-key": noQuestionWordKey,
    "no-raw-try-catch": noRawTryCatch,
    "no-redacted-value": noRedactedValue,
    "no-secret-env": noSecretEnv,
    "no-sleep-on-test-clock": noSleepOnTestClock,
    "no-stability-tag": noStabilityTag,
    "no-stage-word": noStageWord,
    "no-static-layer": noStaticLayer,
    "no-throw-in-effect-gen": noThrowInEffectGen,
    "no-type-assertions": noTypeAssertions,
    "no-wall-clock": noWallClock,
    "one-store-hook": oneStoreHook,
    "one-machine-per-file": oneMachinePerFile,
    "one-page-runtime": onePageRuntime,
    "program-package-layout": programPackageLayout,
    "reflect-disables": reflectDisables,
    "outside-input-constructor": outsideInputConstructor,
    "package-deps": packageDeps,
    "package-imports": packageImports,
    "padding-line-between-statements": paddingLineBetweenStatements,
    "prefer-namespace-import": preferNamespaceImport,
    "prefer-schema-arbitrary": preferSchemaArbitrary,
    "runs-from-depth": runsFromDepth,
    "service-id": serviceId,
    "service-contract": serviceContract,
    "test-database": testDatabase,
    "use-import-extensions": useImportExtensions,
    "written-service-type": writtenServiceType,
  },
};

export default plugin;
