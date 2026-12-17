import { spawnSync } from "node:child_process";
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { it } from "@effect/vitest";
import { DEPTH_VARIABLE } from "@kalfa/quality/vitest";
import { runsFor } from "@kampus/vitest";
import { Schema } from "effect";
import { afterAll, expect } from "vitest";
import { parse } from "yaml";

import {
  ADVICE,
  BUDGET,
  filesTable,
  type LeftOut,
  pick,
  readRun,
  readTestFiles,
  runTable,
  type Task,
  type TestFile,
} from "./fast-times.ts";

// Today's CI, serving both versions. Covers fast-times.ts, the fast-depth time tables of the tests and checks jobs: one table per
// turbo run (each task, its seconds and whether the cache replayed it) and one of plain test files (each file, its
// package and its seconds, flagged over the advice bar, with the files over it and over D3's budget counted, and a line
// on why the two differ). The files table holds only files this run measured: a report whose test task turbo replayed from its cache is left out, and a line names its task. Inputs are
// shaped as turbo's `--summarize` and Vitest's JSON reporter write them; every other input is broken. Each plant was
// run once on fast-times.ts and undone, and is named in the commit body.

const RUNS = runsFor({ fast: 100, full: 200 });

/** The cases a property drew: the mutation box caps a property's count to `MUTATE_RUNS`, so a tally is read only after all of them. */
const capped = (runs: number) => Math.min(runs, Number(process.env.MUTATE_RUNS) || runs);

const root = resolve("fast-times-fixture");

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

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
const slowestFirst = <A extends { readonly seconds: number }>(
  rows: readonly A[],
  name: (row: A) => string,
): A[] =>
  rows.toSorted(
    (a, b) => b.seconds - a.seconds || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0),
  );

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

/**
 * A task as a summary lists it; its folder defaults to its package's, and its outputs to its report for a test and to
 * `null` for any other task, as turbo 2.11.13 writes a task that names no outputs.
 */
type SummaryTask = {
  readonly scope: string;
  readonly name: string;
  readonly kind: "miss" | "hit" | "none";
  readonly start: number;
  readonly ms: number;
  readonly exit: number;
  readonly directory?: string;
  readonly outputs?: readonly string[] | null;
};

/** Each task once: turbo lists a package's task once per run. */
const once = (tasks: readonly TaskDrawn[]) =>
  tasks.filter((t, i) => tasks.findIndex((u) => u.scope === t.scope && u.name === t.name) === i);

const summaryOf = (command: string, tasks: readonly SummaryTask[]) => ({
  id: "3MlX9sARG16PVGHy1fxIXv5hYm0",
  version: "1",
  turboVersion: "2.11.13",
  execution: {
    command,
    success: tasks.length,
    failed: 0,
    cached: 0,
    attempted: tasks.length,
    exitCode: 0,
  },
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
    directory: t.directory ?? t.scope.slice(1),
    outputs:
      t.outputs !== undefined ? t.outputs : t.name === "test" ? [".turbo/test-report.json"] : null,
  })),
});

const ft1 = { cases: 0, kinds: new Set<string>() };

