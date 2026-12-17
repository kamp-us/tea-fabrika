// Today's CI, serving both versions. The tests and checks jobs' fast-depth time tables (monorepo M1): one per turbo run, from
// turbo's own run summary (`--summarize` writes `.turbo/runs/<id>.json`), with each task's seconds and whether the
// cache replayed it; and one of plain test files, from Vitest JSON reports, with each file's package and seconds, the
// files over the advice bar flagged, the files over it and over D3's budget counted, and a line on why the two differ.
// The files table holds only files this run measured: turbo caches a test task's
// report with it, so a task the cache replayed brings back an old run's report, and its files are left out and named
// in one line. They go to the job summary and to a folder the job uploads, with the run summaries beside them. Advice
// only: a missing or broken input gives an unavailable table, and the program exits 0.
//
//   node .github/ci/fast-times.ts --out <folder> [--files <report.json or glob>]...
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Result, Schema } from "effect";

/** What a table read, or why it could not. */
export type Section<A> =
  | { readonly _tag: "read"; readonly rows: readonly A[] }
  | { readonly _tag: "unavailable"; readonly reason: string };

/** D3's budget for one plain test file at fast depth on CI, in seconds: the goal. */
export const BUDGET = 20;

/** The advice bar: over this many seconds, the files table flags a file. Set from `MEASURED`, not from the goal. */
export const ADVICE = 30;

// The measure behind ADVICE, the one place its numbers live: 335 check.yaml runs, 2026-11-29 05:22 to 2026-11-30 09:20
// UTC, 16,452 measured rows over 556 files (cache-replayed rows dropped). A false flag is a row over the bar for a file
// whose median is at or under BUDGET. At 20 s: 1,216 flags, 245 false, 20.1%. At 30 s: 694 flags, 46 false, 6.6%,
// still naming 42 of the 44 files with a median over 20 s. The design reference's bar for advice is 10%. The lane's
// call (not the owner's), 75% sure; the owner may move it. Rates stay strings, as measured and rounded.
// Source: https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468
const MEASURED = {
  runs: 335,
  window: "2026-11-29 to 2026-11-30",
  atBudget: "20.1%",
  atAdvice: "6.6%",
  named: 42,
  slow: 44,
  source: "https://github.com/kamp-us/tea-fabrika/issues/2507#issuecomment-7274335468",
} as const;

/** One task of a turbo run: `package#task`, how long it took and whether the cache replayed it. */
export type Task = {
  readonly task: string;
  readonly seconds: number;
  readonly cache: "hit" | "miss";
};

/** One plain test file: its path from the root, the package it is in, and how long it took. */
export type TestFile = {
  readonly path: string;
  readonly package: string;
  readonly seconds: number;
};

/** One turbo run: the command it ran and its tasks. */
export type Run = { readonly command: string; readonly tasks: Section<Task> };

// Turbo's dry run lists a task the package has no script for under this command; a real run leaves it out.
const NONE = "<NONEXISTENT>";

const Summary = Schema.Struct({
  execution: Schema.Struct({
    command: Schema.String,
    startTime: Schema.optionalKey(Schema.Finite),
  }),
  tasks: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      command: Schema.String,
      cache: Schema.Struct({ status: Schema.Literals(["HIT", "MISS"]) }),
      execution: Schema.Struct({ startTime: Schema.Finite, endTime: Schema.Finite }),
    }),
  ),
});

/** A turbo run summary's tasks, each that has a script once; unavailable when the input is not a summary. */
export const readRun = (input: unknown): Run => {
  const decoded = Schema.decodeUnknownResult(Summary)(input);

  return Result.isFailure(decoded)
    ? {
        command: "turbo run",
        tasks: { _tag: "unavailable", reason: "the input is not a turbo run summary" },
      }
    : {
        command: decoded.success.execution.command,
        tasks: {
          _tag: "read",
          rows: decoded.success.tasks
            .filter((task) => task.command !== NONE)
            .map((task) => ({
              task: task.taskId,
              seconds: (task.execution.endTime - task.execution.startTime) / 1000,
              cache: task.cache.status === "HIT" ? "hit" : "miss",
            })),
        },
      };
};

