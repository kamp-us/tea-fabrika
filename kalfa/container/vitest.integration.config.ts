import { integration } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

import config from "./vitest.config.ts";

// Each test file builds the one test image. Docker puts the time of a build into the image unless told not to, so a file
// that starts late would put another image under the name, while the laws of the others still ask for the first.
export default mergeConfig(integration(config), {
  test: { env: { BUILDX_NO_DEFAULT_ATTESTATIONS: "1" } },
});
