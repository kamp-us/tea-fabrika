// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. Node has no `cloudflare:workers`, the
// platform's module the Ledger object's class extends, so it is aliased to the package's own stand-in (ticket 3221).
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  resolve: {
    alias: {
      "cloudflare:workers": join(import.meta.dirname, "src/cloudflare/workers.test-support.ts"),
    },
  },
});
