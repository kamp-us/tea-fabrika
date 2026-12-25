/** Runs the library's own tests with the mended copy in the library's place. */
import { fileURLToPath } from "node:url";

import { defineConfig, mergeConfig } from "vitest/config";

import base from "../../../vitest.config.ts";

export default mergeConfig(
  base,
  defineConfig({
    root: fileURLToPath(new URL("../../..", import.meta.url)),
    resolve: {
      alias: [
        {
          find: /^.*\/lib\/Scoped\.ts$/,
          replacement: fileURLToPath(new URL("./ScopedMended.ts", import.meta.url)),
        },
      ],
    },
  }),
);
