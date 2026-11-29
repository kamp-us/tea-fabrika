import { base } from "@kalfa/quality/vitest";
// @kampus/fabrika's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, and its `next` project leaves this
// folder out, so a root `--changed` still runs these tests and `--project next` does not.
// Its exam's whole-repo readers stay in the root `next` project (the root config's REPO_READERS), so this config
// leaves them out; the root's uncached `check` task (turbo's `//#check`, monorepo M4) runs them.
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      name: "@kampus/fabrika",
      include: ["src/**/*.test.{ts,tsx}"],
      exclude: [
        "**/node_modules/**",
        "**/dist/**",
        "**/*.integration.test.{ts,tsx}",
        "**/*.visual.test.{ts,tsx}",
        "src/exam/alchemy-lifecycle.test.ts",
        "src/exam/edge-config.test.ts",
        "src/exam/rows.test.ts",
      ],
    },
  }),
);
