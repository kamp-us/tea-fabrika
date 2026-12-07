// Frozen's Vitest config: every test file runs in a fresh home (`vitest.setup.ts`). No CI job runs it; it is for the
// laptop. Many of these tests start real processes, so run them by file path, one at a time.
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./vitest.global-setup.ts"],
    setupFiles: ["./vitest.setup.ts"],
    include: ["vitest.setup.test.ts", "{apps,packages,programs}/*/src/**/*.test.ts"],
    // `fixtures/` holds toy repos whose tests are their subject, not this workspace's tests.
    exclude: [...configDefaults.exclude, "**/fixtures/**", "**/dist/**"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
