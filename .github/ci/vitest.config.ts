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
  // `git ls-files` over the repo, and all of `.agents/skills`.
  "changes.test.ts",
  // A real check.yaml, and the root's vitest.shards.ts.
  "legs.test.ts",
  // Real host-only laws and their targets under `.agents/` and kalfa/, found by path from the root.
  "plants.test.ts",
  // A real scheduled.yaml, and the root's vitest.shards.ts.
  "proof.test.ts",
  // Every file under `.agents/skills`, and a real check.yaml.
  "related.test.ts",
  // The root Vitest config's projects.
  "related-selection.test.ts",
  // `git ls-files` over next/ and kalfa/, and the root Vitest config's projects.
  "shard-rows.test.ts",
  // Each of these reads one or more real workflows under `.github/workflows/`.
  "workflow-lint.test.ts",
  "workflow-lint/caches.test.ts",
  "workflow-lint/changes.test.ts",
  "workflow-lint/check-job.test.ts",
  "workflow-lint/config.test.ts",
  "workflow-lint/fail-fast.test.ts",
  "workflow-lint/host.test.ts",
  "workflow-lint/issues.test.ts",
  "workflow-lint/l11.test.ts",
  "workflow-lint/merge-line.test.ts",
  "workflow-lint/mutation.test.ts",
  "workflow-lint/next-job.test.ts",
  "workflow-lint/plant.test.ts",
  "workflow-lint/related.test.ts",
  "workflow-lint/scheduled.test.ts",
  "workflow-lint/survivors.test.ts",
  "workflow-lint/time-tables.test.ts",
  // `git ls-files` over the repo, and `.kalfa/quests/`.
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
