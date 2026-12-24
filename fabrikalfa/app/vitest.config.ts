// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package.
// Its settings laws read `.fabrikalfa/` from disk, which no import reaches, so a change there runs every test here.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: {
    forceRerunTriggers: [
      join(import.meta.dirname, ".fabrikalfa/**"),
      join(import.meta.dirname, "../../.kalfa/kalfa.toml"),
      join(import.meta.dirname, "../../.kalfa/packs/**"),
    ],
  },
});
