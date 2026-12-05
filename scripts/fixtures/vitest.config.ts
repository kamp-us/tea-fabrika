// TH3's child run (testhome.test.ts): wired as the root config is, the shared base and then `scripts/vitest.setup.ts`,
// with the console reporter only, so a run writes no report. It copies the root's wiring rather than reading it, so an
// edit to the root config's `setupFiles` is not held here. The fixture file names keep them out of every other run.
import { join } from "node:path";
import { base } from "@kalfa/quality/vitest";
import { defineConfig } from "vitest/config";

// A fixture run is the subject of a test, so it runs every fixture it names, never only the changed ones.
const { outputFile: _report, reporters: _reporters, changed: _changed, passWithNoTests: _passWithNoTests, ...shared } = base.test ?? {};

export default defineConfig({
  test: {
    ...shared,
    setupFiles: [...[base.test?.setupFiles ?? []].flat(), join(import.meta.dirname, "..", "vitest.setup.ts")],
    root: join(import.meta.dirname, ".."),
    include: ["fixtures/*.fixture.ts"],
    reporters: ["default"],
  },
});
