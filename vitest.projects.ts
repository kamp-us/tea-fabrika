// The root Vitest config's projects, their globs and the host-only guard, apart from the config itself. A test that
// reads the project list imports this file, never vitest.config.ts: the config takes the shared test base from
// kalfa/quality's sources, and a package whose program reached them would type-check another package's files under
// its own rules. This file imports nothing from kalfa/quality, and holds a law (scripts/vitest-projects.test.ts).
import { globSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { configDefaults, type Plugin } from "vitest/config";
import { parseCLI } from "vitest/node";
import { hostFiles } from "./vitest.hostrun.ts";

// Today's version's tests. It is frozen (today's version takes no new work), and no CI job runs them; they run on the laptop.
export const TODAY = ["apps/*/src/**/*.test.ts", "packages/*/src/**/*.test.ts", "programs/*/src/**/*.test.ts"];

// The tooling tests: those of neither version's product code.
export const TOOLING = [
  "oxlint-plugins/*.test.ts",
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
export const NEXT = [
  "kalfa/*/src/**/*.test.{ts,tsx}",
  "next/packages/*/src/**/*.test.{ts,tsx}",
  "next/programs/*/src/**/*.test.{ts,tsx}",
  "next/apps/*/src/**/*.test.{ts,tsx}",
];

export const INTEGRATION = ["next/**/*.integration.test.{ts,tsx}", "kalfa/**/*.integration.test.{ts,tsx}"];
export const VISUAL = ["next/**/*.visual.test.{ts,tsx}"];
// A visual file under kalfa/ is in no vitest project yet: the `next` project's `kalfa/` glob would
// take it, so that project leaves it out. `INTEGRATION` cannot reach one: its names end in
// `.integration.test`, a visual file's in `.visual.test`.
const KALFA_VISUAL = ["kalfa/**/*.visual.test.{ts,tsx}"];

// A toy repo's tests under a skill's scripts are its subject, as with `fixtures/` above.
export const EXCLUDE = [
  ...configDefaults.exclude,
  // workflow-lint is unhooked until issue 2615 deletes it for actionlint and zizmor.
  ".github/ci/workflow-lint.test.ts",
  ".github/ci/workflow-lint/**",
  ".agents/skills/*/scripts/**/fixtures/**",
  "next/**/dist/**",
  "kalfa/**/dist/**",
];

// A package of next/'s globs that has its own vitest.config.ts runs its own tests (its `test` script, turbo's `test`
// task), so the `next` project leaves its folder out and the root lists its config as a project of its own: a root
// `--changed` still runs its tests, and `--project next` does not. Found by a glob over the same package folders as
// NEXT's, so a new package's config needs no edit here. `testConfig` below keeps its files, since Stryker reads that one
// flat config and must keep reaching them; their settings are the shared base's in both.
const OWN_RELATIVE = globSync(
  [...new Set(NEXT.map((glob) => `${glob.slice(0, glob.indexOf("/src/"))}/vitest.config.ts`))],
  { cwd: import.meta.dirname },
).toSorted();

const OWN_FOLDERS = OWN_RELATIVE.map((path) => path.slice(0, -"/vitest.config.ts".length));

// NEXT's globs without the folders that have their own config: each glob's package segment (`kalfa/*`) names them as
// not picked (`kalfa/!(ledger)`), so the `next` project leaves them out by its include, not its exclude, and REPO_READERS
// below can still be picked from one of them (monorepo M6).
const NEXT_SHARED = NEXT.map((glob) => {
  const group = glob.slice(0, glob.indexOf("/*/"));
  const names = OWN_FOLDERS.filter((folder) => folder.startsWith(`${group}/`)).map((folder) => basename(folder));

  return names.length === 0 ? glob : glob.replace("/*/", `/!(${names.join("|")})/`);
});

// The tests in a folder with its own config that read the whole repo (the lockfile, the root lint config,
// layer-rules.json): repo checks, not package tests, which turbo's cache would replay when a file they read but do not
// declare changes. They stay in the root `next` project, where they ran before their package got its config, and that
// config leaves them out. The root `check` task (turbo's `//#check`, uncached) runs the `next` project, so they run there now.
const REPO_READERS = [
  // pnpm-lock.yaml, pnpm-workspace.yaml and the file the workspace registers.
  "next/apps/fabrika/src/exam/alchemy-lifecycle.test.ts",
  // The root .oxlintrc.json.
  "next/apps/fabrika/src/exam/edge-config.test.ts",
  // The root layer-rules.json.
  "next/apps/fabrika/src/exam/rows.test.ts",
];

// Each own config by its path from this folder, not from a run's root, so a run with another `--root` (a stand-in
// tree) still finds it (monorepo M1). The root config lists them as projects, and shard-rows.ts reads their files.
export const OWN_CONFIGS = OWN_RELATIVE.map((path) => join(import.meta.dirname, path));

// A person's or an agent's `vitest` command. Stryker and other programs that load this config go
// their own way.
export const cliRun = () => /^vitest(?:\.[cm]?js)?$/.test(basename(process.argv[1] ?? ""));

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

export const hostOnly: Plugin = {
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

// The tooling folders are packages with their own vitest.config.ts too (monorepo M7). A TOOLING glob's folder (its path
// up to the file pattern and any `**`) that holds a vitest.config.ts is one, found by a glob, so a new package's config
// needs no edit here (decision 0098). Each runs its own tests, and the root lists its config as a project, as with
// next/'s. The root `tooling` project keeps every TOOLING file but those a package runs itself: so a test in a folder with
// no config of its own (a new skill's scripts/) still runs, and each package's whole-repo tests (its repo-wide.ts,
// `REPO_WIDE`, which its own config leaves out) run here.
const TOOLING_FOLDERS = [
  ...new Set(
    TOOLING.filter((glob) => glob.includes("/")).map((glob) =>
      glob
        .split("/")
        .slice(0, -1)
        .filter((segment) => segment !== "**")
        .join("/"),
    ),
  ),
];

export const TOOLING_CONFIGS = globSync(
  TOOLING_FOLDERS.map((folder) => `${folder}/vitest.config.ts`),
  { cwd: import.meta.dirname },
).toSorted();

/**
 * Each tooling package's whole-repo list, from the root. This file imports each one by a path it builds, which
 * Vitest's import graph cannot follow, so the root config hands them to Vitest as this file's reads.
 */
export const REPO_WIDE_LISTS = TOOLING_CONFIGS.map((path) => path.replace(/vitest\.config\.ts$/, "repo-wide.ts"));

/** Each tooling package's whole-repo tests, from the root. */
const REPO_WIDE = (
  await Promise.all(
    REPO_WIDE_LISTS.map(async (path) => {
      const own: { readonly REPO_WIDE: ReadonlyArray<string> } = await import(join(import.meta.dirname, path));
      const folder = path.slice(0, -"/repo-wide.ts".length);

      return own.REPO_WIDE.map((file) => `${folder}/${file}`);
    }),
  )
).flat();

/** The TOOLING files a package runs itself: in a folder with its own config, and none of its whole-repo tests. */
const PACKAGE_RUN = globSync(TOOLING, {
  cwd: import.meta.dirname,
  // A package's node_modules links back up the tree, and holds no test of this repo.
  exclude: (path) => path.includes("node_modules"),
}).filter(
  (file) =>
    TOOLING_CONFIGS.some((path) => file.startsWith(`${path.slice(0, -"vitest.config.ts".length)}`)) &&
    !REPO_WIDE.includes(file),
);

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
    test: { name: "tooling", include: [...TOOLING], exclude: [...EXCLUDE, ...TOOLING_INTEGRATION, ...PACKAGE_RUN] },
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

/** The files whose change selects every test in CI: tests read them without importing them (vitest.config.ts). */
export const FORCE_RERUN_TRIGGERS = [
  ...configDefaults.forceRerunTriggers,
  "**/pnpm-lock.yaml",
  "**/pnpm-workspace.yaml",
  "**/tsconfig*.json",
  "**/.oxfmtrc.json",
  "**/fixtures/**",
  "**/.gitattributes",
];
