// The lint config of kalfa/ledger (decision 0098): its blocks, in order, with globs written from this folder. A later
// block's setting of a rule replaces an earlier one's. The rule sets more than one package takes are in
// @kalfa/quality's oxlint/config modules, and the base every config starts from is its base module.
import {
  maxTernaryDepth,
  noManualTagComparison,
  noManualTaggedConstruction,
  noManualTaggedType,
  noRuntimeTypeof,
  noUnknownParameters,
  noUnknownReturns,
  preferEffectMatch,
  readableSpacing,
  safetyComment,
} from "@kalfa/quality/oxlint/config/anti-slop";
import {
  anyOxlintPluginsPlantTs,
  anySettingsTomlParserTs,
  decimalturnTomlPatch,
  decimalturnTomlPatchAny,
  playwrightElectron,
  playwrightTestElectron,
  radixUiColors,
  radixUiColorsAny,
  reactUseState,
  tomlEslintParser,
  tomlEslintParserAny,
} from "@kalfa/quality/oxlint/config/bans";
import { packageConfig } from "@kalfa/quality/oxlint/config/base";
import { jsdocs, jsdocsNotPublic, noStabilityTag } from "@kalfa/quality/oxlint/config/docs";
import {
  hiddenCause,
  innerCause,
  kalfaExamRules,
  noAccumulatingSpread,
  noWallClock,
} from "@kalfa/quality/oxlint/config/effect";
import { defaultExportTools, namedExports } from "@kalfa/quality/oxlint/config/exports";
import { noChildrenProp, reactRules, rulesOfHooks } from "@kalfa/quality/oxlint/config/react";
import { kalfaStyle, moduleWords } from "@kalfa/quality/oxlint/config/style";
import {
  declaredReads,
  integrationTestName,
  kalfaTestEdgeRules,
  kalfaTestRules,
  lawShape,
  noDeclareInTests,
  noHooks,
  noSleepOnTestClock,
  oneTestDatabase,
  testCauseSquash,
  testFileRules,
  testHelperClock,
  testMachines,
  testServiceTypes,
} from "@kalfa/quality/oxlint/config/testing";

const effectPlatformNodeKalfaLedgerThe = {
  name: "@effect/platform-node",
  message: "@kalfa/ledger: the app provides the Node layer at the top, so this package never imports it.",
};

const effectVitestKalfaLedgerTest = {
  name: "@effect/vitest",
  message: "@kalfa/ledger: test tools load only in /test (the Test.ts files) and in test files.",
};

const vitestKalfaLedgerTest = {
  name: "vitest",
  message: "@kalfa/ledger: test tools load only in /test (the Test.ts files) and in test files.",
};

const fastCheckKalfaLedgerGenerators = {
  name: "fast-check",
  message: "@kalfa/ledger: generators use Effect's Arbitrary, so this package needs no fast-check.",
};

const fastSha256 = {
  name: "fast-sha256",
  message: "@kalfa/ledger: only EntryId.ts hashes (L2), so the one dependency is imported in one place.",
};

const nodeAnyKalfaLedgerImports = {
  group: [
    "node:*",
    "node:*/**",
    "assert",
    "assert/strict",
    "async_hooks",
    "buffer",
    "child_process",
    "cluster",
    "console",
    "constants",
    "crypto",
    "dgram",
    "diagnostics_channel",
    "dns",
    "dns/promises",
    "domain",
    "events",
    "fs",
    "fs/promises",
    "http",
    "http2",
    "https",
    "inspector",
    "inspector/promises",
    "module",
    "net",
    "os",
    "path",
    "path/posix",
    "path/win32",
    "perf_hooks",
    "process",
    "punycode",
    "querystring",
    "readline",
    "readline/promises",
    "repl",
    "stream",
    "stream/consumers",
    "stream/promises",
    "stream/web",
    "string_decoder",
    "sys",
    "timers",
    "timers/promises",
    "tls",
    "trace_events",
    "tty",
    "url",
    "util",
    "util/types",
    "v8",
    "vm",
    "wasi",
    "worker_threads",
    "zlib",
  ],
  message:
    "@kalfa/ledger imports no Node module, so it runs in a browser, a Worker and Node alike. Both spellings are refused: node:crypto and crypto.",
};

const opentelemetryAnyKalfaLedgerImports = {
  group: ["@opentelemetry/**", "@effect/opentelemetry", "@effect/opentelemetry/**"],
  message: "@kalfa/ledger imports no Telemetry: its spans are made with Effect.fn (decision 0063).",
};

const effectProcessKalfaLedgerSpawns = {
  group: ["effect/process", "effect/process/**"],
  message: "@kalfa/ledger spawns no process.",
};

