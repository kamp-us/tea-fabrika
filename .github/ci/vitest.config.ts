// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. This
// package has no `test:integration` script: its one integration law, config.integration.test.ts, runs config.mjs as a
// Node process on temp files and is part of its plain run on every pull request. So this config keeps Vitest's own
// exclude in place of the base's, which leaves integration laws out (ticket 3275). Its laws start the folder's scripts
// and read its settings as files, which no import reaches, so a change to one runs every test here.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    exclude: configDefaults.exclude,
    forceRerunTriggers: [
      ...(base.test?.forceRerunTriggers ?? []),
      ...["*.sh", "*.mjs", "*.json"].map((glob) => join(import.meta.dirname, glob)),
    ],
  },
});
