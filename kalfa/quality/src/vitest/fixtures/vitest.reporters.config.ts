// The child run of R1 and R2 (Reporters.integration.test.ts): the shared base's test settings, its reporters included,
// on the one planted failure, from the package's folder. The law gives the JSON report's path on the command line.
import { join } from "node:path";
import { defineConfig } from "vitest/config";
import { base } from "../Base.ts";

// A fixture run is the subject of a test, so it runs the fixture it names, never only the changed ones.
const { outputFile: _report, changed: _changed, passWithNoTests: _passWithNoTests, ...shared } = base.test ?? {};

export default defineConfig({
  test: {
    ...shared,
    root: join(import.meta.dirname, "..", "..", ".."),
    include: ["src/vitest/fixtures/planted-failure.fixture.ts"],
  },
});
