// The root's Vitest config. Each workspace package runs its own tests with its own config (its `test` script, turbo's
// `test` task); the root lists them as projects, so `vitest run <path>` from here runs any test with its package's
// settings. One project is the root's own: `repo`, the tests that read the whole repository (`*.repo.test.ts`,
// wherever they live), which `pnpm check` runs as turbo's `//#check`, replayed from the cache unless one of its
// `inputs` in turbo.json changes. Today's frozen version has its own workspace and Vitest config (`frozen/`, 3519),
// and this one never reads it. Stryker reads this config without its projects (the mutation skill's run.sh), with the
// test files it names.
import { configDefaults, defineConfig } from "vitest/config";

import { base } from "./kalfa/quality/src/vitest/index.ts";

// The base's reporters are a package run's; a run from here prints to the console alone, as Vitest's default. Its
// changed-tests setting is a package run's too: the `repo` project reads the whole repository with `fs`, which no import
// graph reaches, and Stryker reads this config.
const {
  reporters: _reporters,
  outputFile: _outputFile,
  changed: _changed,
  passWithNoTests: _passWithNoTests,
  ...shared
} = base.test ?? {};

export default defineConfig({
  test: {
    ...shared,
    // `fixtures/` holds toy repos whose tests are their subject, not this repo's tests. `frozen/` is its own workspace.
    // `.claude/skills` links to `.agents/skills`. `.stryker-tmp/` is Stryker's backup copy of the files it mutates in
    // place.
    exclude: [
      ...configDefaults.exclude,
      "**/fixtures/**",
      "**/dist/**",
      "frozen/**",
      ".claude/**",
      ".stryker-tmp/**",
    ],
    projects: [
      "{kalfa,fabrika/packages,fabrika/programs,fabrika/apps}/*/vitest.config.ts",
      // The effect low end, one folder per version (kalfa/effect-peers/<X.Y.0>).
      "kalfa/effect-peers/*/vitest.config.ts",
      "fabrikalfa/*/vitest.config.ts",
      "{.github/ci,scripts}/vitest.config.ts",
      { extends: true, test: { name: "repo", include: ["**/*.repo.test.{ts,tsx}"] } },
    ],
  },
});
