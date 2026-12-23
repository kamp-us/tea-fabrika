// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` runs them (ticket 3275): CI's scheduled integration leg, and the merge
// queue when a change reaches this package (ticket 4359). The pack is compiled once, before them.
import { join } from "node:path";

import { integration } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

import config from "./vitest.config.ts";

export default integration(
  mergeConfig(config, {
    test: { globalSetup: [join(import.meta.dirname, "src/Packs.setup.test-support.ts")] },
  }),
);