it.prop(
  "FT1: a turbo run summary gives one row per task that has a script, its package#task, its seconds and hit or miss, slowest first",
  {
    command: Schema.Literals([
      "turbo run test lint typecheck --affected",
      "turbo run typecheck --force",
    ]),
    tasks: Schema.Array(TaskDrawn).check(Schema.isMaxLength(12)),
    how: Schema.Literals([
      "ubuntu-latest, fast depth",
      "ubuntu-latest, turbo's default concurrency",
    ]),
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
      .map((t) => ({
        task: `${t.scope}#${t.name}`,
        seconds: t.ms / 1000,
        cache: t.kind === "hit" ? "hit" : "miss",
      }));

    expect(read.command).toBe(command);
    expect(
      read.tasks._tag === "read" ? byName(read.tasks.rows, (row) => row.task) : read.tasks,
    ).toEqual(byName(want, (row) => row.task));
    // format: the table is the job summary's text, read back cell by cell.
    const table = runTable(read, how);
    expect(table).toContain(how);
    expect(rowsUnder(table, command)).toEqual(
      slowestFirst(want, (row) => row.task).map((row) => [
        row.task,
        row.seconds.toFixed(1),
        row.cache,
      ]),
    );
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// A file of a Vitest JSON report from a plain run, each file once, with the package its path is in. Its time is any
// (n), or at an edge of D3's budget, the goal (g), or of the advice bar, the flag (a): 1 ms under (-), on (=) and 1 ms
// over (+) it.
const FileDrawn = Schema.Struct({
  folder: Schema.Literals(["kalfa/ledger", "kalfa/git", "fabrika/packages/vitest", ".github/ci"]),
  name: Schema.Literals(["Entry", "Ref", "Depth", "Ledger", "Plant", "Time"]),
  start: between(0, 2_000_000_000_000),
  ms: between(0, 900_000),
  edge: Schema.Literals(["none", "g-", "g=", "g+", "a-", "a=", "a+"]),
});

type FileDrawn = typeof FileDrawn.Type;

const EDGE = {
  "g-": BUDGET * 1000 - 1,
  "g=": BUDGET * 1000,
  "g+": BUDGET * 1000 + 1,
  "a-": ADVICE * 1000 - 1,
  "a=": ADVICE * 1000,
  "a+": ADVICE * 1000 + 1,
} as const;

const EDGES = ["a+", "a-", "a=", "g+", "g-", "g=", "none"];

const msOf = (f: FileDrawn) => (f.edge === "none" ? f.ms : EDGE[f.edge]);

const pathOf = (f: FileDrawn) => `${f.folder}/src/${f.name}.test.ts`;

const packageOf = (path: string) => `@pkg/${path.split("/src/")[0] ?? ""}`;

/** `n` of a thing, in the singular for one. */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The sentences under the files table's count that say what was left out of it, as the job summary reads them. */
const leftOutText = (left: LeftOut): string[] => {
  const replayed = byName(left.replayed, (row) => row.task);
  const files = replayed.reduce((sum, row) => sum + row.files, 0);

  return [
    replayed.length === 0
      ? "Left out: none; every report was measured this run."
      : `Left out: the ${count(files, "file", "files")} of ${count(replayed.length, "package", "packages")} whose test task turbo replayed from its cache, so this run did not measure them: ${replayed.map((row) => `${row.task} (${row.files})`).join(", ")}.`,
    ...(left.unread > 0
      ? [
          `${count(left.unread, "run summary", "run summaries")} could not be read, so a file above may be a replayed one.`,
        ]
      : []),
  ];
};

// What a files table left out: some replayed test tasks, each with its report's file count, and unread summaries.
const LeftDrawn = Schema.Struct({
  replayed: Schema.Array(
    Schema.Struct({
      task: Schema.Literals([
        "@kalfa/git#test",
        "@kalfa/ledger#test",
        "@kampus/vitest#test",
        "@tea-fabrika/ci#test",
      ]),
      files: between(0, 60),
    }),
  ).check(Schema.isMaxLength(4)),
  unread: between(0, 2),
});

const ft2 = { cases: 0, kinds: new Set<string>() };

it.prop(
  "FT2: a Vitest report gives one row per test file, its path, its package and its seconds, slowest first, flags only the files over the advice bar, counts the files measured this run over the bar and over the budget, says why the two differ, and says what was left out",
  { files: Schema.Array(FileDrawn).check(Schema.isMaxLength(12)), left: LeftDrawn },
  ({ files: drawn, left: leftDrawn }) => {
    ft2.cases++;
    const files = drawn.filter((f, i) => drawn.findIndex((g) => pathOf(g) === pathOf(f)) === i);

    const left: LeftOut = {
      replayed: leftDrawn.replayed.filter(
        (r, i) => leftDrawn.replayed.findIndex((q) => q.task === r.task) === i,
      ),
      unread: leftDrawn.unread,
    };

    ft2.kinds.add(left.replayed.length === 0 ? "none left out" : "some left out");
    ft2.kinds.add(left.unread === 0 ? "all read" : "some unread");

    for (const f of files) {
      ft2.kinds.add(f.edge);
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
    expect(read._tag === "read" ? byName(read.rows, (row) => row.path) : read).toEqual(
      byName(want, (row) => row.path),
    );
    // format: the table is the job summary's text, read back cell by cell; its last cell flags a file over the advice
    // bar, the line above it counts the files this run measured over the bar and, apart, over D3's budget, a line says
    // why the flag is not at the budget, and the last says what was left out. Both bars are strict.
    // Plant: count over the files plus the replayed ones, or drop the left-out line when nothing was left out.
    const table = filesTable(read, left, "fast depth, 3 workers");
    expect(table).toContain("fast depth, 3 workers");
    expect(table).toContain(`| File | Package | Tests' seconds | Over ${ADVICE} s |`);
    expect(rowsUnder(table, "| File |")).toEqual(
      slowestFirst(want, (row) => row.path).map((row) => [
        row.path,
        row.package,
        row.seconds.toFixed(1),
        row.seconds > ADVICE ? "yes" : "",
      ]),
    );
    expect(table).toContain(
      `${want.filter((row) => row.seconds > ADVICE).length} of ${want.length} files measured this run whose tests took over ${ADVICE} s (import and setup not counted), flagged as advice; ${want.filter((row) => row.seconds > BUDGET).length} took over D3's ${BUDGET} s budget, the goal for one plain test file.`,
    );
    expect(table).toContain(`D3's goal is ${BUDGET} s; this table flags at ${ADVICE} s.`);

    for (const sentence of leftOutText(left)) {
      expect(table).toContain(sentence);
    }
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// FT8. pinned: the measure in https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468 (335
// check.yaml runs, 2026-11-29 to 2026-11-30) found 20.1% of flags at D3's 20 s were runner noise, over the design
// reference's 10% bar for advice, and 6.6% at 30 s. Every other law derives its edges from the two constants, so only
// this pin turns red when one moves or the line's numbers drift from the measure.
it("FT8: pinned: D3's goal stays 20 s, the table flags at 30 s, and the gap line states the measure and its source", () => {
  // Plant: set ADVICE to BUDGET, set BUDGET to 30, or change a rate or the source in the line.
  expect(BUDGET).toBe(20);
  expect(ADVICE).toBe(30);
  expect(
    filesTable({ _tag: "read", rows: [] }, { replayed: [], unread: 0 }, "fast depth"),
  ).toContain(
    "D3's goal is 20 s; this table flags at 30 s. At 20 s, 20.1% of flags were runner noise, over the 10% bar for advice; at 30 s, 6.6% were, and the flag still named 42 of 44 slow files ([measured on 335 runs, 2026-11-29 to 2026-11-30](https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468)).",
  );
});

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
    tasks: [
      { taskId: "@a/b#test", command: "x", cache: {}, execution: { startTime: 0, endTime: 1 } },
    ],
  },
  {
    testResults: [
      { name: "/a.test.ts", status: "passed", startTime: "0", endTime: 1, assertionResults: [] },
    ],
  },
  { testResults: "none" },
  {
    execution: { command: "turbo run test" },
    tasks: [
      {
        taskId: "@a/b#test",
        command: "x",
        directory: "a/b",
        outputs: [".turbo/test-report.json"],
        cache: {},
        execution: { startTime: 0, endTime: 1 },
      },
    ],
  },
];

const ft3 = { cases: 0 };

it.prop(
  "FT3: an input that is not a run summary or a report gives an unavailable table, the pick counts it unread, and the program goes on",
  { at: between(0, BROKEN.length - 1) },
  ({ at }) => {
    ft3.cases++;
    // Plant: decode a summary's tasks without a schema, so a task with no execution or cache status still reads; or
    // decode the pick's summaries without one, so a task with no cache status reads as a miss; or state the gap line
    // on an unavailable table, which has no count for it to explain.
    const input = BROKEN[at];
    const run = readRun(input);
    const files = readTestFiles(input, root, packageOf);
    expect(run.tasks._tag).toBe("unavailable");
    expect(files._tag).toBe("unavailable");
    expect(rowsUnder(runTable(run, "how"), "###")).toEqual([]);
    const unavailable = filesTable(files, { replayed: [], unread: 0 }, "how");
    expect(rowsUnder(unavailable, "###")).toEqual([]);
    expect(unavailable).not.toContain("this table flags at");
    expect(
      pick([{ path: "a/b/.turbo/test-report.json", input }], [input], root, packageOf),
    ).toEqual({
      files: [],
      left: { replayed: [], unread: 1 },
    });
  },
  { arbitrary: { seed: 119120, runs: RUNS, size: 30 } },
);

// FT5. A report's files go in the table only when this run measured them. The test task that writes a report is found
// by the report's path, its folder and its outputs, never by its files' package; of the tasks across the runs that
// write it, the one that started last decides, and a tie between a hit and a miss leaves it out. A report no task
// writes was measured by a run turbo did not make. Each drawn report is one class:
//   m: one writer, a miss. h: one writer, a hit. f: a hit, then a miss in a later run (the label's `--force` run).
//   b: a miss, then a hit. t: a hit and a miss that started at once. q: two misses that started at once. d: no
//   writer. p: no writer, and its files sit in a package whose own test task is a hit.
// Across the reports: n, two packages' reports at the same output name, one kept and one left out; o, a hit task in a
// report's folder whose outputs do not hold it (null, as turbo writes none, or a glob), next to the writer; r, a path
// given absolute; s, summaries listed out of their runs' order; u, unreadable summaries among the rest; k, a summary
// whose cache status turbo never writes; w, one test task that writes two reports, counted once with both reports'
// files; x, a report that is not Vitest's. Every run also lists the root's `//#check`, folder "" and outputs null.
const WRITERS = ["kalfa/ledger", "kalfa/git", "fabrika/packages/vitest", "kalfa/identity"] as const;

const PACKAGES: Readonly<Record<string, string>> = {
  "kalfa/ledger": "@kalfa/ledger",
  "kalfa/git": "@kalfa/git",
  "fabrika/packages/vitest": "@kampus/vitest",
  "kalfa/identity": "@kalfa/identity",
  ".github/ci": "@tea-fabrika/ci",
};

const packageIn = (path: string) =>
  Object.entries(PACKAGES).find(([folder]) => path.startsWith(`${folder}/`))?.[1] ?? "(root)";

const ReportDrawn = Schema.Struct({
  folder: Schema.Literals(WRITERS),
  kind: Schema.Literals(["m", "h", "f", "b", "t", "q", "d", "p"]),
  // The run of a lone writer, or which two runs hold two: 0 and 1, 0 and 2, or 1 and 2.
  at: between(0, 2),
  // In a tie, whether the earlier-listed run's writer is the hit.
  flip: Schema.Boolean,
  sibling: Schema.Literals(["none", "typecheck", "build"]),
  absolute: Schema.Boolean,
  // Whether the test task also writes a second report beside the first.
  twin: Schema.Boolean,
  // One report in four is not Vitest's JSON.
  broken: between(0, 3),
  files: Schema.Array(
    Schema.Struct({
      name: Schema.Literals(["Entry", "Ref", "Depth", "Time"]),
      ms: between(0, 60_000),
    }),
  ).check(Schema.isMaxLength(3)),
});

type ReportDrawn = typeof ReportDrawn.Type;

const BASE = 1_790_000_000_000;

/** When a task in `run` of the report in `folder` starts: each run ten minutes after the one before. */
const startIn = (run: number, folder: string) =>
  BASE + run * 600_000 + WRITERS.findIndex((w) => w === folder) * 1000;

type Writer = { readonly run: number; readonly start: number; readonly hit: boolean };

/** The test task runs that write the drawn report, as its class says. */
const writersOf = (r: ReportDrawn): Writer[] => {
  const early = r.at === 2 ? 1 : 0;
  const late = r.at === 0 ? 1 : 2;
  const at = (run: number, hit: boolean, start = startIn(run, r.folder)) => ({ run, start, hit });

  switch (r.kind) {
    case "m":
      return [at(r.at, false)];
    case "h":
      return [at(r.at, true)];
    case "f":
      return [at(early, true), at(late, false)];
    case "b":
      return [at(early, false), at(late, true)];
    case "t":
      return [at(early, r.flip), at(late, !r.flip, startIn(early, r.folder))];
    case "q":
      return [at(early, false), at(late, false, startIn(early, r.folder))];
    default:
      return [];
  }
};

/** Kept when the writer that started last missed, or when no task writes it; a tie keeps it only if all missed. */
const measured = (writers: readonly Writer[]) => {
  const latest = Math.max(...writers.map((w) => w.start));

  return writers.filter((w) => w.start === latest).every((w) => !w.hit);
};

// Summaries that do not decode, each the latest writer of a report if read: one whose cache status is not turbo's
// `HIT` or `MISS`, and one with no cache status.
const UNREADABLE: readonly unknown[] = [
  {
    execution: { command: "turbo run test" },
    tasks: [
      {
        taskId: "@kalfa/ledger#test",
        command: "run test",
        directory: "kalfa/ledger",
        outputs: [".turbo/test-report.json"],
        cache: { status: "hit" },
        execution: { startTime: BASE + 3 * 600_000, endTime: BASE + 3 * 600_000 + 1 },
      },
    ],
  },
  {
    execution: { command: "turbo run test" },
    tasks: [
      {
        taskId: "@kalfa/git#test",
        command: "run test",
        directory: "kalfa/git",
        outputs: [".turbo/test-report.json"],
        cache: {},
        execution: { startTime: BASE + 3 * 600_000, endTime: BASE + 3 * 600_000 + 1 },
      },
    ],
  },
  null,
];

const FT5_CLASSES = [
  "b",
  "d",
  "f",
  "h",
  "k",
  "m",
  "n",
  "o",
  "p",
  "q",
  "r",
  "s",
  "t",
  "u",
  "w",
  "x",
];

const ft5 = { cases: 0, classes: new Set<string>() };

it.prop(
  "FT5: the pick keeps the files of each report whose latest writer task missed or that no task writes, and lists each other report's task with its file count and the unread summaries",
  {
    drawn: Schema.Array(ReportDrawn).check(Schema.isMaxLength(6)),
    unread: between(0, 3),
    rotate: between(0, 4),
    reverse: Schema.Boolean,
  },
  ({ drawn, unread, rotate, reverse }) => {
    ft5.cases++;
    const reports = drawn.filter((r, i) => drawn.findIndex((q) => q.folder === r.folder) === i);
    const tasks: SummaryTask[][] = [0, 1, 2].map((run) => [
      {
        scope: "//",
        name: "check",
        kind: "miss",
        start: BASE + run * 600_000,
        ms: 500,
        exit: 0,
        directory: "",
        outputs: null,
      },
    ]);
    const task = (
      scope: string,
      name: string,
      hit: boolean,
      start: number,
      directory: string,
      outputs: readonly string[] | null,
    ) => ({
      scope,
      name,
      kind: hit ? ("hit" as const) : ("miss" as const),
      start,
      ms: 500,
      exit: 0,
      directory,
      outputs,
    });

    for (const r of reports) {
      const writers = writersOf(r);
      const pkg = PACKAGES[r.folder] ?? "";

      for (const w of writers) {
        const outputs = [".turbo/test-report.json", ...(r.twin ? [".turbo/twin-report.json"] : [])];
        tasks[w.run]?.push(task(pkg, "test", w.hit, w.start, r.folder, outputs));
      }

      const last = writers.at(-1);

      if (last !== undefined && r.sibling !== "none") {
        const outputs = r.sibling === "typecheck" ? null : ["dist/**"];
        tasks[last.run]?.push(task(pkg, r.sibling, true, last.start + 1, r.folder, outputs));
      }
    }

    if (reports.some((r) => r.kind === "p")) {
      tasks[2]?.push(
        task("@tea-fabrika/ci", "test", true, BASE + 2 * 600_000 + 99_000, ".github/ci", [
          ".turbo/test-report.json",
        ]),
      );
    }

    const listed = [
      ...tasks.map((run, i) => ({
        run: i,
        input: summaryOf(`turbo run test --run ${i}`, run) as unknown,
      })),
      ...UNREADABLE.slice(0, unread).map((input) => ({ run: -1, input })),
    ];

    const turned = [
      ...listed.slice(rotate % listed.length),
      ...listed.slice(0, rotate % listed.length),
    ];
    const ordered = reverse ? turned.toReversed() : turned;
    const runOrder = ordered.filter((s) => s.run >= 0).map((s) => s.run);

    const input = reports.flatMap((r) => {
      const unowned = r.kind === "d" || r.kind === "p";

      return unowned || !r.twin
        ? [reportOf(r, unowned, ".turbo/test-report.json", "src")]
        : [
            reportOf(r, unowned, ".turbo/test-report.json", "src"),
            reportOf(r, unowned, ".turbo/twin-report.json", "twin"),
          ];
    });

    function reportOf(r: ReportDrawn, unowned: boolean, output: string, sub: string) {
      const slug = r.folder.replaceAll("/", "-");
      const filesIn = r.kind === "p" ? ".github/ci" : r.folder;

      const path = unowned
        ? r.absolute
          ? resolve(root, "..", "runner-temp", `${slug}.json`)
          : `tmp/${slug}.json`
        : r.absolute
          ? resolve(root, r.folder, output)
          : `${r.folder}/${output}`;

      const files = r.files
        .filter((f, i) => r.files.findIndex((g) => g.name === f.name) === i)
        .map((f) => ({ path: `${filesIn}/${sub}/${f.name}.test.ts`, seconds: f.ms / 1000 }));

      const report =
        r.broken === 0
          ? { testResults: "none" }
          : {
              testResults: files.map((f) => ({
                name: resolve(root, f.path),
                status: "passed",
                startTime: BASE,
                endTime: BASE + f.seconds * 1000,
                assertionResults: [],
              })),
            };

      return { r, path, report, files: r.broken === 0 ? [] : files, writers: writersOf(r) };
    }

    const kept = input.filter((one) => one.writers.length === 0 || measured(one.writers));
    const replayed = input.filter((one) => !kept.includes(one));

    for (const one of input) {
      ft5.classes.add(one.r.kind);

      if (one.r.broken === 0) {
        ft5.classes.add("x");
      }

      if (one.r.twin && replayed.includes(one)) {
        ft5.classes.add("w");
      }

      if (one.r.absolute && replayed.includes(one)) {
        ft5.classes.add("r");
      }

      if (one.r.sibling !== "none" && one.writers.length > 0 && kept.includes(one)) {
        ft5.classes.add("o");
      }
    }

    if (kept.some((one) => one.writers.length > 0) && replayed.length > 0) {
      ft5.classes.add("n");
    }

    if (
      runOrder.some((run, i) => i > 0 && run < (runOrder[i - 1] ?? 0)) &&
      reports.some((r) => ["f", "b"].includes(r.kind))
    ) {
      ft5.classes.add("s");
    }

    if (unread > 0 && input.some((one) => one.writers.length > 0)) {
      ft5.classes.add("u");
      // The first unreadable summary is the one whose cache status turbo never writes.
      ft5.classes.add("k");
    }

    const picked = pick(
      input.map((one) => ({ path: one.path, input: one.report })),
      ordered.map((s) => s.input),
      root,
      packageIn,
    );

    const want: TestFile[] = kept.flatMap((one) =>
      one.files.map((f) => ({ path: f.path, package: packageIn(f.path), seconds: f.seconds })),
    );

    const left: LeftOut = {
      replayed: byName(
        [...new Set(replayed.map((one) => `${PACKAGES[one.r.folder] ?? ""}#test`))].map((name) => ({
          task: name,
          files: replayed
            .filter((one) => `${PACKAGES[one.r.folder] ?? ""}#test` === name)
            .reduce((sum, one) => sum + one.files.length, 0),
        })),
        (row) => row.task,
      ),
      unread,
    };

    expect(byName(picked.files, (row) => `${row.path} ${row.seconds}`)).toEqual(
      byName(want, (row) => `${row.path} ${row.seconds}`),
    );
    expect({ ...picked.left, replayed: byName(picked.left.replayed, (row) => row.task) }).toEqual(
      left,
    );
    // format: the table holds the kept files' rows and says what was left out.
    const table = filesTable({ _tag: "read", rows: picked.files }, picked.left, "how");
    expect(
      rowsUnder(table, "| File |")
        .map((row) => row[0])
        .toSorted(),
    ).toEqual(want.map((row) => row.path).toSorted());

    for (const sentence of leftOutText(left)) {
      expect(table).toContain(sentence);
    }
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

const OWN = globSync(
  ["kalfa/*/vitest.config.ts", "fabrika/{packages,programs,apps}/*/vitest.config.ts"],
  { cwd: repo },
)
  .map((path) => path.slice(0, -"/vitest.config.ts".length))
  .toSorted();

// pinned: CI run 46228752162, @kalfa/ledger#test ran and no file table followed.
const OWN_DRAWN = [...new Set(["kalfa/ledger", ...OWN])];

/** Each package's own config, as Vitest loads it when turbo runs the package's test script. */
const CONFIGS = new Map<string, { test?: { reporters?: unknown; outputFile?: unknown } }>(
  await Promise.all(
    OWN_DRAWN.map(
      async (folder) =>
        [folder, (await import(join(repo, folder, "vitest.config.ts"))).default] as const,
    ),
  ),
);

/** The `--files` globs of check.yaml's fast-times step, as the step passes them. */
const filesGlobs = (): string[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));
  const steps: { name?: string; run?: string }[] = workflow?.jobs?.tests?.steps ?? [];
  const run = steps.find((step) => step.name === "fast times")?.run ?? "";

  return [...run.matchAll(/--files\s+(?:'([^']*)'|"([^"]*)"|(\S+))/g)].map(
    (found) => found[1] ?? found[2] ?? found[3] ?? "",
  );
};

const testOutputs = (): string[] =>
  JSON.parse(readFileSync(join(repo, "turbo.json"), "utf8"))?.tasks?.test?.outputs ?? [];

/** The tests job's commands that run the package tests: its run and the label's forced run, over the ids the plan hands it. */
const testRuns = (): string[] => {
  const workflow = parse(readFileSync(join(repo, ".github/workflows/check.yaml"), "utf8"));
  const steps: { run?: string }[] = workflow?.jobs?.tests?.steps ?? [];

  return steps
    .flatMap((step) => (step.run ?? "").split("\n"))
    .filter((line) => /\bturbo run \$TASKS\b/.test(line));
};

// The packages with their own config are a short, finite list, so every one is checked on every run: a drawn sample of
// 100 left one of 26 out (CI run 46367227100 missed kalfa/turbo-cache once @kalfa/identity came in).
it("FT4: each package with its own config writes a JSON report on every run, where the fast-times step reads it and turbo caches it with the test task, and the tests job's runs pass nothing after `--`", () => {
  // Plant: drop the json reporter from the shared config, move its report out of the glob's reach, leave it out of
  // the test task's outputs, or pass a flag after `--` in the job's affected test run.
  for (const folder of OWN_DRAWN) {
    const runs = testRuns();
    expect(runs.length, "the tests job runs the package tests").toBeGreaterThan(0);

    for (const command of runs) {
      expect(command, `${command} passes nothing after turbo's --`).not.toContain(" -- ");
    }

    const config = CONFIGS.get(folder)?.test;
    expect([config?.reporters].flat(), `${folder} writes a JSON report`).toContain("json");
    const outputFile = config?.outputFile;
    const json =
      typeof outputFile === "object" && outputFile !== null
        ? Reflect.get(outputFile, "json")
        : undefined;
    expect(typeof json, `${folder} names the report's file`).toBe("string");
    const path = `${folder}/${String(json)}`;
    expect(
      filesGlobs().some((glob) => match.isMatch(path, glob, { dot: true })),
      `${path} is under a --files glob of the fast-times step`,
    ).toBe(true);
    expect(testOutputs(), "turbo caches the report with the test task").toContain(String(json));
  }
});

// FT7. pinned: turbo 2.11.13 writes `"outputs": null` for a task that names no outputs, as a real
// `turbo run typecheck --filter=@kampus/vitest --summarize` shows, and the root's `//#check` has folder "" (a dry run of
// `turbo run check`). Read as broken, every such summary was unread and its test task's hit went unseen.
it("FT7: pinned: a summary whose typecheck and root check tasks have null outputs is read, and its replayed test task is left out", () => {
  // Plant: decode `outputs` as an array of strings only, so a null makes the summary unread.
  const summary = {
    ...summaryOf("turbo run test typecheck --affected", [
      {
        scope: "@kalfa/git",
        name: "test",
        kind: "hit",
        start: BASE,
        ms: 200,
        exit: 0,
        directory: "kalfa/git",
      },
      {
        scope: "@kalfa/git",
        name: "typecheck",
        kind: "miss",
        start: BASE + 1,
        ms: 900,
        exit: 0,
        directory: "kalfa/git",
      },
      {
        scope: "//",
        name: "check",
        kind: "miss",
        start: BASE + 2,
        ms: 900,
        exit: 0,
        directory: "",
      },
    ]),
  };

  expect(summary.tasks.map((t) => [t.taskId, t.directory, t.outputs])).toEqual([
    ["@kalfa/git#test", "kalfa/git", [".turbo/test-report.json"]],
    ["@kalfa/git#typecheck", "kalfa/git", null],
    ["//#check", "", null],
  ]);

  const report = {
    testResults: [
      {
        name: resolve(root, "kalfa/git/src/Ref.test.ts"),
        status: "passed",
        startTime: BASE,
        endTime: BASE + 39_000,
        assertionResults: [],
      },
    ],
  };

  expect(
    pick(
      [{ path: "kalfa/git/.turbo/test-report.json", input: report }],
      [summary],
      root,
      packageIn,
    ),
  ).toEqual({
    files: [],
    left: { replayed: [{ task: "@kalfa/git#test", files: 1 }], unread: 0 },
  });
});

/** Runs `body` in a fresh folder, with a `write` that puts a value as JSON at a path under it; the folder goes after. */
const inFolder = (body: (temp: string, write: (path: string, value: unknown) => void) => void) => {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "fast-times-")));

  try {
    body(temp, (path, value) => {
      mkdirSync(dirname(join(temp, path)), { recursive: true });
      writeFileSync(join(temp, path), JSON.stringify(value));
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
};

/** The program run in `temp` over every package's test report, with `env` and no step summary: the tables it wrote. */
const tablesIn = (temp: string, env: NodeJS.ProcessEnv): string => {
  const { GITHUB_STEP_SUMMARY: _summary, ...rest } = env;

  const done = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "fast-times.ts"),
      "--out",
      join(temp, "out"),
      "--files",
      "**/.turbo/test-report.json",
    ],
    { cwd: temp, env: rest, encoding: "utf8" },
  );

  expect(done.status, done.stderr).toBe(0);
  return readFileSync(join(temp, "out", "fast-times.md"), "utf8");
};

