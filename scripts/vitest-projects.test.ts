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

const RUNS = runsFor({ fast: 100, full: 200 });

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

const SHARED = PACKAGES.filter((folder) => !OWN_DRAWN.includes(folder));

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
  "VP2: a test file in a package with no config of its own stays in the root next project",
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

afterAll(() => {
  expect(vp1.cases).toBe(capped(RUNS));
  expect(vp2.cases).toBe(capped(RUNS));
  expect(vp3.cases).toBe(capped(RUNS));
  // Every reader was drawn, on a full count.
  expect(vp3.cases === RUNS ? [...vp3.readers].toSorted() : READERS.toSorted()).toEqual(READERS.toSorted());
  // Every folder with its own config was drawn, on a full count.
  expect(vp1.cases === RUNS ? [...vp1.own].toSorted() : OWN_DRAWN.toSorted()).toEqual(OWN_DRAWN.toSorted());
});