// Vitest's JSON reporter: one entry per test file, its times in milliseconds since the epoch. A file's `startTime` is
// its first test's start and its `endTime` its last test's end (Vitest 5.1.2's JSON reporter), so its import, its
// collection, the setup file and its hooks outside the tests are not in it; the report gives no whole-file time.
const Report = Schema.Struct({
  testResults: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      status: Schema.String,
      startTime: Schema.Finite,
      endTime: Schema.Finite,
      assertionResults: Schema.Array(Schema.Unknown),
    }),
  ),
});

// The pick's own read of a run summary: each task's folder, the outputs it names from there, when it started and
// whether the cache replayed it. Turbo 2.11.13 writes `null` outputs for a task that names none, such as a typecheck
// or the root's `//#check` (folder ""). A summary without these still gives its run table through `Summary`.
const Writers = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      directory: Schema.String,
      outputs: Schema.NullOr(Schema.Array(Schema.String)),
      cache: Schema.Struct({ status: Schema.Literals(["HIT", "MISS"]) }),
      execution: Schema.Struct({ startTime: Schema.Finite }),
    }),
  ),
});

type Writer = (typeof Writers.Type)["tasks"][number];

/** What the files table left out: each replayed report's task and how many files it held, and the unread summaries. */
export type LeftOut = {
  readonly replayed: readonly { readonly task: string; readonly files: number }[];
  readonly unread: number;
};

/** The files this run measured, and what was left out. A replayed file has no place in `files`. */
export type Picked = { readonly files: readonly TestFile[]; readonly left: LeftOut };

/**
 * Whether `task` writes the report at `path`, a path from the root: one of its outputs, from its folder, is that path.
 * Outputs are compared as literal paths, so a glob output never matches; the test task's one output is the literal
 * `.turbo/test-report.json` (FT4 pins it). A task with `null` outputs writes nothing.
 */
const writes = (task: Writer, path: string): boolean =>
  (task.outputs ?? []).some((output) => join(task.directory, output) === path);

/**
 * The task that replayed a report, of the tasks that write it: a hit among those that started last, so the label's
 * `--force` run after the affected one decides. None when the last ones all missed, or when no task writes it.
 */
const replayer = (writers: readonly Writer[]): string | undefined => {
  const last = Math.max(...writers.map((task) => task.execution.startTime));

  return writers.find((task) => task.execution.startTime === last && task.cache.status === "HIT")
    ?.taskId;
};

/**
 * Each report's files, kept when this run measured them: the task that started last of those across `summaries` that
 * write the report missed the cache, or no task writes it. A report no task writes is a run turbo did not make, such as
 * the job's direct repo-project run. Gap, local only: an old report with no summary on disk reads as measured; on CI
 * the checkout is fresh and every turbo test run passes `--summarize`. A summary the pick cannot read counts as unread.
 */
export const pick = (
  reports: readonly { readonly path: string; readonly input: unknown }[],
  summaries: readonly unknown[],
  root: string,
  packageOf: (path: string) => string,
): Picked => {
  const decoded = summaries.map((input) => Schema.decodeUnknownResult(Writers)(input));
  const tasks = decoded.flatMap((summary) =>
    Result.isSuccess(summary) ? summary.success.tasks : [],
  );

  const read = reports.map(({ path, input }) => {
    const at = relative(root, resolve(root, path));
    const files = readTestFiles(input, root, packageOf);

    return {
      task: replayer(tasks.filter((task) => writes(task, at))),
      files: files._tag === "read" ? files.rows : [],
    };
  });

  const replayed = new Map<string, number>();

  for (const { task, files } of read) {
    if (task !== undefined) {
      replayed.set(task, (replayed.get(task) ?? 0) + files.length);
    }
  }

  return {
    files: read.flatMap(({ task, files }) => (task === undefined ? files : [])),
    left: {
      replayed: [...replayed].map(([task, files]) => ({ task, files })),
      unread: decoded.filter(Result.isFailure).length,
    },
  };
};