/** One passed test file's report, as Vitest's JSON reporter writes it. */
const reportOf = (temp: string, path: string) => ({
  testResults: [
    {
      name: join(temp, path),
      status: "passed",
      startTime: BASE,
      endTime: BASE + 1500,
      assertionResults: [],
    },
  ],
});

// The entry end to end, in a folder of two packages' reports and one run summary: a's test task was replayed, b's ran.
// The property FT5 covers the classes; this checks only that the entry tables what `pick` keeps.
it("FT6: scenario: the program, run in a folder of reports and a run summary, tables only the files this run measured and names the replayed task", () => {
  // Plant: the entry keeps flattening every report itself.
  inFolder((temp, write) => {
    write("a/package.json", { name: "@a/a" });
    write("b/package.json", { name: "@b/b" });
    write("a/.turbo/test-report.json", reportOf(temp, "a/src/A.test.ts"));
    write("b/.turbo/test-report.json", reportOf(temp, "b/src/B.test.ts"));
    write(
      ".turbo/runs/one.json",
      summaryOf("turbo run test --affected", [
        {
          scope: "@a/a",
          name: "test",
          kind: "hit",
          start: BASE,
          ms: 1500,
          exit: 0,
          directory: "a",
        },
        {
          scope: "@b/b",
          name: "test",
          kind: "miss",
          start: BASE + 1,
          ms: 1500,
          exit: 0,
          directory: "b",
        },
      ]),
    );

    const text = tablesIn(temp, process.env);
    expect(rowsUnder(text, "| File |").map((row) => row[0])).toEqual(["b/src/B.test.ts"]);
    expect(text).toContain("@a/a#test (1)");
  });
});

