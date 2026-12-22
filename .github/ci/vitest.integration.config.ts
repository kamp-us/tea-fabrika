// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` (CI's scheduled integration leg) runs them (ticket 3275).
import { integration } from "@kalfa/quality/vitest";

import config from "./vitest.config.ts";

export default integration(config);
