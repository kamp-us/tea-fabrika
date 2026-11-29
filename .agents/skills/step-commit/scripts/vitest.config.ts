import { repoWide } from "tea-fabrika/vitest.repo.ts";
import shared from "tea-fabrika/vitest.shared.ts";
// @tea-fabrika/skill-step-commit's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, so a root `--changed` still runs
// them, and its `tooling` project keeps only the whole-repo tests here (vitest.repo.ts), which this config leaves out.
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      name: "@tea-fabrika/skill-step-commit",
      include: ["**/*.test.ts"],
      exclude: [
        "**/node_modules/**",
        "**/fixtures/**",
        "**/*.integration.test.ts",
        ...repoWide(".agents/skills/step-commit/scripts"),
      ],
    },
  }),
);
