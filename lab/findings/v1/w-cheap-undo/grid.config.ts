/** Runs the measurements of this folder alone. */
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  test: { include: [process.env.PARTS ? `parts/${process.env.PARTS}.test.ts` : "test/*.test.ts"] },
});
