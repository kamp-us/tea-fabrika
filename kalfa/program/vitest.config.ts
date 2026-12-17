// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. tea
// comes from npm and imports `effect` itself, so it is inlined: Vite, not Node, loads it and its `effect` import
// resolves as the package's does: on the low-end run (kalfa/effect-peers), which extends this file, that is the low
// end's copy, not a second effect. Node has no `cloudflare:workers`, the platform's module the runner object's class
// extends (and the Ledger object's, which the runner imports), so it is aliased to the package's own stand-in (ticket
// 2146).
import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  resolve: {
    alias: {
      "cloudflare:workers": join(import.meta.dirname, "src/cloudflare/workers.test-support.ts"),
    },
  },
  test: { server: { deps: { inline: ["@demlik/tea"] } } },
});
