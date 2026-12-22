// Ticket 2758: when code-graph's tsgo server dies, the CLI says why in one line, not with an EPIPE or EOF stack. These
// laws kill a real tsgo server with SIGKILL, so they are integration laws: a dead pipe, a zombie child and Node's late
// `exit` event exist only with a real process. They read /proc, so they run on Linux only (CI's scheduled run).
//
// - L3 opens code-graph's type session itself and kills its server at each of the five moments `close` tells apart.
// - L5 (ticket 2780) lets Node reap the killed server, which closes our pipe fds, and leaves the freed numbers closed or
//   takes them with files of its own: a session then sends nothing, so no write fails and no file gets a byte.
// - L4 runs the CLI as `pnpm lint:dead` does, on a planted tree, with code-graph-tsgo-kill.test-support.ts loaded to
//   kill the server at a drawn request. Plants are in the commit body.
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { tsgo_exports } from "@demlik/code-graph/dist/chunk-3EVT6XKY.js";
import { isGone, TsgoServerExited } from "@demlik/code-graph/dist/tsgo-exit.js";
import { runsFor } from "@kalfa/quality/vitest";
import fc from "fast-check";
import { expect, it, onTestFinished } from "vitest";

import {
  fdsClosed,
  type HeldFd,
  pidsWith,
  pipesOpenedBy,
  stateOf,
  takeFds,
  waitForZombie,
} from "./code-graph-tsgo-proc.test-support.ts";

const ROOT = resolve(import.meta.dirname, "..");

const bin = join(ROOT, "node_modules", ".bin", "code-graph");

const hook = join(import.meta.dirname, "code-graph-tsgo-kill.test-support.ts");

const LINE = "code-graph: tsgo server exited (signal SIGKILL, likely out of memory)";

/** A fresh tree that code-graph reads as a package, with the root's real node-kinds.json; removed when the test ends. */
const plant = (): string => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tsgo-exit-")));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));

  const files = {
    "package.json": JSON.stringify({ name: "plant", private: true }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "nodenext",
        allowImportingTsExtensions: true,
        noEmit: true,
      },
      include: ["src/**/*.ts"],
    }),
    "node-kinds.json": readFileSync(join(ROOT, "node-kinds.json"), "utf8"),
    "src/a.ts": 'import { b } from "./b.ts";\nexport const a = (): number => b() + 1;\n',
    "src/b.ts": 'import { c } from "./c.ts";\nexport const b = (): number => c() * 2;\n',
    "src/c.ts": "export const c = (): number => 3;\nexport const unused = (): number => c();\n",
  };

  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }

  return root;
};

/**
 * A session on a planted tree, the pid of its own tsgo server (found by the `--cwd` it was given), the tree, and our
 * two pipe fds to that server.
 */
const openSession = () => {
  const root = plant();
  const { value: session, fds } = pipesOpenedBy(() =>
    tsgo_exports.openTypeSession(join(root, "tsconfig.json")),
  );
  onTestFinished(() => {
    try {
      session.close();
    } catch {
      // The law already read what close threw.
    }
  });
  const [pid, ...more] = pidsWith(root);
  expect(more).toEqual([]);

  if (pid === undefined) {
    throw new Error(`no tsgo server runs with --cwd ${root}`);
  }

  const program = () =>
    session.program({ rootFiles: [join(root, "src", "a.ts")], includeConfigFiles: true });

  return { session, pid, program, root, fds };
};

/** Kills the server and blocks until it is a zombie: dead, and not yet seen by Node, since the loop has not turned. */
const killUnseen = (pid: number): void => {
  process.kill(pid, "SIGKILL");
  waitForZombie(pid);
};

/** Kills the server and lets the loop turn until Node has reaped it. */
const killSeen = async (pid: number): Promise<void> => {
  process.kill(pid, "SIGKILL");

  while (stateOf(pid) !== undefined) {
    await sleep(10);
  }
};

/** What `run` threw, or undefined when it returned. */
const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

/** The TsgoServerExited that `run` threw; anything else fails the law. */
const exitedFrom = (run: () => unknown): TsgoServerExited => {
  const error = thrownBy(run);

  if (!(error instanceof TsgoServerExited)) {
    throw new Error(`expected TsgoServerExited, got ${String(error)}`, { cause: error });
  }

  return error;
};

