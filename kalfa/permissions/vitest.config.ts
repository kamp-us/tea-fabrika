// @kalfa/permissions's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, and its `next` project leaves this
// folder out, so a root `--changed` still runs these tests and `--project next` does not.
import { defineConfig, mergeConfig } from "vitest/config";
// The shared settings by path, with no dependency on the root package: a link to the root in node_modules puts the whole
// repo under this folder and under every package that depends on this one, and the laws that walk a package folder
// (Package.test.ts) then walk all of it.
import shared from "../../vitest.shared.ts";

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      name: "@kalfa/permissions",
      include: ["src/**/*.test.{ts,tsx}"],
      exclude: ["**/node_modules/**", "**/dist/**", "**/*.integration.test.{ts,tsx}", "**/*.visual.test.{ts,tsx}"],
    },
  }),
);
