import { integration } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

import config from "./vitest.config.ts";

// As in `kalfa/container`: two builds of the test image give the same image, so a second run beside this one does not take
// the image away from its laws.
export default mergeConfig(integration(config), {
  test: { env: { BUILDX_NO_DEFAULT_ATTESTATIONS: "1" } },
});
