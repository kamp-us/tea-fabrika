/**
 * The test settings a package's vitest.config.ts merges with `mergeConfig(base, ...)`: the global setup (main Vitest
 * makes the run folder and removes it when the run ends), the setup file (a fresh home inside the run folder and one
 * seed for both property engines) and one time limit for every test and every hook. Importing it runs nothing.
 */
import { join } from "node:path";
import { defineConfig } from "vitest/config";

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
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Each run writes Vitest's JSON report beside the console's, to the package's `.turbo/test-report.json`, which
    // turbo keeps with the test task. No run passes a reporter flag, so CI and an agent box run the same `turbo run
    // test` and share the remote cache: turbo hashes the arguments after `--`.
    reporters: ["default", "json"],
    outputFile: { json: ".turbo/test-report.json" },
  },
});
