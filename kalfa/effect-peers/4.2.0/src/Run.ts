/**
 * The low-end run: the publish-bound kalfa packages' unit tests, each as its own `test` script runs them, with effect,
 * @effect/vitest and @effect/platform-node resolved from this folder, which installs the low end of the range kalfa
 * publishes. Beside them, this folder's own tests: the check that the pin, the ranges and this folder agree. It runs on
 * every pull request it is affected by, even while the low end and the build pin are one installed copy.
 */
import { readFileSync, realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { configDefaults, type Plugin } from "vitest/config";

/** This package's folder. */
const here = join(import.meta.dirname, "..");

/** This folder's name: the low end, `X.Y.0`. */
const lowEnd = basename(here);

/** The tests a package's own `test` script leaves out. */
const UNIT_ONLY = [...configDefaults.exclude, "**/*.{integration,visual,repo}.test.*"];

/** The kalfa packages this folder tests: its own @kalfa/* dev dependencies, the test tools aside. */
export const listed = (manifest: { readonly devDependencies?: Record<string, string> }): ReadonlyArray<string> =>
  Object.keys(manifest.devDependencies ?? {}).filter((name) => name.startsWith("@kalfa/") && name !== "@kalfa/quality");

/** effect and the two siblings a test loads itself, with any subpath: the names this folder resolves. */
export const LOW_END = /^(?:effect|@effect\/(?:vitest|platform-node))(?:\/.*)?$/u;

/**
 * Resolves the three names as this folder does, so a package's sources, its workspace dependencies and its tests all
 * load this folder's copies, and those copies' own imports of effect resolve beside them. An alias to a folder path
 * would lose each package's `exports` map, which is how `effect/Schema` finds its file.
 */
export const PLUGIN: Plugin = {
  name: "kalfa-effect-low-end",
  enforce: "pre",
  resolveId(source, _importer, options) {
    return LOW_END.test(source)
      ? this.resolve(source, join(here, "package.json"), { ...options, skipSelf: true })
      : null;
  },
};

/**
 * One listed package's unit tests, as its own `test` script runs them, on this folder's copies. The project extends the
 * package's own vitest.config.ts, so an alias or a setup it adds holds here too: ledger's `cloudflare:workers` stand-in.
 */
export const project = (name: string) => {
  const root = realpathSync(join(here, "node_modules", name));

  return {
    extends: join(root, "vitest.config.ts"),
    root,
    plugins: [PLUGIN],
    test: {
      name: `${name} on effect ${lowEnd}`,
      exclude: UNIT_ONLY,
      setupFiles: [join(here, "src/version.setup.ts")],
    },
  };
};

/** The manifest of this folder. */
export const manifest = (): { readonly devDependencies?: Record<string, string> } =>
  JSON.parse(readFileSync(join(here, "package.json"), "utf8"));

/** The run's projects: this folder's own tests, then one project per listed package. */
const projects = (packages: ReadonlyArray<string>) => [
  {
    extends: true as const,
    test: { name: `@kalfa/effect-peers-${lowEnd}`, include: ["src/**/*.test.ts"], exclude: UNIT_ONLY },
  },
  ...packages.map(project),
];

/** The run's `test` settings, which vitest.config.ts sets: its projects, and no pass with no tests. */
export const run = (packages: ReadonlyArray<string>) => ({ projects: projects(packages) });
