// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` runs them (ticket 3275): CI's scheduled integration leg, and a pull request
// or a merge queue group that reaches this package (tickets 4115 and 4359). Every file runs each time and an empty run
// fails, whatever the change: these laws start the command, the mini and the builds as processes, and Vitest's
// changed-file filter follows only imports.
// The run also fails when a test adds or removes an entry in this package's installed files (ticket 4266).
import { join } from "node:path";

import { integration } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

import config from "./vitest.config.ts";

export default mergeConfig(integration(config), {
  test: {
    changed: false,
    passWithNoTests: false,
    globalSetup: [join(import.meta.dirname, "src/InstalledFolder.test-support.ts")],
  },
});
