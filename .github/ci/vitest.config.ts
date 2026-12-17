// The shared test settings (@kalfa/quality/vitest), whose exclude leaves integration laws out (ticket 3275); this
// package has none. Its laws start the folder's scripts and read its settings as files, which no import reaches, so a
// change to one runs every test here.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    forceRerunTriggers: [
      ...(base.test?.forceRerunTriggers ?? []),
      ...["*.sh", "*.mjs", "*.json"].map((glob) => join(import.meta.dirname, glob)),
    ],
  },
});
