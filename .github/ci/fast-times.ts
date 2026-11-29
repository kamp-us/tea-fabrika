// Today's CI, serving both versions. The turbo job's fast-depth time tables (monorepo M1): one per turbo run, from
// turbo's own run summary (`--summarize` writes `.turbo/runs/<id>.json`), with each task's seconds and whether the
// cache replayed it; and one of plain test files, from Vitest JSON reports, with each file's package and seconds and
// the files over D3's budget counted. They go to the job summary and to a folder the job uploads, with the run
// summaries beside them. Advice only: a missing or broken input gives an unavailable table, and the program exits 0.
//
//   node .github/ci/fast-times.ts --out <folder> [--files <report.json or glob>]...
import { appendFileSync, copyFileSync, existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Result, Schema } from "effect";
import { readFiles, type Section } from "./time-table.ts";

/** D3's budget for one plain test file at fast depth on CI, in seconds. */
export const BUDGET = 20;

/** One task of a turbo run: `package#task`, how long it took and whether the cache replayed it. */
export type Task = { readonly task: string; readonly seconds: number; readonly cache: "hit" | "miss" };

/** One plain test file: its path from the root, the package it is in, and how long it took. */
export type TestFile = { readonly path: string; readonly package: string; readonly seconds: number };

/** One turbo run: the command it ran and its tasks. */
export type Run = { readonly command: string; readonly tasks: Section<Task> };

// Turbo's dry run lists a task the package has no script for under this command; a real run leaves it out.
const NONE = "<NONEXISTENT>";

const Summary = Schema.Struct({
  execution: Schema.Struct({ command: Schema.String, startTime: Schema.optionalKey(Schema.Finite) }),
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
    ? { command: "turbo run", tasks: { _tag: "unavailable", reason: "the input is not a turbo run summary" } }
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

/** A Vitest JSON report's files, each with the package `packageOf` names for its path from `root`. */
export const readTestFiles = (input: unknown, root: string, packageOf: (path: string) => string): Section<TestFile> => {
  const read = readFiles(input, root);

  return read._tag === "read"
    ? {
        _tag: "read",
        rows: read.rows.map((file) => ({ path: file.path, package: packageOf(file.path), seconds: file.seconds })),
      }
    : read;
};

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll(/\s+/g, " ").trim();

const table = (header: readonly string[], right: readonly number[], rows: readonly (readonly string[])[]) =>
  [
    `| ${header.join(" | ")} |`,
    `| ${header.map((_, i) => (right.includes(i) ? "---:" : "---")).join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n");

/** Slowest first; a tie by name, so a table reads the same on every run. */
const slowestFirst = <A extends { readonly seconds: number }>(rows: readonly A[], name: (row: A) => string): A[] =>
  rows.toSorted((a, b) => b.seconds - a.seconds || (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : 0));

/** One turbo run's table, under its command, with how its numbers were measured. */
export const runTable = (run: Run, how: string): string =>
  [
    `### Turbo: \`${cell(run.command)}\``,
    `Measured on ${cell(how)}.`,
    run.tasks._tag === "read"
      ? table(
          ["Task", "Seconds", "Cache"],
          [1],
          slowestFirst(run.tasks.rows, (row) => row.task).map((row) => [row.task, row.seconds.toFixed(1), row.cache]),
        )
      : `Unavailable: ${cell(run.tasks.reason)}`,
  ].join("\n\n");

/** The plain test files' table, with how many took over the budget and how the numbers were measured. */
export const filesTable = (files: Section<TestFile>, how: string): string =>
  [
    "### Plain test files",
    `Measured on ${cell(how)}.`,
    ...(files._tag === "read"
      ? [
          `${files.rows.filter((row) => row.seconds > BUDGET).length} of ${files.rows.length} files took over ${BUDGET} s, D3's budget for one plain test file.`,
          table(
            ["File", "Package", "Seconds", `Over ${BUDGET} s`],
            [2],
            slowestFirst(files.rows, (row) => row.path).map((row) => [
              row.path,
              row.package,
              row.seconds.toFixed(1),
              row.seconds > BUDGET ? "yes" : "",
            ]),
          ),
        ]
      : [`Unavailable: ${cell(files.reason)}`]),
  ].join("\n\n");

/** The name of the nearest package above `path`, a path from `root`, or `root` itself when none is. */
const packageAt = (root: string, path: string): string => {
  for (let folder = dirname(resolve(root, path)); folder.startsWith(root); folder = dirname(folder)) {
    const manifest = join(folder, "package.json");

    if (existsSync(manifest)) {
      const name = Result.try((): unknown => JSON.parse(readFileSync(manifest, "utf8")).name);

      return Result.isSuccess(name) && typeof name.success === "string" ? name.success : relative(root, folder);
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

/** The values each `--name value` pair gives, in order. */
const values = (args: readonly string[], name: string): string[] =>
  args.flatMap((arg, i) => (arg === name && args[i + 1] !== undefined ? [args[i + 1] ?? ""] : []));

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd();
  const args = process.argv.slice(2);
  const out = values(args, "--out")[0] ?? join(root, ".turbo", "fast-times");
  const env = process.env;
  const runner = `${env["ImageOS"] ?? env["RUNNER_OS"] ?? "a local machine"} (${availableParallelism()} cores)`;
  const depth = `FABRIKA_TEST_DEPTH ${env["FABRIKA_TEST_DEPTH"] ?? "unset, so fast"}`;
  const summaries = globSync(".turbo/runs/*.json", { cwd: root }).map((path) => join(root, path));

  const runs = summaries
    .map((path) => ({ path, input: json(path) }))
    .toSorted((a, b) => startOf(a.input) - startOf(b.input));

  const reports = [
    ...new Set(
      values(args, "--files").flatMap((given) => globSync(given, { cwd: root, exclude: ["**/node_modules/**"] })),
    ),
  ];

  const files = reports.flatMap((path) => {
    const read = readTestFiles(json(resolve(root, path)), root, (file) => packageAt(root, file));

    return read._tag === "read" ? read.rows : [];
  });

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
            { _tag: "read", rows: files },
            `${runner}, ${depth}; the root run with ${env["FABRIKA_MAX_WORKERS"] ?? "3"} Vitest workers (FABRIKA_MAX_WORKERS), a package's own run with Vitest's default`,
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
