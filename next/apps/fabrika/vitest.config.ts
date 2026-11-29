import { base } from "@kalfa/quality/vitest";
// @kampus/fabrika's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, and its `next` project leaves this
// folder out, so a root `--changed` still runs these tests and `--project next` does not.
// Its exam's whole-repo readers stay in the root `next` project (the root config's REPO_READERS), so this config
// leaves them out; monorepo M4 moves them to an uncached `check` task.
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      name: "@kampus/fabrika",
      // After the base's own setup file, as mergeConfig appends: the app's fabrika home (vitest.setup.ts).
      setupFiles: ["./vitest.setup.ts"],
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
