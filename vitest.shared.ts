// What every Vitest config in the repo shares: the root's and each package's own (a package merges it with `mergeConfig`).
// It is in turbo.json's `globalDependencies`, since a change here changes every test. Importing it runs nothing.
import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // The root's own setup (scripts/vitest.setup.ts: the fabrika app's home). The path is absolute, so a package's
    // config, whose root is its own folder, reaches the same file. It takes nothing from the test base
    // (@kalfa/quality/vitest), which a package merges itself.
    setupFiles: [join(import.meta.dirname, "scripts/vitest.setup.ts")],
    // One time limit for every test, chosen from measured times, not vitest's 5 s default,
    // which turned main red 6 times for slow tests and found no bug (experiment 125).
    // Measured on 2026-10-24: the slowest test in 128 CI runs took 17.9 s (60 s is 3.3 times
    // that); with two whole suites side by side on one laptop, the slowest took 28.4 s (60 s
    // is 2.1 times that). A test does not set its own limit to get room on a busy machine; if
    // tests grow slower, measure again and change this number.
    testTimeout: 60_000,
    // The same limit for a `beforeAll` or `afterAll`, for the same reason, not vitest's 10 s
    // default, which failed a git set-up on CI once with no bug (code-host-local). A hook is
    // set-up for its tests, so it gets their limit. Measured on 2026-10-24 with three whole
    // suites side by side: no file's hooks took more than 1.5 s in all.
    hookTimeout: 60_000,
    // A package's own run (its `test` script, turbo's `test` task) also writes a JSON report beside it, which the
    // turbo job's fast-times step tables on every run and turbo caches with the task (turbo.json's `outputs`). The root
    // config takes only the setup file and the time limits, so a root run reports as before.
    reporters: ["default", "json"],
    outputFile: { json: ".turbo/test-report.json" },
  },
});
