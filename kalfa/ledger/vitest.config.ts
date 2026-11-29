// @kalfa/ledger's own tests, run by its `test` script (turbo's `test` task) from this folder: the plain tests only, as a
// pull request runs them. The root config lists this file as a project of its own, and its `next` project leaves this
// folder out, so a root `--changed` still runs these tests and `--project next` does not.
// It takes the test base (a fresh home, one seed for both engines, the time limits) from @kalfa/quality/vitest, its
// one dev edge to another kalfa package, and the repo's package-run report from vitest.shared.ts.
import { base } from "@kalfa/quality/vitest";
import shared from "tea-fabrika/vitest.shared.ts";
import { defineConfig, mergeConfig } from "vitest/config";

export default mergeConfig(
  mergeConfig(base, shared),
  defineConfig({
    test: {
      name: "@kalfa/ledger",
      include: ["src/**/*.test.{ts,tsx}"],
      exclude: ["**/node_modules/**", "**/dist/**", "**/*.integration.test.{ts,tsx}", "**/*.visual.test.{ts,tsx}"],
    },
  }),
);
