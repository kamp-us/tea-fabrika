// The integration laws alone: the package's own config with only `*.integration.test.*` included. The default config
// leaves them out, so only `test:integration` (CI's scheduled integration leg) runs them (ticket 3275). They are more
// than one project, because Vitest runs a project's own setup only when one of its files was asked for: the laws that run
// this app's built `kalfa` share one build (ticket 4387), and the others share one compiled pack (ticket 4359).
// Turbo runs them as two tasks, so they need not wait for a whole free machine at the end of CI's leg (ticket 4682). The
// first task runs the project `pack A-E`, and the second every project but that one, so a new project or file is in
// exactly one of them (scripts/integration-halves.integration.test.ts). The letter made the halves about even by the file times of 24 December.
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
/** The laws that load the compiled pack, less the files with these names. */
const pack = (name: string, others: string) => {
  const own = project(name, "Packs.setup.test-support.ts");
  const exclude = [...(own.test?.exclude ?? []), ...built, `**/${others}*.test.*`];
  // `extends: false`: each project is whole already, and Vitest would join these lists with the ones below.
  return { ...own, extends: false as const, test: { ...own.test, exclude } };
};
const command = project("built kalfa", "Kalfa.setup.test-support.ts");

export default defineConfig({
  ...laws,
  test: {
    ...laws.test,
    projects: [
      pack("pack A-E", "[!A-E]"),
      pack("pack others", "[A-E]"),
      { ...command, extends: false, test: { ...command.test, include: built } },
    ],
  },
});
