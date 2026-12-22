/**
 * A `globalSetup` file of the integration run. It fails the run when an entry came or went at the top of this package's
 * `node_modules`, even one that is gone again: the host refuses to open while its installed files change, so one test
 * that writes there fails whichever others open the host at that moment (ticket 4266). A write deeper down is not seen.
 */
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

const installed = join(import.meta.dirname, "..", "node_modules");
const changedAt = () => statSync(installed, { bigint: true }).mtimeNs;

export const setup = (project: TestProject): (() => void) => {
  // Vitest writes its results here before the teardown. Made now, a first run adds nothing later.
  mkdirSync(project.vite.config.cacheDir, { recursive: true });
  const before = changedAt();

  return () => {
    if (changedAt() !== before)
      throw new Error(
        `An entry came or went in ${installed} during this run. A test makes its files in a temporary folder outside the package.`,
      );
  };
};
