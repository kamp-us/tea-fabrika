import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { expect, it } from "@effect/vitest";
import * as fc from "fast-check";

import { runsFor } from "./Depth.ts";
import { SEED } from "./Seed.ts";

// Main Vitest removes its run folder however it ends. RF2 ends a real Node process each way main Vitest can end, after
// the real setup ran in it: `process.exit()` is what Vitest's SIGINT and SIGTERM handler calls, so RF2 proves the
// `exit` listener with no signal. RF3 and RF4 run a real Vitest through the base: a plain end, and a real SIGTERM while
// a test waits. Each law owns a fresh TMPDIR, and checks only the run's folders and any `vr-*` or `hh-*` under it:
// Vitest keeps its own transform folder there. Plants are in the commit body.

/** The `vr-*` run folders and `hh-*` homes anywhere under `temp`. */
const leftUnder = (temp: string): Array<string> =>
  readdirSync(temp, { recursive: true, encoding: "utf8" }).filter((path) =>
    /^(vr|hh)-/.test(basename(path)),
  );

/** Runs `body` with a fresh temp folder of its own, which it removes after. */
const withTemp = async <A>(prefix: string, body: (temp: string) => Promise<A>): Promise<A> => {
  const temp = mkdtempSync(join(tmpdir(), prefix));

  try {
    return await body(temp);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
};

/** How the process that ran the setups ends. */
const Ends = ["exit", "dry", "throw"] as const;

type End = (typeof Ends)[number];

/**
 * Where a setup's run folder stands when the child ends: still running, torn down, or torn down and then made again at
 * the same path by something else, which the `exit` listener must leave alone.
 */
const Befores = ["running", "torn", "remade"] as const;

/** One setup in the child: how many homes it makes, each with a nested file, and where its folder stands at the end. */
interface ChildSetup {
  readonly homes: number;
  readonly before: (typeof Befores)[number];
}

/** What the child printed for one setup: its run folder and the homes made in it. */
interface ChildFolder {
  readonly folder: string;
  readonly homes: ReadonlyArray<string>;
}

/** The setup and the fresh home, loaded by file URL, so the child runs the real code with Node's own type stripping. */
const GLOBAL_SETUP = pathToFileURL(join(import.meta.dirname, "GlobalSetup.ts")).href;

const HOME = pathToFileURL(join(import.meta.dirname, "Home.ts")).href;

/**
 * The child: runs each setup with a stub project, makes its homes, prints every folder, tears some down, makes some of
 * those again with a file of someone else's in them, then ends.
 */
const CHILD = `
const { mkdirSync, writeFileSync } = await import("node:fs");
const { join } = await import("node:path");
const { setup } = await import(${JSON.stringify(GLOBAL_SETUP)});
const { freshHome } = await import(${JSON.stringify(HOME)});
const { setups, end } = JSON.parse(process.env.RF2_PLAN);
const made = setups.map(({ homes, before }) => {
  let folder = "";
  const teardown = setup({ provide: (key, value) => { folder = value; } });
  const made = [];
  for (let home = 0; home < homes; home++) {
    const env = {};
    freshHome(env, folder, { platform: "linux", homedir: "/h" });
    mkdirSync(join(env.HOME, "a", "b"), { recursive: true });
    writeFileSync(join(env.HOME, "a", "b", "file"), "x");
    made.push(env.HOME);
  }
  return { folder, homes: made, teardown, before };
});
console.log(JSON.stringify(made.map(({ folder, homes }) => ({ folder, homes }))));
for (const { teardown, before } of made) if (before !== "running") teardown();
for (const { folder, before } of made) {
  if (before === "remade") {
    mkdirSync(folder);
    writeFileSync(join(folder, "theirs"), "x");
  }
}
if (end === "exit") process.exit(0);
if (end === "throw") setTimeout(() => { throw new Error("the run ends with an uncaught error"); });
`;

/** Runs the child with `temp` as its TMPDIR and answers the folders it printed, however it ended. */
const runChild = (
  temp: string,
  setups: ReadonlyArray<ChildSetup>,
  end: End,
): Promise<Array<ChildFolder>> =>
  new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--input-type=module", "-e", CHILD],
      { env: { PATH: process.env.PATH, TMPDIR: temp, RF2_PLAN: JSON.stringify({ setups, end }) } },
      (_error, stdout, stderr) => {
        const line = stdout.split("\n").find((text) => text.startsWith("["));

        if (line === undefined) {
          reject(new Error(`the child printed no folders: ${stderr}`));
        } else {
          resolve(JSON.parse(line));
        }
      },
    );
  });

