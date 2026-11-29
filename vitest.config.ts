import { spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism } from "node:os";
import { basename, join, relative } from "node:path";
import { configDefaults, defineConfig, type Plugin } from "vitest/config";
import { parseCLI } from "vitest/node";
// The base by path, on purpose: the root package.json names no workspace package, so a change to @kalfa/quality
// never enters turbo's global hash (monorepo M3).
import { base } from "./kalfa/quality/src/vitest/index.ts";
import { isScript, isTest, load, reached } from "./oxlint-plugins/script-reads.mjs";
import packageJson from "./package.json" with { type: "json" };
import { changedFiles } from "./vitest.changed.ts";
import { broadRefusal, cloudBox, hostFiles } from "./vitest.hostrun.ts";
import { Shards } from "./vitest.shards.ts";

// Today's version's tests. It is frozen (today's version takes no new work), and no CI job runs them; they run on the laptop.
const TODAY = ["apps/*/src/**/*.test.ts", "packages/*/src/**/*.test.ts", "programs/*/src/**/*.test.ts"];

// The tooling tests: those of neither version's product code.
const TOOLING = [
  "oxlint-plugins/*.test.ts",
  "vitest.shards.test.ts",
  "vitest.changed.test.ts",
  "vitest.hostrun.test.ts",
  ".github/ci/*.test.ts",
  // workflow-lint's families of laws, each test file beside its module.
  ".github/ci/workflow-lint/*.test.ts",
  "scripts/*.test.ts",
  // Any depth, so the flow runner's tests under `lead/scripts/flow/` run, as the hourly
  // mutation run reads them, since it tests the lead tooling's quest code too (`flow/**/*.test.ts`).
  // A skill's `fixtures/` is excluded below.
  ".agents/skills/*/scripts/**/*.test.ts",
];

// The tooling tests that reach a real thing, a process, a server or a file, named
// `*.integration.test.ts` as in next/ (a test's kind follows what it uses, never its name;
// oxlint-plugins/test-names.ts). They are a project of
// their own, `tooling-integration`, since a project ignores `--exclude`, and only main's full run
// runs them, as it runs every integration law: `tooling` leaves them out, as `next` leaves out `next-integration`'s.
const TOOLING_INTEGRATION = TOOLING.map((glob) => glob.replace(/\.test\.ts$/, ".integration.test.ts"));

// next/'s tests, by the layer they test against (a test that needs a real resource runs only in
// main's full run). A file's name says which: a test that drives
// a real resource (a SQLite file, git, workerd, a spawned process, a socket, a bundler, temp files)
// is `*.integration.test.ts`, and one that drives a browser or Electron is `*.visual.test.ts`, each
// beside the module it tests. Every other `next/` test runs on our interfaces' in-memory layers.
// The lint rule `fabrika/integration-test-name` holds the names (oxlint-plugins/README.md).
const NEXT = [
  "kalfa/*/src/**/*.test.{ts,tsx}",
  "next/packages/*/src/**/*.test.{ts,tsx}",
  "next/programs/*/src/**/*.test.{ts,tsx}",
  "next/apps/*/src/**/*.test.{ts,tsx}",
];

const INTEGRATION = ["next/**/*.integration.test.{ts,tsx}", "kalfa/**/*.integration.test.{ts,tsx}"];
const VISUAL = ["next/**/*.visual.test.{ts,tsx}"];
// A visual file under kalfa/ is in no vitest project yet: the `next` project's `kalfa/` glob would
// take it, so that project leaves it out. `INTEGRATION` cannot reach one: its names end in
// `.integration.test`, a visual file's in `.visual.test`.
const KALFA_VISUAL = ["kalfa/**/*.visual.test.{ts,tsx}"];

// A toy repo's tests under a skill's scripts are its subject, as with `fixtures/` above.
const EXCLUDE = [
  ...configDefaults.exclude,
  ".agents/skills/*/scripts/**/fixtures/**",
  "next/**/dist/**",
  "kalfa/**/dist/**",
];

// A package of next/'s globs that has its own vitest.config.ts runs its own tests (its `test` script, turbo's `test`
// task), so the `next` project leaves its folder out (NEXT_SHARED) and the root lists its config as a project of its own: a root
// `--changed` still runs its tests, and `--project next` does not. Found by a glob over the same package folders as
// NEXT's, so a new package's config needs no edit here. `testConfig` below keeps its files, since Stryker reads that one
// flat config and must keep reaching them; their settings are the shared base's in both.
const OWN_CONFIGS = globSync(
  [...new Set(NEXT.map((glob) => `${glob.slice(0, glob.indexOf("/src/"))}/vitest.config.ts`))],
  { cwd: import.meta.dirname },
).toSorted();

