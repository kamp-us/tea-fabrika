import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { provided, runsFor } from "@kalfa/quality/vitest";
import fc from "fast-check";
import { expect, it } from "vitest";
import { fabrikaHome } from "./testhome.ts";

// TH1: the fabrika home is made straight in the run folder, or refused with `FabrikaHomeTooLong` when its socket would
// pass the limit; never anywhere else. A fresh HOME and the XDG folders are the shared base's (@kalfa/quality/vitest),
// and its own law holds them; here they must only stay as they were. Plants are in the laws commit's body.

/** The bytes after the run folder in the socket path the fabrika home gets: `/fh-XXXXXX/host/sock`. */
const SOCKET_TAIL = Buffer.byteLength("/fh-XXXXXX/host/sock");

/** The variables `fabrikaHome` must leave as they were. */
const KEPT = [
  "HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "VOLTA_HOME",
  "PNPM_HOME",
] as const;

/** (c): each inherited variable a string or unset. */
const inherited = fc.record(
  {
    HOME: fc.string(),
    FABRIKA_HOME: fc.string(),
    XDG_CONFIG_HOME: fc.string(),
    XDG_DATA_HOME: fc.string(),
    XDG_CACHE_HOME: fc.string(),
    XDG_STATE_HOME: fc.string(),
    VOLTA_HOME: fc.string(),
    PNPM_HOME: fc.string(),
  },
  { requiredKeys: [] },
);

/**
 * A real run folder of `bytes` bytes under a fresh `/tmp/th1-*` base: padded with ASCII (a), or with the 2-byte `é` (b),
 * so its character count is under its byte count.
 */
const makeRunFolder = (base: string, bytes: number, wide: boolean): string => {
  const pad = bytes - Buffer.byteLength(base) - 1;
  const name = wide ? "é".repeat(Math.floor(pad / 2)) + "t".repeat(pad % 2) : "t".repeat(pad);
  const folder = join(base, name);
  mkdirSync(folder);
  expect(Buffer.byteLength(folder)).toBe(bytes);
  return folder;
};

it("TH1 fabrikaHome makes a new fabrika home straight in the run folder, or refuses with FabrikaHomeTooLong and makes nothing, and leaves every other variable", () => {
  fc.assert(
    fc.property(
      fc.record({ bytes: fc.integer({ min: 60, max: 110 }), wide: fc.boolean(), env: inherited }),
      ({ bytes, wide, env: before }) => {
        const base = mkdtempSync("/tmp/th1-");

        try {
          const folder = makeRunFolder(base, bytes, wide);
          const env: NodeJS.ProcessEnv = { ...before };
          const fits = bytes + SOCKET_TAIL < 103;
          const made: string[] = [];

          for (let call = 0; call < 2; call++) {
            if (fits) {
              fabrikaHome(env, provided(folder));
              const home = env.FABRIKA_HOME ?? "";
              expect(dirname(home)).toBe(folder);
              expect(basename(home).startsWith("fh-")).toBe(true);
              expect(home).not.toBe(before.FABRIKA_HOME);
              expect(made).not.toContain(home);
              made.push(home);
              expect(readdirSync(home)).toEqual([]);
              expect(Buffer.byteLength(join(home, "host", "sock"))).toBeLessThan(103);
            } else {
              expect(() => fabrikaHome(env, provided(folder))).toThrow(
                expect.objectContaining({ _tag: "FabrikaHomeTooLong" }),
              );
              expect(readdirSync(folder)).toEqual([]);
            }

            for (const key of KEPT) {
              expect(key in env, key).toBe(key in before);
              expect(env[key], key).toBe(before[key]);
            }
          }
        } finally {
          rmSync(base, { recursive: true, force: true });
        }
      },
    ),
    {
      numRuns: runsFor({ fast: 50, full: 100 }),
      // pinned: the 103-byte socket limit, on each side and at it, ASCII and wide; `<=` for `<` must die.
      examples: [82, 83, 84].flatMap((bytes) => [[{ bytes, wide: false, env: {} }], [{ bytes, wide: true, env: {} }]]),
    },
  );
});

