// @tea-fabrika/skill-step-commit's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, so a root `--changed` still runs
// them, and its `tooling` project keeps only the whole-repo tests here (repo-wide.ts), which this config leaves out.
import { base } from "@kalfa/quality/vitest";
import { defineConfig, mergeConfig } from "vitest/config";
import { REPO_WIDE } from "./repo-wide.ts";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      name: "@tea-fabrika/skill-step-commit",
      include: ["**/*.test.ts"],
      // This package's run writes a JSON report beside it, which the turbo job's fast-times step tables and turbo
      // caches with the task (turbo.json's `outputs`).
      reporters: ["default", "json"],
      outputFile: { json: ".turbo/test-report.json" },
      exclude: ["**/node_modules/**", "**/fixtures/**", "**/*.integration.test.ts", ...REPO_WIDE],
    },
  }),
);
