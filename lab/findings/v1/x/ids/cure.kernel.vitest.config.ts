/** Runs the same tests on the kernel copy with the cure: `Process.ts` of the lab kernel is swapped for `.cure/Process.ts`. */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

const here = dirname(fileURLToPath(import.meta.url));
const cured = join(here, ".cure/Process.ts");
export default defineConfig({
  plugins: [
    {
      name: "x-ids-cure",
      enforce: "pre",
      async resolveId(source, importer, options) {
        if (importer === undefined || importer === cured || !source.endsWith("Process.ts"))
          return null;
        const found = await this.resolve(source, importer, { ...options, skipSelf: true });
        return found?.id.endsWith("candidates/joined/kalfa/Process.ts") ? cured : null;
      },
    },
  ],
  test: { include: ["candidates/joined/**/*.test.ts"], testTimeout: 20_000 },
});
