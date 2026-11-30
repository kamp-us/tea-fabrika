// The shared test settings (@kalfa/quality/vitest), and Vitest's own include: every test file in this package. Main
// Vitest also makes the run root (e2e/run-root.global-setup.ts), the folder the fixtures' temp homes live in. Its path
// is absolute, so L16's child, a run rooted at e2e/ that names this config, reaches the same file.
import { join } from "node:path";
import { base } from "@kalfa/quality/vitest";
import { mergeConfig } from "vitest/config";

export default mergeConfig(base, {
  test: { globalSetup: [join(import.meta.dirname, "e2e/run-root.global-setup.ts")] },
});
