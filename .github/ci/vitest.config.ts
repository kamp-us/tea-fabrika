// @tea-fabrika/ci's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, so a root `--changed` still runs
// them, and its `tooling` project keeps only the whole-repo tests here (REPO_WIDE below), which this config leaves out.
import { defineConfig, mergeConfig } from "vitest/config";
import shared from "../../vitest.shared.ts";

/**
 * This package's tests that read past it, so turbo's cache of its `test` task cannot hold them: the whole repo
 * (`git ls-files`, a real `.github/workflows/*` file, all of `.agents/`, `.kalfa/` or `next/`) or a root file's
 * subject (the root Vitest config and its helpers). This config leaves them out, and the root `tooling` project runs
 * them from this list (monorepo plan, D3) until M4 moves them to an uncached `check` task. Paths are from this folder.
 */
export const REPO_WIDE: ReadonlyArray<string> = [
  // A real scheduled.yaml, and the root Vitest config's rerun triggers.
  "proof.test.ts",
  // P2's own source under kalfa/config.
  "receipt.test.ts",
  // Real host-only laws and their targets under `.agents/` and kalfa/, found by path from the root.
  "plants.test.ts",
  // Every code, workflow and config file in the repo.
  "selection-gone.test.ts",
  // Each of these reads one or more real workflows under `.github/workflows/`.
  "workflow-lint.test.ts",
  "workflow-lint/caches.test.ts",
  "workflow-lint/turbo-job.test.ts",
  "workflow-lint/host.test.ts",
  "workflow-lint/issues.test.ts",
  "workflow-lint/l11.test.ts",
  "workflow-lint/merge-line.test.ts",
  "workflow-lint/mutation.test.ts",
  "workflow-lint/plant.test.ts",
  "workflow-lint/scheduled.test.ts",
  "workflow-lint/survivors.test.ts",
  "workflow-lint/time-tables.test.ts",
  "workflow-lint/triggers.test.ts",
];

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      name: "@tea-fabrika/ci",
      include: ["*.test.ts", "workflow-lint/*.test.ts"],
      exclude: ["**/node_modules/**", "**/fixtures/**", "**/*.integration.test.ts", ...REPO_WIDE],
    },
  }),
);
