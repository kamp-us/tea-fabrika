import { join } from "node:path";

import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  resolve: {
    alias: {
      "cloudflare:workers": join(import.meta.dirname, "src/workers.test-support.ts"),
    },
  },
  test: { server: { deps: { inline: ["@demlik/tea"] } } },
});
