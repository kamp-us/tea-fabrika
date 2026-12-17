// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out. This package's one integration law is the owner's GitHub App try, run by hand with this config; it
// has no `test:integration` script, so CI never runs it (ticket 3275).
import { integration } from "@kalfa/quality/vitest";

import config from "./vitest.config.ts";

export default integration(config);
