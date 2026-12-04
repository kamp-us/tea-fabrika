// LE11 (ticket 3197): this repository's build pin, peer ranges, low-end catalog and low-end folder agree. It reads the
// whole workspace, so it is a repo test, and `pnpm check` runs it.
import { globSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createVitest } from "vitest/node";
import { parse } from "yaml";
import { check, type Inputs } from "./LowEnd.ts";
import { listed } from "./Run.ts";

const repo = join(import.meta.dirname, "../../../..");

const LISTS = ["dependencies", "devDependencies", "peerDependencies"] as const;

interface PackageJson {
  readonly name?: string;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

const readJson = (file: string): PackageJson => JSON.parse(readFileSync(file, "utf8"));

/** What `check` reads, from the files on disk. */
const read = (): Inputs => {
  const workspace = parse(readFileSync(join(repo, "pnpm-workspace.yaml"), "utf8"));
  const peers = join(repo, "kalfa/effect-peers");
  const folders = readdirSync(peers, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
  const folder = join(peers, folders[0] ?? "");
  const declared = readJson(join(folder, "node_modules/@effect/vitest/package.json")).peerDependencies?.vitest ?? "";

  const files = [
    join(repo, "package.json"),
    ...(workspace.packages as ReadonlyArray<string>).flatMap((pattern) =>
      globSync(`${pattern}/package.json`, { cwd: repo }).map((file) => join(repo, file)),
    ),
  ];

  return {
    catalog: workspace.catalog ?? {},
    catalogs: workspace.catalogs ?? {},
    overrides: workspace.overrides ?? {},
    patched: Object.keys(workspace.patchedDependencies ?? {}),
    folders,
    listed: listed(readJson(join(folder, "package.json"))),
    declaredVitest: declared,
    manifests: files.map((file) => {
      const manifest = readJson(file);

      return {
        name: manifest.name ?? relative(repo, dirname(file)),
        folder: relative(repo, dirname(file)),
        specs: LISTS.flatMap((list) =>
          Object.entries(manifest[list] ?? {}).map(([dependency, spec]) => ({ list, dependency, spec })),
        ),
      };
    }),
  };
};

describe("the low end agrees with the build pin, in this repository", () => {
  it("LE11: check answers no drift on this repository", () => {
    expect(check(read())).toEqual([]);
  });
});

describe("the root run reaches the low-end run", () => {
  // Plant: the root config's package glob one folder deep, as `{kalfa,...}/*/vitest.config.ts` alone.
  it("LE15: a root Vitest run of this folder's law file finds it, in this folder's own project", async () => {
    const vitest = await createVitest("test", {
      root: repo,
      config: join(repo, "vitest.config.ts"),
      watch: false,
      run: true,
    });

    try {
      const found = await vitest.globTestSpecifications([join(import.meta.dirname, "LowEnd.test.ts")]);

      expect(found.map((spec) => spec.project.name)).toEqual([
        expect.stringContaining(`@kalfa/effect-peers-${basename(join(import.meta.dirname, ".."))}`),
      ]);
    } finally {
      await vitest.close();
    }
  });
});
