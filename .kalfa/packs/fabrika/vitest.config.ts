import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: { forceRerunTriggers: ["**/*.fab", "**/*.fab.ts", "**/role-briefs/*.md"] },
});
