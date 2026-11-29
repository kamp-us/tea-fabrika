/**
 * This package's tests that read past it, so turbo's cache of its `test` task cannot hold them: the whole repo
 * (`git ls-files`, a real `.github/workflows/*` file, all of `.agents/`, `.kalfa/` or `next/`) or a root file's
 * subject (the root Vitest config and its helpers). This config leaves them out, and the root `tooling` project runs
 * them from this list (monorepo plan, D3), which the root `check` task (turbo's `//#check`, uncached) runs now. Paths
 * are from this folder.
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
