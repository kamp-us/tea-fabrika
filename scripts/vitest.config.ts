// @tea-fabrika/scripts's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, so a root `--changed` still runs
// them, and its `tooling` project keeps only the whole-repo tests here (vitest.repo.ts), which this config leaves out.
// It imports the root's shared settings by path, not by the `tea-fabrika` package: the root depends on this package,
// so an edge back would be a cycle.
import { defineConfig, mergeConfig } from "vitest/config";
import { repoWide } from "../vitest.repo.ts";
import shared from "../vitest.shared.ts";

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      name: "@tea-fabrika/scripts",
      include: ["*.test.ts"],
      exclude: ["**/node_modules/**", "**/fixtures/**", "**/*.integration.test.ts", ...repoWide("scripts")],
    },
  }),
);
