import { existsSync, globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import config, { projects, testConfig } from "../vitest.config.ts";

// Today's tooling, serving both versions. A package with its own vitest.config.ts runs its own tests (turbo's `test`
// task, monorepo M1), so the root's `next` project leaves its folder out, or the old next legs would run them twice;
// the root still lists that config as a project, so a root `--changed` runs them; and `testConfig`, the one flat config
// Stryker reads, still reaches them, so mutation keeps testing the package. Monorepo M6 gives every next/ package its
// own config too; a test there that reads the whole repo (the lockfile, the root lint config, layer-rules.json) stays in
// the root next project, which the root's uncached `check` task (turbo's `//#check`, monorepo M4) runs, so its package's
// own config leaves it out. Plants
// are in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

// VP1 draws a folder from every package (25 after monorepo M6), and its tally needs each drawn on a full count, so it
// runs more cases than the others.
const VP1_RUNS = runsFor({ fast: 400, full: 600 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const root = join(import.meta.dirname, "..");

// Use Vitest's installed matcher, as the root config does.
const match = createRequire(import.meta.resolve("vitest/package.json"))("picomatch");

// The package folders the `next` project reaches, and which of them have their own config. Found by this test's own
// glob, never by reading the config under test.
const PACKAGES = globSync(["kalfa/*/package.json", "next/{packages,programs,apps}/*/package.json"], { cwd: root })
  .map((path) => path.slice(0, -"/package.json".length))
  .toSorted();

const OWN = globSync(["kalfa/*/vitest.config.ts", "next/{packages,programs,apps}/*/vitest.config.ts"], { cwd: root })
  .map((path) => path.slice(0, -"/vitest.config.ts".length))
  .toSorted();

// pinned: monorepo M1's done-when, ledger's tests no longer run in the root `next` project; M3's, every kalfa
// package runs its own tests; and M6's, every next/ package does too. So each package folder is drawn whether it has a
// config or not. Plant: delete one package's vitest.config.ts.
const OWN_DRAWN = [...new Set([...PACKAGES, ...OWN])];

// pinned: the whole-repo readers of next/apps/fabrika's exam that stay in the root next project (monorepo M6), each
// read named beside it. This test's own list, never the config's.
const READERS = [
  // pnpm-lock.yaml, pnpm-workspace.yaml and the file the workspace registers.
  "next/apps/fabrika/src/exam/alchemy-lifecycle.test.ts",
  // the root .oxlintrc.json.
  "next/apps/fabrika/src/exam/edge-config.test.ts",
  // the root layer-rules.json.
  "next/apps/fabrika/src/exam/rows.test.ts",
];

type Settings = { readonly include?: readonly string[]; readonly exclude?: readonly string[] };

/** Each own config's test settings, loaded as the root config's project list loads it. */
const owned = new Map<string, Settings>();

for (const folder of OWN) {
  const loaded: { readonly default: { readonly test?: Settings } } = await import(
    pathToFileURL(join(root, folder, "vitest.config.ts")).href
  );
  owned.set(folder, loaded.default.test ?? {});
}

/** The root's own project of `name`'s test settings, the one with that name. */
const named = (name: string) => projects.flatMap((project) => (project.test.name === name ? [project.test] : []))[0];

/** Whether a config's include and exclude pick `path`, a path from the root, as Vitest's globs read it. */
const picks = (test: { readonly include?: readonly string[]; readonly exclude?: readonly string[] }, path: string) =>
  match.isMatch(path, [...(test.include ?? [])], { dot: true }) &&
  !match.isMatch(path, [...(test.exclude ?? [])], { dot: true });

/** Whether `folder`'s own config picks `path`, a path from the root, read from the package's folder, its root. */
const ownPicks = (folder: string, path: string) =>
  owned.has(folder) && picks(owned.get(folder) ?? {}, relative(join(root, folder), join(root, path)));

/**
 * Each config path the root's default config lists as a project, from the root: by its path, or as a project that
 * extends it (a tooling package's, which adds the root's read plugins, monorepo M7).
 */
const listed = (config.test?.projects ?? []).flatMap((project) =>
  typeof project === "string"
    ? [resolve(root, project)]
    : typeof project === "object" && "extends" in project && typeof project.extends === "string"
      ? [resolve(root, project.extends)]
      : [],
);

const Segment = Schema.Literals(["", "node/", "internal/", "stryker/deep/", "exam/"]);

const File = Schema.Literals(["Entry", "Ledger", "MemoryLedger", "Ref"]);

const Kind = Schema.Literals([".test.ts", ".types.test.ts", ".test.tsx"]);

const vp1 = { cases: 0, own: new Set<string>() };

it.prop(
  "VP1: a test file in a folder with its own vitest.config.ts is left out of the root next project, its own config picks it, its config is a root project, and testConfig still reaches it",
  {
    folder: Schema.Literals(OWN_DRAWN),
    segment: Segment,
    file: File,
    kind: Kind,
  },
  ({ folder, segment, file, kind }) => {
    vp1.cases++;
    vp1.own.add(folder);
    const path = `${folder}/src/${segment}${file}${kind}`;
    const next = named("next");
    expect(next, "the root has a next project").toBeDefined();
    expect(picks(next ?? {}, path), `${path} is in the next project`).toBe(false);
    expect(ownPicks(folder, path), `${path} is picked by ${folder}/vitest.config.ts`).toBe(true);
    expect(listed, `${folder}/vitest.config.ts is a root project`).toContain(resolve(root, folder, "vitest.config.ts"));
    expect(picks(testConfig.test, path), `${path} is out of testConfig, which Stryker reads`).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: VP1_RUNS, size: 30 } },
);

// scenario: the real tree's test files, as the next project's globs pick them; no generated input says which files exist.
it("VP2 scenario: every kalfa/ and next/ package has its own vitest.config.ts, so the root next project picks no test file but the whole-repo readers", () => {
  // Plant: delete one package's vitest.config.ts, and its files are back in the next project.
  expect(OWN, "every package folder has its own config").toEqual(PACKAGES);
  const files = globSync(["kalfa/*/src/**/*.test.{ts,tsx}", "next/{packages,programs,apps}/*/src/**/*.test.{ts,tsx}"], {
    cwd: root,
  });
  expect(files.filter((path) => picks(named("next") ?? {}, path)).toSorted()).toEqual(READERS.toSorted());
});

const vp3 = { cases: 0, readers: new Set<string>() };

it.prop(
  "VP3: a whole-repo reader in a package with its own config stays in the root next project, and its package's config leaves it out",
  { path: Schema.Literals(READERS) },
  ({ path }) => {
    vp3.cases++;
    vp3.readers.add(path);
    const folder = path.slice(0, path.indexOf("/src/"));
    expect(picks(named("next") ?? {}, path), `${path} is in the next project`).toBe(true);
    expect(owned.has(folder), `${folder} has its own vitest.config.ts`).toBe(true);
    expect(ownPicks(folder, path), `${path} is picked by ${folder}/vitest.config.ts`).toBe(false);
  },
  { arbitrary: { seed: 119120, runs: RUNS } },
);

// The test base's own setup (a fresh HOME, no XDG folders, one seed for both engines), by its path. A package's own run
// starts from its own folder and reads only its own config, so the config itself must name the base.
const BASE_SETUP = join(root, "kalfa/quality/src/vitest/Setup.ts");

// scenario: each own config on disk, read as Vitest loads it; no generated input says what a config file holds.
it("VP4 scenario: every package's own config runs the test base's setup and both 60 s limits, so its own run gets a fresh home and the one seed", async () => {
  for (const folder of OWN_DRAWN) {
    const own: {
      readonly default: {
        readonly test?: {
          readonly setupFiles?: string | string[];
          readonly testTimeout?: number;
          readonly hookTimeout?: number;
        };
      };
    } = await import(join(root, folder, "vitest.config.ts"));
    const test = own.default.test ?? {};
    expect([test.setupFiles ?? []].flat(), `${folder}'s config names the base's setup`).toContain(BASE_SETUP);
    expect([test.testTimeout, test.hookTimeout], `${folder}'s limits`).toEqual([60_000, 60_000]);
  }
});

// Monorepo M7: the tooling folders run their own tests. `.github/ci`, `oxlint-plugins`, `scripts` and each skill's
// `scripts/` are packages with their own vitest.config.ts, and the root `tooling` project keeps only the tests that are
// no package's (D3 of the plan): a test that reads the whole repo (`git ls-files`, `.github/workflows/*`, all of
// `.agents/` or `.kalfa/`) or tests a root file, which the root's uncached `check` task (turbo's `//#check`, monorepo M4)
// runs.

/** The tooling package folders: each folder at the tooling places that holds its own vitest.config.ts, found on disk. */
const TOOLING_PACKAGES = globSync(
  ["*/vitest.config.ts", ".github/*/vitest.config.ts", ".agents/skills/*/scripts/vitest.config.ts"],
  { cwd: root },
)
  .map((path) => path.slice(0, -"/vitest.config.ts".length))
  .toSorted();

/** The group of the tooling tests in no package: the root's own, and any in a folder with no config of its own. */
const NONE = "(no package)";

// The plain tooling tests on disk, found by this test's own globs (the ones the root `tooling` project read before
// M7), never by reading the config under test.
const TOOLING_FILES = globSync(
  [
    "*.test.ts",
    "oxlint-plugins/*.test.ts",
    ".github/ci/*.test.ts",
    ".github/ci/workflow-lint/*.test.ts",
    "scripts/*.test.ts",
    ".agents/skills/*/scripts/**/*.test.ts",
  ],
  { cwd: root },
)
  .filter((path) => !path.endsWith(".integration.test.ts") && !path.includes("/fixtures/"))
  .toSorted();

/** The package folder that holds `path`. */
const packageOf = (path: string) => TOOLING_PACKAGES.find((folder) => path.startsWith(`${folder}/`));

type Picker = Parameters<typeof picks>[0];

// Each package's own test settings, read from its own config, or undefined while it has none.
const ownTests = new Map<string, Picker | undefined>(
  await Promise.all(
    TOOLING_PACKAGES.map(async (folder) => {
      const loaded: { readonly default?: { readonly test?: Picker } } = await import(
        join(root, folder, "vitest.config.ts")
      ).catch(() => ({}));
      return [folder, loaded.default?.test] as const;
    }),
  ),
);

// pinned: the whole-repo tests the ticket names, one of each kind: `git ls-files` over the repo, a read of a real
// workflow, and a test of a root file (the root config).
const WHOLE_REPO = [
  "oxlint-plugins/config-blocks.test.ts",
  ".github/ci/workflow-lint/config.test.ts",
  ".github/ci/selection-gone.test.ts",
  ".agents/skills/mutation/scripts/scope.test.ts",
  "scripts/vitest-projects.test.ts",
];

/** The tooling tests in `folder`'s package. */
const filesIn = (folder: string) => TOOLING_FILES.filter((path) => (packageOf(path) ?? NONE) === folder);

// pinned: the ticket's whole-repo tests, one of each kind, run from the root and not from their package. A separate case,
// since the property's Schema draw takes no fast-check `examples` (a plant that dropped one of them stayed green there).
it("pinned: each whole-repo test the ticket names runs from the root tooling project, not from its package", () => {
  for (const path of WHOLE_REPO) {
    const folder = packageOf(path) ?? "";
    expect(picks(named("tooling") ?? {}, path), `${path} is in the root tooling project`).toBe(true);
    expect(picks(ownTests.get(folder) ?? {}, path.slice(folder.length + 1)), `${path} is out of ${folder}`).toBe(false);
  }
});

const vp6 = { cases: 0, root: 0, own: new Set<string>() };

it.prop(
  "VP6: a tooling test file is run by exactly one of its package's own config and the root tooling project, a whole-repo test by the root, and the root lists each package config",
  {
    folder: Schema.Literals([...TOOLING_PACKAGES, NONE]),
    pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  },
  ({ folder, pick }) => {
    vp6.cases++;
    const files = filesIn(folder);
    expect(files.length, `${folder} has tooling tests`).toBeGreaterThan(0);
    const path = files[pick % files.length] ?? "";

    // A tooling test in no package is the root tooling project's: nothing else runs it.
    if (folder === NONE) {
      expect(picks(named("tooling") ?? {}, path), `${path} is in no package, so the root runs it`).toBe(true);
      vp6.root++;

      return;
    }

    const own = ownTests.get(folder);
    expect(own, `${folder}/vitest.config.ts exists`).toBeDefined();
    expect(listed, `${folder}/vitest.config.ts is a root project`).toContain(resolve(root, folder, "vitest.config.ts"));
    const byRoot = picks(named("tooling") ?? {}, path);
    const byOwn = picks(own ?? {}, path.slice(folder.length + 1));
    expect(byRoot !== byOwn, `${path} is run once: by the root ${byRoot}, by its package ${byOwn}`).toBe(true);

    if (WHOLE_REPO.includes(path)) {
      expect(byRoot, `${path} reads the whole repo, so the root tooling project runs it`).toBe(true);
    }

    if (byRoot) {
      vp6.root++;
    } else {
      vp6.own.add(folder);
    }

    expect(picks(testConfig.test, path), `${path} is out of testConfig, which Stryker reads`).toBe(true);
  },
  { arbitrary: { seed: 119121, runs: RUNS, size: 30 } },
);

afterAll(() => {
  // VP5's count, read when every property has run.
  expect(vp5.cases).toBe(capped(RUNS));
  expect(vp1.cases).toBe(capped(VP1_RUNS));
  expect(vp3.cases).toBe(capped(RUNS));
  // Every reader was drawn, on a full count.
  expect(vp3.cases === RUNS ? [...vp3.readers].toSorted() : READERS.toSorted()).toEqual(READERS.toSorted());
  // Every folder with its own config was drawn, on a full count.
  expect(vp1.cases === VP1_RUNS ? [...vp1.own].toSorted() : OWN_DRAWN.toSorted()).toEqual(OWN_DRAWN.toSorted());
  expect(vp6.cases).toBe(capped(RUNS));

  // On a full count, every package ran some of its own tests, and the root kept some whole-repo ones.
  if (vp6.cases === RUNS) {
    expect([...vp6.own].toSorted()).toEqual(TOOLING_PACKAGES.toSorted());
    expect(vp6.root).toBeGreaterThan(0);
  }
});

// The files a test reads, as it names them where it reads them: `new URL("<path>", import.meta.url)` from its own
// folder, `join(<root>, "<path>")` from the repo's top, each on a line that reads (readFileSync, a dynamic import, or
// new URL). The scan over-matches, which only asks a declaration that was not needed, and never misses those forms.
const READ_LINE = /readFileSync\(|import\(|new URL\(/;

const URL_READ = /new URL\(\s*[`"]([^`"$]+)[`"]\s*,\s*import\.meta\.url/g;

const ROOT_READ = /join\(\s*(?:repo|root|ROOT)\s*,\s*"([^"]+)"/g;

/** The files outside `folder` that `file` (from the repo's top) reads, each from the repo's top, that exist. */
const readsOutside = (file: string, folder: string) =>
  [
    ...new Set(
      readFileSync(join(root, file), "utf8")
        .split("\n")
        .flatMap((line) =>
          !READ_LINE.test(line)
            ? []
            : [
                ...[...line.matchAll(URL_READ)].map((m) => relative(root, resolve(root, dirname(file), m[1] ?? ""))),
                ...[...line.matchAll(ROOT_READ)].map((m) => m[1] ?? ""),
              ],
        ),
    ),
  ].filter(
    (path) => path !== "" && !path.startsWith(`${folder}/`) && !path.startsWith("..") && existsSync(join(root, path)),
  );

const CI = ".github/ci";

/** .github/ci's own whole-repo tests, from its repo-wide.ts, and its test task's declared inputs from its turbo.json. */
const ciWide: ReadonlyArray<string> = (
  (await import(join(root, CI, "repo-wide.ts"))) as { readonly REPO_WIDE: ReadonlyArray<string> }
).REPO_WIDE.map((path) => `${CI}/${path}`);

const ciInputs: ReadonlyArray<string> = (
  JSON.parse(readFileSync(join(root, CI, "turbo.json"), "utf8")) as { tasks: { test: { inputs: string[] } } }
).tasks.test.inputs.flatMap((input) =>
  input.startsWith("$TURBO_ROOT$/") ? [input.slice("$TURBO_ROOT$/".length)] : [],
);

const CI_TESTS = TOOLING_FILES.filter((path) => packageOf(path) === CI);

const vp5 = { cases: 0, wide: 0, declared: 0 };

it.prop(
  "VP5: a .github/ci test that reads a file outside its package is a whole-repo test in repo-wide.ts, or its package's turbo.json declares each file it reads as a test input",
  { path: Schema.Literals(CI_TESTS) },
  ({ path }) => {
    vp5.cases++;
    const reads = readsOutside(path, CI);

    if (ciWide.includes(path)) {
      vp5.wide++;

      return;
    }

    const undeclared = reads.filter((file) => !match.isMatch(file, [...ciInputs], { dot: true }));

    if (reads.length > 0) {
      vp5.declared++;
    }

    expect(undeclared, `${path} reads these, and is in neither repo-wide.ts nor turbo.json's inputs`).toEqual([]);
  },
  { arbitrary: { seed: 119122, runs: RUNS, size: 30 } },
);

// pinned: the three tests the review named (turbo-job, fast-times FT4, gate G7), each reading a real workflow or a root
// config, are declared one way or the other.
it("pinned: the review's three .github/ci tests that read root files are declared", () => {
  for (const path of [`${CI}/workflow-lint/turbo-job.test.ts`, `${CI}/fast-times.test.ts`, `${CI}/gate.test.ts`]) {
    const reads = readsOutside(path, CI);
    expect(reads.length, `${path} reads outside its package`).toBeGreaterThan(0);
    const undeclared = reads.filter((file) => !match.isMatch(file, [...ciInputs], { dot: true }));
    expect(ciWide.includes(path) || undeclared.length === 0, `${path}: ${undeclared.join(", ")}`).toBe(true);
  }
});
