import { globSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { afterAll, beforeAll, expect, it } from "vitest";
import { createVitest, type Vitest } from "vitest/node";

// The integration split (ticket 3275). An integration law starts a real thing (workerd, a process, a port), so it runs
// only through a package's integration config. The packages checked are every package of the root config that holds
// an integration file on disk, so a new one is checked the day it gets one. IS1: no Vitest project of such a package
// collects an integration file, on a bare run from the repo root or from the package and on a run given a folder that
// holds one, which is how agents started workerd on the laptop. IS2: its integration config collects exactly the
// package's `*.integration.test.*` files, and its `test:integration` script runs that config, so the scheduled leg runs
// them all. The exceptions are named below. No property: the input is the repo's own configs, and a draw over made-up
// configs would test Vitest, not them. Only files are listed; no test runs. Plants are in the commit bodies.

const repo = join(import.meta.dirname, "..", "..");
const INTEGRATION = /\.integration\.test\.[cm]?[jt]sx?$/;
const SCRIPT = "vitest run --config vitest.integration.config.ts";

/** Runs its one integration law, config.mjs as a Node process on temp files, in its plain run on every pull request. */
const PLAIN = new Set([".github/ci"]);
/** Holds only the owner's GitHub App try, which a person runs by hand with the App's key: no `test:integration`. */
const BY_HAND = new Set(["kalfa/codehost"]);

const scripts = (folder: string): Readonly<Record<string, string>> => {
  const manifest: unknown = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
  const found =
    typeof manifest === "object" && manifest !== null && "scripts" in manifest
      ? manifest.scripts
      : undefined;
  return typeof found === "object" && found !== null ? (found as Record<string, string>) : {};
};

/** The package's integration files as the disk holds them, the independent side of IS2. */
const onDisk = (folder: string): ReadonlyArray<string> =>
  globSync("**/*.integration.test.*", {
    cwd: folder,
    exclude: (path) => path.includes("node_modules"),
  })
    .filter((file) => INTEGRATION.test(file))
    .toSorted();

const listed = async (folder: string, config: string, filters: ReadonlyArray<string> = []) => {
  const vitest = await createVitest("test", {
    root: folder,
    config: join(folder, config),
    watch: false,
  });
  try {
    const specs = await vitest.globTestSpecifications([...filters]);
    return [...new Set(specs.map((spec) => relative(folder, spec.moduleId)))].toSorted();
  } finally {
    await vitest.close();
  }
};

let root: Vitest;
beforeAll(async () => {
  root = await createVitest("test", { root: repo, watch: false });
});
afterAll(() => root.close());

/** Each project of the root config whose package holds an integration file, with that package's folder. */
const split = () =>
  root.projects
    .map((project) => ({ project, folder: project.config.root }))
    .filter(
      ({ folder }) =>
        folder !== repo && !PLAIN.has(relative(repo, folder)) && onDisk(folder).length > 0,
    );

it("IS1: no project of a package that holds an integration file collects an integration file, run bare or given a folder that holds one", async () => {
  const checked = split();
  expect(checked.length).toBeGreaterThan(10);
  const collected: Array<string> = [];
  for (const { project, folder } of checked) {
    const folders = [...new Set(onDisk(folder).map((file) => join(folder, dirname(file))))];
    for (const filters of [[], ...folders.map((one) => [one])]) {
      const { testFiles } = await project.globTestFiles(filters);
      for (const file of testFiles.filter((one) => INTEGRATION.test(one))) {
        collected.push(`${project.name}: ${relative(repo, file)}`);
      }
    }
    for (const file of await listed(folder, "vitest.config.ts")) {
      if (INTEGRATION.test(file)) collected.push(`${relative(repo, folder)} bare: ${file}`);
    }
  }
  expect([...new Set(collected)]).toEqual([]);
});

it("IS2: a package that holds an integration file has an integration config that collects exactly them, and a test:integration script that runs it unless it is run by hand", async () => {
  const folders = [...new Set(split().map(({ folder }) => folder))];
  expect(folders.length).toBeGreaterThan(10);
  for (const folder of folders) {
    const name = relative(repo, folder);
    expect(scripts(folder)["test:integration"], name).toBe(BY_HAND.has(name) ? undefined : SCRIPT);
    expect(await listed(folder, "vitest.integration.config.ts"), name).toEqual(onDisk(folder));
  }
});
