/**
 * Runs the library's own tests against a copy of it. Every import of `findings/edits/lib/Scoped.ts` is sent to the
 * copy named by `CURE` (a file in `lib/`), so the tests and the pages they use are the originals, unchanged.
 */
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const original = fileURLToPath(new URL("../../edits/lib/Scoped.ts", import.meta.url));
const copy = fileURLToPath(new URL(`./lib/${process.env.CURE ?? "Keyed"}.ts`, import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL("../../..", import.meta.url)),
  plugins: [
    {
      name: "swap-the-library",
      enforce: "pre",
      async resolveId(source, importer, options) {
        const found = await this.resolve(source, importer, { ...options, skipSelf: true });
        return found?.id === original ? copy : null;
      },
    },
  ],
  test: {
    include: [
      "findings/edits/test/*.test.ts",
      "findings/v1/test/notes.test.ts",
      "findings/v1/test/identity.test.ts",
    ],
    testTimeout: 20_000,
  },
});