// The product files: no platform package, no test tool, and no hash library (only EntryId.ts hashes).
const noPlatformTestToolsNorHash = {
  group: [
    "@effect/platform-*",
    "@effect/platform-*/**",
    "@effect/vitest/**",
    "vitest/**",
    "fast-check/**",
    "fast-sha256/**",
  ],
  message: "@kalfa/ledger: no platform package and no test tools in product files.",
};

const kalfaAnyKalfaLedgerImports = {
  group: ["@kalfa/**", "@kampus/**", "@tea-fabrika/**", "@demlik/**", "!@kalfa/diagnostics/Hidden"],
  message:
    "@kalfa/ledger imports `@kalfa/diagnostics/Hidden`, the hidden cause its failures hold, and no other package of this repository (it ranks just above Diagnostics, and each kalfa package stands alone).",
};

const anyNextAnyKalfaLedgerImports = {
  group: ["**/next/**", "../../**"],
  message: "@kalfa/ledger imports no path out of its own folder.",
};

// EntryId.ts: the same, less the hash library it is the one file to import.
const noPlatformNorTestTools = {
  group: ["@effect/platform-*", "@effect/platform-*/**", "@effect/vitest/**", "vitest/**", "fast-check/**"],
  message: "@kalfa/ledger: no platform package and no test tools in product files.",
};

// LedgerTest.ts: no platform package, and of the test tools only the roots of `vitest` and `@effect/vitest`.
const noPlatformButTestRoots = {
  group: ["@effect/platform-*", "@effect/platform-*/**", "fast-check/**", "fast-sha256/**"],
  message:
    "@kalfa/ledger: no platform package, and no test tool but the roots of `vitest` and `@effect/vitest` (the Test.ts file).",
};