/** Lets the loop turn until Node has reaped `pid`, so a law can see the server is gone. */
const reaped = async (pid: number): Promise<boolean> => {
  for (let turn = 0; turn < 100 && stateOf(pid) !== undefined; turn++) {
    await sleep(10);
  }

  return stateOf(pid) === undefined;
};

// Plant L3 (e1): drop the exitOf check in close, so it tries a dispose and the cause is the dispose's error.
it("L3 scenario: e1 a held program and a server Node has seen die: close throws TsgoServerExited with no cause", async () => {
  const { session, pid, program } = openSession();
  program();
  await killSeen(pid);

  const error = exitedFrom(session.close);

  expect(error.cause).toBeUndefined();
  expect(await error.reason()).toEqual({ _tag: "signal", signal: "SIGKILL" });
  expect(await reaped(pid)).toBe(true);
});

// Plant L3 (e2): drop the catch in close, so the raw EPIPE or EOF comes out; or let reason() resolve unknown at once.
it("L3 scenario: e2 a held program and a dead server Node has not seen: close throws TsgoServerExited caused by the dead pipe", async () => {
  const { session, pid, program } = openSession();
  program();
  killUnseen(pid);

  const error = exitedFrom(session.close);

  expect(isGone(error.cause)).toBe(true);
  expect(await error.reason()).toEqual({ _tag: "signal", signal: "SIGKILL" });
  expect(await reaped(pid)).toBe(true);
});

// Plant L3 (e3): throw from close whenever the server is dead.
it("L3 scenario: e3 nothing held and a dead server: close returns, since nothing was lost", async () => {
  const { session, pid, program } = openSession();
  program().close();
  killUnseen(pid);

  expect(thrownBy(session.close)).toBeUndefined();
  expect(await reaped(pid)).toBe(true);
});

// Plant L3 (e3, seen): drop `live.size > 0 &&` from close, so a seen death throws with nothing held.
it("L3 scenario: e3 nothing held and a server Node has seen die: close returns, since nothing was lost", async () => {
  const { session, pid, program } = openSession();
  program().close();
  await killSeen(pid);

  expect(thrownBy(session.close)).toBeUndefined();
  expect(await reaped(pid)).toBe(true);
});

// Plant L3 (e4): drop program()'s wrap, so the raw EOF comes out.
it("L3 scenario: e4 a server dead before program(): program() throws TsgoServerExited", async () => {
  const { session, pid, program } = openSession();
  killUnseen(pid);

  exitedFrom(program);
  expect(thrownBy(session.close)).toBeUndefined();
  expect(await reaped(pid)).toBe(true);
});

// Plant L3 (e5): drop the wrap in the program's own close, so the raw EPIPE or EOF comes out.
it("L3 scenario: e5 a held program and a dead server: that program's own close throws TsgoServerExited", async () => {
  const { session, pid, program } = openSession();
  const held = program();
  killUnseen(pid);

  exitedFrom(held.close);
  expect(thrownBy(session.close)).toBeUndefined();
  expect(await reaped(pid)).toBe(true);
});

/** What happens to the pipe fd numbers Node frees when it reaps the server: left closed, or taken by our own files. */
type Freed = "free" | "taken";

/**
 * Kills the server, waits until Node has reaped it and closed our pipe fds to it, and for `taken` opens empty files of
 * our own on both numbers. Returns the sizes of those files when called, so a law sees nothing was written; for `free`
 * there are none.
 */
const killAndFree = async (
  {
    pid,
    root,
    fds,
  }: { readonly pid: number; readonly root: string; readonly fds: ReadonlyArray<HeldFd> },
  freed: Freed,
): Promise<() => ReadonlyArray<number>> => {
  expect(fds).toHaveLength(2);
  await killSeen(pid);
  await fdsClosed(fds);

  if (freed === "free") {
    return () => [];
  }

  takeFds(fds, root);
  onTestFinished(() => fds.forEach(({ fd }) => closeSync(fd)));

  return () => fds.map(({ fd }) => fstatSync(fd).size);
};

const sizesFor = (freed: Freed): ReadonlyArray<number> => (freed === "free" ? [] : [0, 0]);

