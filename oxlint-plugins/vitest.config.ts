// @tea-fabrika/oxlint-plugins's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, so a root `--changed` still runs
// them, and its `tooling` project keeps only the whole-repo tests here (REPO_WIDE below), which this config leaves out.
import { defineConfig, mergeConfig } from "vitest/config";
import shared from "../vitest.shared.ts";

/**
 * This package's tests that read past it, so turbo's cache of its `test` task cannot hold them: the whole repo
 * (`git ls-files`, a real `.github/workflows/*` file, all of `.agents/`, `.kalfa/` or `next/`) or a root file's
 * subject (the root Vitest config and its helpers). This config leaves them out, and the root `tooling` project runs
 * them from this list (monorepo plan, D3) until M4 moves them to an uncached `check` task. Paths are from this folder.
 */
export const REPO_WIDE: ReadonlyArray<string> = [
  // Each of these runs `git ls-files` over the repo or a part of it outside the package.
  "advice.test.ts",
  "config-blocks.test.ts",
  "duplicate-packages.test.ts",
  "effect-checks-held.test.ts",
  "integration-test-name.test.ts",
  "kalfa-manifests.test.ts",
  "stylelint.test.ts",
  "test-database.test.ts",
  "vendored.test.ts",
  // The code graph over all of next/.
  "layers.test.ts",
  // oxlint over all of next/ and `.agents/`.
  "one-machine-per-file.test.ts",
  // oxlint over real files in next/, and the folders of next/'s libfabrika.
  "plants.test.ts",
];

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      name: "@tea-fabrika/oxlint-plugins",
      include: ["*.test.ts"],
      exclude: ["**/node_modules/**", "**/fixtures/**", "**/*.integration.test.ts", ...REPO_WIDE],
    },
  }),
);
