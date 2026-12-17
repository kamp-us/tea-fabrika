// The inputs the freshHome laws draw: an env with each way Playwright can be told, or not told, where its browsers
// are, and a host that may be a platform this machine is not. Used by Home.test.ts and Home.integration.test.ts.
import * as fc from "fast-check";

/** A short folder name. */
const Segment = fc.stringMatching(/^[a-z]{1,6}$/);

/** A relative path of one to three folders, such as `ab/c`. */
const Relative = fc.array(Segment, { minLength: 1, maxLength: 3 }).map((parts) => parts.join("/"));

/** An absolute path, such as `/ab/c`. */
export const Absolute = Relative.map((path) => `/${path}`);

/** A value, or unset about half the time. */
const maybe = (value: fc.Arbitrary<string>) => fc.option(value, { nil: undefined, freq: 2 });

/**
 * The variables Playwright reads to find its browsers, each drawn from the classes the plan names: unset, empty,
 * absolute, relative, and `"0"` for the browsers path itself. `HOME` is an absolute path or unset. Each key is unset
 * about half the time, and an unset key is left out, as a real env has it, so every mix of the three names comes up.
 */
export const BrowsersEnv = fc
  .record({
    HOME: maybe(Absolute),
    XDG_CACHE_HOME: maybe(fc.oneof(fc.constant(""), Absolute, Relative)),
    PLAYWRIGHT_BROWSERS_PATH: maybe(
      fc.oneof(fc.constant(""), fc.constant("0"), Absolute, Relative),
    ),
    npm_config_playwright_browsers_path: maybe(fc.oneof(fc.constant(""), Absolute)),
    npm_package_config_playwright_browsers_path: maybe(fc.oneof(fc.constant(""), Absolute)),
  })
  .map((env): Partial<Record<keyof typeof env, string>> =>
    Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined)),
  );

/** The platforms whose Playwright rule reads the home, and some whose rule does not. */
export const HomePlatforms = ["linux", "darwin"] as const;

const OtherPlatforms = ["win32", "freebsd", "aix"] as const;

/** A host: a platform, and the home `os.homedir()` would give. */
export const ArbHost = fc.record({
  platform: fc.constantFrom<NodeJS.Platform>(...HomePlatforms, ...OtherPlatforms),
  homedir: Absolute,
});
