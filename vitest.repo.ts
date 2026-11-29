// The tooling tests that are no package's own (monorepo plan, D3): each reads the whole repo (`git ls-files` over it, a
// real `.github/workflows/*` file, all of `.agents/`, `.kalfa/` or `next/`) or tests a root file (the root Vitest
// config or its helpers). Turbo caches a package's `test` task on that package's files, so a test that reads past them
// would get a stale hit; these stay in the root `tooling` project, and each package's own config leaves them out. M4
// moves them to an uncached `check` task. It is in turbo.json's `globalDependencies`, since every tooling config reads it.
// Paths are from the repo root.
export const REPO_WIDE = [
  // A real mutation.yaml, and the real `.agents/tsconfig.json`.
  ".agents/skills/mutation/scripts/scope.test.ts",
  // `git ls-files` over the repo, and all of `.agents/skills`.
  ".github/ci/changes.test.ts",
  // A real check.yaml, and the root's vitest.shards.ts.
  ".github/ci/legs.test.ts",
  // Real host-only laws and their targets under `.agents/` and kalfa/, found by path from the root.
  ".github/ci/plants.test.ts",
  // A real scheduled.yaml, and the root's vitest.shards.ts.
  ".github/ci/proof.test.ts",
  // Every file under `.agents/skills`, and a real check.yaml.
  ".github/ci/related.test.ts",
  // The root Vitest config's projects.
  ".github/ci/related-selection.test.ts",
  // `git ls-files` over next/ and kalfa/, and the root Vitest config's projects.
  ".github/ci/shard-rows.test.ts",
  // Each of these reads one or more real workflows under `.github/workflows/`.
  ".github/ci/workflow-lint.test.ts",
  ".github/ci/workflow-lint/caches.test.ts",
  ".github/ci/workflow-lint/changes.test.ts",
  ".github/ci/workflow-lint/check-job.test.ts",
  ".github/ci/workflow-lint/config.test.ts",
  ".github/ci/workflow-lint/fail-fast.test.ts",
  ".github/ci/workflow-lint/host.test.ts",
  ".github/ci/workflow-lint/issues.test.ts",
  ".github/ci/workflow-lint/l11.test.ts",
  ".github/ci/workflow-lint/merge-line.test.ts",
  ".github/ci/workflow-lint/mutation.test.ts",
  ".github/ci/workflow-lint/next-job.test.ts",
  ".github/ci/workflow-lint/plant.test.ts",
  ".github/ci/workflow-lint/related.test.ts",
  ".github/ci/workflow-lint/scheduled.test.ts",
  ".github/ci/workflow-lint/survivors.test.ts",
  ".github/ci/workflow-lint/time-tables.test.ts",
  // `git ls-files` over the repo, and `.kalfa/quests/`.
  ".github/ci/workflow-lint/triggers.test.ts",
  // Each of these runs `git ls-files` over the repo or a part of it outside the package.
  "oxlint-plugins/advice.test.ts",
  "oxlint-plugins/config-blocks.test.ts",
  "oxlint-plugins/duplicate-packages.test.ts",
  "oxlint-plugins/effect-checks-held.test.ts",
  "oxlint-plugins/integration-test-name.test.ts",
  "oxlint-plugins/kalfa-manifests.test.ts",
  "oxlint-plugins/stylelint.test.ts",
  "oxlint-plugins/test-database.test.ts",
  "oxlint-plugins/vendored.test.ts",
  // The code graph over all of next/.
  "oxlint-plugins/layers.test.ts",
  // oxlint over all of next/ and `.agents/`.
  "oxlint-plugins/one-machine-per-file.test.ts",
  // oxlint over real files in next/, and the folders of next/'s libfabrika.
  "oxlint-plugins/plants.test.ts",
  // The root Vitest config: its caps, its host-only refusal (vitest.hostrun.ts) and its projects.
  "scripts/caps.test.ts",
  "scripts/host-files.test.ts",
  "scripts/vitest-projects.test.ts",
];

/** The tests of REPO_WIDE under `folder`, from that folder, for its own config's `exclude`. */
export const repoWide = (folder: string) =>
  REPO_WIDE.flatMap((path) => (path.startsWith(`${folder}/`) ? [path.slice(folder.length + 1)] : []));