/** A Vitest JSON report's files, each with the package `packageOf` names for its path from `root`. */
export const readTestFiles = (
  input: unknown,
  root: string,
  packageOf: (path: string) => string,
): Section<TestFile> => {
  const decoded = Schema.decodeUnknownResult(Report)(input);

  return Result.isSuccess(decoded)
    ? {
        _tag: "read",
        rows: decoded.success.testResults.map((file) => {
          const path = relative(root, file.name);

          return {
            path,
            package: packageOf(path),
            seconds: Math.max(0, file.endTime - file.startTime) / 1000,
          };
        }),
      }
    : { _tag: "unavailable", reason: "the report is not Vitest's JSON" };
};

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll(/\s+/g, " ").trim();

const table = (
  header: readonly string[],
  right: readonly number[],
  rows: readonly (readonly string[])[],
) =>
  [
    `| ${header.join(" | ")} |`,
    `| ${header.map((_, i) => (right.includes(i) ? "---:" : "---")).join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n");

/** Slowest first; a tie by name, so a table reads the same on every run. */
const slowestFirst = <A extends { readonly seconds: number }>(
  rows: readonly A[],
  name: (row: A) => string,
): A[] =>
  rows.toSorted(
    (a, b) => b.seconds - a.seconds || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0),
  );

/** One turbo run's table, under its command, with how its numbers were measured. */
export const runTable = (run: Run, how: string): string =>
  [
    `### Turbo: \`${cell(run.command)}\``,
    `Measured on ${cell(how)}.`,
    run.tasks._tag === "read"
      ? table(
          ["Task", "Seconds", "Cache"],
          [1],
          slowestFirst(run.tasks.rows, (row) => row.task).map((row) => [
            row.task,
            row.seconds.toFixed(1),
            row.cache,
          ]),
        )
      : `Unavailable: ${cell(run.tasks.reason)}`,
  ].join("\n\n");

/** `n` of a thing, in the singular for one. */
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What the table left out, always said, so a missing line never reads as "nothing left out". */
const leftOutLine = (left: LeftOut): string =>
  [
    left.replayed.length === 0
      ? "Left out: none; every report was measured this run."
      : `Left out: the ${count(
          left.replayed.reduce((sum, row) => sum + row.files, 0),
          "file",
          "files",
        )} of ${count(left.replayed.length, "package", "packages")} whose test task turbo replayed from its cache, so this run did not measure them: ${left.replayed
          .toSorted((a, b) => (a.task < b.task ? -1 : a.task > b.task ? 1 : 0))
          .map((row) => `${cell(row.task)} (${row.files})`)
          .join(", ")}.`,
    ...(left.unread > 0
      ? [
          `${count(left.unread, "run summary", "run summaries")} could not be read, so a file above may be a replayed one.`,
        ]
      : []),
  ].join(" ");

/** Why the table flags at the advice bar and not at D3's budget, with the measure that set it. */
const gapLine = `D3's goal is ${BUDGET} s; this table flags at ${ADVICE} s. At ${BUDGET} s, ${MEASURED.atBudget} of flags were runner noise, over the 10% bar for advice; at ${ADVICE} s, ${MEASURED.atAdvice} were, and the flag still named ${MEASURED.named} of ${MEASURED.slow} slow files ([measured on ${MEASURED.runs} runs, ${MEASURED.window}](${MEASURED.source})).`;

/**
 * The plain test files' table, with how many of the files this run measured took over the advice bar and over the
 * budget, why the two differ, what was left out and how the numbers were measured.
 */
export const filesTable = (files: Section<TestFile>, left: LeftOut, how: string): string =>
  [
    "### Plain test files",
    `Measured on ${cell(how)}.`,
    ...(files._tag === "read"
      ? [
          `${files.rows.filter((row) => row.seconds > ADVICE).length} of ${files.rows.length} files measured this run whose tests took over ${ADVICE} s (import and setup not counted), flagged as advice; ${files.rows.filter((row) => row.seconds > BUDGET).length} took over D3's ${BUDGET} s budget, the goal for one plain test file.`,
          gapLine,
          table(
            ["File", "Package", "Tests' seconds", `Over ${ADVICE} s`],
            [2],
            slowestFirst(files.rows, (row) => row.path).map((row) => [
              row.path,
              row.package,
              row.seconds.toFixed(1),
              row.seconds > ADVICE ? "yes" : "",
            ]),
          ),
        ]
      : [`Unavailable: ${cell(files.reason)}`]),
    leftOutLine(left),
  ].join("\n\n");

