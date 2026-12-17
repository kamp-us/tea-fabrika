// Runs once in main Vitest, never in a worker: makes the run folder every test home lives in, hands its path to the
// workers as `runFolder`, and removes it when the run ends.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** The run folder of this main Vitest process: every fresh home of the run is inside it. */
    readonly runFolder: string;
  }
}

export default function setup(project: Pick<TestProject, "provide">): () => void {
  const folder = mkdtempSync(join(tmpdir(), "vr-"));
  const remove = (): void => rmSync(folder, { recursive: true, force: true });
  // Vitest calls `process.exit()` on SIGINT and SIGTERM and skips the teardown below.
  process.once("exit", remove);
  project.provide("runFolder", folder);
  return remove;
}
