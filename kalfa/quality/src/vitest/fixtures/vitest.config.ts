// The child runs of FH4 (Home.integration.test.ts) and RF3 and RF4 (RunFolder.integration.test.ts): the shared base's
// test settings and the fixture files, from the package's folder, with the console reporter only, so a run writes no
// report. Each law names its fixtures as a filter. Their file names keep them out of the package's own test runs.
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { base } from "../Base.ts";

const { outputFile: _report, ...shared } = base.test ?? {};

export default defineConfig({
  test: {
    ...shared,
    root: join(import.meta.dirname, "..", "..", ".."),
    include: ["src/vitest/fixtures/*.fixture.ts"],
    reporters: ["default"],
  },
});
