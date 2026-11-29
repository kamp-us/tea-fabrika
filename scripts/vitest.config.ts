// @tea-fabrika/scripts's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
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
  // The root Vitest config: its caps, its host-only refusal (vitest.hostrun.ts) and its projects.
  "caps.test.ts",
  "host-files.test.ts",
  "vitest-projects.test.ts",
];

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      name: "@tea-fabrika/scripts",
      include: ["*.test.ts"],
      exclude: ["**/node_modules/**", "**/fixtures/**", "**/*.integration.test.ts", ...REPO_WIDE],
    },
  }),
);
