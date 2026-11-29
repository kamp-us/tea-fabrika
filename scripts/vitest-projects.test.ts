import { globSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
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
// the root next project until M4 moves it to an uncached check task, so its package's own config leaves it out. Plants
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

afterAll(() => {
  expect(vp1.cases).toBe(capped(VP1_RUNS));
  expect(vp3.cases).toBe(capped(RUNS));
  // Every reader was drawn, on a full count.
  expect(vp3.cases === RUNS ? [...vp3.readers].toSorted() : READERS.toSorted()).toEqual(READERS.toSorted());
  // Every folder with its own config was drawn, on a full count.
  expect(vp1.cases === VP1_RUNS ? [...vp1.own].toSorted() : OWN_DRAWN.toSorted()).toEqual(OWN_DRAWN.toSorted());
});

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
