// The child runs of FH4 (Home.integration.test.ts), RF3 and RF4 (RunFolder.integration.test.ts) and K1
// (FirstFailure.integration.test.ts, which names its own reporter): the shared base's test settings and the fixture
// files, from the package's folder, with the console reporter only, so a run writes no report. Each law names its fixtures
// as a filter. Their file names keep them out of the package's own test runs.
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { base } from "../Base.ts";

// A fixture run is the subject of a test, so it runs every fixture it names, never only the changed ones.
const { outputFile: _report, changed: _changed, passWithNoTests: _passWithNoTests, ...shared } = base.test ?? {};

export default defineConfig({
  test: {
    ...shared,
    root: join(import.meta.dirname, "..", "..", ".."),
    include: ["src/vitest/fixtures/*.fixture.ts"],
    reporters: ["default"],
  },
});
