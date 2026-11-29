// The shared test base (@kalfa/quality/vitest): a fresh home, one seed for both property engines, one time limit for
// every test and hook.
import { base } from "@kalfa/quality/vitest";
// @kalfa/diagnostics's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, and its `next` project leaves this
// folder out, so a root `--changed` still runs these tests and `--project next` does not.
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      name: "@kalfa/diagnostics",
      include: ["src/**/*.test.{ts,tsx}"],
      exclude: ["**/node_modules/**", "**/dist/**", "**/*.integration.test.{ts,tsx}", "**/*.visual.test.{ts,tsx}"],
    },
  }),
);
