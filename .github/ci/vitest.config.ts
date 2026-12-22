// The shared test settings (@kalfa/quality/vitest), whose exclude leaves integration laws out (ticket 3275). Its laws
// start the folder's scripts and read its settings, the workflow files and every tracked oxlint config.
// A change to any of these files runs every test here.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { defineConfig } from "vitest/config";

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    forceRerunTriggers: [
      ...(base.test?.forceRerunTriggers ?? []),
      join(import.meta.dirname, "*.json"),
      join(import.meta.dirname, "..", "workflows", "*.yaml"),
      "**/.oxlintrc.json",
    ],
  },
});
