import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import * as fc from "fast-check";

import { ArbHost, BrowsersEnv } from "./Home.test-support.ts";
import { browsersPath } from "./Home.ts";
import { SEED } from "./Seed.ts";

// browsersPath restates Playwright's own rule for where its browsers are when the env names no folder
// (playwright-core 1.64 `getFromENV`, `registryDirectory`, `computeDefaultCacheDirectory`, and
// https://playwright.dev/docs/browsers#managing-browser-binaries). This law checks every platform, the ones this
// machine is not among them; Home.integration.test.ts checks this platform against the real Playwright. Plants are
// in the commit body.

it("FH3: browsersPath follows Playwright's rule on every platform, and answers nothing when the env names a folder", () => {
  fc.assert(
    fc.property(BrowsersEnv, ArbHost, (env, host) => {
      // Playwright takes the first of the three names that is defined, even an empty one.
      const named = [
        env.PLAYWRIGHT_BROWSERS_PATH,
        env.npm_config_playwright_browsers_path,
        env.npm_package_config_playwright_browsers_path,
      ].find((value) => value !== undefined);
      // An empty XDG_CACHE_HOME counts as unset.
      const cache = env.XDG_CACHE_HOME === "" ? undefined : env.XDG_CACHE_HOME;

      const answer = browsersPath(env, host);

      if (named !== undefined && named !== "") {
        expect(answer).toBeUndefined();
      } else if (host.platform === "linux") {
        expect(answer).toBe(join(cache ?? join(host.homedir, ".cache"), "ms-playwright"));
      } else if (host.platform === "darwin") {
        expect(answer).toBe(join(host.homedir, "Library", "Caches", "ms-playwright"));
      } else {
        expect(answer).toBeUndefined();
      }
    }),
    {
      seed: SEED,
      numRuns: 300,
      examples: [
        // pinned: macOS ignores XDG_CACHE_HOME.
        [
          { HOME: "/h", XDG_CACHE_HOME: "/x" },
          { platform: "darwin", homedir: "/h" },
        ],
        // pinned: an empty first name hides a later one, so the platform rule applies.
        [
          {
            npm_config_playwright_browsers_path: "",
            npm_package_config_playwright_browsers_path: "/p",
          },
          { platform: "linux", homedir: "/h" },
        ],
        // pinned: only the third name is set, and Playwright uses it.
        [
          { npm_package_config_playwright_browsers_path: "/p" },
          { platform: "linux", homedir: "/h" },
        ],
      ],
    },
  );
});
