// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` runs them (ticket 3275): CI's scheduled integration leg, and a pull request
// that reaches this package (ticket 4115). Every file runs each time and an empty run fails, whatever the change: these
// laws start the command, the mini and the builds as processes, and Vitest's changed-file filter follows only imports.
import { integration } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

import config from "./vitest.config.ts";

export default mergeConfig(integration(config), {
  test: { changed: false, passWithNoTests: false },
});