// FT10 (ticket 3339). A package may add test tasks of its own, each with its own report (the low end runs one task per
// package it tests, each writing `.turbo/low-end/<package>/test-report.json`). So every report any turbo.json names
// sits under a --files glob of the fast-times step, and the program, run with those globs, tables a report at either
// depth. The turbo.json files are the repo's real ones, all checked; the folder holds one report of each shape.
it("FT10: every test report a turbo.json names is under the fast-times step's globs, and the program tables both shapes", () => {
  // Plant: leave the step's glob at `**/.turbo/test-report.json`.
  const listed = spawnSync("git", ["ls-files", "*turbo.json"], { cwd: repo, encoding: "utf8" });
  expect(listed.status, listed.stderr).toBe(0);

  const files = listed.stdout.split("\n").filter((path) => path.endsWith("turbo.json"));
  const reportsOf = (file: string): string[] => {
    const tasks: Record<string, { outputs?: string[] }> =
      JSON.parse(readFileSync(join(repo, file), "utf8"))?.tasks ?? {};

    return Object.values(tasks).flatMap((task) =>
      (task.outputs ?? []).filter((out) => out.endsWith("test-report.json")),
    );
  };
  // The root's outputs hold in every package; a package's own, in its folder.
  const paths = files.flatMap((file) =>
    file === "turbo.json"
      ? OWN.flatMap((folder) => reportsOf(file).map((out) => `${folder}/${out}`))
      : reportsOf(file).map((out) => `${dirname(file)}/${out}`),
  );
  expect(files, "the law reads the real turbo.json files").toContain("turbo.json");

  const globs = filesGlobs();
  expect(
    paths.filter((path) => !globs.some((glob) => match.isMatch(path, glob, { dot: true }))),
    "reports no --files glob of the fast-times step reaches",
  ).toEqual([]);

  inFolder((temp, write) => {
    write("a/package.json", { name: "@a/a" });
    write("a/.turbo/test-report.json", reportOf(temp, "a/src/A.test.ts"));
    write("a/.turbo/low-end/x/test-report.json", reportOf(temp, "x/src/X.test.ts"));

    const done = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "fast-times.ts"),
        "--out",
        join(temp, "out"),
        ...globs
          .filter((glob) => glob.includes("test-report"))
          .flatMap((glob) => ["--files", glob]),
      ],
      { cwd: temp, env: { ...process.env, GITHUB_STEP_SUMMARY: "" }, encoding: "utf8" },
    );

    expect(done.status, done.stderr).toBe(0);
    const text = readFileSync(join(temp, "out", "fast-times.md"), "utf8");
    expect(
      rowsUnder(text, "| File |")
        .map((row) => row[0])
        .toSorted(),
    ).toEqual(["a/src/A.test.ts", "x/src/X.test.ts"]);
  });
});

