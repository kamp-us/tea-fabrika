// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. E1 runs the Ledger object's gateway, whose
// files reach the platform's module `cloudflare:workers`: Node has none, so it is aliased to the Ledger's own stand-in (ticket 2091).
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  resolve: {
    alias: {
      "cloudflare:workers": join(
        import.meta.dirname,
        "../ledger/src/cloudflare/workers.test-support.ts",
      ),
    },
  },
});
