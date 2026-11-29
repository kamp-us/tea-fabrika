/**
 * This package's tests that read past it, so turbo's cache of its `test` task cannot hold them: the whole repo
 * (`git ls-files`, a real `.github/workflows/*` file, all of `.agents/`, `.kalfa/` or `next/`) or a root file's
 * subject (the root Vitest config and its helpers). This config leaves them out, and the root `tooling` project runs
 * them from this list (monorepo plan, D3), which the root `check` task (turbo's `//#check`, uncached) runs now. Paths
 * are from this folder.
 */
export const REPO_WIDE: ReadonlyArray<string> = [
  // Real host-only laws and their targets under `.agents/` and kalfa/, found by path from the root.
  "plants.test.ts",
  // A real scheduled.yaml, and the root Vitest config's rerun triggers.
  "proof.test.ts",
  // P2's own source under kalfa/config.
  "receipt.test.ts",
  // Every code, workflow and config file in the repo.
  "selection-gone.test.ts",
  // Each of these reads one or more real workflows under `.github/workflows/`.
  "workflow-lint.test.ts",
  "workflow-lint/caches.test.ts",
  "workflow-lint/config.test.ts",
  "workflow-lint/host.test.ts",
  "workflow-lint/issues.test.ts",
  "workflow-lint/l11.test.ts",
  "workflow-lint/merge-line.test.ts",
  "workflow-lint/mutation.test.ts",
  "workflow-lint/plant.test.ts",
  "workflow-lint/scheduled.test.ts",
  "workflow-lint/survivors.test.ts",
  // `git ls-files` over the repo, and `.kalfa/quests/`.
  "workflow-lint/triggers.test.ts",
  // A real scheduled.yaml (the gate step's time limit, G7).
  "gate.test.ts",
  // A real check.yaml, turbo.json and each own package's vitest.config.ts (FT4).
  "fast-times.test.ts",
  // A real check.yaml (the turbo job).
  "workflow-lint/turbo-job.test.ts",
];