export default packageConfig([
  { files: ["**"], rules: noAccumulatingSpread },
  { files: ["**/*.test.ts", "**/*.test-support.ts"], rules: noDeclareInTests },
  { files: ["**/*.test.ts"], rules: testFileRules },
  { files: ["**/*.tsx"], rules: rulesOfHooks },
  { files: ["**/*.tsx"], rules: noChildrenProp },
  { files: ["**"], rules: namedExports },
  {
    files: [
      "**/vitest.config.ts",
      "**/rslib.config.ts",
      "**/stylelint.config.ts",
      "**/alchemy.run.ts",
      "**/scripts/**",
      "./oxlint.config.ts",
    ],
    rules: defaultExportTools,
  },
  { files: ["src/**"], excludeFiles: ["**/*.test.ts", "**/*.test.tsx"], rules: kalfaExamRules },
  { files: ["**/*.test.ts", "**/*.test.tsx"], rules: kalfaTestRules },
  { files: ["**/*"], rules: moduleWords },
  { files: ["**/*.tsx"], rules: reactRules },
  { files: ["**/*.ts"], rules: noWallClock },
  { files: ["**/*.test-support.ts"], rules: testHelperClock },
  { files: ["**/*Test.ts", "**/*.test-support.ts"], rules: testMachines },
  { files: ["**/*.test.ts", "**/*.test.tsx", "**/*Test.ts", "**/*.test-support.ts"], rules: testServiceTypes },
  { files: ["**/*.test.ts", "**/*.test.tsx", "**/*Test.ts", "**/*.test-support.ts"], rules: testCauseSquash },
  { files: ["**"], excludeFiles: ["**/*.test.ts", "**/*.test.tsx", "**/*.test-support.ts"], rules: hiddenCause },
  { files: ["**"], excludeFiles: ["**/*.test.ts", "**/*.test.tsx", "**/*.test-support.ts"], rules: innerCause },
  { files: ["**/*.test.ts", "**/*.test.tsx"], rules: integrationTestName },
  { files: ["**/*.test.ts", "**/*.test.tsx", "**/*.test-support.ts", "**/*Test.ts"], rules: declaredReads },
  { files: ["**/*.test.ts", "**/*.test.tsx", "**/*Test.ts", "**/*.test-support.ts"], rules: oneTestDatabase },
  { files: ["**/*.test.ts", "**/*.test.tsx", "**/*Test.ts", "**/*.test-support.ts"], rules: noSleepOnTestClock },
  { files: ["**/*.ts", "**/*.tsx"], rules: noHooks },
  { files: ["**/*.test.ts", "**/*.test.tsx"], rules: kalfaTestEdgeRules },
  { files: ["**/*.test.ts", "**/*.test.tsx", "**/*Test.ts"], rules: lawShape },
  { files: ["**/*"], rules: kalfaStyle },
  { files: ["**"], rules: noStabilityTag },
  { files: ["src/**"], rules: jsdocs },
  {
    files: [
      "**/internal/**",
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.test-support.ts",
      "**/*Test.ts",
      "**/fixtures/**",
      "**/*.d.ts",
    ],
    rules: jsdocsNotPublic,
  },
  {
    // The Ledger (@kalfa/ledger, ticket 2082) is a library that imports `@kalfa/diagnostics/Hidden` and no other kalfa package, no Telemetry, no Node module and no platform package: its spans are made with `Effect.fn`, and the app joins the Node layer at the top. An override replaces a rule's options, so this repeats the base entries and adds its own. Every pattern that means "and below" ends in /**, never /*. `fast-sha256` is imported by `EntryId.ts` alone (the next override). Tests and test support are left out, and `LedgerTest.ts`, the one file that loads the test tools, has the override after the next one.
    files: ["src/**"],
    excludeFiles: ["**/*.test.ts", "**/*.test-support.ts", "src/EntryId.ts", "src/LedgerTest.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            radixUiColors,
            playwrightElectron,
            playwrightTestElectron,
            effectPlatformNodeKalfaLedgerThe,
            effectVitestKalfaLedgerTest,
            vitestKalfaLedgerTest,
            fastCheckKalfaLedgerGenerators,
            fastSha256,
            decimalturnTomlPatch,
            tomlEslintParser,
            reactUseState,
          ],
          patterns: [
            radixUiColorsAny,
            nodeAnyKalfaLedgerImports,
            opentelemetryAnyKalfaLedgerImports,
            effectProcessKalfaLedgerSpawns,
            noPlatformTestToolsNorHash,
            kalfaAnyKalfaLedgerImports,
            anyNextAnyKalfaLedgerImports,
            anyOxlintPluginsPlantTs,
            decimalturnTomlPatchAny,
            tomlEslintParserAny,
            anySettingsTomlParserTs,
          ],
        },
      ],
      "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
      "eslint/no-console": "error",
    },
  },
  {
    // @kalfa/ledger's one file that hashes: the same rows as above, less `fast-sha256`, which EntryId.ts alone may import (L2).
    files: ["src/EntryId.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            radixUiColors,
            playwrightElectron,
            playwrightTestElectron,
            effectPlatformNodeKalfaLedgerThe,
            effectVitestKalfaLedgerTest,
            vitestKalfaLedgerTest,
            fastCheckKalfaLedgerGenerators,
            decimalturnTomlPatch,
            tomlEslintParser,
            reactUseState,
          ],
          patterns: [
            radixUiColorsAny,
            nodeAnyKalfaLedgerImports,
            opentelemetryAnyKalfaLedgerImports,
            effectProcessKalfaLedgerSpawns,
            noPlatformNorTestTools,
            kalfaAnyKalfaLedgerImports,
            anyNextAnyKalfaLedgerImports,
            anyOxlintPluginsPlantTs,
            decimalturnTomlPatchAny,
            tomlEslintParserAny,
            anySettingsTomlParserTs,
          ],
        },
      ],
      "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
      "eslint/no-console": "error",
    },
  },
  {
    // The Ledger's `/test` entry point (@kalfa/ledger, ticket 2082, L1): the same rows as the package's own override, less the two test tools, which this file alone loads. It takes `vitest` and `@effect/vitest` by their roots and nothing else of what the rest of the package refuses: no kalfa package but `@kalfa/diagnostics/Hidden`, no Telemetry, no Node module, no platform package, no `fast-check` and no `fast-sha256`. An override replaces a rule's options, so this repeats the base entries.
    files: ["src/LedgerTest.ts"],
    rules: {
      "eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            radixUiColors,
            playwrightElectron,
            playwrightTestElectron,
            effectPlatformNodeKalfaLedgerThe,
            fastCheckKalfaLedgerGenerators,
            fastSha256,
            decimalturnTomlPatch,
            tomlEslintParser,
            reactUseState,
          ],
          patterns: [
            radixUiColorsAny,
            nodeAnyKalfaLedgerImports,
            opentelemetryAnyKalfaLedgerImports,
            effectProcessKalfaLedgerSpawns,
            noPlatformButTestRoots,
            kalfaAnyKalfaLedgerImports,
            anyNextAnyKalfaLedgerImports,
            anyOxlintPluginsPlantTs,
            decimalturnTomlPatchAny,
            tomlEslintParserAny,
            anySettingsTomlParserTs,
          ],
        },
      ],
      "eslint/no-restricted-globals": ["error", "process", "console", "globalThis", "global", "self", "window"],
      "eslint/no-console": "error",
    },
  },
  { files: ["**"], rules: maxTernaryDepth },
  { files: ["**"], rules: safetyComment },
  { files: ["**"], rules: noUnknownParameters },
  { files: ["**"], rules: noUnknownReturns },
  { files: ["**"], rules: noRuntimeTypeof },
  { files: ["**"], rules: noManualTaggedConstruction },
  { files: ["**"], rules: noManualTaggedType },
  { files: ["**"], rules: noManualTagComparison },
  { files: ["**"], rules: preferEffectMatch },
  { files: ["**"], rules: readableSpacing },
]);
