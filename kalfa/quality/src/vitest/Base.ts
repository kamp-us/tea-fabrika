/**
 * The test settings a package's vitest.config.ts merges with `mergeConfig(base, ...)`: the global setup (main Vitest
 * makes the run folder and removes it when the run ends), the setup file (a fresh home inside the run folder and one
 * seed for both property engines), one time limit for every test and every hook, and the integration split: the
 * default config never collects a `*.integration.test.*` file, and `integration(config)` is the config that collects
 * only those. Importing it runs nothing.
 */
import { join } from "node:path";
import { configDefaults, defineConfig, type ViteUserConfig } from "vitest/config";

/**
 * An integration law's file name: it starts a real thing (a process, a port, workerd, the network) or writes to disk,
 * so it runs in CI's scheduled integration leg and never in a plain run.
 *
 * @category config
 */
export const INTEGRATION_GLOB = "**/*.integration.test.?(c|m)[jt]s?(x)";

/**
 * The shared settings. The setup paths are absolute, so a config whose root is its own folder reaches the same files.
 * A config that adds its own `globalSetup` keeps the base's: `mergeConfig` joins the two lists.
 * The limit is well above the slowest test seen on a busy machine, not Vitest's 5 s and 10 s defaults, which fail
 * slow tests that have no bug. A test does not raise its own limit; if tests grow slower, measure again and change it.
 *
 * @category config
 */
export const base = defineConfig({
  test: {
    globalSetup: [join(import.meta.dirname, "GlobalSetup.ts")],
    setupFiles: [join(import.meta.dirname, "Setup.ts")],
    // Vitest's own exclude plus every integration law, so a bare `vitest run` or a folder path in any package starts
    // no workerd, process or port (ticket 3275). Integration laws run through `integration(config)` alone.
    exclude: [...configDefaults.exclude, INTEGRATION_GLOB],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Each run writes Vitest's JSON report beside the console's, to the package's `.turbo/test-report.json`, which
    // turbo keeps with the test task. No run passes a reporter flag, so CI and an agent box run the same `turbo run
    // test` and share the remote cache: turbo hashes the arguments after `--`.
    reporters: ["default", "json"],
    outputFile: { json: ".turbo/test-report.json" },
  },
});

/**
 * A package's integration config, from its default config: the same settings, with only the integration laws included
 * and the base's integration exclude dropped. A package's `vitest.integration.config.ts` is
 * `export default integration(config)`, and its `test:integration` script runs
 * `vitest run --config vitest.integration.config.ts`.
 *
 * @category config
 */
export const integration = (config: ViteUserConfig): ViteUserConfig => ({
  ...config,
  test: {
    ...config.test,
    include: [INTEGRATION_GLOB],
    exclude: (config.test?.exclude ?? []).filter((glob) => glob !== INTEGRATION_GLOB),
  },
});
