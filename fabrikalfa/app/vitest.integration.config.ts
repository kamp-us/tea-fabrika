// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` (CI's scheduled integration leg) runs them (ticket 3275). They are two
// projects, because Vitest runs a project's own setup only when one of its files was asked for: the laws that run this
// app's built `kalfa` share one build (ticket 4387), and the others share one compiled pack (ticket 4359).
import { join } from "node:path";

import { integration } from "@kalfa/quality/vitest";
import { defineConfig, mergeConfig, type ViteUserConfig } from "vitest/config";

import config from "./vitest.config.ts";

const laws = integration(config);
const built = ["src/Programs.integration.test.ts", "src/Summon.integration.test.ts"];
const project = (name: string, setup: string): ViteUserConfig =>
  mergeConfig(laws, {
    test: { name, globalSetup: [join(import.meta.dirname, "src", setup)] },
  });
const pack = project("pack", "Packs.setup.test-support.ts");
const command = project("built kalfa", "Kalfa.setup.test-support.ts");

export default defineConfig({
  ...laws,
  test: {
    ...laws.test,
    // `extends: false`: each project is whole already, and Vitest would join these lists with the ones above.
    projects: [
      {
        ...pack,
        extends: false,
        test: { ...pack.test, exclude: [...(pack.test?.exclude ?? []), ...built] },
      },
      { ...command, extends: false, test: { ...command.test, include: built } },
    ],
  },
});