// The entry's depth label, in both tables: each depth variable is named with its own value. The program runs twice,
// the two variables set to the two depths and then swapped, so a dropped name, a swap of the values, or a value written
// as a fixed word each shows in one of the runs.
it("FT9: scenario: the program's tables name both depth variables, each with its own value", () => {
  // Plant: drop the new name from the label; read `FABRIKA_TEST_DEPTH`'s value under the new name; misspell the
  // new name's literal so it differs from `DEPTH_VARIABLE`; write either name's value as a fixed `unset` or `full`.
  for (const [old, kalfa] of [
    ["fast", "full"],
    ["full", "fast"],
  ] as const) {
    inFolder((temp, write) => {
      write("a/package.json", { name: "@a/a" });
      write("a/.turbo/test-report.json", reportOf(temp, "a/src/A.test.ts"));
      write(
        ".turbo/runs/one.json",
        summaryOf("turbo run test --affected", [
          {
            scope: "@a/a",
            name: "test",
            kind: "miss",
            start: BASE,
            ms: 1500,
            exit: 0,
            directory: "a",
          },
        ]),
      );

      const text = tablesIn(temp, {
        ...process.env,
        FABRIKA_TEST_DEPTH: old,
        [DEPTH_VARIABLE]: kalfa,
      });
      const labels = text
        .split("\n")
        .filter((line) => line.includes("FABRIKA_TEST_DEPTH") || line.includes(DEPTH_VARIABLE));
      expect(labels).toHaveLength(2);

      for (const line of labels) {
        expect(line).toContain(`FABRIKA_TEST_DEPTH ${old}`);
        expect(line).toContain(`${DEPTH_VARIABLE} ${kalfa}`);
      }
    });
  }
});

afterAll(() => {
  // Each property drew its full count, or the box's cap; only a full count is long enough to reach every class.
  expect(ft1.cases).toBe(capped(RUNS));
  expect(ft2.cases).toBe(capped(RUNS));
  expect(ft3.cases).toBe(capped(RUNS));
  expect(ft5.cases).toBe(capped(RUNS));
  expect(ft1.cases === RUNS ? [...ft1.kinds].toSorted() : ["hit", "miss", "none"]).toEqual([
    "hit",
    "miss",
    "none",
  ]);
  const ft2Kinds = [
    ...EDGES,
    "all read",
    "none left out",
    "some left out",
    "some unread",
  ].toSorted();
  expect(ft2.cases === RUNS ? [...ft2.kinds].toSorted() : ft2Kinds).toEqual(ft2Kinds);
  expect(ft5.cases === RUNS ? [...ft5.classes].toSorted() : FT5_CLASSES).toEqual(FT5_CLASSES);
});
