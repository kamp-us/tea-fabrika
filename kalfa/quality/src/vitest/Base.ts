/**
 * The test settings a package's vitest.config.ts merges with `mergeConfig(base, ...)`: the global setup (main Vitest
 * makes the run folder and removes it when the run ends), the setup file (a fresh home inside the run folder, one
 * seed for both property engines, and a law's first failure on stderr before the search for a smaller case), one time
 * limit for every test and every hook, only the test files a change reaches inside a turbo run below full depth, and
 * the integration split: the default config never collects a `*.integration.test.*` file, and `integration(config)` is
 * the config that collects only those. `mutation(config)` is the config a mutation run uses: the package's own, less
 * its integration and visual laws. Importing it runs nothing.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { configDefaults, defineConfig, type ViteUserConfig } from "vitest/config";

import { depth } from "./Depth.ts";

/**
 * An integration law's file name: it starts a real thing (a process, a port, workerd, the network) or writes to disk,
 * so it runs in CI's scheduled integration leg and never in a plain run.
 */
const INTEGRATION_GLOB = "**/*.integration.test.?(c|m)[jt]s?(x)";

/** A visual law's file name: it opens a real window or browser, so it runs only through a package's `test:visual`. */
const VISUAL_GLOB = "**/*.visual.test.?(c|m)[jt]s?(x)";

/**
 * The commit a run compares against, so it runs only the test files whose imports reach a file changed since then, or
 * false for every file. A full-depth run (main's schedule) runs everything. CI gives its base in `TURBO_SCM_BASE`, the
 * same base turbo's `--affected` reads. Any other turbo run (turbo sets `TURBO_HASH` in every task) compares against
 * where the branch left `origin/main`. A hand `vitest run <file>` runs every file it was given.
 */
const changed: string | false =
  depth === "full"
    ? false
    : process.env.TURBO_SCM_BASE || (process.env.TURBO_HASH ? "origin/main" : false);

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
    // The setup file swaps `effect/Arbitrary`, and Vitest can swap a module only inside a package that it loads itself.
    server: { deps: { inline: ["@effect/vitest"] } },
    // Vitest's own exclude plus every integration law, so a bare `vitest run` or a folder path in any package starts
    // no workerd, process or port (ticket 3275). Integration laws run through `integration(config)` alone.
    exclude: [...configDefaults.exclude, INTEGRATION_GLOB],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Vitest's own reporters, then its JSON report. Vitest's own list is its console reporter (`minimal` when an agent
    // runs it), and on GitHub Actions also `github-actions`: a failing test becomes an annotation that names it when its
    // error's stack reaches the test file. A failure from inside an async fast-check property is not annotated yet (its
    // name is in the failed job's log; https://github.com/kamp-us/tea-fabrika/issues/3720). The job summary gets
    // Vitest's table. Turbo passes GITHUB_* to every task. The JSON report goes to the package's
    // `.turbo/test-report.json`, which turbo keeps with the test task. No run passes a reporter flag, so CI and an
    // agent box run the same `turbo run test` and share the remote cache: turbo hashes the arguments after `--`.
    reporters: [...configDefaults.reporters, "json"],
    outputFile: { json: ".turbo/test-report.json" },
    // Only the test files whose imports reach a change since the base (Vitest's own `--changed`, ticket 3386).
    changed,
    // A change that reaches no test file, such as a README, is green while `changed` is on; with it off, an empty run
    // still fails. Vitest sets it with `changed` anyway, so a picked file with no test in it passes too; the full run
    // fails it.
    passWithNoTests: changed !== false,
    // Files no import reaches that still change what a test runs: a dependency or catalog bump, a patch, compiler
    // settings, a fixture a test reads from disk, the rule files the lint and package laws read, a turbo.json. A change
    // to one runs every test file, as a change to a config, a setup file or a package.json does. A package whose tests
    // read other files of its own adds them in its vitest.config.ts. A law that reads every file of its package is
    // reached only through what it imports, so between full runs it can miss a new file (ticket 3395).
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      "**/pnpm-lock.yaml",
      "**/pnpm-workspace.yaml",
      "**/patches/**",
      "**/tsconfig*.json",
      "**/fixtures/**",
      "**/layer-rules.json",
      "**/boundary-rules.json",
      "**/turbo.json",
    ],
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

/**
 * A package's mutation config, from its default config: the same settings with its integration and visual laws left
 * out, even where the package's own config keeps an integration law in its plain run. mutator runs each package's
 * tests with it (`--config`).
 *
 * @category config
 */
export const mutation = (config: ViteUserConfig): ViteUserConfig => ({
  ...config,
  test: {
    ...config.test,
    exclude: [...(config.test?.exclude ?? configDefaults.exclude), INTEGRATION_GLOB, VISUAL_GLOB],
  },
});

/**
 * The config `folder/vitest.config.ts` exports, or an empty config when the folder has none. The mutation config reads
 * the package's own config with it, from the folder mutator runs in.
 *
 * @category config
 */
export const packageConfig = async (folder: string): Promise<ViteUserConfig> => {
  const file = join(folder, "vitest.config.ts");
  if (!existsSync(file)) return {};
  const module: { readonly default: ViteUserConfig } = await import(pathToFileURL(file).href);
  return module.default;
};