const OWN_FOLDERS = OWN_CONFIGS.map((path) => path.slice(0, -"/vitest.config.ts".length));

// NEXT's globs without the folders that have their own config: each glob's package segment (`kalfa/*`) names them as
// not picked (`kalfa/!(ledger)`), so the `next` project leaves them out by its include, not its exclude, and REPO_READERS
// below can still be picked from one of them.
const NEXT_SHARED = NEXT.map((glob) => {
  const group = glob.slice(0, glob.indexOf("/*/"));
  const names = OWN_FOLDERS.filter((folder) => folder.startsWith(`${group}/`)).map((folder) => basename(folder));

  return names.length === 0 ? glob : glob.replace("/*/", `/!(${names.join("|")})/`);
});

// The tests in a folder with its own config that read the whole repo (all of next/, layer-rules.json, the lockfile, the
// root lint config): repo checks, not package tests, which turbo's cache would replay when a file they read but do not
// declare changes. They stay in the root `next` project, where they ran before their package got its config, and that
// config leaves them out. Monorepo M4 moves them to an uncached `check` task.
const REPO_READERS = [
  // pnpm-lock.yaml, pnpm-workspace.yaml and the file the workspace registers.
  "next/apps/fabrika/src/exam/alchemy-lifecycle.test.ts",
  // The root .oxlintrc.json.
  "next/apps/fabrika/src/exam/edge-config.test.ts",
  // The root layer-rules.json.
  "next/apps/fabrika/src/exam/rows.test.ts",
];

// The tooling folders are packages with their own vitest.config.ts too (monorepo M7): `.github/ci`, `oxlint-plugins`,
// `scripts` and each skill's `scripts/`, found by a glob, so a new skill's config needs no edit here. Each runs its own
// tests, and the root lists its config as a project, as with next/'s. What the root `tooling` project keeps is the tests
// that are no package's: the root's own files' tests, and the whole-repo tests each package names in its own config's
// `REPO_WIDE` and leaves out of its own run.
const TOOLING_CONFIGS = globSync(
  [
    "oxlint-plugins/vitest.config.ts",
    ".github/ci/vitest.config.ts",
    "scripts/vitest.config.ts",
    ".agents/skills/*/scripts/vitest.config.ts",
  ],
  { cwd: import.meta.dirname },
).toSorted();

const ROOT_TESTS = TOOLING.filter((glob) => !glob.includes("/"));

/** Each tooling package's whole-repo tests, from the root. */
const REPO_WIDE = (
  await Promise.all(
    TOOLING_CONFIGS.map(async (path) => {
      const own: { readonly REPO_WIDE: ReadonlyArray<string> } = await import(join(import.meta.dirname, path));
      const folder = path.slice(0, -"/vitest.config.ts".length);

      return own.REPO_WIDE.map((file) => `${folder}/${file}`);
    }),
  )
).flat();

