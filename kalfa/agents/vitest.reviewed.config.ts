import { defineConfig } from "vitest/config";

// The laws of the safeguard for a run on a given image, by hand alone. No script, no CI job and no other config takes them:
//   pnpm --dir kalfa/agents exec vitest run --config vitest.reviewed.config.ts
export default defineConfig({
  test: { include: ["src/ClaudeReviewed.laws.test-support.ts"], testTimeout: 60_000 },
});
