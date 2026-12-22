// The shared test settings. The tests also read the token files, the stylesheet, the fixtures and the root stylelint
// config from disk, which no import reaches, so a change to one runs every test here.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: {
    forceRerunTriggers: [
      join(import.meta.dirname, "tokens/**"),
      join(import.meta.dirname, "src/**"),
      join(import.meta.dirname, "../../stylelint.config.ts"),
    ],
  },
});
