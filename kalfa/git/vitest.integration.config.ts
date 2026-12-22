import { integration } from "@kalfa/quality/vitest";

import pkg from "./package.json" with { type: "json" };
import config from "./vitest.config.ts";

const comparison = "src/ProcessRepository.integration.test.ts";
const reuse = "test:integration:reuse";

// Only the split Turbo graph passes the flag. If this package drops the sibling script,
// the ordinary task takes back the comparison too. Every new file runs fresh.
const select = () => {
  const all = integration(config);

  if (process.env.npm_lifecycle_event === reuse) {
    return {
      ...all,
      test: {
        ...all.test,
        include: [comparison],
        outputFile: { json: ".turbo/integration-reuse.json" },
      },
    };
  }

  if (
    process.env.npm_lifecycle_event === "test:integration" &&
    process.env.TURBO_HASH &&
    process.env.INTEGRATION_REMAINDER === "1" &&
    pkg.scripts[reuse]
  ) {
    return {
      ...all,
      test: { ...all.test, exclude: [...(all.test?.exclude ?? []), comparison] },
    };
  }

  return all;
};

export default select();
