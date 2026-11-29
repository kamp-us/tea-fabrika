import { globSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import config, { projects, testConfig } from "../vitest.config.ts";

// Today's tooling, serving both versions. Monorepo M6 gives every next/ package its own config; a test there that reads
// the whole repo (all of next/, layer-rules.json, the lockfile, the root lint config) stays in the root next project
// until M4 moves it to an uncached check task, so its package's own config leaves it out. A package with its own vitest.config.ts runs its own tests (turbo's `test`
// task, monorepo M1), so the root's `next` project leaves its folder out, or the old next legs would run them twice;
// the root still lists that config as a project, so a root `--changed` runs them; and `testConfig`, the one flat config
// Stryker reads, still reaches them, so mutation keeps testing the package. Plants are in the commit body.

// 300 at fast: VP1 draws from every package folder (about 30 once M3 and M6 are in), and must reach each on a full count.
const RUNS = runsFor({ fast: 300, full: 400 });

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
// package runs its own tests, so each kalfa folder is drawn whether it has a config or not; and M6's, no next/
// package's tests do. Plant: delete one kalfa package's vitest.config.ts.
const OWN_DRAWN = [
  ...new Set([
    ...PACKAGES.filter((folder) => folder.startsWith("kalfa/")),
    "next/packages/libfabrika",
    "next/packages/tuval",
    "next/packages/vitest",
    "next/programs/chaos",
    "next/programs/checklist",
    "next/programs/counter",
    "next/programs/inbox",
    "next/programs/pipeline",
    "next/programs/tezgah",
    "next/apps/fabrika",
    ...OWN,
  ]),
];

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

// Every package folder on disk has its own config once M3 and M6 are both in, so the folders with none are made up: a
// new package, under each group the `next` project reaches, before its config is written.
const SHARED = ["kalfa", "next/packages", "next/programs", "next/apps"]
  .flatMap((group) => ["draft", "newcomer", "zeta-tool"].map((name) => `${group}/${name}`))
  .filter((folder) => !PACKAGES.includes(folder));

/** The root's own project of `name`'s test settings, the one with that name. */
const named = (name: string) => projects.flatMap((project) => (project.test.name === name ? [project.test] : []))[0];

/** Whether a config's include and exclude pick `path`, a path from the root, as Vitest's globs read it. */
const picks = (test: { readonly include?: readonly string[]; readonly exclude?: readonly string[] }, path: string) =>
  match.isMatch(path, [...(test.include ?? [])], { dot: true }) &&
  !match.isMatch(path, [...(test.exclude ?? [])], { dot: true });

/** Whether `folder`'s own config picks `path`, a path from the root, read from the package's folder, its root. */
const ownPicks = (folder: string, path: string) =>
  owned.has(folder) && picks(owned.get(folder) ?? {}, relative(join(root, folder), join(root, path)));

/** Each config path the root's default config lists as a project, from the root. */
const listed = (config.test?.projects ?? []).flatMap((project) =>
  typeof project === "string" ? [resolve(root, project)] : [],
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
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

const vp2 = { cases: 0 };

it.prop(
  "VP2: a test file in a package with no config of its own (a new one) stays in the root next project",
  {
    folder: Schema.Literals(SHARED),
    segment: Segment,
    file: File,
    kind: Kind,
  },
  ({ folder, segment, file, kind }) => {
    vp2.cases++;
    // Plant: leave out every next/ folder, not only those with a config.
    const path = `${folder}/src/${segment}${file}${kind}`;
    expect(picks(named("next") ?? {}, path), `${path} is in the next project`).toBe(true);
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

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

// Monorepo M7: the tooling folders run their own tests. `.github/ci`, `oxlint-plugins`, `scripts` and each skill's
// `scripts/` are packages with their own vitest.config.ts, and the root `tooling` project keeps only the tests that are
// no package's (D3 of the plan): a test that reads the whole repo (`git ls-files`, `.github/workflows/*`, all of
// `.agents/` or `.kalfa/`) or tests a root file, until M4 moves them to an uncached `check` task.

/** The tooling package folders M7 makes. diagnosing-bugs's `scripts/` holds one template and no test, so it is none. */
const TOOLING_PACKAGES = [
  ".agents/skills/lead/scripts",
  ".agents/skills/mutation/scripts",
  ".agents/skills/plan/scripts",
  ".agents/skills/sev/scripts",
  ".agents/skills/step-commit/scripts",
  ".github/ci",
  "oxlint-plugins",
  "scripts",
];

// The plain tooling tests on disk, found by this test's own globs (the ones the root `tooling` project read before
// M7), never by reading the config under test.
const TOOLING_FILES = globSync(
  [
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
  ".github/ci/workflow-lint/turbo-job.test.ts",
  ".github/ci/selection-gone.test.ts",
  ".agents/skills/mutation/scripts/scope.test.ts",
  "scripts/vitest-projects.test.ts",
];

/** The tooling tests in `folder`'s package. */
const filesIn = (folder: string) => TOOLING_FILES.filter((path) => packageOf(path) === folder);

// pinned: the ticket's whole-repo tests, one of each kind, run from the root and not from their package. A separate case,
// since the property's Schema draw takes no fast-check `examples` (a plant that dropped one of them stayed green there).
it("pinned: each whole-repo test the ticket names runs from the root tooling project, not from its package", () => {
  for (const path of WHOLE_REPO) {
    const folder = packageOf(path) ?? "";
    expect(picks(named("tooling") ?? {}, path), `${path} is in the root tooling project`).toBe(true);
    expect(picks(ownTests.get(folder) ?? {}, path.slice(folder.length + 1)), `${path} is out of ${folder}`).toBe(false);
  }
});

const vp4 = { cases: 0, root: 0, own: new Set<string>() };

it.prop(
  "VP4: a tooling test file is run by exactly one of its package's own config and the root tooling project, a whole-repo test by the root, and the root lists each package config",
  {
    folder: Schema.Literals(TOOLING_PACKAGES),
    pick: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
  },
  ({ folder, pick }) => {
    vp4.cases++;
    const files = filesIn(folder);
    expect(files.length, `${folder} has tooling tests`).toBeGreaterThan(0);
    const path = files[pick % files.length] ?? "";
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
      vp4.root++;
    } else {
      vp4.own.add(folder);
    }

    expect(picks(testConfig.test, path), `${path} is out of testConfig, which Stryker reads`).toBe(true);
  },
  { arbitrary: { seed: 119121, runs: RUNS, size: 30 } },
);

afterAll(() => {
  expect(vp1.cases).toBe(capped(RUNS));
  expect(vp2.cases).toBe(capped(RUNS));
  expect(vp3.cases).toBe(capped(RUNS));
  // Every reader was drawn, on a full count.
  expect(vp3.cases === RUNS ? [...vp3.readers].toSorted() : READERS.toSorted()).toEqual(READERS.toSorted());
  // Every folder with its own config was drawn, on a full count.
  expect(vp1.cases === RUNS ? [...vp1.own].toSorted() : OWN_DRAWN.toSorted()).toEqual(OWN_DRAWN.toSorted());
  expect(vp4.cases).toBe(capped(RUNS));

  // On a full count, every package ran some of its own tests, and the root kept some whole-repo ones.
  if (vp4.cases === RUNS) {
    expect([...vp4.own].toSorted()).toEqual(TOOLING_PACKAGES.toSorted());
    expect(vp4.root).toBeGreaterThan(0);
  }
});
