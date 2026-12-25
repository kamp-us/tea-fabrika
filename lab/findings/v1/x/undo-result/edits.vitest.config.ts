/** Runs the Undo tests of `findings/edits/` with this folder's copy of `Scoped.ts` in place of the library. */
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const copy = fileURLToPath(new URL("./Scoped.ts", import.meta.url));
export default defineConfig({
  plugins: [
    {
      name: "scoped-copy",
      enforce: "pre",
      resolveId(source, importer) {
        if (importer === undefined || importer === copy) return;
        if (source.endsWith("lib/Scoped.ts")) {
          console.log(`swapped Scoped.ts for ${importer.split("/findings/")[1]}`);
          return copy;
        }
      },
    },
  ],
  test: { include: ["findings/edits/**/*.test.ts"], testTimeout: 20_000 },
});
