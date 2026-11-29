/**
 * Rule sets for tests and their support files: what a law, a stand-in and a test helper may do. Each is a rule set and no files: the config that takes it says where in its own folder it applies.
 */
import type { OxlintOverride } from "oxlint";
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
} from "./bans.ts";

/**
 * Test files and their support files: a `declare const` has no value at run time, and vitest runs the file.
 *
 * @category lint config
 */
export const noDeclareInTests: OxlintOverride["rules"] = { "fabrika/no-declare-in-tests": "error" };

/**
 * Test files only: an `expect` that sits only inside an `if` may never run. `!` is allowed here: a test that hits
 * a missing value fails on its own. Shared law suites (test files keep to the layers too) hold the laws their
 * runner registers, so they are test files here too.
 *
 * @category lint config
 */
export const testFileRules: OxlintOverride["rules"] = {
  "fabrika/no-expect-in-if": "error",
  "typescript/no-non-null-assertion": "off",
  // Tests hold made-up secrets and read them back to check them.
  "fabrika/no-redacted-value": "off",
  // Tests write the options' shape to check it, and none starts a live run.
  "fabrika/no-project-settings": "off",
};

/**
 * kalfa/config's tests (@kalfa is our namespace for tooling packages, which live in kalfa/): the kalfa block's
 * rules less the twelve next/'s tests set off, here so every later override reaches them as it reaches next/'s
 * tests. The edge rules are left unset.
 *
 * @category lint config
 */
export const kalfaTestRules: OxlintOverride["rules"] = {
  "fabrika/no-ledger-sql": "error",
  "fabrika/no-node-imports": "error",
  "fabrika/edge-comment": "error",
  "fabrika/written-service-type": "error",
  "fabrika/no-cause-squash": "error",
  "fabrika/no-of": "error",
  "eslint/id-denylist": ["error", "where", "why", "what", "who", "how"],
  "fabrika/no-question-word-key": "error",
  "fabrika/no-stage-word": "error",
  "eslint/no-restricted-imports": [
    "error",
    {
      paths: [
        radixUiColors,
        decimalturnTomlPatch,
        tomlEslintParser,
        reactUseState,
        playwrightElectron,
        playwrightTestElectron,
      ],
      patterns: [
        anyOxlintPluginsPlantTs,
        radixUiColorsAny,
        decimalturnTomlPatchAny,
        tomlEslintParserAny,
        anySettingsTomlParserTs,
      ],
    },
  ],
};

/**
 * A test helper is test code: it may read the clock as a test does.
 *
 * @category lint config
 */
export const testHelperClock: OxlintOverride["rules"] = { "fabrika/no-wall-clock": "off" };

/**
 * Shared law suites and helpers contain fixture machines, not exported product machines.
 *
 * @category lint config
 */
export const testMachines: OxlintOverride["rules"] = { "fabrika/one-machine-per-file": "off" };

/**
 * A test's stand-in service is not a contract file, so its type may be inferred from a local value. Product code
 * writes a service's type out (a service file holds only its contract, and each layer is its own file).
 *
 * @category lint config
 */
export const testServiceTypes: OxlintOverride["rules"] = { "fabrika/written-service-type": "off" };

/**
 * A test reads a failed `Exit` whole to assert on it, so tests, shared suites (test files keep to the layers too)
 * and test support may squash a cause. Product code may not: the `next/**` block above holds it.
 *
 * @category lint config
 */
export const testCauseSquash: OxlintOverride["rules"] = { "fabrika/no-cause-squash": "off" };

/**
 * A test that needs a real resource runs only in main's full run: a test file whose own code drives a real
 * resource is named `*.integration.test.ts`, or `*.visual.test.ts` for a browser or Electron, so Vitest keeps it
 * off pull requests. Measured on experiment 292's classified tree: 73 files fired, 72 drive a resource
 * (oxlint-plugins/README.md).
 *
 * @category lint config
 */
export const integrationTestName: OxlintOverride["rules"] = { "fabrika/integration-test-name": "error" };

/**
 * Ticket 1029, the rule that the shared test primitives live in one workspace package: a test, shared suite or
 * test kit opens a SQLite file through `@kampus/vitest/TestDatabase`, `make` for a file it owns and `open` for one
 * another party owns; only `":memory:"` keeps `new DatabaseSync`. Measured on `86a7668d6`: 62 calls in 53 files,
 * none right as it was once `open` exists, so it blocks (oxlint-plugins/README.md).
 *
 * @category lint config
 */
export const oneTestDatabase: OxlintOverride["rules"] = { "fabrika/test-database": "error" };

/**
 * Ticket 1311: `it.effect` runs on Effect's `TestClock`, which moves only when a test adjusts it, so a real wait
 * inside it never ends and the test hangs until its timeout. A test waits in `it.live`, or moves the clock with
 * `TestClock.adjust` in the same body.
 *
 * @category lint config
 */
export const noSleepOnTestClock: OxlintOverride["rules"] = { "fabrika/no-sleep-on-test-clock": "error" };

/**
 * A resource is released by the scope that acquired it, never by an after-hook that a thrown error or a killed
 * test can skip (anything that holds a resource is acquired in a scope, so the scope releases it). Setup hooks
 * stay.
 *
 * @category lint config
 */
export const noHooks: OxlintOverride["rules"] = {
  "vitest/no-hooks": ["error", { allow: ["beforeAll", "beforeEach"] }],
};

/**
 * kalfa/config's tests take what next/'s test override sets, less the three edge rules, which stay unset for them
 * (edge-config.repo.test.ts allows "off" for those only on next/ tests).
 *
 * @category lint config
 */
export const kalfaTestEdgeRules: OxlintOverride["rules"] = {
  "fabrika/prefer-schema-arbitrary": "error",
  "fabrika/effect-functions": "off",
  "fabrika/no-hand-tag": "off",
  "fabrika/one-machine-per-file": "off",
  "fabrika/one-store-hook": "off",
  "react/refs": "off",
  "react/immutability": "off",
  "react/display-name": "off",
  "react/purity": "off",
  "fabrika/no-clock-in-view": "off",
  "fabrika/no-wall-clock": "off",
};

/**
 * Each law is a property or a labeled example (each law is a property that walks the machine, and each plant is
 * run once, never kept). It blocks in every folder at zero, and advises where the warn override at the end still
 * names the folder (a lint rule blocks wherever its code is clean). A shared suite (`SinkTest.ts`, test files keep
 * to the layers too) holds laws too. Today's version's tests are left out: the laws-and-plants rule covers next/,
 * and .agents/ follows next/'s rules (lead tooling under .agents/ follows next/'s code rules).
 *
 * @category lint config
 */
export const lawShape: OxlintOverride["rules"] = {
  "fabrika/law-shape": "error",
};

/**
 * Tests, test support and shared suites: a literal path that leaves the package is declared, another package as a
 * dependency and a root file as a `$TURBO_ROOT$/` input of the package's own turbo.json test task (monorepo M4).
 *
 * @category lint config
 */
export const declaredReads: OxlintOverride["rules"] = { "fabrika/declared-reads": "error" };
