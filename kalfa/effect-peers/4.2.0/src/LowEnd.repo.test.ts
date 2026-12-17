// LE11 (ticket 3197): this repository's build pin, peer ranges, low-end catalog and low-end folder agree. It reads the
// whole workspace, so it is a repo test, and `pnpm check` runs it.
import { spawnSync } from "node:child_process";
import { globSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { createVitest } from "vitest/node";
import { parse } from "yaml";

import { check, type Inputs } from "./LowEnd.ts";
import { listed, tasks, tools } from "./Run.ts";

const repo = join(import.meta.dirname, "../../../..");

const LISTS = ["dependencies", "devDependencies", "peerDependencies"] as const;

interface PackageJson {
  readonly name?: string;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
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
  const declared =
    readJson(join(folder, "node_modules/@effect/vitest/package.json")).peerDependencies?.vitest ??
    "";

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
          Object.entries(manifest[list] ?? {}).map(([dependency, spec]) => ({
            list,
            dependency,
            spec,
          })),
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
      const found = await vitest.globTestSpecifications([
        join(import.meta.dirname, "LowEnd.test.ts"),
      ]);

      expect(found.map((spec) => spec.project.name)).toEqual([
        expect.stringContaining(`@kalfa/effect-peers-${basename(join(import.meta.dirname, ".."))}`),
      ]);
    } finally {
      await vitest.close();
    }
  });
});

// LE18 (ticket 3339): turbo itself reads the low-end tasks as LE17 means them. Its dry run of this folder's `test` lists
// every low-end task as a dependency, with its script and its one report, and each task's hash reaches the transit of
// its own package, that package's workspace dependencies and the test tools' alone: a change to one listed package
// reruns that package's task and replays the rest. The nine packages are a finite list, so every one is checked.

/** A workspace package's name, its folder and its workspace dependencies of every kind. */
const workspace = (): ReadonlyMap<string, ReadonlyArray<string>> => {
  const patterns: ReadonlyArray<string> = parse(
    readFileSync(join(repo, "pnpm-workspace.yaml"), "utf8"),
  ).packages;
  const kinds = [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ] as const;

  return new Map(
    patterns
      .flatMap((pattern) => globSync(`${pattern}/package.json`, { cwd: repo }))
      .map((file) => readJson(join(repo, file)))
      .map((manifest) => [
        manifest.name ?? "",
        kinds.flatMap((kind) =>
          Object.entries(manifest[kind] ?? {})
            .filter(([, spec]) => spec.startsWith("workspace:"))
            .map(([name]) => name),
        ),
      ]),
  );
};

/** `start` and every workspace package it depends on, at any depth. */
const closure = (
  graph: ReadonlyMap<string, ReadonlyArray<string>>,
  start: string,
): ReadonlySet<string> => {
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (!seen.has(name)) {
      seen.add(name);
      (graph.get(name) ?? []).forEach(visit);
    }
  };

  visit(start);

  return seen;
};

const DryRun = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      command: Schema.String,
      outputs: Schema.NullOr(Schema.Array(Schema.String)),
      dependencies: Schema.Array(Schema.String),
    }),
  ),
});

describe("turbo runs the low end as one task per listed package", () => {
  it("LE18: turbo's dry run lists each low-end task under the folder's test, with its script and report, and hashes it on its own package's dependencies and the tools' alone", () => {
    const folder = join(import.meta.dirname, "..");
    const manifest = readJson(join(folder, "package.json"));
    const name = manifest.name ?? "";
    const dry = spawnSync(
      process.execPath,
      [join(repo, "node_modules/turbo/bin/turbo"), "run", "test", `--filter=${name}`, "--dry=json"],
      { cwd: repo, encoding: "utf8", env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" } },
    );

    expect(dry.status, dry.stderr).toBe(0);

    const byId = new Map(
      Schema.decodeUnknownSync(Schema.fromJsonString(DryRun))(dry.stdout).tasks.map((task) => [
        task.taskId,
        task,
      ]),
    );
    const graph = workspace();
    const expected = tasks(listed(manifest), tools(manifest), basename(folder), () => []);

    expect(expected.length, "the folder lists packages").toBeGreaterThan(0);

    for (const task of expected) {
      const id = `${name}#${task.task}`;
      const found = byId.get(id);

      expect(byId.get(`${name}#test`)?.dependencies, `${name}#test waits on ${id}`).toContain(id);
      expect(found?.command, `${id} runs its script`).toBe(task.script);
      expect(found?.outputs, `${id} keeps its own report`).toEqual([task.report]);

      const reached = new Set<string>();
      const walk = (at: string) => {
        for (const next of byId.get(at)?.dependencies ?? []) {
          if (next.endsWith("#transit") && !reached.has(next.slice(0, -"#transit".length))) {
            reached.add(next.slice(0, -"#transit".length));
            walk(next);
          }
        }
      };

      walk(id);

      const own = new Set(
        [task.name, ...tools(manifest)].flatMap((start) => [...closure(graph, start)]),
      );

      expect([...reached].toSorted(), `the packages whose transit ${id} reaches`).toEqual(
        [...own].toSorted(),
      );
    }
  });
});
