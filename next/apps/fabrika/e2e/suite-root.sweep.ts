// The suite root's sweep: it ends the processes fixtures noted under a suite root, then removes the root.
// Main Vitest runs it from `suite-root.global-setup.ts`, inside an `exit` listener, so it is synchronous:
// no promise settles there.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/** How long a noted process gets to end on SIGTERM before it is sent SIGKILL. dev.ts force-ends its
 *  own child group 3 s after SIGTERM, so this is above that. */
export const GRACE = 5_000;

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

/** Whether `pid` names a running process: one this process may signal, or one it may not (EPERM). */
export const alive = (pid: number) => {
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
