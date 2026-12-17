/**
 * A fresh home for one test file: a new empty `HOME` in the run folder, and no XDG folder, so a test never
 * reads or writes the person's own settings. Every other variable, a toolchain's home among them, is kept. Playwright
 * finds its browsers through the home, so its browser folder is pinned to where it was, as `PLAYWRIGHT_BROWSERS_PATH`,
 * before the home moves.
 */
import { mkdtempSync } from "node:fs";
import { join } from "node:path";

import type { RunFolder } from "./RunFolder.ts";

/** The XDG base folders a program reads before `HOME`, dropped so it falls back to the fresh one. */
const XDG = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

/** What Playwright reads besides the env to find its browsers: the platform, and the home `os.homedir()` gives. */
interface Host {
  readonly platform: NodeJS.Platform;
  readonly homedir: string;
}

/** The names Playwright reads for its browser folder, in its own order: the first one defined is the one it uses. */
const NAMES = [
  "PLAYWRIGHT_BROWSERS_PATH",
  "npm_config_playwright_browsers_path",
  "npm_package_config_playwright_browsers_path",
] as const;

/**
 * Where Playwright 1.64 looks for its browsers with this env on this host. Undefined when the env names a folder
 * itself, which moving the home does not change, or on a platform whose rule does not read `HOME`.
 *
 * @category setup
 */
export const browsersPath = (env: NodeJS.ProcessEnv, host: Host): string | undefined => {
  const named = NAMES.map((name) => env[name]).find((value) => value !== undefined);

  if (named) {
    return undefined;
  }

  switch (host.platform) {
    case "linux":
      // An empty XDG_CACHE_HOME counts as unset, as in Playwright.
      return join(env.XDG_CACHE_HOME || join(host.homedir, ".cache"), "ms-playwright");
    case "darwin":
      return join(host.homedir, "Library", "Caches", "ms-playwright");
    default:
      return undefined;
  }
};

/**
 * Pins Playwright's browser folder where `host` finds it today, then points `env.HOME` at a new empty folder in the
 * run folder and drops the XDG folders. It takes only a run folder, so a home nobody removes does not type-check.
 *
 * @category setup
 */
export const freshHome = (env: NodeJS.ProcessEnv, folder: RunFolder, host: Host): void => {
  const browsers = browsersPath(env, host);

  if (browsers !== undefined) {
    env.PLAYWRIGHT_BROWSERS_PATH = browsers;
  }

  env.HOME = mkdtempSync(join(folder, "hh-"));

  for (const key of XDG) {
    delete env[key];
  }
};
