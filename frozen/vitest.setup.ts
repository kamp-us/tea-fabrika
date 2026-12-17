// Before each test file: frozen's tests never touch the person's own ~/.fabrika, ~/.tsh or settings. Today's app runs
// from this checkout every day, so a test that wrote to the real ones would hit the person who runs it. The homes live
// in the run folder main Vitest made (`vitest.global-setup.ts`), which goes when the run ends.
import { mkdtempSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { inject } from "vitest";

/** The XDG base folders a program reads before `HOME`, dropped so it falls back to the fresh one. */
const XDG = ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"];

/** The names Playwright reads for its browser folder: the first one set is the one it uses. */
const PLAYWRIGHT = [
  "PLAYWRIGHT_BROWSERS_PATH",
  "npm_config_playwright_browsers_path",
  "npm_package_config_playwright_browsers_path",
];

/** Where Playwright finds its browsers by the person's home, so it still does once `HOME` moves. */
const pinPlaywrightBrowsers = (env: NodeJS.ProcessEnv): void => {
  if (PLAYWRIGHT.some((name) => env[name] !== undefined)) {
    return;
  }
  if (process.platform === "darwin") {
    env.PLAYWRIGHT_BROWSERS_PATH = join(homedir(), "Library", "Caches", "ms-playwright");
  } else if (process.platform === "linux") {
    env.PLAYWRIGHT_BROWSERS_PATH = join(
      env.XDG_CACHE_HOME || join(homedir(), ".cache"),
      "ms-playwright",
    );
  }
};

const folder = inject("runFolder");

pinPlaywrightBrowsers(process.env);
const home = mkdtempSync(join(folder, "h-"));
process.env.HOME = home;
// The app's socket, `<FABRIKA_HOME>/host/sock`, must stay under 103 bytes, so this one sits straight in the run folder.
process.env.FABRIKA_HOME = mkdtempSync(join(folder, "fh-"));
process.env.TSH_HOME = join(home, ".tsh");
for (const name of XDG) {
  delete process.env[name];
}
