import { defineConfig, mergeConfig } from "vitest/config";
// What every package's own Vitest config in this repo shares (a package merges it with `mergeConfig`): the shared base
// from @kalfa/quality/vitest (a fresh home, one seed for both property engines, one time limit for every test and
// hook; decisions 0098 and 0047), and this repo's package-run report. It is in turbo.json's `globalDependencies`, since
// a change here changes every test. Importing it runs nothing.
// The base by path, on purpose: the root package.json names no workspace package, so a change to @kalfa/quality
// never enters turbo's global hash (monorepo M3).
import { base } from "./kalfa/quality/src/vitest/index.ts";

export default mergeConfig(
  base,
  defineConfig({
    test: {
      // A package's own run (its `test` script, turbo's `test` task) also writes a JSON report beside it, which the
      // turbo job's fast-times step tables on every run and turbo caches with the task (turbo.json's `outputs`). The
      // root config takes only the base, so a root run reports as before.
      reporters: ["default", "json"],
      outputFile: { json: ".turbo/test-report.json" },
    },
  }),
);