/** The name of the nearest package above `path`, a path from `root`, or `root` itself when none is. */
const packageAt = (root: string, path: string): string => {
  for (
    let folder = dirname(resolve(root, path));
    folder.startsWith(root);
    folder = dirname(folder)
  ) {
    const manifest = join(folder, "package.json");

    if (existsSync(manifest)) {
      const name = Result.try((): unknown => JSON.parse(readFileSync(manifest, "utf8")).name);

      return Result.isSuccess(name) && typeof name.success === "string"
        ? name.success
        : relative(root, folder);
    }

    if (folder === root) {
      break;
    }
  }

  return "(root)";
};

const json = (path: string): unknown =>
  Result.getOrUndefined(Result.try((): unknown => JSON.parse(readFileSync(path, "utf8"))));

/** When a run summary says its run started, for the tables' order; 0 for anything else. */
const startOf = (input: unknown): number => {
  const decoded = Schema.decodeUnknownResult(Summary)(input);

  return Result.isSuccess(decoded) ? (decoded.success.execution.startTime ?? 0) : 0;
};

/**
 * `@kalfa/quality`'s depth variable, `DEPTH_VARIABLE` there; FT9 holds the two names equal. A literal, not an import:
 * the package's index loads Vitest's config and throws on a bad depth, and this report step must not.
 */
const NEW_DEPTH = "KALFA_QUALITY_VITEST_DEPTH";

/** The values each `--name value` pair gives, in order. */
const values = (args: readonly string[], name: string): string[] =>
  args.flatMap((arg, i) => (arg === name && args[i + 1] !== undefined ? [args[i + 1] ?? ""] : []));

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const args = process.argv.slice(2);
  const out = values(args, "--out")[0] ?? join(root, ".turbo", "fast-times");
  const env = process.env;
  const runner = `${env["ImageOS"] ?? env["RUNNER_OS"] ?? "a local machine"} (${availableParallelism()} cores)`;
  const depth = `FABRIKA_TEST_DEPTH ${env["FABRIKA_TEST_DEPTH"] ?? "unset"} and ${NEW_DEPTH} ${env[NEW_DEPTH] ?? "unset"} (unset is fast)`;
  const summaries = globSync(".turbo/runs/*.json", { cwd: root }).map((path) => join(root, path));

  const runs = summaries
    .map((path) => ({ path, input: json(path) }))
    .toSorted((a, b) => startOf(a.input) - startOf(b.input));

  const reports = [
    ...new Set(
      values(args, "--files").flatMap((given) =>
        globSync(given, { cwd: root, exclude: ["**/node_modules/**"] }),
      ),
    ),
  ];

  const picked = pick(
    reports.map((path) => ({ path, input: json(resolve(root, path)) })),
    runs.map(({ input }) => input),
    root,
    (file) => packageAt(root, file),
  );

  const text = [
    "## Fast-depth times",
    ...runs.map(({ input }) =>
      runTable(
        readRun(input),
        `${runner}, turbo's concurrency ${env["TURBO_CONCURRENCY"] ?? "at its default"}, ${depth}`,
      ),
    ),
    ...(reports.length === 0
      ? []
      : [
          filesTable(
            { _tag: "read", rows: picked.files },
            picked.left,
            `${runner}, ${depth}; the root run with ${env["FABRIKA_MAX_WORKERS"] ?? "3"} Vitest workers (FABRIKA_MAX_WORKERS), a package's own run with Vitest's default; a file's time runs from its first test's start to its last test's end, as Vitest's JSON report gives it, so import, collection, the setup file and hooks outside the tests are not counted`,
          ),
        ]),
    "",
  ].join("\n\n");

  const written = Result.try(() => {
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "fast-times.md"), text);

    for (const path of summaries) {
      copyFileSync(path, join(out, basename(path)));
    }

    if (env["GITHUB_STEP_SUMMARY"] !== undefined && env["GITHUB_STEP_SUMMARY"] !== "") {
      appendFileSync(env["GITHUB_STEP_SUMMARY"], text);
    }
  });

  console.log(text);

  if (Result.isFailure(written)) {
    console.log(`fast-times: the tables could not be written: ${String(written.failure)}`);
  }
}
