import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { dirname, join, relative } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";
import { parseCLI } from "vitest/node";
import { base } from "./kalfa/quality/src/vitest/index.ts";
import { isScript, isTest, load, reached } from "./oxlint-plugins/script-reads.mjs";
import packageJson from "./package.json" with { type: "json" };
import { changedFiles } from "./vitest.changed.ts";
import { broadRefusal, cloudBox } from "./vitest.hostrun.ts";
import {
  cliRun,
  EXCLUDE,
  FORCE_RERUN_TRIGGERS,
  hostOnly,
  INTEGRATION,
  NEXT,
  OWN_CONFIGS,
  REPO_WIDE_LISTS,
  projects,
  TODAY,
  TOOLING,
  TOOLING_CONFIGS,
  VISUAL,
} from "./vitest.projects.ts";
import { Shards } from "./vitest.shards.ts";

// What every project shares. Importing it never runs the local CLI guard.
const shared = {
  // The shared base's setup file and time limits, which each package's own config takes too (@kalfa/quality/vitest), and
  // the root's own setup after it: the fabrika app's home, which the tests this config runs read.
  ...base.test,
  setupFiles: [...[base.test?.setupFiles ?? []].flat(), join(import.meta.dirname, "scripts/vitest.setup.ts")],
  // A changed trigger selects every test in CI. Tests read these files without importing them.
  // `--changed` swaps a lockfile, `tsconfig*.json` or `package.json` it can tie to packages for
  // those packages' tests, and leaves the rest to select all (vitest.changed.ts).
  // `.github/` is not one (the merge line runs only the tests a change reaches): no next/ test reads it, so a CI change no longer runs all of
  // next/, and the tooling tests that read it reach it through `githubReads` below.
  forceRerunTriggers: [...FORCE_RERUN_TRIGGERS],
  // `--shard` gives each machine about the same seconds, from measured times, not the same count
  // of files (vitest.shards.ts).
  sequence: { sequencer: Shards },
};

// Shared by local Vitest and Stryker's config: one run over every package, which the default export
// splits into its projects. `fixtures/` holds toy repos with their own `node --test` files. They are
// the quest's subject, not this repo's tests.
export const testConfig = {
  test: { ...shared, include: [...TODAY, ...TOOLING, ...NEXT, ...INTEGRATION, ...VISUAL], exclude: EXCLUDE },
};

// Use Vitest's installed matcher, including its dot-path behavior.
const match = createRequire(import.meta.resolve("vitest/package.json"))("picomatch");
const workers = Number(process.env.FABRIKA_MAX_WORKERS ?? 3);

if (!Number.isInteger(workers) || workers < 1) {
  throw new Error("FABRIKA_MAX_WORKERS must be a positive integer");
}

const localLimits = () => {
  if (!cliRun()) {
    return;
  }

  // A cloud box is no laptop: it keeps the Node pin, the refusal of a broad run and the worker cap off (hostFiles still reads the run).
  const box = cloudBox(process.env, process.platform);
  const pinned = packageJson.engines.node;

  if (!box && (process.env.CI ?? "") === "" && process.versions.node !== pinned) {
    throw new Error(
      `Local test run refused. Running Node ${process.version}; pinned Node v${pinned}. Use: volta run --node ${pinned} pnpm exec vitest run --maxWorkers=1 <narrow path>`,
    );
  }

  const cli = parseCLI(["vitest", ...process.argv.slice(2)], { allowUnknownOptions: true });

  // `--since-last-run` takes an optional value, so a path put after it becomes its value and no filter is left.
  // `=true` parses as the string "true", the flag spelled out. `=false` parses as a string too, and Vitest reads it
  // as on, so it is refused with the way to turn the flag off.
  // Typed `boolean`, but a value after the flag arrives as a string.
  const sinceLastRun: unknown = cli.options.sinceLastRun;

  if (sinceLastRun === "false") {
    throw new Error("--since-last-run=false turns the flag on in Vitest: use --no-since-last-run to turn it off");
  }

  if (typeof sinceLastRun === "string" && sinceLastRun !== "true") {
    throw new Error(
      `--since-last-run took '${sinceLastRun}' as its value, so no test file was given: put --since-last-run after the test files`,
    );
  }

  if (box) {
    return;
  }

  if ((process.env.CI ?? "") === "") {
    const changed = cli.options.changed;
    // The same three sets as Vitest's GitVCSProvider. A net diff loses staged
    // changes canceled in the worktree; two endpoints lose divergent branch changes.
    const commands = [
      ...(typeof changed === "string" ? [["diff", "--name-only", "-z", `${changed}...HEAD`]] : []),
      ["diff", "--cached", "--name-only", "-z"],
      ["ls-files", "-z", "--other", "--modified", "--exclude-standard"],
    ];
    const diffs = changed === undefined ? [] : commands.map((args) => spawnSync("git", args, { encoding: "utf8" }));
    const files = diffs.some((diff) => diff.status !== 0)
      ? null
      : diffs.flatMap((diff) => diff.stdout.split("\0").filter((path) => path));
    const refusal = broadRefusal(
      { filters: cli.filter, changed: changed === undefined ? undefined : files },
      process.cwd(),
      (path) => match.isMatch(path, testConfig.test.forceRerunTriggers, { dot: true }),
    );

    if (refusal !== undefined) {
      throw new Error(refusal);
    }
  }

  const value = cli.options.maxWorkers ?? workers;
  // Vitest resolves percentages against availableParallelism, rounded and clamped.
  const requested =
    typeof value === "string" && value.trim().endsWith("%")
      ? Math.max(
          1,
          Math.min(availableParallelism(), Math.round((Number.parseInt(value, 10) / 100) * availableParallelism())),
        )
      : Number(value);

  if (!Number.isInteger(requested) || requested < 1 || requested > workers) {
    throw new Error("--maxWorkers exceeds FABRIKA_MAX_WORKERS or is invalid");
  }

  return { test: { maxWorkers: requested } };
};

