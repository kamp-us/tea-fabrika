// The shared default, and the package's own docs, which its package laws read from disk.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: {
    forceRerunTriggers: [
      join(import.meta.dirname, "README.md"),
      join(import.meta.dirname, "docs/**"),
    ],
  },
});
