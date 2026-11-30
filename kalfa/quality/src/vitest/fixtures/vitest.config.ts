// FH4's own run (Home.integration.test.ts): the shared base's test settings and one fixture file, from the package's
// folder, with the console reporter only, so the run writes no report. Its file names keep it out of the package's
// own test runs.
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { base } from "../Base.ts";

const { outputFile: _report, ...shared } = base.test ?? {};

export default defineConfig({
  test: {
    ...shared,
    root: join(import.meta.dirname, "..", "..", ".."),
    include: ["src/vitest/fixtures/browsers.fixture.ts"],
    reporters: ["default"],
  },
});