const root = import.meta.dirname;

// A lead-script test starts its scripts as child processes, which Vitest's import graph cannot see.
// The files each one reaches are derived from the scripts (oxlint-plugins/script-reads.mjs) and
// handed to Vitest as watched files, which its `--changed` and `--related` walk follows as edges.
// Nothing is declared in a test.
const scriptReads: Plugin = {
  name: "fabrika-script-reads",
  transform(_code, id) {
    const path = relative(root, id);

    if (isScript(path) && isTest(path)) {
      const { tree, exists } = load(root);

      for (const file of reached(tree, exists, path).keys()) {
        this.addWatchFile(join(root, file));
      }
    }

    return null;
  },
};

// A tooling test that reads CI's files as text (check.yaml, the pnpm action, the CI scripts) names
// them in its source: `.github/...` from the top, or `../workflows/...` beside it. Each such test
// outside next/ gets every file under `.github/` as a watched file, so `--changed` picks it when one
// changes, now that `.github/` is no rerun trigger (the merge line runs only the tests a change reaches). A name in a comment or a fixture counts,
// as in `scriptReads`: that over-matches, which reruns a test and never misses one. next/ is left
// out: none of its tests reads `.github/`, and the merge line runs none of next/ for a CI change.
const GITHUB_NAME = /\.github\/|\bworkflows\//;
let githubFiles: string[] | undefined;

const githubReads: Plugin = {
  name: "fabrika-github-reads",
  transform(code, id) {
    const path = relative(root, id);

    if (isTest(path) && !path.startsWith("next/") && GITHUB_NAME.test(code)) {
      // The tracked ones: a diff, and so `--changed`, only ever names those.
      githubFiles ??= spawnSync("git", ["ls-files", "-z", "--", ".github"], { cwd: root, encoding: "utf8" })
        .stdout.split("\0")
        .filter((file) => file !== "")
        .map((file) => join(root, file));

      for (const file of githubFiles) {
        this.addWatchFile(file);
      }
    }

    return null;
  },
};

// vitest.shards.ts reads its tables, vitest.shards.json and the full-depth vitest.shards.full.json,
// from disk, so that a row edit is no file the config imports, which would select every test. Each
// table is that module's watched file here, so `--changed` follows it as an edge: a row edit selects
// the tests that import vitest.shards.ts.
const shardTable: Plugin = {
  name: "fabrika-shard-table",
  transform(_code, id) {
    if (relative(root, id) === "vitest.shards.ts") {
      this.addWatchFile(join(root, "vitest.shards.json"));
      this.addWatchFile(join(root, "vitest.shards.full.json"));
    }

    return null;
  },
};

// vitest.projects.ts imports each tooling package's whole-repo list (monorepo M7) by a path it builds, which the
// import graph cannot follow. Each list is that module's watched file here, as with `shardTable`, so `--changed`
// follows it as an edge: a list edit selects the tests that import vitest.projects.ts, the project-list law among them.
const repoWideLists: Plugin = {
  name: "fabrika-repo-wide-lists",
  transform(_code, id) {
    if (relative(root, id) === "vitest.projects.ts") {
      for (const path of REPO_WIDE_LISTS) {
        this.addWatchFile(join(root, path));
      }
    }

    return null;
  },
};

export { projects };

/**
 * A tooling package's project: its own config, from its own folder, with the root's read plugins. Vitest's `--project`
 * filter reads the name before it loads `extends`, so the name is the package's own, as its config names it too.
 */
const toolingProject = (path: string) => {
  const folder = join(root, dirname(path));
  const manifest: { readonly name: string } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));

  return {
    extends: join(root, path),
    root: folder,
    plugins: [scriptReads, githubReads, repoWideLists],
    test: { name: manifest.name },
  };
};

export default defineConfig({
  test: {
    ...shared,
    maxWorkers: workers,
    // Each package with its own config is a project of its own, as that config says, by its path from the
    // repo's top (vitest.projects.ts), so a run with another `--root` (a stand-in tree) still finds it.
    // And each tooling package's own config (monorepo M7), from its own folder, with the two read plugins above: a
    // project listed by its file alone gets none of the root's plugins, so a script or a CI file that changed would
    // select none of the package's tests that read it (.github/ci/related.test.ts).
    projects: [...projects, ...OWN_CONFIGS, ...TOOLING_CONFIGS.map(toolingProject)],
    // What `--changed` starts from: git's changed files, with a lockfile, tsconfig or package.json
    // change narrowed to the packages it reaches (vitest.changed.ts). Vitest reads it from the root.
    experimental: { vcsProvider: changedFiles },
  },
  // Vite runs this hook only while resolving a run. Importers can merge or spread the object.
  plugins: [
    { name: "fabrika-local-test-limits", enforce: "post", config: localLimits },
    hostOnly,
    scriptReads,
    githubReads,
    shardTable,
    repoWideLists,
  ],
});
