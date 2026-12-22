// The shared test settings (@kalfa/quality/vitest), whose exclude leaves integration laws out (ticket 3275). Its laws
// start the folder's scripts and read its settings and check.yaml as files, and the oxlint law reads every tracked
// oxlint config and the old tree's views. No import reaches those, so a change to one runs every test here.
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
      join(import.meta.dirname, "..", "workflows", "check.yaml"),
      "**/.oxlintrc.json",
      "**/fabrika/**/*.tsx",
    ],
  },
});
