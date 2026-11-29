/**
 * This package's tests that read past it, so turbo's cache of its `test` task cannot hold them: the whole repo
 * (`git ls-files`, a real `.github/workflows/*` file, all of `.agents/`, `.kalfa/` or `next/`) or a root file's
 * subject (the root Vitest config and its helpers). This config leaves them out, and the root `tooling` project runs
 * them from this list (monorepo plan, D3), which the root `check` task (turbo's `//#check`, uncached) runs now. Paths
 * are from this folder.
 */
export const REPO_WIDE: ReadonlyArray<string> = [
  // The root Vitest config: its caps, its host-only refusal (vitest.hostrun.ts) and its projects.
  "caps.test.ts",
  "host-files.test.ts",
  "vitest-projects.test.ts",
  // P1 reads no whole repo: it is here since .github/ci/related.ts runs it, the root consumer of @kalfa/config, in
  // a root tooling leg.
  "kalfa-config.test.ts",
];
