/** Runs any of this folder's or the builder's tests with the patched kernel in place of the builder's. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const fixed = fileURLToPath(new URL("./kalfa/", import.meta.url));
export default defineConfig({
  root: fileURLToPath(new URL("../../../", import.meta.url)),
  plugins: [
    {
      name: "patched-kernel",
      enforce: "pre",
      resolveId(source, importer) {
        const at = source.match(/(?:^|\/)kalfa\/([A-Za-z]+\.ts)$/);
        return at !== null && importer !== undefined && !importer.startsWith(fixed) ? fixed + at[1] : undefined;
      },
    },
  ],
  test: { include: ["**/*.test.ts"], exclude: ["**/node_modules/**"], testTimeout: 20_000 },
});