// What every project shares. Importing it never runs the local CLI guard.
const shared = {
  // The shared base's setup file and time limits, which each package's own config takes too (vitest.shared.ts), and
  // the root's own setup after it: the fabrika app's home, which the tests this config runs read.
  ...base.test,
  setupFiles: [...[base.test?.setupFiles ?? []].flat(), join(import.meta.dirname, "scripts/vitest.setup.ts")],
  // A changed trigger selects every test in CI. Tests read these files without importing them.
  // `--changed` swaps a lockfile, `tsconfig*.json` or `package.json` it can tie to packages for
  // those packages' tests, and leaves the rest to select all (vitest.changed.ts).
  // `.github/` is not one (the merge line runs only the tests a change reaches): no next/ test reads it, so a CI change no longer runs all of
  // next/, and the tooling tests that read it reach it through `githubReads` below.
  forceRerunTriggers: [
    ...configDefaults.forceRerunTriggers,
    "**/pnpm-lock.yaml",
    "**/pnpm-workspace.yaml",
    "**/tsconfig*.json",
    "**/.oxfmtrc.json",
    "**/fixtures/**",
    "**/.gitattributes",
  ],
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

// A person's or an agent's `vitest` command. Stryker and other programs that load this config go
// their own way.
const cliRun = () => /^vitest(?:\.[cm]?js)?$/.test(basename(process.argv[1] ?? ""));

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

// A test that drives a real resource or a real window runs on CI, never on the laptop by accident
// (a law that needs the real machine runs on disposable CI, and on the owner's Mac only with his
// yes): twice on 2026-11-15 an agent started a real-Worker `.integration.` law here, once
// through `--changed`. The include globs cannot say which files a run reaches, since `--changed`,
// `--related`, `--project` and path filters narrow them later, so this asks Vitest itself. Vitest
// Vitest awaits every project's `configureVitest` hook once its projects and its git provider are
// set up, and before `run` or `list` resolves a file (`_attachProjectServers` in its cli-api
// chunk). `getRelevantTestSpecifications` is the public call both commands make next: the include
// globs, the path filters, then `--changed`'s import graph, so the files it returns are the files
// the run would start.
//
// Plain tooling names can hide real signals too. hostFiles also parses the selected source using
// the existing test-kind reader, without running it. Signals, real windows and real instances
// stay off the laptop (launchd, Electron and process-signal laws use disposable CI); an owner marker cannot clear those source checks. This catches the
// selected file's own calls, not arbitrary calls hidden inside its helpers or shell scripts.
const checked = new WeakSet<object>();

const hostOnly: Plugin = {
  name: "fabrika-local-host-only",
  async configureVitest({ vitest }) {
    // Each project runs this hook; the files are the whole run's, so one look is enough.
    if (!cliRun() || checked.has(vitest)) {
      return;
    }

    checked.add(vitest);
    const { filter } = parseCLI(["vitest", ...process.argv.slice(2)], { allowUnknownOptions: true });
    const files = (await vitest.getRelevantTestSpecifications(filter)).map((spec) =>
      relative(process.cwd(), spec.moduleId),
    );
    const reached = hostFiles(files, process.env, process.platform, (path) => readFileSync(path, "utf8"));

    if (reached.length > 0) {
      throw new Error(
        [
          `Local host-only test run refused (a law that needs the real machine runs on disposable CI). This run reaches ${reached.length} real-resource file(s):`,
          ...reached.slice(0, 5).map((path) => `  ${path}`),
          ...(reached.length > 5 ? [`  and ${reached.length - 5} more`] : []),
          "Use eligible disposable CI for the selected laws (safe checks run directly, and launchd, Electron and process-signal laws use disposable CI). Portable signal laws may use Linux; Mac-specific laws need macOS.",
        ].join("\n"),
      );
    }
  },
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

/** A visual test's limit: Vitest's own 5 s times 24, the one the end-to-end runner gave each file. */
const VISUAL_LIMIT = 120_000;

// One Vitest project per layer, picked by `--project`. Pull requests and the merge queue run
// the `next` and `tooling` tests their change reaches, and a pull request with the `visual` label
// its `next-visual` tests too (check.yaml); main's full run runs every project but `today`, and
// only it runs `next-integration` and `tooling-integration`, as integration laws run only there. The tooling tests are their own
// projects and today's version's theirs (`today`), so `--project tooling` leaves today's out. The
// visual project starts one file at a time, since each starts a brain, Chromium or Electron, and
// keeps no setup file, as the end-to-end runner did. A file is in exactly one project: `next`
// leaves the other two next names out, and `tooling` leaves out `tooling-integration`'s.
export const projects = [
  { extends: true, test: { name: "today", include: [...TODAY], exclude: [...EXCLUDE] } },
  {
    extends: true,
    test: { name: "tooling", include: [...ROOT_TESTS, ...REPO_WIDE], exclude: [...EXCLUDE, ...TOOLING_INTEGRATION] },
  },
  { extends: true, test: { name: "tooling-integration", include: [...TOOLING_INTEGRATION], exclude: [...EXCLUDE] } },
  {
    extends: true,
    test: {
      name: "next",
      include: [...NEXT_SHARED, ...REPO_READERS],
      exclude: [...EXCLUDE, ...INTEGRATION, ...VISUAL, ...KALFA_VISUAL],
    },
  },
  { extends: true, test: { name: "next-integration", include: [...INTEGRATION], exclude: [...EXCLUDE] } },
  {
    extends: false,
    // A project that does not extend the root gets none of its plugins, so `--project next-visual`
    // alone would skip the host-only guard.
    plugins: [hostOnly],
    test: {
      name: "next-visual",
      root: import.meta.dirname,
      include: [...VISUAL],
      exclude: [...EXCLUDE],
      maxWorkers: 1,
      fileParallelism: false,
      testTimeout: VISUAL_LIMIT,
      hookTimeout: VISUAL_LIMIT,
    },
  },
];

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

export default defineConfig({
  test: {
    ...shared,
    maxWorkers: workers,
    // Each package with its own config is a project of its own, as that config says (OWN_CONFIGS and TOOLING_CONFIGS).
    // By its path from this folder, not from the run's root, so a run with another `--root` (a stand-in tree) still
    // finds it.
    projects: [...projects, ...[...OWN_CONFIGS, ...TOOLING_CONFIGS].map((path) => join(import.meta.dirname, path))],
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
  ],
});
