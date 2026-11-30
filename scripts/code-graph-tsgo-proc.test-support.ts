// The /proc readers the tsgo-exit laws (ticket 2758) share: find a test's own tsgo server by a string in its command
// line, and wait for a killed process to become a zombie without letting Node's event loop turn. Linux only, as
// the laws that use them are.
import { readdirSync, readFileSync } from "node:fs";

const pause = new Int32Array(new SharedArrayBuffer(4));

/** The text of a file under /proc, or undefined once the process is gone. */
const procText = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
};

/** The pids of every process whose command line holds `needle`. */
export const pidsWith = (needle: string): ReadonlyArray<number> =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .filter((name) => procText(`/proc/${name}/cmdline`)?.split("\0").includes(needle) === true)
    .map(Number);

/** A process's state letter from /proc/<pid>/stat (`Z` for a zombie), or undefined once it is reaped. */
export const stateOf = (pid: number): string | undefined => {
  const stat = procText(`/proc/${pid}/stat`);
  // The name sits in parentheses and may hold spaces, so the state is the first field after the last `)`.
  return stat === undefined ? undefined : stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0];
};

/** Blocks, with no turn of the event loop, until `pid` is a zombie; throws after 5 s. */
export const waitForZombie = (pid: number): void => {
  const deadline = Date.now() + 5000;

  while (stateOf(pid) !== "Z") {
    if (Date.now() > deadline) {
      throw new Error(`process ${pid} is not a zombie after 5 s (state ${stateOf(pid) ?? "gone"})`);
    }

    Atomics.wait(pause, 0, 0, 5);
  }
};
