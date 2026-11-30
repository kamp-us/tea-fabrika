import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import { parse } from "yaml";
import { BUDGET, filesTable, readRun, readTestFiles, runTable, type Task, type TestFile } from "./fast-times.ts";

// Today's CI, serving both versions. Covers fast-times.ts, the fast-depth time tables of the turbo job: one table per
// turbo run (each task, its seconds and whether the cache replayed it) and one of plain test files (each file, its
// package and its seconds, with the files over D3's budget counted). Inputs are shaped as turbo's `--summarize` and
// Vitest's JSON reporter write them; every other input is broken. Each plant was run once on fast-times.ts and undone,
// and is named in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const root = resolve("fast-times-fixture");

const between = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** A table's body rows under `heading`, its header and its rule left out, each row split into its cells. */
const rowsUnder = (text: string, heading: string): string[][] => {
  const at = text.indexOf(heading);

  const lines =
    at < 0
      ? []
      : text
          .slice(at)
          .split("\n")
          .filter((line) => line.startsWith("| "));

  return lines.slice(2).map((line) =>
    line
      .slice(2, -2)
      .split(" | ")
      .map((cell) => cell.trim()),
  );
};

/** Slowest first; a tie by name, so a table reads the same on every run. */
const slowestFirst = <A extends { readonly seconds: number }>(rows: readonly A[], name: (row: A) => string): A[] =>
  rows.toSorted((a, b) => b.seconds - a.seconds || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));

const byName = <A>(rows: readonly A[], name: (row: A) => string): A[] =>
  rows.toSorted((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));

// A task of a turbo run: one that ran (a cache miss), one the cache replayed (a hit), or one with no script, which
// turbo's dry run lists as `<NONEXISTENT>` and which no table may show.
const Kind = Schema.Literals(["miss", "hit", "none"]);

const TaskDrawn = Schema.Struct({
  scope: Schema.Literals(["@kalfa/ledger", "@kalfa/git", "@tea-fabrika/ci", "@kampus/vitest"]),
  name: Schema.Literals(["test", "lint", "typecheck"]),
  kind: Kind,
  start: between(1_790_000_000_000, 1_800_000_000_000),
  ms: between(0, 900_000),
  exit: Schema.Literals([0, 1]),
});

type TaskDrawn = typeof TaskDrawn.Type;

/** Each task once: turbo lists a package's task once per run. */
const once = (tasks: readonly TaskDrawn[]) =>
  tasks.filter((t, i) => tasks.findIndex((u) => u.scope === t.scope && u.name === t.name) === i);

const summaryOf = (command: string, tasks: readonly TaskDrawn[]) => ({
  id: "3MlX9sARG16PVGHy1fxIXv5hYm0",
  version: "1",
  turboVersion: "2.11.13",
  execution: { command, success: tasks.length, failed: 0, cached: 0, attempted: tasks.length, exitCode: 0 },
  tasks: tasks.map((t) => ({
    taskId: `${t.scope}#${t.name}`,
    task: t.name,
    package: t.scope,
    hash: "0123abcd",
    command: t.kind === "none" ? "<NONEXISTENT>" : `run ${t.name}`,
    cache:
      t.kind === "hit"
        ? { local: true, remote: false, status: "HIT", source: "LOCAL", timeSaved: t.ms }
        : { local: false, remote: false, status: "MISS", timeSaved: 0 },
    execution: { startTime: t.start, endTime: t.start + t.ms, exitCode: t.exit },
    directory: t.scope.slice(1),
  })),
});

const ft1 = { cases: 0, kinds: new Set<string>() };

