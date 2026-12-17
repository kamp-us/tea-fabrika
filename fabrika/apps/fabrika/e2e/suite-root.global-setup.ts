// Suite root: the one temp folder a main Vitest process makes when it starts. Fixtures make their homes inside it
// and note their child processes there (`suite-root.test-support.ts`). When main Vitest exits, by a
// plain end or a signal, it ends those processes and removes the folder.
// Avoid: run root (a run is an agent run here), scratch dir, temp root, workspace, sandbox.
//
// This file runs in main Vitest, never in a worker, as the package config's globalSetup. Since
// vitest 5.1.1 a worker is sent SIGKILL once main is gone, so nothing in the worker can clean up
// after an interruption: main, the process that outlives it, owns the cleanup. Vitest skips a
// globalSetup's teardown on SIGINT and SIGTERM (it ends main through `process.exit()` without
// closing), but Node runs `exit` listeners on `process.exit()`, so the sweep is also one of those.
import { mkdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";

import type { TestProject } from "vitest/node";

import { sweep } from "./suite-root.sweep.ts";

declare module "vitest" {
  export interface ProvidedContext {
    readonly suiteRoot: string;
  }
}

/** Makes this process's suite root, hands it to every worker, and sweeps it on main's `exit` and as teardown. */
const setup = (project: Pick<TestProject, "provide">) => {
  const root = mkdtempSync("/tmp/e2e.");
  // Made once, here: a note after the sweep then fails, and never brings a swept root back.
  mkdirSync(join(root, "pids"));
  project.provide("suiteRoot", root);
  const onExit = () => sweep(root);
  process.on("exit", onExit);

  return () => {
    process.off("exit", onExit);
    sweep(root);
  };
};

export default setup;
