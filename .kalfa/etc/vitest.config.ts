// A law reads the project's own settings file, which no import reaches, so a change there runs these tests.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: { forceRerunTriggers: [join(import.meta.dirname, "../kalfa.toml")] },
});
