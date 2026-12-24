// The product's Ledger, read from its source as it is, on the lab's own Effect. Nothing in the product is changed.
//   cd lab && npx vitest run --config redteam/eventlog/ledger/vitest.config.ts
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const lab = fileURLToPath(new URL("../../../", import.meta.url));
const kalfa = fileURLToPath(new URL("../../../../kalfa/", import.meta.url));

export default defineConfig({
  root: lab,
  server: { fs: { allow: [lab, kalfa] } },
  plugins: [
    {
      name: "the lab's own effect for the product's source",
      enforce: "pre",
      resolveId(id, importer) {
        return /^effect(\/|$)/.test(id) && importer?.startsWith(kalfa) ? this.resolve(id, `${lab}package.json`) : undefined;
      },
    },
  ],
  resolve: {
    alias: [
      { find: /^@kalfa\/diagnostics\/(.+)$/, replacement: `${kalfa}diagnostics/src/$1.ts` },
      { find: /^@kalfa\/ledger$/, replacement: `${kalfa}ledger/src/index.ts` },
      { find: /^@kalfa\/ledger\/sqlite$/, replacement: `${kalfa}ledger/src/SqliteLedger.ts` },
      { find: /^@kalfa\/ledger\/memory$/, replacement: `${kalfa}ledger/src/MemoryLedger.ts` },
      { find: /^fast-sha256$/, replacement: `${lab}redteam/eventlog/ledger/sha256.ts` },
    ],
  },
  test: { include: ["redteam/eventlog/ledger/*.ledger.ts"], testTimeout: 60_000 },
});
