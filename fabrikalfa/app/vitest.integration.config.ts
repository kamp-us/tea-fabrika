// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` runs them (ticket 3275): CI's scheduled integration leg, and the merge
// queue when a change reaches this package (ticket 4359).
import { integration } from "@kalfa/quality/vitest";

import config from "./vitest.config.ts";

export default integration(config);
