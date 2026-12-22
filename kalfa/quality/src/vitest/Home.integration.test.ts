import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import * as fc from "fast-check";

import { runsFor } from "./Depth.ts";
import { Absolute, ArbHost, BrowsersEnv, HomePlatforms } from "./Home.test-support.ts";
import { freshHome } from "./Home.ts";
import { RunFolder } from "./RunFolder.ts";
import { SEED } from "./Seed.ts";

// freshHome gives each call a new empty HOME under the temp folder, drops every XDG folder, keeps every other
// variable, and pins Playwright's browser folder to where it was before HOME moved. Plants are in the commit body.

const run = promisify(execFile);

const XDG = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"] as const;

const BROWSERS = "PLAYWRIGHT_BROWSERS_PATH";

it("FH1: freshHome points HOME at a new empty folder under the temp folder, drops the XDG folders, and keeps the rest", () => {
  fc.assert(
    fc.property(
      BrowsersEnv,
      fc.subarray([...XDG]),
      fc.record({ VOLTA_HOME: Absolute, PNPM_HOME: Absolute }, { requiredKeys: [] }),
      ArbHost,
      fc.integer({ min: 1, max: 3 }),
      (browsers, xdg, toolchains, host, calls) => {
        const temp = mkdtempSync(join(tmpdir(), "fh1-"));
        const env: NodeJS.ProcessEnv = { ...browsers, ...toolchains };

        for (const key of xdg) {
          env[key] = browsers.HOME ?? "inherited";
        }

        const before = { ...env };
        const made: string[] = [];

        try {
          for (let call = 0; call < calls; call++) {
            freshHome(
              env,
              Schema.decodeSync(RunFolder)(temp),
              call === 0 ? host : { ...host, homedir: env.HOME ?? "" },
            );
            const folder = env.HOME ?? "";
            expect(dirname(folder)).toBe(temp);
            expect(folder).not.toBe(before.HOME);
            expect(made).not.toContain(folder);
            made.push(folder);
            expect(readdirSync(folder)).toEqual([]);

            for (const key of XDG) {
              expect(env).not.toHaveProperty(key);
            }

            // No key but HOME changes, and the browsers path only where Playwright finds it through the home.
            const kept = (record: NodeJS.ProcessEnv) =>
              Object.fromEntries(
                Object.entries(record).filter(
                  ([key]) =>
                    key !== "HOME" && key !== BROWSERS && !XDG.some((name) => name === key),
                ),
              );
            expect(kept(env)).toEqual(kept(before));

            if (!HomePlatforms.some((platform) => platform === host.platform)) {
              expect(env[BROWSERS]).toBe(before[BROWSERS]);
            }
          }
        } finally {
          rmSync(temp, { recursive: true, force: true });
        }
      },
    ),
    { seed: SEED, numRuns: runsFor({ fast: 50, full: 100 }) },
  );
});

/** Playwright's own module, resolved here, so a child started in any folder loads this copy. */
const PLAYWRIGHT = import.meta.resolve("playwright");

const ASK = `
const os = await import("node:os");
const { chromium } = await import(${JSON.stringify(PLAYWRIGHT)});
console.log(JSON.stringify({ homedir: os.homedir(), path: chromium.executablePath() }));
`;

/** What the real Playwright, in a child Node with only this env and a PATH, says about the home and the browser. */
const ask = async (
  env: NodeJS.ProcessEnv,
  cwd: string,
): Promise<{ homedir: string; path: string }> => {
  const { stdout } = await run(process.execPath, ["--input-type=module", "-e", ASK], {
    cwd,
    env: { ...env, PATH: process.env.PATH },
  });

  return JSON.parse(stdout);
};

it("FH2: the browser the real Playwright finds is the same before freshHome and after each call", async () => {
  await fc.assert(
    fc.asyncProperty(BrowsersEnv, fc.integer({ min: 1, max: 3 }), async (browsers, calls) => {
      const temp = mkdtempSync(join(tmpdir(), "fh2-"));
      const cwd = join(temp, "cwd");
      mkdirSync(cwd);
      const env: NodeJS.ProcessEnv = { ...browsers };

      try {
        const before = await ask(env, cwd);
        let homedir = before.homedir;

        for (let call = 0; call < calls; call++) {
          freshHome(env, Schema.decodeSync(RunFolder)(temp), {
            platform: process.platform,
            homedir,
          });
          // The next file in the worker reads the home this call made, as Setup.ts does with os.homedir().
          homedir = env.HOME ?? homedir;
          const after = await ask(env, cwd);
          expect(after.path).toBe(before.path);
        }
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    }),
    {
      seed: SEED,
      numRuns: runsFor({ fast: 4, full: 20 }),
      examples: [
        // pinned: the CI runner, a home and nothing else.
        [{ HOME: "/runner" }, 1],
        // pinned: no HOME, so the old home is the account's own.
        [{}, 2],
        // pinned: only the third name is set, and Playwright uses it.
        [{ HOME: "/runner", npm_package_config_playwright_browsers_path: "/p" }, 1],
      ],
    },
  );
});

const FIXTURES = join(import.meta.dirname, "fixtures");

it("pinned: FH4: a test file run through base finds the same browser Playwright found before its home moved", async () => {
  const temp = mkdtempSync(join(tmpdir(), "fh4-"));
  // A home and a cache folder of its own: each platform's rule reads one of them.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: join(temp, "home"),
    XDG_CACHE_HOME: join(temp, "cache"),
  };
  delete env[BROWSERS];

  try {
    const { path } = await ask(env, temp);
    expect(path.slice(0, temp.length)).toBe(temp);
    const { stdout } = await run(
      join(import.meta.dirname, "..", "..", "node_modules", ".bin", "vitest"),
      ["run", "--config", join(FIXTURES, "vitest.config.ts"), "browsers.fixture"],
      { cwd: join(import.meta.dirname, "..", ".."), env },
    );
    // The whole line: the browser's path has spaces on some platforms.
    expect(/^browser: (.+)$/m.exec(stdout)?.[1]).toBe(path);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