// Plant L5 (g1): drop ensureAlive() from program(), so the raw EBADF comes out (free); or map any error once the server
// has exited in `gone` instead, so the cause is an EOF and the write-side file holds a request (taken).
it.each<Freed>(["free", "taken"])(
  "L5 scenario: g1 program() after Node has reaped the server, its fd numbers %s: throws TsgoServerExited with no cause and sends nothing",
  async (freed) => {
    const opened = openSession();
    const { session, program } = opened;
    const sizes = await killAndFree(opened, freed);

    const error = exitedFrom(program);

    expect(error.cause).toBeUndefined();
    expect(await error.reason()).toEqual({ _tag: "signal", signal: "SIGKILL" });
    expect(sizes()).toEqual(sizesFor(freed));
    expect(thrownBy(session.close)).toBeUndefined();
    expect(sizes()).toEqual(sizesFor(freed));
  },
);

// Plant L5 (g2): drop ensureAlive() from a program's own close, so the raw EBADF comes out (free) or the dispose's
// release lands in the write-side file (taken); or drop `&& !exited` from close's finally, so api.close() sends the
// left snapshot's release: EBADF from the session's close (free) or bytes in the file (taken).
it.each<Freed>(["free", "taken"])(
  "L5 scenario: g2 a held program after Node has reaped the server, its fd numbers %s: its close throws TsgoServerExited with no cause, the session's close returns, and nothing is sent",
  async (freed) => {
    const opened = openSession();
    const { session, program } = opened;
    const held = program();
    const sizes = await killAndFree(opened, freed);

    const error = exitedFrom(held.close);

    expect(error.cause).toBeUndefined();
    expect(await error.reason()).toEqual({ _tag: "signal", signal: "SIGKILL" });
    expect(sizes()).toEqual(sizesFor(freed));
    expect(thrownBy(session.close)).toBeUndefined();
    expect(sizes()).toEqual(sizesFor(freed));
  },
);

/** One CLI run on `root`, as `pnpm lint:dead` runs it, with the kill hook and `env` set. */
const cli = (root: string, env: Readonly<Record<string, string>>) =>
  spawnSync(bin, [".", "--unreachable", "--json", "--node-kinds", "node-kinds.json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, NODE_OPTIONS: `--import ${hook}`, ...env },
  });

// Plant L4: drop catchServerExit, so status 1 and a stack; make reason() skip the wait, so `cause unknown`; drop
// program()'s wrap, so request 1 prints the EOF stack; drop the catch in close, so a late request prints the raw error.
it("L4 the CLI, its server killed at any request, prints the one SIGKILL line, exits 2, and shows no stack", () => {
  const root = plant();
  const counted = join(root, "requests");
  const calibration = cli(root, { TSGO_COUNT_TO: counted });

  expect(calibration.status).toBe(0);
  const requests = Number(readFileSync(counted, "utf8"));
  expect(requests).toBeGreaterThan(1);

  // A kill after the last request's write can lose the race to its answer, and then nothing held is lost: the run
  // ends well. So `after` is drawn up to the request before the last.
  const deaths = fc.oneof(
    fc.record({ at: fc.integer({ min: 1, max: requests }), side: fc.constant("before") }),
    fc.record({ at: fc.integer({ min: 1, max: requests - 1 }), side: fc.constant("after") }),
  );
  const killed = join(root, "killed");

  fc.assert(
    fc.property(deaths, ({ at, side }) => {
      rmSync(killed, { force: true });
      const run = cli(root, {
        TSGO_KILL_AT: String(at),
        TSGO_KILL_SIDE: side,
        TSGO_KILLED_TO: killed,
      });

      expect(existsSync(killed)).toBe(true);
      expect(run.status).toBe(2);
      expect(run.stderr.split("\n").filter((line) => line === LINE)).toHaveLength(1);
      expect(run.stderr).not.toContain("EPIPE");
      expect(run.stderr).not.toContain("Unexpected EOF");
      expect(run.stderr).not.toMatch(/^\s+at /m);
    }),
    {
      numRuns: runsFor({ fast: 3, full: 8 }),
      examples: [
        [{ at: 1, side: "before" }],
        [{ at: requests, side: "before" }],
        [{ at: 1, side: "after" }],
        [{ at: requests - 1, side: "after" }],
      ],
    },
  );
});