/** Vitest's own entry, run with this Node. */
const VITEST = fileURLToPath(new URL("vitest.mjs", import.meta.resolve("vitest/package.json")));

/** The run folders and homes anywhere under `temp`: `vr-*`, `hh-*` and `fh-*`. */
const leftUnder = (temp: string): Array<string> =>
  readdirSync(temp, { recursive: true, encoding: "utf8" }).filter((path) => /^(vr|hh|fh)-/.test(basename(path)));

// TH3 plants: `vitest.setup.ts` passes `tmpdir()` again; `fabrikaHome` makes in `dirname(folder)`; the fixture config
// drops the base's `globalSetup`.
it("scenario: TH3 a real Vitest run wired as the root config leaves no run folder and no home, and each file's fabrika home was in the run folder", async () => {
  const temp = mkdtempSync(join(tmpdir(), "th3-"));

  try {
    const output = await new Promise<string>((resolve, reject) => {
      execFile(
        process.execPath,
        [VITEST, "run", "--config", join(import.meta.dirname, "fixtures", "vitest.config.ts"), "fh-"],
        { cwd: import.meta.dirname, env: { ...process.env, TMPDIR: temp } },
        (error, stdout, stderr) =>
          error ? reject(new Error(`${error.message}\n${stdout}\n${stderr}`)) : resolve(stdout),
      );
    });

    const homes = [...output.matchAll(/fabrika home: (\S+)/g)].map((match) => match[1] ?? "");
    expect(homes.length).toBe(2);

    for (const home of homes) {
      expect(basename(home).startsWith("fh-")).toBe(true);
      expect(basename(dirname(home)).startsWith("vr-")).toBe(true);
      expect(dirname(dirname(home))).toBe(temp);
      expect(existsSync(home), `${home} is gone`).toBe(false);
    }

    expect(leftUnder(temp)).toEqual([]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

// scenario: one real worker under the repository's configured pool.
// L4 plant: change only a copied environment, leaving the worker HOME untouched.
it("scenario: L4 worker sees an isolated home and no XDG folders", () => {
  if (process.env.TEST_HOME_WORKER === "1") {
    expect(homedir()).toBe(process.env.HOME);
    const child = relative(tmpdir(), homedir());
    expect(child.length).toBeGreaterThan(0);
    expect(child.startsWith("..") || isAbsolute(child)).toBe(false);

    for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"]) {
      expect(process.env[key]).toBeUndefined();
    }

    expect(process.env.VOLTA_HOME).toBe(process.env.TEST_VOLTA_HOME);
    expect(process.env.PNPM_HOME).toBe(process.env.TEST_PNPM_HOME);
    return;
  }

  const ran = spawnSync(
    process.execPath,
    [VITEST, "run", "--maxWorkers=1", "--testNamePattern=L4", "testhome.test.ts"],
    {
      // From this folder, so the worker runs under this package's own config (the test base's setup), whichever
      // folder the outer run started in.
      cwd: import.meta.dirname,
      encoding: "utf8",
      env: {
        ...process.env,
        TYPESAFE_API_KEY: undefined,
        TEST_HOME_WORKER: "1",
        TMPDIR: "/tmp",
        TEST_VOLTA_HOME: process.env.VOLTA_HOME,
        TEST_PNPM_HOME: process.env.PNPM_HOME,
        XDG_CONFIG_HOME: "/inherited/config",
        XDG_DATA_HOME: "/inherited/data",
        XDG_CACHE_HOME: "/inherited/cache",
        XDG_STATE_HOME: "/inherited/state",
      },
    },
  );
  expect(ran.status, ran.stderr + ran.stdout).toBe(0);
  // Vitest ends 0 when the name pattern matches nothing, so the child must have run L4, and only L4.
  expect(stripVTControlCharacters(ran.stdout), ran.stdout).toMatch(/Tests\s+1 passed/);
});
