// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. Node has no `cloudflare:workers`, the
// platform's module `@kalfa/ledger/cloudflare` extends, so it is aliased to the package's own stand-in (ticket 3221).
// Its settings laws read `.fabrikalfa/` from disk, which no import reaches, so a change there runs every test here.
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  resolve: {
    alias: { "cloudflare:workers": join(import.meta.dirname, "src/workers.test-support.ts") },
  },
  test: {
    forceRerunTriggers: [
      join(import.meta.dirname, ".fabrikalfa/**"),
      join(import.meta.dirname, "../../.kalfa/packs/**"),
    ],
  },
});
