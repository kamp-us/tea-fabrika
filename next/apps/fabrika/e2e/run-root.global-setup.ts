// Run root: the one temp folder main Vitest makes for a test run. Fixtures make their homes inside it
// and note their child processes there (`run-root.test-support.ts`). When main Vitest exits, by a
// plain end or a signal, it ends those processes and removes the folder.
// Avoid: scratch dir, temp root, workspace, sandbox.
//
// This file runs in main Vitest, never in a worker, as the package config's globalSetup. Since
// vitest 5.1.1 a worker is sent SIGKILL once main is gone, so nothing in the worker can clean up
// after an interruption: main, the process that outlives it, owns the cleanup. Vitest skips a
// globalSetup's teardown on SIGINT and SIGTERM (it ends main through `process.exit()` without
// closing), but Node runs `exit` listeners on `process.exit()`, so the sweep is also one of those.
// That is why the sweep is synchronous: no promise settles inside an `exit` listener.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    readonly runRoot: string;
  }
}

/** How long a noted process gets to end on SIGTERM before it is sent SIGKILL. dev.ts force-ends its
 *  own child group 3 s after SIGTERM, so this is above that. */
const GRACE = 5_000;

/** The pids noted under `root`: none when the root or its `pids` folder is gone. */
const noted = (root: string) => {
  try {
    return readdirSync(join(root, "pids"))
      .map(Number)
      .filter((pid) => Number.isSafeInteger(pid) && pid > 0);
  } catch {
    return [];
  }
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    // SAFETY: process.kill throws Node's system error, an ErrnoException that carries `code`.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

const signal = (pids: ReadonlyArray<number>, name: NodeJS.Signals) => {
  for (const pid of pids) {
    try {
      process.kill(pid, name);
    } catch {
      /* it already ended */
    }
  }
};

/** Sleeps this thread. Allowed on Node's main thread, and the only wait an `exit` listener has. */
const nap = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Ends every process noted under `root` (SIGTERM, then SIGKILL for any still running after `grace`
 *  ms), and only then removes `root`, so a process on its way out cannot write into a removed home.
 *  Synchronous, and safe to call again: a second call finds nothing. */
export const sweep = (root: string, grace: number = GRACE): void => {
  const pids = noted(root);
  signal(pids, "SIGTERM");
  const deadline = performance.now() + grace;

  while (pids.some(alive) && performance.now() < deadline) {
    nap(50);
  }

  signal(pids.filter(alive), "SIGKILL");
  rmSync(root, { recursive: true, force: true });
};

/** Makes this run's root, hands it to every worker, and sweeps it on main's `exit` and as teardown. */
export default function setup(project: TestProject) {
  const root = mkdtempSync("/tmp/e2e.");
  project.provide("runRoot", root);
  const onExit = () => sweep(root);
  process.on("exit", onExit);

  return () => {
    process.off("exit", onExit);
    sweep(root);
  };
}
