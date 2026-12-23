import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

// The law of the pinned adapter reads these files from disk, so no import reaches them.
export default mergeConfig(base, {
  test: { forceRerunTriggers: ["**/claude/{Containerfile,package-lock.json}"] },
});