it.prop(
  "FT1: a turbo run summary gives one row per task that has a script, its package#task, its seconds and hit or miss, slowest first",
  {
    command: Schema.Literals(["turbo run test lint typecheck --affected", "turbo run typecheck --force"]),
    tasks: Schema.Array(TaskDrawn).check(Schema.isMaxLength(12)),
    how: Schema.Literals(["ubuntu-latest, fast depth", "ubuntu-latest, turbo's default concurrency"]),
  },
  ({ command, tasks: drawn, how }) => {
    ft1.cases++;
    const tasks = once(drawn);

    for (const t of tasks) {
      ft1.kinds.add(t.kind);
    }

    const read = readRun(summaryOf(command, tasks));

    const want: Task[] = tasks
      .filter((t) => t.kind !== "none")
      .map((t) => ({ task: `${t.scope}#${t.name}`, seconds: t.ms / 1000, cache: t.kind === "hit" ? "hit" : "miss" }));

    expect(read.command).toBe(command);
    expect(read.tasks._tag === "read" ? byName(read.tasks.rows, (row) => row.task) : read.tasks).toEqual(
      byName(want, (row) => row.task),
    );
    // format: the table is the job summary's text, read back cell by cell.
    const table = runTable(read, how);
    expect(table).toContain(how);
    expect(rowsUnder(table, command)).toEqual(
      slowestFirst(want, (row) => row.task).map((row) => [row.task, row.seconds.toFixed(1), row.cache]),
    );
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// A file of a Vitest JSON report from a plain run, each file once, with the package its path is in. Its time is any,
// or at D3's budget's edge: just under, on and just over it.
const FileDrawn = Schema.Struct({
  folder: Schema.Literals(["kalfa/ledger", "kalfa/git", "next/packages/vitest", ".github/ci"]),
  name: Schema.Literals(["Entry", "Ref", "Depth", "Ledger", "Plant", "Time"]),
  start: between(0, 2_000_000_000_000),
  ms: between(0, 900_000),
  edge: Schema.Literals(["none", "under", "on", "over"]),
});

type FileDrawn = typeof FileDrawn.Type;

const EDGE = { under: BUDGET * 1000 - 1, on: BUDGET * 1000, over: BUDGET * 1000 + 1 } as const;

const msOf = (f: FileDrawn) => (f.edge === "none" ? f.ms : EDGE[f.edge]);

const pathOf = (f: FileDrawn) => `${f.folder}/src/${f.name}.test.ts`;

const packageOf = (path: string) => `@pkg/${path.split("/src/")[0] ?? ""}`;

const ft2 = { cases: 0, kinds: new Set<string>() };

it.prop(
  "FT2: a Vitest report gives one row per test file, its path, its package and its seconds, slowest first, and counts the files over the budget",
  { files: Schema.Array(FileDrawn).check(Schema.isMaxLength(12)) },
  ({ files: drawn }) => {
    ft2.cases++;
    const files = drawn.filter((f, i) => drawn.findIndex((g) => pathOf(g) === pathOf(f)) === i);

    for (const f of files) {
      ft2.kinds.add(msOf(f) === BUDGET * 1000 ? "on" : msOf(f) > BUDGET * 1000 ? "over" : "under");
    }

    const input = {
      testResults: files.map((f) => ({
        name: resolve(root, pathOf(f)),
        status: "passed",
        startTime: f.start,
        endTime: f.start + msOf(f),
        assertionResults: [{ title: "a law", status: "passed" }],
      })),
    };

    const want: TestFile[] = files.map((f) => ({
      path: pathOf(f),
      package: packageOf(pathOf(f)),
      seconds: msOf(f) / 1000,
    }));

    const read = readTestFiles(input, root, packageOf);
    expect(read._tag === "read" ? byName(read.rows, (row) => row.path) : read).toEqual(byName(want, (row) => row.path));
    // format: the table is the job summary's text, read back cell by cell; its last cell marks a file over budget,
    // and the line above it counts them.
    const table = filesTable(read, "fast depth, 3 workers");
    expect(table).toContain("fast depth, 3 workers");
    expect(rowsUnder(table, "| File |")).toEqual(
      slowestFirst(want, (row) => row.path).map((row) => [
        row.path,
        row.package,
        row.seconds.toFixed(1),
        row.seconds > BUDGET ? "yes" : "",
      ]),
    );
    expect(table).toContain(`${want.filter((row) => row.seconds > BUDGET).length} of ${want.length} files`);
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// What is not a summary or a report: no JSON object, a field of the wrong type, or a field missing.
const BROKEN: readonly unknown[] = [
  null,
  7,
  "text",
  [],
  {},
  { execution: { command: "turbo run test" }, tasks: "all" },
  {
    execution: { command: "turbo run test" },
    tasks: [{ taskId: "@a/b#test", command: "x", cache: { status: "HIT" } }],
  },
  {
    execution: { command: "turbo run test" },
    tasks: [{ taskId: "@a/b#test", command: "x", cache: {}, execution: { startTime: 0, endTime: 1 } }],
  },
  { testResults: [{ name: "/a.test.ts", status: "passed", startTime: "0", endTime: 1, assertionResults: [] }] },
  { testResults: "none" },
];

const ft3 = { cases: 0 };

it.prop(
  "FT3: an input that is not a run summary or a report gives an unavailable table, and the program goes on",
  { at: between(0, BROKEN.length - 1) },
  ({ at }) => {
    ft3.cases++;
    // Plant: decode a summary's tasks without a schema, so a task with no execution or cache status still reads.
    const input = BROKEN[at];
    const run = readRun(input);
    const files = readTestFiles(input, root, packageOf);
    expect(run.tasks._tag).toBe("unavailable");
    expect(files._tag).toBe("unavailable");
    expect(rowsUnder(runTable(run, "how"), "###")).toEqual([]);
    expect(rowsUnder(filesTable(files, "how"), "###")).toEqual([]);
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// FT4. Every run tables the plain test files of the package tests it ran (CI run 46228752162 tabled none: ledger's test
// task wrote no report outside the label's path). So a package with its own vitest.config.ts writes a JSON report on
// every run, under a path the fast-times step's --files glob reaches and that turbo caches with the task, so a replayed
// task brings its report back too. The report is set in the package's config, never by a flag after turbo's `--`:
// turbo hashes those, so a flag in CI alone would keep an agent box's `turbo run test` from replaying CI's tasks.
const repo = join(import.meta.dirname, "..", "..");

// Use Vitest's installed matcher, as the root config does.
const match = createRequire(import.meta.resolve("vitest/package.json"))("picomatch");

const OWN = globSync(["kalfa/*/vitest.config.ts", "next/{packages,programs,apps}/*/vitest.config.ts"], { cwd: repo })
  .map((path) => path.slice(0, -"/vitest.config.ts".length))
  .toSorted();

// pinned: CI run 46228752162, @kalfa/ledger#test ran and no file table followed.
const OWN_DRAWN = [...new Set(["kalfa/ledger", ...OWN])];

/** Each package's own config, as Vitest loads it when turbo runs the package's test script. */
const CONFIGS = new Map<string, { test?: { reporters?: unknown; outputFile?: unknown } }>(
  await Promise.all(
    OWN_DRAWN.map(async (folder) => [folder, (await import(join(repo, folder, "vitest.config.ts"))).default] as const),
  ),
);

/** The `--files` globs of check.yaml's fast-times step, as the step passes them. */
const filesGlobs = (): string[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));
  const steps: { name?: string; run?: string }[] = workflow?.jobs?.turbo?.steps ?? [];
  const run = steps.find((step) => step.name === "fast times")?.run ?? "";

  return [...run.matchAll(/--files\s+(?:'([^']*)'|"([^"]*)"|(\S+))/g)].map(
    (found) => found[1] ?? found[2] ?? found[3] ?? "",
  );
};

const testOutputs = (): string[] =>
  JSON.parse(readFileSync(join(repo, "turbo.json"), "utf8"))?.tasks?.test?.outputs ?? [];

const ft4 = { cases: 0, folders: new Set<string>() };

/** The turbo job's commands that run the package tests: its affected run and the label's whole-repo run. */
const testRuns = (): string[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));
  const steps: { run?: string }[] = workflow?.jobs?.turbo?.steps ?? [];

  return steps.flatMap((step) => (step.run ?? "").split("\n")).filter((line) => /\bturbo run test\b/.test(line));
};

it.prop(
  "FT4: each package with its own config writes a JSON report on every run, where the fast-times step reads it and turbo caches it with the test task, and the turbo job's test runs pass nothing after `--`",
  { folder: Schema.Literals(OWN_DRAWN) },
  ({ folder }) => {
    ft4.cases++;
    ft4.folders.add(folder);
    // Plant: drop the json reporter from the shared config, move its report out of the glob's reach, leave it out of
    // the test task's outputs, or pass a flag after `--` in the job's affected test run.
    const runs = testRuns();
    expect(runs.length, "the turbo job runs the package tests").toBeGreaterThan(0);

    for (const command of runs) {
      expect(command, `${command} passes nothing after turbo's --`).not.toContain(" -- ");
    }

    const config = CONFIGS.get(folder)?.test;
    expect([config?.reporters].flat(), `${folder} writes a JSON report`).toContain("json");
    const outputFile = config?.outputFile;
    const json = typeof outputFile === "object" && outputFile !== null ? Reflect.get(outputFile, "json") : undefined;
    expect(typeof json, `${folder} names the report's file`).toBe("string");
    const path = `${folder}/${String(json)}`;
    expect(
      filesGlobs().some((glob) => match.isMatch(path, glob, { dot: true })),
      `${path} is under a --files glob of the fast-times step`,
    ).toBe(true);
    expect(testOutputs(), "turbo caches the report with the test task").toContain(String(json));
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

afterAll(() => {
  // Each property drew its full count, or the box's cap; only a full count is long enough to reach every class.
  expect(ft1.cases).toBe(capped(RUNS));
  expect(ft2.cases).toBe(capped(RUNS));
  expect(ft3.cases).toBe(capped(RUNS));
  expect(ft4.cases).toBe(capped(RUNS));
  expect(ft4.cases === RUNS ? [...ft4.folders].toSorted() : OWN_DRAWN.toSorted()).toEqual(OWN_DRAWN.toSorted());
  expect(ft1.cases === RUNS ? [...ft1.kinds].toSorted() : ["hit", "miss", "none"]).toEqual(["hit", "miss", "none"]);
  expect(ft2.cases === RUNS ? [...ft2.kinds].toSorted() : ["on", "over", "under"]).toEqual(["on", "over", "under"]);
});
