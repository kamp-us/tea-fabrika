/**
 * The low-end run: the publish-bound kalfa packages' unit tests, each as its own `test` script runs them, with effect,
 * @effect/vitest and @effect/platform-node resolved from this folder, which installs the low end of the range kalfa
 * publishes. Beside them, this folder's own tests: the check that the pin, the ranges and this folder agree. It runs on
 * every pull request it is affected by, even while the low end and the build pin are one installed copy.
 *
 * The run is split into one turbo task per listed package, a **low-end task**, `low-end:<package>`: one package's unit
 * tests at the low end, hashed on that package's dependencies and the test tools' alone. So a change reruns only the
 * packages it reaches, and turbo replays the rest from its cache. One task over all of them had one hash, so any change
 * to any listed package reran all of them.
 * _Avoid_: shard, lane, sub-run, job (a job is GitHub's).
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

/** What the run reads of a manifest. */
type Manifest = { readonly devDependencies?: Record<string, string> };

/** This folder's @kalfa/* dev dependencies. */
const kalfa = (manifest: Manifest): ReadonlyArray<string> =>
  Object.keys(manifest.devDependencies ?? {}).filter((name) => name.startsWith("@kalfa/"));

/** The kalfa packages this folder tests: its own @kalfa/* dev dependencies, the test tools aside. */
export const listed = (manifest: Manifest): ReadonlyArray<string> =>
  kalfa(manifest).filter((name) => name !== "@kalfa/quality");

/** The test tools: this folder's @kalfa/* dev dependencies that are not listed (today, @kalfa/quality). */
export const tools = (manifest: Manifest): ReadonlyArray<string> => {
  const tested = new Set(listed(manifest));

  return kalfa(manifest).filter((name) => !tested.has(name));
};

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
export const manifest = (): Manifest =>
  JSON.parse(readFileSync(join(here, "package.json"), "utf8"));

/** The run's projects: this folder's own tests, then one project per listed package. */
const projects = (packages: ReadonlyArray<string>) => [
  {
    extends: true as const,
    test: {
      name: `@kalfa/effect-peers-${lowEnd}`,
      include: ["src/**/*.test.ts"],
      exclude: UNIT_ONLY,
    },
  },
  ...packages.map(project),
];

/** The run's `test` settings, which vitest.config.ts sets: its projects, and no pass with no tests of its own. */
export const run = (packages: ReadonlyArray<string>) => ({ projects: projects(packages) });

/** One low-end task: one listed package's unit tests on this folder's effect, hashed on that package alone. */
interface LowEndTask {
  /** The listed package, `@kalfa/ledger`. */
  readonly name: string;
  /** The turbo task and package.json script, `low-end:ledger`. */
  readonly task: string;
  /** The script: the package's one vitest project, its report at `report`. */
  readonly script: string;
  /** The listed package's transit, then each test tool's: what this task's hash reads beside this folder. */
  readonly dependsOn: ReadonlyArray<string>;
  /** `$TURBO_DEFAULT$`, then the `$TURBO_ROOT$` reads the package's own `test` task declares. */
  readonly inputs: ReadonlyArray<string>;
  /** This task's own report, under `.turbo/`, where the fast-times step reads it. */
  readonly report: string;
}

/** A turbo input that names a file from the repo's root. */
const ROOT_READ = "$TURBO_ROOT$/";

/**
 * The low-end tasks, one per listed package, in `listed` order. `rootReads` is each listed package's own
 * `tasks.test.inputs`, from its turbo.json, or nothing when it has none. Only its `$TURBO_ROOT$` entries are copied: a
 * test that reads a root file reads it here too, and a package-relative glob would resolve against this folder.
 */
export const tasks = (
  packages: ReadonlyArray<string>,
  testTools: ReadonlyArray<string>,
  low: string,
  rootReads: (name: string) => ReadonlyArray<string>,
): ReadonlyArray<LowEndTask> =>
  packages.map((name) => {
    const short = name.slice("@kalfa/".length);
    const report = `.turbo/low-end/${short}/test-report.json`;

    return {
      name,
      task: `low-end:${short}`,
      script: `vitest run --project '${name} on effect ${low}' --outputFile.json=${report}`,
      dependsOn: [name, ...testTools].map((each) => `${each}#transit`),
      inputs: [
        "$TURBO_DEFAULT$",
        ...rootReads(name).filter((entry) => entry.startsWith(ROOT_READ)),
      ],
      report,
    };
  });
