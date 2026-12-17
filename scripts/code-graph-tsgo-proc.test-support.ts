// The /proc readers the tsgo-exit laws (tickets 2758 and 2780) share: find a test's own tsgo server by a string in its
// command line, wait for a killed process to become a zombie without letting Node's event loop turn, and find, wait
// on and take the pipe fd numbers this process holds to that server. Linux only, as the laws that use them are.
import { closeSync, openSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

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

/** Where fd `fd` of process `pid` points (`pipe:[inode]` for a pipe), or undefined when that fd is not open. */
const linkOf = (pid: number | "self", fd: number): string | undefined => {
  try {
    return readlinkSync(`/proc/${pid}/fd/${fd}`);
  } catch {
    return undefined;
  }
};

/** One of this process's fds and what it pointed at when read. */
export interface HeldFd {
  readonly fd: number;
  readonly link: string;
}

/** Every open fd of this process and where it points. */
const fdsNow = (): ReadonlyArray<HeldFd> =>
  readdirSync("/proc/self/fd")
    .map(Number)
    .flatMap((fd) => {
      const link = linkOf("self", fd);
      return link === undefined ? [] : [{ fd, link }];
    });

/**
 * Runs `run`, which must not let the loop turn, and returns what it returned with the pipes and sockets it left open
 * in this process: for a spawned child with piped stdin and stdout, our end of each. Node on Linux makes these with
 * socketpair, whose two ends have different inodes, so they cannot be found from the child's side.
 */
export const pipesOpenedBy = <A>(
  run: () => A,
): { readonly value: A; readonly fds: ReadonlyArray<HeldFd> } => {
  const before = new Set(fdsNow().map(({ fd, link }) => `${fd} ${link}`));
  const value = run();
  const fds = fdsNow().filter(
    ({ fd, link }) => !before.has(`${fd} ${link}`) && /^(pipe|socket):/.test(link) && fd > 2,
  );

  return { value, fds };
};

/** Lets the loop turn, every 10 ms, until no fd in `fds` still points at its pipe; throws after 5 s. */
export const fdsClosed = async (fds: ReadonlyArray<HeldFd>): Promise<void> => {
  const deadline = Date.now() + 5000;
  const open = () => fds.filter(({ fd, link }) => linkOf("self", fd) === link);

  while (open().length > 0) {
    if (Date.now() > deadline) {
      throw new Error(`fds [${open().map(({ fd }) => fd)}] still point at their pipes after 5 s`);
    }

    await sleep(10);
  }
};

/**
 * Takes every freed number of `fds` with an empty file of our own under `root`, with no turn of the loop: `open`
 * returns the lowest free number, so files are opened until all are held, and the ones not wanted are closed. Throws,
 * naming what holds a number, if a number above them all comes back first. The caller closes the numbers when done.
 */
export const takeFds = (fds: ReadonlyArray<HeldFd>, root: string): void => {
  const wanted = new Set(fds.map(({ fd }) => fd));
  const highest = Math.max(...wanted);
  const held = new Set<number>();
  const spare: Array<number> = [];

  try {
    for (let k = 0; held.size < wanted.size; k++) {
      const fd = openSync(join(root, `fd-${k}`), "w+");

      if (wanted.has(fd)) {
        held.add(fd);
      } else if (fd > highest) {
        closeSync(fd);
        const missing = [...wanted].filter((n) => !held.has(n));
        throw new Error(
          `fd ${missing.map((n) => `${n} is held by ${linkOf("self", n) ?? "nothing"}`).join(", ")}`,
        );
      } else {
        spare.push(fd);
      }
    }
  } catch (error) {
    held.forEach((fd) => closeSync(fd));
    throw error;
  } finally {
    spare.forEach((fd) => closeSync(fd));
  }
};
