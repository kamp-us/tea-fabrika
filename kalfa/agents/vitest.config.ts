import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

// The law of the pinned adapter reads this file from disk, so no import reaches it.
export default mergeConfig(base, {
  test: { forceRerunTriggers: ["**/claude/Containerfile"] },
});