it("RF2: a process that ran the real setup ends, each way main Vitest ends, with none of its run folders left, and leaves a folder made again at a torn-down path", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.record({ homes: fc.integer({ min: 0, max: 3 }), before: fc.constantFrom(...Befores) }),
        {
          minLength: 1,
          maxLength: 4,
        },
      ),
      fc.constantFrom(...Ends),
      (setups, end) =>
        withTemp("rf2-", async (temp) => {
          const printed = await runChild(temp, setups, end);
          expect(printed.length).toBe(setups.length);
          const remade: Array<string> = [];

          for (const [index, { folder, homes }] of printed.entries()) {
            expect(dirname(folder), `${folder} is in the child's TMPDIR`).toBe(
              realpathSync.native(temp),
            );
            expect(homes.length).toBe(setups[index]?.homes);

            for (const home of homes) {
              expect(existsSync(home), `${home} is gone`).toBe(false);
            }

            if (setups[index]?.before === "remade") {
              expect(existsSync(join(folder, "theirs")), `${folder}, made again, is kept`).toBe(
                true,
              );
              remade.push(basename(folder));
            } else {
              expect(existsSync(folder), `${folder} is gone`).toBe(false);
            }
          }

          expect(leftUnder(temp).toSorted()).toEqual(remade.toSorted());
        }),
    ),
    {
      seed: SEED,
      // fast-check counts the pinned examples in numRuns, so fast runs all six and four drawn cases.
      numRuns: runsFor({ fast: 10, full: 20 }),
      examples: [
        // pinned: each way main ends, once: Vitest's signal path, the loop running dry, an uncaught error.
        [[{ homes: 2, before: "running" }], "exit"],
        [[{ homes: 1, before: "running" }], "dry"],
        [[{ homes: 1, before: "running" }], "throw"],
        // pinned: two projects still running when Vitest's signal path ends main.
        [
          [
            { homes: 1, before: "running" },
            { homes: 1, before: "running" },
          ],
          "exit",
        ],
        // pinned: a torn-down folder made again at the same path by someone else, then Vitest's signal path.
        [
          [
            { homes: 1, before: "remade" },
            { homes: 1, before: "running" },
          ],
          "exit",
        ],
        // pinned: some projects torn down first, then Vitest's signal path ends the rest.
        [
          [
            { homes: 1, before: "torn" },
            { homes: 2, before: "running" },
            { homes: 0, before: "torn" },
          ],
          "exit",
        ],
      ],
    },
  );
});

/** Vitest's own entry, run with this Node, so a signal reaches main Vitest and not a shell or `.bin` shim. */
const VITEST = join(dirname(fileURLToPath(import.meta.resolve("vitest"))), "..", "vitest.mjs");

const CONFIG = join(import.meta.dirname, "fixtures", "vitest.config.ts");

const PACKAGE = join(import.meta.dirname, "..", "..");

/** The env of a child Vitest: this one's, with `temp` as its TMPDIR. */
const childEnv = (temp: string): NodeJS.ProcessEnv => ({ ...process.env, TMPDIR: temp });

/** The homes a fixture run printed. */
const homesIn = (output: string): Array<string> =>
  [...output.matchAll(/home: (\S+)/g)].map((match) => match[1] ?? "");

it("scenario: RF3: a real Vitest run through the base leaves no run folder and no home, and each file's home was in the run folder", async () => {
  await withTemp("rf3-", async (temp) => {
    const output = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        [VITEST, "run", "--config", CONFIG, "home-"],
        { cwd: PACKAGE, env: childEnv(temp) },
        (error, stdout, stderr) =>
          error ? reject(new Error(`${error.message}\n${stdout}\n${stderr}`)) : resolve(stdout),
      );
    });

    const homes = homesIn(output);
    expect(homes.length).toBe(2);
    expect(new Set(homes.map(dirname)).size).toBe(1);

    for (const home of homes) {
      expect(basename(home).startsWith("hh-")).toBe(true);
      expect(basename(dirname(home)).startsWith("vr-")).toBe(true);
      expect(dirname(dirname(home))).toBe(realpathSync.native(temp));
      expect(existsSync(home), `${home} is gone`).toBe(false);
    }

    expect(leftUnder(temp)).toEqual([]);
  });
});

it("scenario: RF4: SIGTERM to a real main Vitest while a test waits removes that run's folder and the waiting file's home", async () => {
  await withTemp("rf4-", async (temp) => {
    const child = spawn(process.execPath, [VITEST, "run", "--config", CONFIG, "stalls"], {
      cwd: PACKAGE,
      env: childEnv(temp),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const ended = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    let output = "";

    try {
      const home = await new Promise<string>((resolve, reject) => {
        const waited = setTimeout(
          () => reject(new Error(`the fixture printed no home:\n${output}`)),
          45_000,
        );
        child.stdout.on("data", (chunk: Buffer) => {
          output += chunk.toString();
          const found = homesIn(output)[0];

          if (found !== undefined) {
            clearTimeout(waited);
            resolve(found);
          }
        });
      });
      expect(existsSync(join(home, "stalls")), "the waiting file wrote into its home").toBe(true);

      child.kill("SIGTERM");
      await ended;

      expect(dirname(dirname(home))).toBe(realpathSync.native(temp));
      expect(existsSync(home), `${home} is gone`).toBe(false);
      expect(existsSync(dirname(home)), `${dirname(home)} is gone`).toBe(false);
      expect(leftUnder(temp)).toEqual([]);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await ended;
      }
    }
  });
});
